document.addEventListener('DOMContentLoaded', () => {
    'use strict';

    // =====================================================
    // 📖 角色頁
    //   1. 設定與常數
    //   2. DOM 與狀態
    //   3. 資料整理
    //   4. 登入與管理員的名稱修正
    //   5. 渲染 (一律用 textContent，不用 innerHTML 拼字串)
    //   6. 啟動 (含從行事曆跳過來的 ?q=角色名稱)
    //
    // 這個頁面絕對不寫入抽卡紀錄或果實分配的資料。
    // 會寫入的只有管理員的名稱修正 (Firestore shared/characters) 和編輯模式對角色名冊的修改 (shared/roster)。抽卡紀錄本身由抽卡統計
    // 在各使用者打開時套用修正 (notes.js 的 renameCharacters)，果實分配同步改匯入對應。
    // 共用的讀取、登入、工具箱在 common.js
    // =====================================================

    const {
        buildAliasMap, buildCatalog, listAccounts, sortCatalog, groupByPool, filterByQuery, findSimilarNames,
        poolOf, findNameFixTarget
    } = window.Catalog;
    const {
        buildLimitedLookup, buildDebutLookup, buildCharacterIndex, lookupCharacter, baseCharacterName,
        readNameFixes, resolveName, isDistinct, isPeriodPool, poolKey
    } = window.CharacterPools;
    const Roster = window.Roster;
    const S = window.Shared;
    const { el } = S;

    // =====================================================
    // 1. 設定與常數
    // =====================================================
    const SEARCH_DEBOUNCE_MS = 200;
    const currentYear = new Date().getFullYear();
    const TAG_LABELS = { honke: '本家', collab: '合作', free: '免費' };
    const NAME_MODE_KEY = window.CharacterPools.NAME_MODE_KEY;   // 一般模式的名稱顯示 (各工具共用)：base 進化前 / 階段 (「獸神化」等) / final 最終形態


    // =====================================================
    // 2. DOM 與狀態
    // =====================================================
    const $ = (id) => document.getElementById(id);
    const els = {
        statusDot: $('statusDot'),
        statusText: $('cloudStatusText'),
        loginBtn: $('google-login-btn'),
        userInfo: $('user-info'),
        avatar: $('user-avatar'),
        userName: $('user-display-name'),
        logoutBtn: $('logout-btn'),
        notice: $('source-notice'),
        search: $('search-input'),
        account: $('account-filter'),
        sort: $('sort-select'),
        nameMode: $('name-mode-select'),
        pool: $('pool-filter'),
        tagFilters: [...document.querySelectorAll('.tag-filter')],
        summary: $('summary'),
        list: $('catalog-list'),
        empty: $('empty-message'),
        adminBadge: $('admin-badge'),
        editBtn: $('edit-mode-btn'),
        issueFilter: $('issue-filter'),
        rosterNames: $('roster-names'),
        fixNames: $('fix-names'),
        poolNames: $('pool-names')
    };

    let records = [];
    let aliasMap = new Map();
    let similarMap = new Map();
    let pools = [];
    let committedPools = null;
    let limitedOf = buildLimitedLookup([]);
    let nameFixes = readNameFixes(null);
    let elementClass = () => '';   // 角色名稱 → 屬性的 CSS class
    let isAdmin = false;
    let roster = null;        // 角色名冊 (characters.json 套上管理員的修改)：{ base, edits, data, names }
    let elementTable = {};    // 名冊以外的角色 (elements.json)：抽卡紀錄裡的這些名稱不算「名冊沒有」
    let editMode = false;     // 管理員的編輯模式：清單換成整份名冊
    let rosterSimilar = null; // 名冊裡只差一個字的名稱 (名冊變動時重算)
    let openName = '';        // 存檔後重新渲染時，維持展開這個角色
    let source = 'pending';   // pending (確認登入中) | local | cloud | cloud-error
    let nameMode = 'base';     // 一般模式卡片標題：base 本名 (進化前) | 階段 | final 最終形態 (只換顯示；角色沒有那個形態就用本名)
    let loadToken = 0;        // 登入狀態改變時，丟掉舊的讀取結果


    // =====================================================
    // 3. 資料整理 (讀取在 common.js)
    // =====================================================
    const fixedName = (name) => resolveName(nameFixes, name);
    const currentRosterIndex = () => buildCharacterIndex(roster?.data, { fixes: nameFixes });

    // 名冊角色的搜尋資料 (只供搜尋顯示，不影響名稱比對)：別名、各形態的名稱與譯名、圖鑑編號
    function searchInfo(c) {
        const forms = Array.isArray(c.forms) ? c.forms.filter(Boolean) : [];
        return {
            searchTexts: [c.name, ...(Array.isArray(c.aliases) ? c.aliases : []),
                ...forms.flatMap((f) => [f.name, f.tr]), ...Roster.displayForms(c).map((f) => f.name)].filter(Boolean),
            dexNos: [c.no, ...forms.map((f) => f.no)].filter(Boolean)
        };
    }

    // 疑似相同：用修正後的名稱比對，管理員標成「不同角色」的不再提示
    function updateSimilar() {
        similarMap = new Map();
        const list = buildCatalog(records, { rename: fixedName, index: currentRosterIndex() });
        findSimilarNames(list.map((e) => e.name)).forEach((others, name) => {
            const left = others.filter((o) => !isDistinct(nameFixes, name, o));
            if (left.length > 0) similarMap.set(name, left);
        });
    }

    function setRecords(list, newSource) {
        records = list;
        source = newSource;
        updateSimilar();
        renderAccountOptions();
        renderNotice();
        render();
    }


    // =====================================================
    // 4. 登入與管理員的名稱修正
    // =====================================================
    // 管理員的名稱修正：transaction 裡讀最新的 shared/characters，套用修改後寫回 (不會蓋掉其他管理員剛存的修改)
    async function saveNameFix(op, keepOpen) {
        if (!isAdmin) return;
        try {
            nameFixes = readNameFixes(await S.saveNameFix(op));
            openName = keepOpen || '';
            updateSimilar();
            render();
        } catch (e) {
            console.error('[FIX] 名稱修正存檔失敗', e);
            const denied = e && e.code === 'permission-denied';
            alert(denied
                ? '沒有寫入權限。請確認 Firestore 規則允許管理員寫入 shared/characters（見 README）。'
                : `存檔失敗：${(e && e.message) || e}`);
        }
    }

    async function onUserChanged(user) {
        const token = ++loadToken;
        S.checkAdmin(user).then((admin) => {
            if (token !== loadToken) return;
            // 本機開發：網址加 ?previewAdmin 可以預覽管理員的畫面 (只是畫面，寫入權限仍由 Firestore 規則把關)
            const preview = location.hostname === 'localhost' && new URLSearchParams(location.search).has('previewAdmin');
            isAdmin = admin || preview;
            els.adminBadge.hidden = !isAdmin;
            els.editBtn.hidden = !isAdmin;
            if (!isAdmin && editMode) setEditMode(false);
            render();
        });
        if (!user) {
            S.setStatus('local', '未登入・僅存本機');
            setRecords(S.readSignedOutRecords(), 'local');
            return;
        }
        S.setStatus('saving', '正在讀取雲端…');
        try {
            const list = await S.readCloudRecords(user.uid);
            if (token !== loadToken) return;
            S.setStatus('online', '已同步雲端');
            setRecords(list, 'cloud');
        } catch (e) {
            if (token !== loadToken) return;
            console.error('[CLOUD] 讀取抽卡紀錄失敗', e);
            S.setStatus('error', '讀不到雲端・改讀本機');
            setRecords(S.readLocalRecords(), 'cloud-error');
        }
    }

    async function initAuth() {
        const ok = await S.initAuth(onUserChanged);
        if (!ok) {
            S.setStatus('error', '登入服務沒有回應');
            setRecords(S.readLocalRecords(), 'local');
        }
    }


    // =====================================================
    // 5. 渲染
    // =====================================================
    function renderNotice() {
        const text = source === 'cloud-error'
            ? '雲端抽卡紀錄讀取失敗，目前顯示這台裝置的紀錄。請重新整理後再試。' : '';
        els.notice.hidden = !text;
        els.notice.textContent = text || '';
        els.notice.classList.toggle('is-error', source === 'cloud-error');
    }

    function renderAccountOptions() {
        const current = els.account.value;
        const accounts = listAccounts(records);
        els.account.replaceChildren(el('option', '', '全部帳號'));
        els.account.firstChild.value = '';
        accounts.forEach((a) => {
            const opt = el('option', '', a);
            opt.value = a;
            els.account.appendChild(opt);
        });
        els.account.value = accounts.includes(current) ? current : '';
    }

    // 卡池選單：固定選項後面接各限定卡池
    function renderPoolOptions() {
        const current = els.pool.value;
        els.pool.querySelectorAll('option[data-pool]').forEach((o) => o.remove());
        // 同一個卡池有好幾期的版本，選單裡只列一次
        [...new Set(pools.filter((p) => p.kind === 'limited').map((p) => p.pool))].forEach((name) => {
            const opt = el('option', '', `限定：${name}`);
            opt.value = 'pool:' + name;
            opt.dataset.pool = '1';
            els.pool.appendChild(opt);
        });
        els.pool.value = [...els.pool.options].some((o) => o.value === current) ? current : '';
        // 編輯模式「出自卡池」的名稱選項
        els.poolNames.replaceChildren(...[...new Set(pools.filter((p) => p.kind === 'limited').map((p) => p.pool))].map((name) => {
            const o = el('option');
            o.value = name;
            return o;
        }));
    }

    const selectedTags = () => els.tagFilters.filter((c) => c.checked).map((c) => c.value);

    const mobile = window.matchMedia('(max-width: 767.98px)');
    const filterToggle = $('catalog-filter-toggle');
    const advanced = $('catalog-advanced');
    let expanded = false;

    function renderFilters() {
        const open = !mobile.matches || expanded;
        filterToggle.hidden = !mobile.matches;
        filterToggle.setAttribute('aria-expanded', String(open));
        advanced.hidden = !open;
        const tags = selectedTags().map(tag => TAG_LABELS[tag]).join('、');
        const pool = els.pool.value ? els.pool.selectedOptions[0].textContent : '';
        const conditions = [pool, tags].filter(Boolean).join('・');
        const active = $('catalog-active-filters');
        const mode = nameMode === 'base' ? '' : '名稱顯示　' + els.nameMode.selectedOptions[0].textContent;
        active.textContent = [conditions, mode].filter(Boolean).join('\n');
        active.hidden = open || !active.textContent;
        filterToggle.classList.toggle('is-active', !!conditions);
        filterToggle.textContent = conditions ? '篩選●' : '篩選';
        filterToggle.setAttribute('aria-label', conditions ? '篩選（啟用中）' : '篩選');
    }

    function resetFilters() {
        els.pool.value = '';
        els.tagFilters.forEach(input => { input.checked = false; });
        render();
    }

    function render() {
        renderFilters();
        if (editMode) { renderRoster(); return; }
        const account = els.account.value;
        const rosterIndex = currentRosterIndex();
        const rosterByKey = roster ? Roster.indexRoster(roster.data).byKey : new Map();   // 只建一次，不要每個名稱都重建
        const all = buildCatalog(records, { aliasMap, account, tags: selectedTags(), rename: fixedName, index: rosterIndex });
        const mode = els.sort.value;
        const debutOf = mode === 'debut' ? buildDebutLookup(pools, roster?.data) : null;
        const fullById = new Map((roster?.data?.characters || []).filter((c) => c.id).map((c) => [c.id, c]));
        all.forEach((e) => {
            const base = baseCharacterName(e.name);
            const character = lookupCharacter(rosterIndex, e.name) || rosterByKey.get(poolKey(base)) || null;
            e.characterName = character ? character.name : base;
            // 顯示與搜尋用的完整名冊資料 (索引裡只有精簡的欄位)；排序、分組、卡池仍用本名
            e.rosterChar = character ? (fullById.get(character.id) || (character.forms || character.no ? character : null)) : null;
            if (e.rosterChar) Object.assign(e, searchInfo(e.rosterChar));
            e.pool = poolOf(e, (name) => limitedOf(e.characterName) || limitedOf(name),
                { isPeriodPool, kindOf: () => character?.kind || '' });
            if (debutOf) e.debut = debutOf(e.characterName).date;
        });
        const pool = els.pool.value;
        const byPool = !pool ? all
            : pool === 'none' ? all.filter((e) => !e.pool)
            : pool === 'limited' || pool === 'collab' ? all.filter((e) => e.pool && e.pool.kind === pool)
            : pool === 'period' ? all.filter((e) => e.pool && e.pool.period)
            : all.filter((e) => e.pool && e.pool.kind === 'limited' && e.pool.pools[0] === pool.slice('pool:'.length));
        const filtered = filterByQuery(byPool, els.search.value);
        const groups = mode === 'pool' ? groupByPool(filtered, pools) : null;

        const totalCount = all.reduce((s, e) => s + e.total, 0);
        els.summary.textContent = (account ? account + '　' : '') + `${all.length} 種角色・共 ${totalCount} 隻`
            + (pool || els.search.value.trim() ? `　符合 ${filtered.length} 種` : '');

        const rows = groups ? groups.flatMap(({ name, entries }) => [
            el('h3', 'catalog-pool-heading', `${name}（${entries.length} 種）`),
            ...entries.map(renderEntry)
        ]) : sortCatalog(filtered, mode).map(renderEntry);
        els.list.replaceChildren(...rows);

        els.empty.hidden = filtered.length > 0;
        els.empty.replaceChildren();
        if (filtered.length) return;
        const action = (text, run) => els.empty.appendChild(smallButton(text, 'btn-link', run));
        if (!records.length) {
            if (source === 'pending') els.empty.textContent = '正在讀取抽卡紀錄…';
            else if (source === 'cloud-error') {
                els.empty.textContent = '雲端紀錄讀取失敗，這台裝置也沒有紀錄。';
                action('重新整理', () => location.reload());
            } else {
                els.empty.textContent = source === 'cloud' ? '雲端還沒有抽卡紀錄。' : '這台裝置還沒有抽卡紀錄。';
                const link = el('a', '', '前往抽卡統計');
                link.href = '/monster-strike-toolbox/gacha/';
                els.empty.appendChild(link);
            }
        } else if (all.length === 0) {
            els.empty.textContent = '這個帳號或活動類型下沒有抽到角色。';
        } else {
            els.empty.textContent = '找不到符合條件的角色。';
            action('清除搜尋與篩選', () => {
                els.search.value = '';
                resetFilters();
                els.search.focus();
            });
        }
    }

    function renderEntry(entry) {
        const details = el('details', 'catalog-item');
        const summary = el('summary', 'catalog-summary');

        const main = el('div', 'catalog-main');
        const rc = entry.rosterChar;
        const identity = el('span', 'catalog-identity');
        if (rc && rc.no) identity.appendChild(el('span', 'dex-no', `No.${rc.no}`));
        const shown = rc && nameMode !== 'base' ? Roster.displayName(rc, nameMode) : null;
        const shownName = shown && shown.name !== rc.name ? shown : null;
        identity.appendChild(el('span', `catalog-name ${elementClass(entry.name)}`, shownName ? shownName.name : entry.name));
        if (shownName) {
            if (shownName.translated) identity.appendChild(el('span', 'tr-badge', '譯'));
            identity.appendChild(el('span', 'base-name', `本名：${entry.name}`));
        }
        main.appendChild(identity);
        if (els.sort.value === 'debut') {
            const date = entry.debut;
            main.appendChild(el('span', 'pool-badge catalog-debut', !date ? '時間不明' : date.length === 4 ? `${date} 年` : date));
        }
        if (entry.pool) {
            const limited = entry.pool.kind === 'limited';
            const label = limited ? (entry.pool.period ? '期間限定' : '限定') : '合作';
            const where = entry.pool.pools.length ? `・${entry.pool.pools.join('、')}` : (limited ? '（卡池未知）' : '');
            const badge = el('span', `pool-badge pool-${entry.pool.kind}`, label + where);
            badge.title = !entry.pool.pools.length ? '管理員在角色名冊指定的類別，還沒有卡池資料'
                : limited ? (entry.pool.period ? '特定活動或節日才開的限定轉蛋' : '台版官網限定角色名單上的卡池') : '抽到這隻角色的合作活動';
            main.appendChild(badge);
        }
        const similar = similarMap.get(entry.name);
        if (similar && similar.length > 0) {
            const badge = el('span', 'similar-badge', `疑似相同：${similar.join('、')}`);
            badge.title = isAdmin
                ? '名稱只差一個字。展開後可以確認是打錯字（合併）還是不同角色。'
                : '名稱只差一個字，可能是打錯字。';
            main.appendChild(badge);
        }
        if (entry.oldNames.length > 0) {
            const badge = el('span', 'fixed-badge', `已修正：${entry.oldNames.join('、')}`);
            badge.title = '抽卡紀錄裡寫成這些名稱，管理員已修正成目前的名稱。紀錄的主人下次打開抽卡統計時，紀錄會改成新名稱。';
            main.appendChild(badge);
        }
        summary.appendChild(main);

        const meta = el('div', 'catalog-meta');
        meta.appendChild(el('span', 'catalog-count', `×${entry.total}`));
        const date = el('time', 'catalog-date');
        if (entry.lastDate) {
            date.dateTime = entry.lastDate;
            date.setAttribute('aria-label', entry.lastDate);
            const short = entry.lastDate.startsWith(currentYear + '-')
                ? entry.lastDate.slice(5).replace('-', '/') + ' 抽到' : entry.lastDate.replaceAll('-', '/');
            date.append(el('span', 'd-none d-md-inline', entry.lastDate), el('span', 'd-md-none', short));
        } else date.textContent = '—';
        meta.appendChild(date);
        summary.appendChild(meta);
        details.appendChild(summary);

        // 展開時才建立明細
        details.addEventListener('toggle', () => {
            if (!details.open || details.dataset.built) return;
            details.dataset.built = '1';
            details.appendChild(renderDetail(entry));
        });
        if (openName && entry.name === openName) details.open = true;
        return details;
    }

    function smallButton(text, className, onClick) {
        const btn = el('button', `btn btn-sm ${className}`, text);
        btn.type = 'button';
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            onClick();
        });
        return btn;
    }

    const confirmRenameText = (from, to) => `把「${from}」改成「${to}」？\n\n`
        + `所有人的抽卡紀錄裡的「${from}」，都會在他們下次打開抽卡統計時改成「${to}」（果實分配的匯入對應會跟著改）。\n`
        + '之後可以取消修正，但已經改好的紀錄不會改回來。';

    // 管理員：修正名稱、取消修正、確認疑似相同
    function renderAdminPanel(entry) {
        const panel = el('div', 'admin-panel');
        panel.appendChild(el('div', 'admin-panel-title', '管理員：名稱修正（所有人的抽卡紀錄都會在下次打開抽卡統計時改成新名稱）'));

        // 修正這個名稱
        const form = el('form', 'fix-form');
        const input = el('input', 'form-control form-control-sm');
        input.type = 'text';
        input.value = entry.name;
        input.setAttribute('aria-label', `「${entry.name}」的正確名稱`);
        form.appendChild(input);
        const submit = el('button', 'btn btn-sm btn-accent', '改成這個名稱');
        submit.type = 'submit';
        form.appendChild(submit);
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const to = input.value.trim();
            if (!to || to === entry.name) return;
            if (!confirm(confirmRenameText(entry.name, to))) return;
            saveNameFix({ type: 'rename', from: entry.name, to }, to);
        });
        panel.appendChild(form);

        // 已修正成這個名稱的原名稱
        entry.oldNames.forEach((old) => {
            const row = el('div', 'fix-row');
            row.appendChild(el('span', '', `紀錄裡的「${old}」已修正成「${fixedName(old)}」`));
            row.appendChild(smallButton('取消修正', 'btn-outline-secondary', () => {
                if (confirm(`取消「${old}」的修正？\n已經改成新名稱的抽卡紀錄不會改回來，只是之後不會再把「${old}」改掉。`)) saveNameFix({ type: 'unrename', from: old }, entry.name);
            }));
            panel.appendChild(row);
        });

        // 疑似相同：確認是打錯 (合併) 還是不同角色
        (similarMap.get(entry.name) || []).forEach((other) => {
            const row = el('div', 'fix-row');
            row.appendChild(el('span', '', `和「${other}」疑似相同：`));
            row.appendChild(smallButton(`「${other}」打錯了，改成「${entry.name}」`, 'btn-outline-primary', () => {
                if (confirm(confirmRenameText(other, entry.name))) saveNameFix({ type: 'rename', from: other, to: entry.name }, entry.name);
            }));
            row.appendChild(smallButton(`「${entry.name}」打錯了，改成「${other}」`, 'btn-outline-primary', () => {
                if (confirm(confirmRenameText(entry.name, other))) saveNameFix({ type: 'rename', from: entry.name, to: other }, other);
            }));
            row.appendChild(smallButton('是不同角色', 'btn-outline-secondary', () => {
                saveNameFix({ type: 'distinct', a: entry.name, b: other }, entry.name);
            }));
            panel.appendChild(row);
        });

        // 已標成不同角色的名稱 (可以取消)
        const distinctOthers = [];
        nameFixes.distinct.forEach((key) => {
            const [a, b] = key.split('\u0000');
            if (a === entry.name) distinctOthers.push(b);
            else if (b === entry.name) distinctOthers.push(a);
        });
        distinctOthers.forEach((other) => {
            const row = el('div', 'fix-row');
            row.appendChild(el('span', '', `已確認和「${other}」是不同角色`));
            row.appendChild(smallButton('取消', 'btn-outline-secondary', () => {
                saveNameFix({ type: 'undistinct', a: entry.name, b: other }, entry.name);
            }));
            panel.appendChild(row);
        });
        return panel;
    }

    // 行事曆會切到那個活動的月份並打開它；活動清單裡沒有時切到紀錄的日期
    function calendarLink(e) {
        const params = new URLSearchParams({ event: e.event });
        if (e.date) params.set('date', e.date);
        return './?' + params.toString();
    }

    function renderDetail(entry) {
        const wrap = el('div', 'catalog-detail');
        if (isAdmin) wrap.appendChild(renderAdminPanel(entry));
        const forms = entry.rosterChar ? Roster.displayForms(entry.rosterChar) : [];
        if (forms.length > 0) {
            const box = el('div', 'form-list');
            box.appendChild(el('div', 'form-list-title', '形態'));
            const ul = el('ul', 'form-rows');
            forms.forEach((f) => {
                const li = el('li', 'form-row');
                li.appendChild(el('span', 'form-stage', f.form || '—'));
                li.appendChild(el('span', 'form-name', f.name || '—'));
                if (f.translated) li.appendChild(el('span', 'tr-badge', '譯'));
                if (f.no) li.appendChild(el('span', 'dex-no', `No.${f.no}`));
                ul.appendChild(li);
            });
            box.appendChild(ul);
            wrap.appendChild(box);
        }
        entry.accounts.forEach((acc) => {
            const block = el('div', 'account-block');
            const head = el('div', 'account-head');
            head.appendChild(el('span', 'account-name', acc.account));
            head.appendChild(el('span', 'account-count', `×${acc.count}`));
            block.appendChild(head);

            const ul = el('ul', 'event-list');
            acc.entries.forEach((e) => {
                const li = el('li', 'event-row');
                li.dataset.tag = e.tag;
                li.appendChild(el('span', 'event-date', e.date || '—'));
                if (e.event) {
                    const link = el('a', 'event-name', e.event);
                    link.href = calendarLink(e);
                    link.title = '在行事曆查看這個活動';
                    li.appendChild(link);
                } else {
                    li.appendChild(el('span', 'event-name', '(未填活動)'));
                }
                if (e.rawName && e.rawName !== entry.name) li.appendChild(el('span', 'event-rawname', `紀錄寫「${e.rawName}」`));
                if (TAG_LABELS[e.tag]) li.appendChild(el('span', `event-tag tag-${e.tag}`, TAG_LABELS[e.tag]));
                li.appendChild(el('span', 'event-count', `×${e.count}`));
                ul.appendChild(li);
            });
            block.appendChild(ul);
            wrap.appendChild(block);
        });
        return wrap;
    }

    // =====================================================
    // 5-1. 編輯模式 (管理員)：整份角色名冊，有狀況的排前面
    // =====================================================
    function setEditMode(on) {
        editMode = on;
        document.body.classList.toggle('edit-mode', on);
        els.editBtn.setAttribute('aria-pressed', String(on));
        els.editBtn.textContent = on ? '離開編輯模式' : '編輯模式';
        els.editBtn.classList.toggle('btn-primary', on);
        els.editBtn.classList.toggle('btn-outline-primary', !on);
        openName = '';
        render();
    }

    // 名冊以外的角色：屬性表 (elements.json) 有的，或管理員剛標成常駐、還沒寫回的
    function isOutsideRoster(name) {
        const key = poolKey(name);
        if (Object.keys(elementTable).some((n) => poolKey(n) === key)) return true;
        return Roster.readEdits(roster && roster.edits).regulars.some((n) => poolKey(n) === key);
    }

    function updateFixNames() {
        const names = [...(roster ? roster.data.characters.map((c) => c.name) : []),
            ...Object.keys(elementTable), ...Roster.readEdits(roster && roster.edits).regulars];
        const seen = new Set();
        const options = [];
        names.forEach((name) => {
            const key = poolKey(name);
            if (!key || seen.has(key)) return;
            seen.add(key);
            const option = el('option');
            option.value = name;
            options.push(option);
        });
        els.fixNames.replaceChildren(...options);
    }

    function setRoster(next) {
        roster = next;
        rosterSimilar = null;
        updateSimilar();
        els.rosterNames.replaceChildren(...next.data.characters.map((c) => {
            const o = el('option');
            o.value = c.name;
            return o;
        }));
        updateFixNames();
    }

    async function loadPagePools(rawData) {
        if (S.loadPoolsData) {
            try { committedPools = rawData || await S.loadPoolsData(); }
            catch (e) { console.warn('[DATA] 讀不到 pools.json', e); }
        }
        return S.loadPools({ rawData: S.loadPoolsData ? committedPools : undefined, rawVariant: true });
    }

    // 存一個修改；成功後卡池的名稱和屬性顏色也跟著更新
    async function saveRosterOp(op, keepOpen, errorBox, openedBase) {
        try {
            let poolBase;
            if (op.type === 'pool' || op.type === 'unpool') {
                if (!committedPools || !S.loadPoolsData || !Roster.poolVersions) {
                    throw new Error('讀不到卡池版本，請重新整理頁面再試一次');
                }
                // 開著表單時爬蟲可能已寫回原本暫存的「加」。以最新的名單判斷要取消還是拿掉。
                poolBase = await S.loadPoolsData();
                if (op.type === 'pool' && !Object.hasOwn(op, 'variant')) {
                    if (Roster.poolVersions(poolBase.pools || [], op.pool, op.month).length) {
                        throw new Error('卡池版本已更新，請重新整理頁面再試一次');
                    }
                    // 還沒有版本：記成一般版 (不是 create)，寫回後那個月又多出特別版時，仍認得加到哪一版
                    op = { ...op, variant: '' };
                }
            }
            setRoster(await S.saveRosterOp(op, openedBase, poolBase));
            openName = keepOpen || '';
            pools = await loadPagePools(poolBase);
            limitedOf = buildLimitedLookup(pools);
            renderPoolOptions();
            elementClass = await S.loadElementClasses();
            render();
            return true;
        } catch (e) {
            console.error('[ROSTER] 名冊存檔失敗', e);
            const denied = e && e.code === 'permission-denied';
            const text = denied ? '沒有寫入權限（需要用管理員帳號登入）。' : `存不了：${(e && e.message) || e}`;
            if (errorBox) errorBox.textContent = text;
            else alert(text);
            return false;
        }
    }

    function renderRoster() {
        if (!roster) {
            els.summary.textContent = '';
            els.list.replaceChildren();
            els.empty.hidden = false;
            els.empty.textContent = '讀不到角色名冊，請重新整理頁面再試一次。';
            return;
        }
        const data = roster.data;
        const filter = els.issueFilter.value;
        if (filter === 'outside') {
            const unfixed = ({ character }) => fixedName(character.name) === character.name;
            const all = Roster.outsideRows(data, roster.edits, elementTable).filter(unfixed);
            const search = els.search.value;
            const shown = poolKey(search) ? Roster.outsideRows(data, roster.edits, elementTable, search).filter(unfixed) : all;
            els.summary.textContent = `名冊以外的角色 ${all.length} 隻`
                + (shown !== all ? `（符合條件 ${shown.length} 隻）` : '');
            showRosterRows(shown);
            return;
        }
        if (!rosterSimilar) rosterSimilar = findSimilarNames(data.characters.map((c) => c.name));
        const inPoolKeys = new Set(pools.flatMap((p) => p.chars).map(poolKey));
        const poolConflicts = committedPools && Roster.poolEditConflicts
            ? Roster.poolEditConflicts(committedPools, roster.edits, data) : [];
        const rows = Roster.rosterIssues(data, {
            inPool: (n) => inPoolKeys.has(poolKey(n)),
            similarOf: rosterSimilar,
            conflicts: [...(roster.conflicts || []), ...poolConflicts],
            recordNames: buildCatalog(records, { rename: fixedName, index: currentRosterIndex() })
                .map((e) => e.name).filter((n) => !isOutsideRoster(n))
        });
        // 「不在任何卡池」多半是刻意補的角色，不算要確認的狀況；用自己的篩選看，排在真正要確認的後面
        const isIssue = (r) => r.issues.some((i) => i.type !== 'pending' && i.type !== 'nopool');
        rows.sort((a, b) => isIssue(b) - isIssue(a));
        const byFilter = !filter ? rows
            : filter === 'issues' ? rows.filter(isIssue)
            : filter === 'nodex' ? rows.filter((r) => !r.character.missing && !Roster.hasDexNumbers(r.character))
            : rows.filter((r) => r.issues.some((i) => i.type === filter));
        const q = poolKey(els.search.value);
        // 編輯模式的搜尋：名稱 (含別名、形態名稱) 照舊；另外納入譯名與圖鑑編號
        const matches = (r) => Roster.namesOf(r.character).some((n) => poolKey(n).includes(q))
            || filterByQuery([{ name: r.character.name, ...searchInfo(r.character) }], els.search.value).length > 0;
        const shown = !q ? byFilter : byFilter.filter(matches);

        els.summary.textContent = `名冊 ${data.characters.length} 隻角色・有狀況 ${rows.filter(isIssue).length} 隻`
            + (shown.length !== rows.length ? `（符合條件 ${shown.length} 隻）` : '');
        showRosterRows(shown);
    }

    function showRosterRows(shown) {
        els.list.replaceChildren(...shown.map(renderRosterRow));
        els.empty.hidden = shown.length > 0;
        els.empty.textContent = shown.length > 0 ? '' : '沒有符合的角色。';
    }

    function renderRosterRow(row) {
        const c = row.character;
        const details = el('details', 'catalog-item');
        const summary = el('summary', 'catalog-summary');
        const main = el('div', 'catalog-main');
        main.appendChild(el('span', `catalog-name ${elementClass(c.name)}`, c.name));
        if (c.id) main.appendChild(el('span', 'roster-id', c.id));
        const limited = limitedOf(c.name);
        if (limited) main.appendChild(el('span', 'pool-badge pool-limited', `${isPeriodPool(limited) || c.kind === 'period' ? '期間限定' : '限定'}：${limited}`));
        else if (c.kind) main.appendChild(el('span', `pool-badge pool-${c.kind === 'collab' ? 'collab' : 'limited'}`, Roster.KINDS[c.kind]));
        row.issues.forEach((i) => main.appendChild(el('span', `issue-badge issue-${i.type}`, i.text)));
        summary.appendChild(main);
        details.appendChild(summary);
        details.addEventListener('toggle', () => {
            if (!details.open || details.dataset.built) return;
            details.dataset.built = '1';
            details.appendChild(renderRosterForm(row));
        });
        if (openName && c.name === openName) details.open = true;
        return details;
    }

    function labeled(text, control, hint) {
        const wrap = el('div');
        const label = el('label', '', text);
        if (hint) label.appendChild(el('span', 'hint', ` ${hint}`));
        if (control.matches('input, select, textarea')) control.setAttribute('aria-label', text);
        wrap.append(label, control);
        return wrap;
    }

    function selectOf(options, value, className = 'form-select form-select-sm') {
        const select = el('select', className);
        options.forEach(([v, text]) => {
            const o = el('option', '', text);
            o.value = v;
            select.appendChild(o);
        });
        select.value = value || '';
        return select;
    }

    // 類別沒有指定時，由卡池判斷的結果 (名冊以外的角色一定要選類別)
    function autoKindText(c) {
        if (c.outside) return '不確定';
        const limited = limitedOf(c.name);
        if (limited) return isPeriodPool(limited) ? '自動：期間限定' : '自動：限定';
        const key = poolKey(c.name);
        return pools.some((p) => p.kind === 'collab' && p.chars.some((n) => poolKey(n) === key)) ? '自動：合作' : '不確定';
    }

    // 第一次推出空白時，由卡池推算的結果 (不看名冊裡手動填的年月)
    function autoDebutText(c) {
        const characters = (roster?.data?.characters || []).map(({ debut, ...rest }) => rest);
        const { date } = buildDebutLookup(pools, { ...roster?.data, characters })(c.name);
        return date ? `自動：${date}（可填 2024-05 或 2024）` : '推不出來，可填 2024-05 或 2024';
    }

    function renderRosterForm(row) {
        const c = row.character;
        const openedBase = roster.base;
        const form = el('form', 'roster-form');
        const error = el('div', 'roster-error');
        error.setAttribute('role', 'alert');

        const name = el('input', 'form-control form-control-sm');
        name.type = 'text';
        name.value = c.name;
        const dex = el('input', 'form-control form-control-sm');
        dex.type = 'number';
        dex.min = '1';
        dex.placeholder = '圖鑑編號';
        dex.value = c.no || '';
        const element = selectOf([['', '（沒有）'], ...['火', '水', '木', '光', '闇'].map((e) => [e, e])], c.element);
        const kind = selectOf([['', autoKindText(c)], ...Object.entries(Roster.KINDS)], c.kind);
        const debut = el('input', 'form-control form-control-sm');
        debut.type = 'text';
        debut.value = c.debut || '';
        debut.placeholder = autoDebutText(c);
        const fields = el('div', 'roster-fields');
        fields.append(labeled('名稱', name), labeled('圖鑑編號', dex, '轉蛋抽到的這個形態'), labeled('屬性', element), labeled('類別', kind, '期間限定一律套用；其他只在不屬於任何卡池時才用'));
        fields.appendChild(labeled('第一次推出', debut));
        form.appendChild(fields);

        const aliases = el('textarea', 'form-control form-control-sm');
        aliases.rows = Math.max(2, (c.aliases || []).length);
        aliases.value = (c.aliases || []).join('\n');
        form.appendChild(labeled('別名', aliases, '同一隻角色的其他寫法，一行一個'));

        // 形態：名稱、形態種類、圖鑑編號
        const formsWrap = el('div');
        const addFormRow = (f = {}) => {
            const r = el('div', 'roster-form-row');
            const fname = el('input', 'form-control form-control-sm');
            fname.setAttribute('aria-label', '形態名稱');
            fname.type = 'text';
            fname.placeholder = '形態的名稱';
            fname.value = f.name || '';
            const ftype = selectOf([['', '（形態）'], ...Roster.FORMS.map((x) => [x, x]),
                ...(f.form && !Roster.FORMS.includes(f.form) ? [[f.form, f.form]] : [])], f.form);
            ftype.setAttribute('aria-label', '形態種類');
            const no = el('input', 'form-control form-control-sm');
            no.setAttribute('aria-label', '形態圖鑑編號');
            no.type = 'number';
            no.min = '1';
            no.placeholder = '圖鑑編號';
            no.value = f.no || '';
            const ftr = el('input', 'form-control form-control-sm form-tr');
            ftr.setAttribute('aria-label', '形態譯名');
            ftr.type = 'text';
            ftr.placeholder = '譯名（只顯示與搜尋）';
            ftr.value = f.tr || '';
            const remove = smallButton('移除', 'btn-outline-secondary', () => r.remove());
            r.append(fname, ftype, no, remove, ftr);
            r.read = () => ({ name: fname.value, form: ftype.value, no: no.value, tr: ftr.value });
            formsWrap.appendChild(r);
        };
        (c.forms || []).forEach(addFormRow);
        const formsBox = labeled('其他形態', formsWrap, '進化後的名稱和遊戲裡的圖鑑編號');
        formsBox.appendChild(smallButton('＋ 加一個形態', 'btn-outline-secondary', () => addFormRow()));
        form.appendChild(formsBox);

        const read = () => ({
            name: name.value, no: dex.value, element: element.value, kind: kind.value, debut: debut.value,
            aliases: aliases.value.split('\n'),
            poolAliases: c.poolAliases,
            forms: [...formsWrap.children].map((r) => r.read())
        });
        // 記住實際顯示的欄位，交易重試或快取更新時仍以開表單時的內容判斷有沒有改動。
        const shown = read();
        const actions = el('div', 'roster-actions');
        const saveText = c.missing ? '加進名冊' : row.issues.some((i) => i.type === 'new') ? '確認是新角色並儲存' : '儲存';
        const save = el('button', 'btn btn-sm btn-accent', saveText);
        save.type = 'submit';
        actions.appendChild(save);
        const pendingAdds = new Map(row.issues.filter((i) => i.addName).map((i) => [poolKey(i.addName), i.addName]));
        for (const name of pendingAdds.values()) {
            actions.appendChild(smallButton('取消待新增的資料', 'btn-outline-secondary', () => {
                if (!confirm(`取消「${name}」待新增的資料？`)) return;
                saveRosterOp({ type: 'cancelAdd', name }, c.name, error);
            }));
        }
        // 名冊只放 ★6 的限定、期間限定，★5、★6 的合作：常駐、本家 ★5、★4、合作禮包等標成常駐，寫進屬性表，不再提示
        if (c.missing && !c.outside) actions.appendChild(smallButton('是常駐等其他角色（不放名冊）', 'btn-outline-secondary',
            () => saveRosterOp({ type: 'regular', name: c.name }, '', error)));
        // 回傳有沒有存成功
        const submit = async () => {
            error.textContent = '';
            const character = read();
            if (c.outside && !character.kind) {
                error.textContent = '請選類別（名冊只放限定、期間限定、合作）';
                kind.focus();
                return false;
            }
            const clash = Roster.nameClash(roster.data, c.id, character);
            if (clash) {
                error.replaceChildren(renderClash(c, clash, error, openedBase));
                name.focus();
                return false;
            }
            const op = c.id ? { type: 'save', id: c.id, character, shown } : { type: 'add', character, original: c.name };
            const renamed = c.id && poolKey(character.name) !== poolKey(c.name);
            const ok = await saveRosterOp(op, character.name.trim(), error, openedBase);
            if (ok && renamed) alert(`已存檔。舊名稱「${c.name}」自動留成別名，卡池和名冊還認得它。

抽卡紀錄裡寫「${c.name}」的不會跟著改；要改成新名稱，請到上方「管理員：名稱修正」加一筆。`);
            return ok;
        };
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            submit();
        });
        // 加到卡池、從卡池拿掉會立刻存檔並重畫表單：其他欄位有改過就先一起存，不要被重畫洗掉
        const savePoolOp = async (op) => {
            const changed = JSON.stringify(read()) !== JSON.stringify(shown);
            const label = read().name.trim();
            if (changed && !(await submit())) return;
            await saveRosterOp(op, changed ? label : c.name, changed ? null : error);
        };
        // 只差一個字：確認是不同角色
        row.issues.filter((i) => i.type === 'similar').forEach((i) => (i.others || []).forEach((otherId) => {
            const other = roster.data.characters.find((x) => x.id === otherId);
            if (!other || !c.id) return;
            actions.appendChild(smallButton(`和「${other.name}」是不同角色`, 'btn-outline-secondary',
                () => saveRosterOp({ type: 'distinct', a: c.id, b: otherId }, c.name, error)));
        }));
        form.appendChild(actions);
        if (c.id) form.appendChild(renderPoolEditor(c, error, savePoolOp));

        // 這隻其實是另一隻角色：併成對方的別名或形態，或修正抽卡紀錄的名稱。
        const target = el('input', 'form-control form-control-sm');
        target.setAttribute('aria-label', '合併目標角色');
        target.type = 'text';
        target.placeholder = '輸入那隻角色的名稱';
        target.setAttribute('list', c.missing ? 'fix-names' : 'roster-names');
        const choices = [['alias', '是它的別名（另一種寫法）'], ['form', '是它進化後的形態']];
        if (c.missing) choices.push(['fix', '打錯或簡寫（抽卡紀錄改成正確名稱）']);
        const as = selectOf(choices, 'alias');
        as.setAttribute('aria-label', '合併方式');
        const mergeRow = el('div', 'roster-merge');
        const action = smallButton('合併過去', 'btn-outline-danger', () => {
            error.textContent = '';
            if (as.value === 'fix') {
                // 瀏覽器還留著舊版 catalog.js 時 (剛更新的幾分鐘) 沒有這個函式
                if (!findNameFixTarget) { error.textContent = '網頁剛更新，請重新整理（Ctrl+F5）再試一次'; return; }
                const to = findNameFixTarget(target.value, roster.data, elementTable, Roster.readEdits(roster.edits).regulars);
                const fromKey = poolKey(c.name);
                if (poolKey(target.value) === fromKey || (to && poolKey(to) === fromKey)) {
                    error.textContent = '和原本的名稱一樣';
                    target.focus();
                    return;
                }
                if (!to) { error.textContent = '名冊和屬性表都沒有這個名稱，請先確認寫法'; target.focus(); return; }
                if (confirm(confirmRenameText(c.name, to))) saveNameFix({ type: 'rename', from: c.name, to }, to);
                return;
            }
            const into = Roster.findCharacter(roster.data, target.value);
            if (!into || !into.id) { error.textContent = '名冊裡找不到這個名稱（還沒編號的新角色不能當合併的對象）'; target.focus(); return; }
            if (!confirm(`把「${c.name}」併成「${into.name}」的${as.value === 'form' ? '形態' : '別名'}？\n\n合併後「${c.name}」不再是獨立的角色，卡池裡用到它的地方都會換成「${into.name}」。合併不能直接復原。`)) return;
            saveRosterOp({ type: 'merge', from: c.id || undefined, fromName: c.name, into: into.id, as: as.value }, into.name, error, openedBase);
        });
        mergeRow.append(target, as, action);
        const mergeBox = labeled('這隻其實是另一隻角色', mergeRow, '合併後不能直接復原');
        const hint = mergeBox.querySelector('.hint');
        as.addEventListener('change', () => {
            const fix = as.value === 'fix';
            action.textContent = fix ? '改成正確名稱' : '合併過去';
            hint.textContent = fix ? ' 所有人的紀錄會改，可取消修正但已改好的紀錄不會改回來' : ' 合併後不能直接復原';
            error.textContent = '';
        });
        form.appendChild(mergeBox);
        form.appendChild(error);
        return form;
    }

    // 儲存時撞名：名稱已經是別隻角色的名稱 → 說是哪一隻，是同一隻的話直接在這裡合併
    function renderClash(c, clash, error, openedBase) {
        const other = clash.other;
        const box = el('div', 'roster-clash');
        const label = (x) => x.id ? `${x.id}「${x.name}」` : `「${x.name}」`;
        box.appendChild(el('div', '', `存不了：「${clash.name}」已經是 ${label(other)}的名稱。`));
        box.appendChild(el('div', 'roster-clash-hint', '是同一隻角色的話，在這裡直接合併（表單裡其他還沒儲存的修改不會存）；不是的話請換一個名稱。'));
        const as = selectOf([['alias', '當別名（另一種寫法）'], ['form', '當形態（進化後）']], 'form');
        as.setAttribute('aria-label', '合併方式');
        const row = el('div', 'roster-clash-actions');
        const merge = (from, into) => {
            const what = as.value === 'form' ? '形態' : '別名';
            if (!confirm(`把${label(from)}併成${label(into)}的${what}？

合併後${label(from)}不再是獨立的角色，卡池裡用到它的地方都會換成「${into.name}」。合併不能直接復原。`)) return;
            saveRosterOp({ type: 'merge', from: from.id || undefined, fromName: from.name, into: into.id, as: as.value }, into.name, error, openedBase);
        };
        row.append(as, smallButton(`這隻併進 ${other.id}`, 'btn-outline-danger', () => merge(c, other)));
        if (c.id) row.appendChild(smallButton(`${other.id} 併進這隻`, 'btn-outline-danger', () => merge(other, c)));
        box.appendChild(row);
        return box;
    }

    // ['2024-08', '2024-09', '2025-01'] → 「2024-08～2024-09、2025-01」
    function monthRanges(months) {
        const index = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5));
        const ranges = [];
        months.forEach((m) => {
            const last = ranges[ranges.length - 1];
            if (last && index(m) === index(last[1]) + 1) last[1] = m;
            else ranges.push([m, m]);
        });
        return ranges.map(([a, b]) => (a === b ? a : `${a}～${b}`)).join('、');
    }

    // 出自卡池：列出這隻角色在哪些卡池，管理員可以手動補 (多半是爬蟲讀不到的 2023-09 以前的卡池)。按了就存，表單其他改過的欄位也一起存
    function renderPoolEditor(c, error, savePoolOp) {
        const keys = new Set(Roster.namesOf(c).map(poolKey));
        const wrap = el('div', 'roster-pools');
        const mine = pools.filter((p) => p.chars.some((n) => keys.has(poolKey(n))));
        // pools.json 每換一次名單就多一個版本；對這隻角色來說是同一個卡池，所以合成一行 (特別版另外一行)。
        // 官網的限定角色名單 (沒有月份) 和合作卡池不能在這裡拿掉
        const groups = new Map();
        mine.forEach((p) => {
            const variant = p.rawVariant ?? p.variant ?? '';
            const key = JSON.stringify([p.kind, p.pool, variant]);
            if (!groups.has(key)) groups.set(key, { kind: p.kind, pool: p.pool, variant, versions: [] });
            groups.get(key).versions.push(p);
        });
        const list = el('ul', 'roster-pool-list');
        if (!mine.length) list.appendChild(el('li', 'hint', '還沒有卡池資料'));
        groups.forEach((g) => {
            const li = el('li');
            const dated = g.kind === 'limited' ? g.versions.filter((p) => p.months.length) : [];
            const when = g.kind === 'collab' ? '合作'
                : dated.length ? monthRanges([...new Set(dated.flatMap((p) => p.months))].sort()) : '官網的限定角色名單';
            li.appendChild(el('span', '', `${g.pool}（${when}${g.variant ? `・${g.variant}` : ''}）`));
            const removeFrom = (p) => {
                const detail = `${monthRanges(p.months)}${g.variant ? `・${g.variant}` : ''}`;
                if (!confirm(`把「${c.name}」從「${g.pool}」（${detail}）拿掉？`)) return;
                error.textContent = '';
                savePoolOp({ type: 'unpool', id: c.id, pool: g.pool, month: p.months[0], variant: g.variant });
            };
            if (dated.length) {
                // 有好幾段名單不同的時期：按了才選要拿掉哪一段
                const period = dated.length > 1 ? selectOf([['', '要拿掉哪段時期？'], ...dated.map((p, n) => [String(n), monthRanges(p.months)])]) : null;
                if (period) {
                    period.hidden = true;
                    period.setAttribute('aria-label', `要從「${g.pool}」拿掉的時期`);
                }
                li.appendChild(smallButton('拿掉', 'btn-outline-secondary', () => {
                    if (!period) removeFrom(dated[0]);
                    else if (period.hidden) period.hidden = false;
                    else if (dated[period.value]) removeFrom(dated[period.value]);
                }));
                if (period) li.appendChild(period);
            }
            list.appendChild(li);
        });
        const pool = el('input', 'form-control form-control-sm');
        pool.setAttribute('aria-label', '卡池名稱');
        pool.type = 'text';
        pool.placeholder = '卡池名稱，例如：祝宴！怪物彈珠新娘 4';
        pool.setAttribute('list', 'pool-names');
        const month = el('input', 'form-control form-control-sm');
        month.setAttribute('aria-label', '卡池年月');
        month.type = 'month';
        month.title = '哪一年哪個月的轉蛋';
        const source = el('input', 'form-control form-control-sm');
        source.setAttribute('aria-label', '公告網址');
        source.type = 'url';
        source.placeholder = '公告網址（選填）';
        const version = selectOf([]);
        version.setAttribute('aria-label', '卡池版本');
        let choices = [];
        let editingMonth;
        const updateVersions = () => {
            const key = JSON.stringify([poolKey(pool.value), month.value]);
            if (key === editingMonth) return;
            editingMonth = key;
            const versions = committedPools && Roster.poolVersions
                ? Roster.poolVersions(committedPools.pools || [], pool.value, month.value) : [];
            choices = versions.map((p) => ({ variant: Roster.poolVariant(p) }));
            const hasRegular = choices.some((p) => p.variant === '');
            if (choices.length && !hasRegular) choices.push({ variant: '', create: true });
            const options = [['', '請選卡池版本'], ...choices.map((p, i) => [
                String(i), p.variant || (p.create ? '另外新增一般版' : '一般版')
            ])];
            version.replaceChildren(...selectOf(options).children);
            version.value = versions.length === 1 ? '0' : '';
            if (choices.length > 1) wrap.appendChild(version);
            else version.remove();
        };
        pool.addEventListener('input', updateVersions);
        month.addEventListener('input', updateVersions);
        const row = el('div', 'roster-pool-add');
        row.append(pool, month, source, smallButton('加到卡池', 'btn-outline-primary', () => {
            error.textContent = '';
            updateVersions();
            if (choices.length > 1 && !version.value) {
                error.textContent = '這個月有多個版本，請選一個';
                version.focus();
                return;
            }
            savePoolOp({ type: 'pool', id: c.id, pool: pool.value, month: month.value, source: source.value,
                ...(choices[version.value] || {}) });
        }));
        wrap.append(list, row);
        updateVersions();
        return labeled('出自卡池', wrap, '按「加到卡池」就存，上面改過的欄位也一起存。同一個月已經有這個卡池時，會加進它的名單');
    }

    function bindFilters() {
        mobile.addEventListener('change', renderFilters);
        filterToggle.addEventListener('click', () => {
            expanded = !expanded;
            renderFilters();
        });
        $('catalog-collapse').addEventListener('click', () => {
            expanded = false;
            renderFilters();
            filterToggle.focus();
        });
        $('catalog-filter-reset').addEventListener('click', resetFilters);
        els.editBtn.addEventListener('click', () => setEditMode(!editMode));
        els.issueFilter.addEventListener('change', render);
        let timer = null;
        els.search.addEventListener('input', () => {
            clearTimeout(timer);
            timer = setTimeout(render, SEARCH_DEBOUNCE_MS);
        });
        els.account.addEventListener('change', render);
        els.sort.addEventListener('change', render);
        els.nameMode.addEventListener('change', () => {
            nameMode = els.nameMode.value;
            S.storage.set(NAME_MODE_KEY, nameMode);
            render();
        });
        els.pool.addEventListener('change', render);
        els.tagFilters.forEach((c) => c.addEventListener('change', render));

        // 抽卡統計在其他分頁改了本機紀錄時，自動更新
        window.addEventListener('storage', (e) => {
            if (e.key === S.GACHA_LOCAL_KEY && source === 'local') setRecords(S.readSignedOutRecords(), 'local');
        });
    }


    // =====================================================
    // 6. 啟動
    // =====================================================
    bindFilters();
    nameMode = window.CharacterPools.readNameMode(S.storage.get);
    els.nameMode.value = nameMode;
    // 從行事曆的卡池點角色過來：?q=角色名稱
    const query = new URLSearchParams(location.search).get('q');
    if (query) els.search.value = query;
    // 登入狀態確認前，先顯示這台電腦的紀錄 (登入時這份就是抽卡統計留下的雲端副本)
    setRecords(S.readLocalRecords(), 'pending');
    S.loadToolboxMenu();
    initAuth();
    S.loadEvents().then(({ events }) => {
        aliasMap = buildAliasMap(events);
        render();
    });
    loadPagePools().then((list) => {
        pools = list;
        limitedOf = buildLimitedLookup(pools);
        renderPoolOptions();
        render();
    });
    S.loadElementClasses().then((fn) => {
        elementClass = fn;
        render();
    });
    // 瀏覽器還留著舊版 common.js 時 (剛更新的幾分鐘) 沒有這個函式：當成屬性表是空的
    (S.loadElementTable ? S.loadElementTable() : Promise.resolve({})).then((t) => {
        elementTable = t;
        updateFixNames();
        render();
    });
    S.loadRoster().then((r) => {
        setRoster(r);
        render();
    }).catch((e) => console.warn('[DATA] 讀不到角色名冊', e));
    S.loadNameFixes().then((fixes) => {
        nameFixes = fixes;
        updateSimilar();
        render();
    });
});
