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
        buildAliasMap, buildCatalog, listAccounts, sortCatalog, groupByPool, filterByQuery, findSimilarNames, findDuplicates,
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
        views: { todo: $('roster-view-todo'), dupes: $('roster-view-dupes'), all: $('roster-view-all') },
        undo: $('roster-undo'),
        tools: $('roster-tools'),
        bar: $('roster-bar'),
        message: $('roster-message'),
        messageActions: $('roster-message-actions'),
        selection: $('roster-selection'),
        merge: $('merge-dialog'),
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
    let rosterView = 'todo';  // 編輯模式的分頁：todo 待處理 | dupes 疑似重複 | all 全部
    const picked = new Map(); // 編輯模式勾選的角色：編號 (沒有編號的用名稱) → 角色。換搜尋字、換分頁都留著
    let duplicates = null;    // 疑似重複的結果 (名冊、紀錄、名稱修正變動時重算)
    let merge = null;         // 合併視窗目前的選擇
    let message = null;       // 編輯模式底部操作列的訊息
    let undoOpen = false;     // 「最近的合併」有沒有展開
    let undoing = false;
    let confirming = false;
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
    // errorBox：有給時失敗原因寫在裡面，不跳訊息。回傳有沒有存成功
    async function saveNameFix(op, keepOpen, errorBox) {
        if (!isAdmin) return false;
        try {
            nameFixes = readNameFixes(await S.saveNameFix(op));
            openName = keepOpen || '';
            updateSimilar();
            render();
            return true;
        } catch (e) {
            console.error('[FIX] 名稱修正存檔失敗', e);
            const denied = e && e.code === 'permission-denied';
            const text = denied
                ? '沒有寫入權限。請確認 Firestore 規則允許管理員寫入 shared/characters（見 README）。'
                : `存檔失敗：${(e && e.message) || e}`;
            if (errorBox) errorBox.textContent = text;
            else alert(text);
            return false;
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
        // 畫面上可能是別人的紀錄 (換帳號，或開頁先顯示的)：讀到之前只顯示確定是自己的
        setRecords(S.readRecordsOnDevice(user.uid), 'pending');
        try {
            const list = await S.readCloudRecords(user.uid);
            if (token !== loadToken) return;
            S.setStatus('online', '已同步雲端');
            setRecords(list, 'cloud');
        } catch (e) {
            if (token !== loadToken) return;
            console.error('[CLOUD] 讀取抽卡紀錄失敗', e);
            S.setStatus('error', '讀不到雲端・改讀本機');
            setRecords(S.readRecordsOnDevice(user.uid), 'cloud-error');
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
            ? `雲端抽卡紀錄讀取失敗，${records.length ? '目前顯示這台裝置的紀錄。' : ''}請重新整理後再試。` : '';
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
    // 5-1. 編輯模式 (管理員)：整份角色名冊
    //   上方分頁：待處理 | 疑似重複 | 全部；「只看某種狀況」選了就蓋過分頁
    //   每隻前面可以勾選：勾兩隻合併 (5-2)、一次確認好幾隻新角色 (5-3)
    // =====================================================
    const VIEWS = { todo: '待處理', dupes: '疑似重複', all: '全部' };
    // 清單上的短標籤；完整說明在展開後的表單最上面
    const ISSUE_LABELS = { conflict: '和名冊衝突', new: '爬蟲新增', missing: '名冊沒有', pending: '等編號', nopool: '還沒有卡池資料', noelement: '沒有屬性', similar: '疑似重複', dupform: '形態重複', outside: '名冊以外' };
    const UNDO_LIMIT_TEXT = '爬蟲下次寫回名冊前都能復原（一天三次），寫回後就不行';

    function setEditMode(on) {
        editMode = on;
        if (!on && els.merge.open) els.merge.close();
        document.body.classList.toggle('edit-mode', on);
        els.editBtn.setAttribute('aria-pressed', String(on));
        els.editBtn.textContent = on ? '離開編輯模式' : '編輯模式';
        els.editBtn.classList.toggle('btn-primary', on);
        els.editBtn.classList.toggle('btn-outline-primary', !on);
        openName = '';
        picked.clear();
        showMessage('');
        render();
    }

    function setView(view) {
        rosterView = view;
        els.issueFilter.value = '';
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
        duplicates = null;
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
        const list = await S.loadPools({ rawData: S.loadPoolsData ? committedPools : undefined, rawVariant: true });
        return list.filter(p => p.kind !== 'lineup');
    }

    // 存一個修改；成功後卡池的名稱和屬性顏色也跟著更新。回傳有沒有存成功
    async function saveRosterOp(op, keepOpen, errorBox, openedBase) {
        let saved = false;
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
            const next = await S.saveRosterOp(op, openedBase, poolBase);
            saved = true;
            setRoster(next);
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
            const text = denied ? '沒有寫入權限（需要用管理員帳號登入）。'
                : saved ? '已經存檔，但畫面沒有更新，請重新整理頁面。' : `存不了：${(e && e.message) || e}`;
            if (errorBox) errorBox.textContent = text;
            else alert(text);
            return saved;
        }
    }

    const rowKey = (c) => c.id || `:${poolKey(c.name)}`;
    const charLabel = (c) => (c.id ? `${c.id}「${c.name}」` : `「${c.name}」`);

    // 整份名冊和狀況 (含疑似重複、形態重複)。回傳 { rows, groups }
    //   groups：疑似重複的分組。兩隻疑似同一隻 { a, b, reason }，或一隻裡面形態重複 { a, dup }
    function rosterRows() {
        const data = roster.data;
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
        const byKey = new Map(rows.map((r) => [rowKey(r.character), r]));
        const missing = rows.filter((r) => r.character.missing).map((r) => r.character);
        const cacheKey = missing.map((c) => c.name).join('|');
        if (!duplicates || duplicates.key !== cacheKey || duplicates.fixes !== nameFixes) {   // 名冊、紀錄、名稱修正有變才重算
            duplicates = { key: cacheKey, fixes: nameFixes, pairs: findDuplicates(data, {
                similarOf: rosterSimilar, missing,
                // 還沒有編號的名稱：看「管理員：名稱修正」標過的不同角色
                isDistinct: (a, b) => (!a.id || !b.id) && isDistinct(nameFixes, a.name, b.name)
            }) };
        }
        const { pairs } = duplicates;
        pairs.forEach(({ a, b, reason }) => [[a, b], [b, a]].forEach(([c, other]) => {
            const row = byKey.get(rowKey(c));
            if (!row || row.issues.some((i) => i.type === 'similar' && (i.others || []).includes(other.id))) return;
            row.issues.push({ type: 'similar', text: `可能和「${other.name}」是同一隻：${reason}`, others: [other.id].filter(Boolean) });
        }));
        const groups = [...pairs];
        rows.forEach((r) => Roster.duplicateForms(r.character).forEach((dup) => {
            r.issues.push({ type: 'dupform', text: dupFormText(dup) });
            if (r.character.id) groups.push({ a: r.character, dup });
        }));
        // 「不在任何卡池」多半是刻意補的角色，不算要確認的狀況；用自己的篩選看，排在真正要確認的後面
        rows.sort((a, b) => isIssue(b) - isIssue(a));
        return { rows, groups, byKey };
    }
    const isIssue = (r) => r.issues.some((i) => i.type !== 'pending' && i.type !== 'nopool');

    const formTextOf = (f) => `${f.name || (f.tr ? `${f.tr}（譯名）` : '（沒有名稱）')}${f.no ? `・No.${f.no}` : ''}`;
    const dupFormText = ({ forms }) => `「${forms[0].form || forms[1].form || '形態'}」記了兩次：${forms.map(formTextOf).join('、')}`;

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
        const search = els.search.value;
        const { rows, groups, byKey } = rosterRows();
        const unfixed = ({ character }) => fixedName(character.name) === character.name;
        const outside = Roster.outsideRows(data, roster.edits, elementTable).filter(unfixed);
        const ofFilter = (type) => (type === 'issues' ? rows.filter(isIssue)
            : type === 'outside' ? outside
            : type === 'nodex' ? rows.filter((r) => !r.character.missing && !Roster.hasDexNumbers(r.character))
            : rows.filter((r) => r.issues.some((i) => i.type === type)));
        renderViews({ todo: ofFilter('issues').length, dupes: groups.length, all: rows.length }, ofFilter);
        renderUndo();
        syncPicked(byKey);

        if (filter === 'outside') {
            const shown = poolKey(search) ? Roster.outsideRows(data, roster.edits, elementTable, search).filter(unfixed) : outside;
            els.summary.textContent = `名冊以外的角色 ${outside.length} 隻`
                + (shown !== outside ? `（符合條件 ${shown.length} 隻）` : '');
            showRosterRows(shown);
            return;
        }
        const q = poolKey(search);
        // 編輯模式的搜尋：名稱 (含別名、形態名稱) 照舊；另外納入譯名與圖鑑編號
        const matches = (c) => !q || Roster.namesOf(c).some((n) => poolKey(n).includes(q))
            || filterByQuery([{ name: c.name, ...searchInfo(c) }], search).length > 0;
        const total = `名冊 ${data.characters.length} 隻角色・有狀況 ${rows.filter(isIssue).length} 隻`;
        if (!filter && rosterView === 'dupes') {
            const shown = groups.filter((g) => matches(g.a) || (g.b && matches(g.b)));
            els.summary.textContent = total + (q ? `（符合條件 ${shown.length} 組）` : '');
            showRosterRows(shown, (g) => renderDupeGroup(g, byKey), groups.length ? '' : '目前沒有疑似重複的角色。發現有重複時，在「全部」勾兩隻就能合併。');
            return;
        }
        const byFilter = filter ? ofFilter(filter) : rosterView === 'todo' ? ofFilter('issues') : rows;
        const shown = byFilter.filter((r) => matches(r.character));
        els.summary.textContent = total + (q || filter ? `（符合條件 ${shown.length} 隻）` : '');
        showRosterRows(shown, renderRosterRow, !q && !filter && rosterView === 'todo' ? '都處理完了，沒有要確認的角色。' : '');
        // 在別的分頁找不到，但整份名冊裡有
        const inAll = shown.length || !q ? 0 : rows.filter((r) => matches(r.character)).length;
        if (inAll) els.empty.appendChild(smallButton(`在「全部」裡有 ${inAll} 隻`, 'btn-link', () => setView('all')));
    }

    function renderViews(counts, ofFilter) {
        const filter = els.issueFilter.value;
        Object.entries(VIEWS).forEach(([view, text]) => {
            const button = els.views[view];
            const on = !filter && rosterView === view;
            button.replaceChildren(el('span', '', text), el('span', 'roster-tab-count', String(counts[view])));
            button.setAttribute('aria-pressed', String(on));
            button.classList.toggle('active', on);
        });
        [...els.issueFilter.options].forEach((o) => {
            if (!o.value) return;
            o.dataset.text = o.dataset.text || o.textContent;
            o.textContent = `${o.dataset.text}（${ofFilter(o.value).length}）`;
        });
    }

    function showRosterRows(shown, renderRow = renderRosterRow, emptyText = '') {
        els.list.replaceChildren(...shown.map(renderRow));
        els.empty.hidden = shown.length > 0;
        els.empty.textContent = shown.length > 0 ? '' : emptyText || '沒有符合的角色。';
        // 一次勾好全部的爬蟲新增
        const fresh = shown.map((r) => r.character).filter((c) => c && c.new);
        els.tools.hidden = fresh.length < 2;
        els.tools.replaceChildren(...(fresh.length < 2 ? [] : [
            smallButton(`勾選全部爬蟲新增（${fresh.length}）`, 'btn-outline-secondary', () => {
                fresh.forEach((c) => picked.set(rowKey(c), c));
                els.list.querySelectorAll('.roster-pick').forEach((box) => { box.checked = picked.has(box.value); });
                renderBar();
            }),
            el('span', 'hint', '確認都不是既有角色的另一種寫法，再按「都是新角色」')
        ]));
    }

    function renderRosterRow(row) {
        const c = row.character;
        const wrap = el('div', 'roster-row');
        const box = el('input', 'form-check-input roster-pick');
        box.type = 'checkbox';
        box.value = rowKey(c);
        box.checked = picked.has(box.value);
        box.setAttribute('aria-label', `勾選「${c.name}」`);
        box.addEventListener('change', () => {
            if (box.checked) picked.set(box.value, c);
            else picked.delete(box.value);
            // 同一隻可能在「疑似重複」的好幾組裡
            els.list.querySelectorAll('.roster-pick').forEach((other) => { if (other.value === box.value) other.checked = box.checked; });
            renderBar();
        });
        // 鍵盤：勾好兩隻按 Enter 直接開啟合併，不用一路 Tab 到畫面底部
        box.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || picked.size !== 2) return;
            e.preventDefault();
            openMerge(...picked.values());
        });
        const check = el('label', 'roster-check');
        check.appendChild(box);
        wrap.appendChild(check);

        const details = el('details', 'catalog-item');
        const summary = el('summary', 'catalog-summary');
        const main = el('div', 'catalog-main');
        main.appendChild(el('span', `catalog-name ${elementClass(c.name)}`, c.name));
        if (c.id) main.appendChild(el('span', 'roster-id', c.id));
        const kind = kindOf(c);
        if (kind) main.appendChild(el('span', `pool-badge pool-${kind.type}`, kind.text));
        row.issues.forEach((i) => {
            const badge = el('span', `issue-badge issue-${i.type}`, ISSUE_LABELS[i.type] || i.text);
            badge.title = i.text;
            main.appendChild(badge);
        });
        summary.appendChild(main);
        details.appendChild(summary);
        details.addEventListener('toggle', () => {
            if (!details.open || details.dataset.built) return;
            details.dataset.built = '1';
            details.appendChild(renderRosterForm(row));
        });
        if (openName && c.name === openName) details.open = true;
        wrap.appendChild(details);

        if (c.new && c.id) {
            wrap.classList.add('has-quick');
            const others = row.issues.filter((i) => i.type === 'similar').flatMap((i) => i.others || []);
            const quick = smallButton('是新角色', 'btn-outline-primary roster-quick', () => confirmNew([c], others.map((id) => [c.id, id])));
            quick.setAttribute('aria-label', `「${c.name}」是新角色`);
            if (others.length) quick.title = '同時記成和疑似重複的那隻是不同角色';
            wrap.appendChild(quick);
        }
        return wrap;
    }

    // 類別標籤 → { type: 顏色, text }；沒有類別也不在卡池回傳 null
    function kindOf(c) {
        const limited = limitedOf(c.name);
        if (limited) return { type: 'limited', text: `${isPeriodPool(limited) || c.kind === 'period' ? '期間限定' : '限定'}：${limited}` };
        return c.kind ? { type: c.kind === 'collab' ? 'collab' : 'limited', text: Roster.KINDS[c.kind] } : null;
    }

    // 「疑似重複」的一組：原因、按鈕，下面是那兩隻 (或那一隻) 的列，照樣可以勾選和展開
    function renderDupeGroup(g, byKey) {
        const box = el('section', 'dupe-group');
        const head = el('div', 'dupe-head');
        const actions = el('div', 'dupe-actions');
        const error = el('div', 'roster-error');
        error.setAttribute('role', 'alert');
        if (g.dup) {
            head.appendChild(el('p', 'dupe-reason', dupFormText(g.dup)));
            actions.append(...dupFormButtons(g.dup, (no) => saveForms(g.a, Roster.collapseForms(g.a, g.dup, no), error)));
        } else {
            head.appendChild(el('p', 'dupe-reason', `可能是同一隻：${g.reason}`));
            actions.appendChild(smallButton('比較並合併', 'btn-accent', () => openMerge(g.a, g.b)));
            actions.appendChild(smallButton('是不同角色', 'btn-outline-secondary', async () => {
                const ok = g.a.id && g.b.id ? await saveRosterOp({ type: 'distinct', a: g.a.id, b: g.b.id }, '', error)
                    : await saveNameFix({ type: 'distinct', a: g.a.name, b: g.b.name }, '', error);
                if (ok) showMessage(`已記下「${g.a.name}」和「${g.b.name}」是不同角色，之後不再列出。`);
            }));
        }
        head.appendChild(actions);
        box.append(head, error);
        [g.a, g.b].filter(Boolean).forEach((c) => {
            const row = byKey.get(rowKey(c));
            if (row) box.appendChild(renderRosterRow(row));
        });
        return box;
    }

    // 合成一筆的按鈕；兩邊圖鑑編號不同時要選留哪一個 (onPick 收到要留的編號)
    function dupFormButtons(dup, onPick) {
        return (dup.numbers || [undefined]).map((no) => {
            const button = smallButton(no ? `合成一筆，留 No.${no}` : '合成一筆', 'btn-accent', () => onPick(no));
            button.title = `留下：${formTextOf({ ...dup.result, ...(no ? { no } : {}) })}`;
            return button;
        });
    }

    async function saveForms(c, character, error) {
        const ok = await saveRosterOp({ type: 'save', id: c.id, character, shown: c }, '', error, roster.base);
        if (ok) showMessage(`「${c.name}」重複的形態已經合成一筆。`);
    }

    // =====================================================
    // 5-2. 合併：並排比較、選留哪一隻、先看合併後的樣子，之後可以復原
    // =====================================================
    // 預設留下的排前面：有編號 → 已確認 (不是爬蟲新增) → 有形態資料 → 編號較舊
    function mergeOrder(a, b) {
        const score = (c) => [!c.id, !!c.new, !(c.forms || []).length, c.id || ''];
        const x = score(a);
        const y = score(b);
        const i = x.findIndex((v, n) => v !== y[n]);
        return i < 0 || x[i] < y[i] ? [a, b] : [b, a];
    }

    const isKnown = (c) => !!c.id || !!c.pending || isOutsideRoster(c.name);
    // 留下 into 時，from 的名稱可以怎麼處理
    function mergeChoices(from, into) {
        const list = [];
        if (into.id) list.push('alias', 'form');
        if (from.missing && isKnown(into)) list.push('fix');
        return list;
    }

    const sameName = (a, b) => poolKey(a) === poolKey(b);
    const formsOf = (c) => (Array.isArray(c.forms) ? c.forms : []).filter(Boolean);
    // 名稱已經記在其中一隻的形態裡：不用再問要當別名還是形態
    const knownForm = (from, into) => [...formsOf(into), ...formsOf(from)].find((f) => sameName(f.name, from.name));
    // 「傾國聖誕姬 妲己」這種有稱號、最後的名字和對方一樣的，多半是形態的名稱
    function guessAs(from, into) {
        const choices = mergeChoices(from, into);
        if (!choices.includes('alias')) return choices[0] || '';
        const words = from.name.trim().split(/\s+/);
        return words.length > 1 && poolKey(into.name).endsWith(poolKey(words.pop())) ? 'form' : 'alias';
    }

    function openMerge(a, b) {
        const [into, from] = mergeOrder(a, b);
        merge = { list: [into, from], into, from, as: guessAs(from, into), form: '', base: roster.base };
        renderMerge();
        els.merge.showModal();
    }

    function keepInMerge(c) {
        merge.into = c;
        merge.from = merge.list.find((x) => x !== c);
        merge.as = guessAs(merge.from, c);
        merge.form = '';
        renderMerge();
    }

    const mergeOp = () => {
        const { from, into, as, form } = merge;
        return { type: 'merge', from: from.id || undefined, fromName: from.name, into: into.id,
            as: knownForm(from, into) ? 'form' : as, ...(as === 'form' && Roster.FORMS.includes(form) ? { form } : {}), at: Date.now() };
    };

    // 照實際存檔的規則先算一次 → { character: 合併後的樣子 } 或 { error }
    function previewMerge() {
        try {
            const { data } = Roster.applyEdits(roster.base, Roster.applyOp(roster.base, roster.edits, mergeOp()));
            return { character: data.characters.find((c) => c.id === merge.into.id) };
        } catch (e) {
            return { error: e.message || String(e) };
        }
    }

    const poolNamesOf = (c) => {
        const keys = new Set(Roster.namesOf(c).map(poolKey));
        return [...new Set(pools.filter((p) => p.chars.some((n) => keys.has(poolKey(n)))).map((p) => p.pool))];
    };

    // 看起來是不同角色的跡象
    function mergeWarnings(a, b) {
        const list = [];
        if (a.element && b.element && a.element !== b.element) list.push(`屬性不同（${a.element}、${b.element}）`);
        if (a.no && b.no && Number(a.no) !== Number(b.no)) list.push(`圖鑑編號不同（No.${a.no}、No.${b.no}）`);
        const period = (c) => c.kind === 'period' || isPeriodPool(limitedOf(c.name) || '');
        if (a.id && b.id && !a.new && !b.new && period(a) !== period(b)) list.push('一隻是期間限定、一隻不是。聖誕、新年等限定版在名冊裡是另一隻角色');
        const last = (n) => poolKey(n.trim().split(/\s+/).pop());
        if (last(a.name) !== last(b.name)) list.push(`名稱不同（「${a.name}」、「${b.name}」）`);
        if (a.id && b.id && (roster.data.distinct || []).some((p) => p.includes(a.id) && p.includes(b.id))) list.push('你標過這兩隻是不同角色');
        return list;
    }

    function formList(forms, isNew) {
        const ul = el('ul', 'merge-forms');
        forms.forEach((f) => {
            const li = el('li', isNew && isNew(f) ? 'is-new' : '');
            li.append(el('span', 'form-stage', f.form || '沒填哪一種'), el('span', 'form-name', formTextOf(f)));
            ul.appendChild(li);
        });
        return ul;
    }

    // 一組單選；key 用來在重畫後把焦點放回同一個選項
    function radio(name, key, checked, onPick, ...content) {
        const wrap = el('label', 'merge-radio');
        const input = el('input', 'form-check-input');
        input.type = 'radio';
        input.name = name;
        input.value = key;
        input.checked = checked;
        input.dataset.focus = `${name}:${key}`;
        input.addEventListener('change', () => onPick(key));
        const text = el('span', 'merge-radio-text');
        text.append(...content);
        wrap.append(input, text);
        return { wrap, input };
    }

    function renderMerge() {
        const { list, from, into, as } = merge;
        const focused = document.activeElement?.dataset?.focus;
        const choices = mergeChoices(from, into);
        const box = el('form', 'merge-box');
        box.noValidate = true;
        const head = el('div', 'merge-head');
        const title = el('h3', 'ms-card-title', '合併成一隻');
        title.id = 'merge-title';
        head.append(title, smallButton('關閉', 'btn-outline-secondary', () => els.merge.close()));
        const body = el('div', 'merge-body');

        const warnings = choices.length ? mergeWarnings(...list) : [];
        if (warnings.length) {
            const warn = el('div', 'merge-warning');
            warn.appendChild(el('strong', '', '可能是不同角色，請再確認'));
            const ul = el('ul');
            warnings.forEach((t) => ul.appendChild(el('li', '', t)));
            warn.appendChild(ul);
            body.appendChild(warn);
        }

        // 並排比較，同時選留哪一隻
        const table = el('div', 'merge-compare');
        table.setAttribute('role', 'radiogroup');
        table.setAttribute('aria-label', '要留哪一隻');
        table.appendChild(el('div', 'merge-label', '要留哪一隻'));
        list.forEach((c, i) => {
            const name = el('span', `catalog-name ${elementClass(c.name)}`, c.name);
            const { wrap, input } = radio('merge-keep', String(i), c === into, () => keepInMerge(c), name,
                el('span', 'roster-id', c.id || (c.pending ? '等編號' : c.outside ? '名冊以外' : '抽卡紀錄裡的名稱')));
            input.disabled = !mergeChoices(list[1 - i], c).length;
            input.autofocus = c === into;   // 打開時焦點在這裡，方向鍵就能換
            if (c.new) wrap.querySelector('.merge-radio-text').appendChild(el('span', 'issue-badge issue-new', '爬蟲新增'));
            wrap.classList.toggle('is-kept', c === into);
            table.appendChild(wrap);
        });
        const compare = (text, values, differs) => {
            if (!values.some((v) => (typeof v === 'string' ? v : v && v.children.length))) return;
            table.appendChild(el('div', 'merge-label', text));
            values.forEach((v) => {
                const cell = el('div', `merge-cell${differs ? ' is-diff' : ''}`);
                if (typeof v === 'string') cell.textContent = v || '—';
                else cell.appendChild(v.children.length ? v : el('span', '', '—'));
                table.appendChild(cell);
            });
        };
        const differ = (key) => !!list[0][key] && !!list[1][key] && String(list[0][key]) !== String(list[1][key]);
        const kindText = (c) => (Roster.KINDS[c.kind] || autoKindText(c)).replace('自動：', '').replace('不確定', '');
        compare('屬性、類別', list.map((c) => [c.element, kindText(c)].filter(Boolean).join('・')), differ('element'));
        compare('卡池', list.map((c) => poolNamesOf(c).join('、')));
        compare('形態', list.map((c) => formList(formsOf(c))));
        compare('別名', list.map((c) => (c.aliases || []).join('、')));
        compare('圖鑑編號', list.map((c) => (c.no ? `No.${c.no}` : '')), differ('no'));
        compare('第一次推出', list.map((c) => c.debut || ''));
        body.appendChild(table);

        // 不留的那隻，名稱要怎麼處理
        const known = choices.includes('form') && knownForm(from, into);
        if (!choices.length) {
            body.appendChild(el('p', 'merge-note', '這兩隻都還沒有編號，不能合併。請先把其中一隻「加進名冊」，等爬蟲編號後再合併。'));
        } else if (known) {
            body.appendChild(el('p', 'merge-note', `「${from.name}」會記成它的${known.form || '形態'}名稱。`));
        } else {
            const set = el('fieldset', 'merge-as');
            set.appendChild(el('legend', '', `「${from.name}」這個名稱是…`));
            const texts = {
                alias: ['同一隻的另一種寫法', '例如翻譯不同、少一個字。以後看到這個寫法也認得'],
                form: ['它進化後的名稱', '例如獸神化、真獸神化的名稱'],
                fix: ['打錯或簡寫', `把抽卡紀錄裡的「${from.name}」改成「${into.name}」`]
            };
            choices.forEach((key) => {
                const { wrap } = radio('merge-as', key, as === key, () => { merge.as = key; renderMerge(); },
                    el('span', 'merge-as-title', texts[key][0]), el('span', 'hint', texts[key][1]));
                set.appendChild(wrap);
                if (key !== 'form' || as !== 'form') return;
                const stage = selectOf([['', '請選是哪一種形態'], ...Roster.FORMS.map((f) => [f, f]), ['unknown', '不確定']], merge.form);
                stage.setAttribute('aria-label', '是哪一種形態');
                stage.dataset.focus = 'merge-form';
                stage.addEventListener('change', () => { merge.form = stage.value; renderMerge(); });
                set.appendChild(stage);
            });
            body.appendChild(set);
        }

        const error = el('div', 'roster-error');
        error.setAttribute('role', 'alert');
        const fixing = as === 'fix' && !known;
        let blocked = !choices.length;
        if (choices.length && !fixing) {
            const { character, error: reason } = previewMerge();
            blocked = !character;
            if (reason) error.textContent = `不能合併：${reason}`;
            if (character) body.appendChild(renderMergeResult(character));
        }
        body.appendChild(el('p', 'merge-note', !choices.length ? '' : fixing
            ? `所有人的抽卡紀錄都會在下次打開抽卡統計時改成「${into.name}」。之後可以取消修正，但已經改好的紀錄不會改回來。`
            : `合併後可以復原：${UNDO_LIMIT_TEXT}。`));

        const actions = el('div', 'merge-actions');
        const submit = el('button', 'btn btn-accent', fixing ? '改成正確名稱' : warnings.length ? '還是要合併' : '合併');
        submit.type = 'submit';
        submit.disabled = blocked;
        actions.append(submit, smallButton('取消', 'btn-outline-secondary', () => els.merge.close()));
        const foot = el('div', 'merge-foot');
        foot.append(error, actions);
        box.append(head, body, foot);
        box.addEventListener('submit', (e) => {
            e.preventDefault();
            submitMerge(error, submit, fixing);
        });
        // 重畫時留在原本捲到的位置和選項上
        const scroll = els.merge.querySelector('.merge-body')?.scrollTop || 0;
        els.merge.replaceChildren(box);
        body.scrollTop = scroll;
        if (focused) [...box.querySelectorAll('input'), ...box.querySelectorAll('select')].find((n) => n.dataset.focus === focused)?.focus();
    }

    function renderMergeResult(c) {
        const { into } = merge;
        const result = el('section', 'merge-result');
        result.appendChild(el('h4', '', '合併後的樣子'));
        const line = el('div', 'merge-result-name');
        line.append(el('span', `catalog-name ${elementClass(c.name)}`, c.name), el('span', 'roster-id', c.id),
            ...(c.element ? [el('span', '', c.element)] : []));
        result.appendChild(line);
        const before = formsOf(into).map((f) => JSON.stringify(f));
        if (formsOf(c).length) result.appendChild(formList(formsOf(c), (f) => !before.includes(JSON.stringify(f))));
        if ((c.aliases || []).length) result.appendChild(el('p', '', `別名：${c.aliases.join('、')}`));
        const moved = poolNamesOf(merge.from);
        if (moved.length) result.appendChild(el('p', '', `「${merge.from.name}」的卡池（${moved.join('、')}）會改算這隻的。`));
        Roster.duplicateForms(c).forEach((dup) => result.appendChild(el('p', 'merge-tip', `${dupFormText(dup)}。合併後可以在「疑似重複」合成一筆。`)));
        return result;
    }

    async function submitMerge(error, button, fixing) {
        const { from, into, as, form, base } = merge;
        error.textContent = '';
        if (as === 'form' && !form && !knownForm(from, into)) {
            error.textContent = '請選是哪一種形態';
            els.merge.querySelector('select').focus();
            return;
        }
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = '存檔中…';
        const ok = fixing ? await saveNameFix({ type: 'rename', from: from.name, to: into.name }, '', error)
            : await saveRosterOp(mergeOp(), '', error, base);
        if (!ok) {
            button.disabled = false;
            button.textContent = '再試一次';
            return;
        }
        unpick([from, into]);
        els.merge.close();
        if (fixing) showMessage(`已把抽卡紀錄的「${from.name}」改成「${into.name}」。要取消：離開編輯模式，展開「${into.name}」按「取消修正」。`);
        else showMessage(`已把「${from.name}」併進「${into.name}」。`, { undo: lastMerge(from, into) });
    }

    // 剛存好的這次合併 (key 認得是哪一次，別台重新合併過就不會復原到別人的)
    const lastMerge = (from, into) => Roster.recentMerges(roster.base, roster.edits)
        .find((m) => !m.blocked && m.into === into.id && (from.id ? m.from === from.id : !m.from && sameName(m.fromName, from.name)));

    // 復原：先重讀名冊，確定爬蟲還沒寫回
    async function undoMerge(m) {
        if (undoing) return;
        undoing = true;
        try {
            const fresh = await S.loadRoster(true);
            const ok = await saveRosterOp({ type: 'unmerge', key: m.key }, '', messageBox, fresh.base);
            if (ok) showMessage(`已復原，「${m.fromName}」又是獨立的一筆。`);
            else {
                setRoster(fresh);
                render();
            }
        } catch (e) {
            console.error('[ROSTER] 復原前重讀名冊失敗', e);
            showMessage('讀不到最新的名冊，還沒有復原。請確認網路後再試一次。', { error: true });
        } finally {
            undoing = false;
        }
    }

    // 還能復原的合併 (重新整理、換裝置也看得到)
    function renderUndo() {
        const list = roster.edits && Roster.recentMerges ? Roster.recentMerges(roster.base, roster.edits) : [];
        els.undo.hidden = !list.length;
        if (!list.length) { els.undo.replaceChildren(); return; }
        const details = el('details');
        details.open = undoOpen;
        details.addEventListener('toggle', () => { undoOpen = details.open; });
        const able = list.filter((m) => !m.blocked).length;
        details.appendChild(el('summary', '', able ? `最近的合併，${able} 筆還能復原` : '最近的合併'));
        const ul = el('ul');
        list.forEach((m) => {
            const li = el('li');
            const when = m.at ? new Date(m.at) : null;
            const time = when ? `${when.getMonth() + 1}/${when.getDate()} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}` : '';
            li.appendChild(el('span', '', `${time}　「${m.fromName}」併進「${m.intoName}」`.trim()));
            if (m.blocked) li.appendChild(el('span', 'hint', m.blocked));
            else {
                const button = smallButton('復原', 'btn-outline-secondary', () => undoMerge(m));
                button.setAttribute('aria-label', `復原「${m.fromName}」併進「${m.intoName}」`);
                li.appendChild(button);
            }
            ul.appendChild(li);
        });
        details.append(ul, el('p', 'hint', `${UNDO_LIMIT_TEXT}。`));
        els.undo.replaceChildren(details);
    }

    // =====================================================
    // 5-3. 底部操作列：存檔結果、勾選的角色
    // =====================================================
    // options.undo：剛做的合併，旁邊放「復原」；options.error：存檔失敗
    function showMessage(text, options = {}) {
        message = text ? { text, ...options } : null;
        renderBar();
    }
    // 當成 errorBox 交給 saveRosterOp：失敗原因顯示在操作列
    const messageBox = { set textContent(text) { showMessage(text, { error: true }); } };

    // 名冊變動後，勾選的換成最新資料；已經不在的 (被合併、改了名稱) 取消勾選
    function syncPicked(byKey) {
        [...picked].forEach(([key, c]) => {
            const row = byKey.get(key);
            if (row) picked.set(key, row.character);
            else if (!c.outside || Roster.findCharacter(roster.data, c.name)) picked.delete(key);
        });
        renderBar();
    }

    function renderBar() {
        const list = [...picked.values()];
        els.bar.hidden = !message && !list.length;
        document.body.classList.toggle('has-roster-bar', !els.bar.hidden);
        els.message.textContent = message ? message.text : '';
        els.message.classList.toggle('is-error', !!(message && message.error));
        els.messageActions.replaceChildren(...(!message ? [] : [
            ...(message.undo ? [smallButton('復原', 'btn-outline-primary', () => undoMerge(message.undo))] : []),
            smallButton('知道了', 'btn-outline-secondary', () => showMessage(''))
        ]));
        els.selection.hidden = !list.length;
        if (!list.length) { els.selection.replaceChildren(); return; }

        const names = el('div', 'roster-picked');
        names.appendChild(el('span', 'roster-picked-count', `已勾 ${list.length} 隻`));
        list.slice(0, 4).forEach((c) => {
            const chip = smallButton(`✕ ${c.name}`, 'btn-outline-secondary roster-chip', () => unpick([c]));
            chip.setAttribute('aria-label', `取消勾選「${c.name}」`);
            names.appendChild(chip);
        });
        if (list.length > 4) names.appendChild(el('span', 'hint', `等 ${list.length} 隻`));

        const actions = el('div', 'roster-bar-actions');
        const fresh = list.filter((c) => c.new && c.id);
        const mergeButton = smallButton('合併這兩隻', 'btn-accent', () => openMerge(list[0], list[1]));
        mergeButton.disabled = list.length !== 2;
        actions.appendChild(mergeButton);
        if (fresh.length === list.length) {
            actions.appendChild(smallButton(list.length > 1 ? '都是新角色' : '是新角色', 'btn-outline-primary', () => confirmNew(fresh)));
        }
        actions.appendChild(smallButton('全部取消', 'btn-outline-secondary', () => unpick(list)));
        const hint = list.length === 1 ? '再勾一隻就能合併，可以換搜尋字或分頁再勾'
            : list.length > 2 ? (fresh.length && fresh.length !== list.length
                ? '合併一次兩隻；勾到的有些不是爬蟲新增，不能一起確認' : '合併一次兩隻') : '';
        els.selection.replaceChildren(names, actions, ...(hint ? [el('span', 'hint', hint)] : []));
    }

    function unpick(list) {
        list.forEach((c) => picked.delete(rowKey(c)));
        els.list.querySelectorAll('.roster-pick').forEach((box) => { box.checked = picked.has(box.value); });
        renderBar();
    }

    // 確認是新角色：一次交易全部存，不會只存一半。distinct：順便記成不同角色的 [[編號, 編號]]
    async function confirmNew(list, distinct = []) {
        if (confirming) return;
        confirming = true;
        showMessage('存檔中…');
        const ok = await saveRosterOp({ type: 'confirm', ids: list.map((c) => c.id), distinct }, '', messageBox, roster.base);
        confirming = false;
        if (!ok) return;
        unpick(list);
        const names = list.slice(0, 3).map((c) => `「${c.name}」`).join('');
        showMessage(`已確認${names}${list.length > 3 ? `等 ${list.length} 隻` : ''}是新角色。`);
    }

    // =====================================================
    // 5-4. 展開的表單：常用的 (名稱、屬性、類別、形態) 先看到，少用的收起來
    // =====================================================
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

    // 收起來的一區：標題旁邊寫目前填了什麼，不用打開也看得到
    function foldSection(title, now, ...content) {
        const box = el('details', 'roster-fold');
        const summary = el('summary');
        summary.append(el('span', 'roster-fold-title', title), el('span', 'hint', now));
        box.append(summary, ...content);
        return box;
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
        form.noValidate = true;   // 收起來的欄位填錯時，瀏覽器內建的檢查只會默默擋住存檔；改在 submit 自己檢查
        const error = el('div', 'roster-error');
        error.setAttribute('role', 'alert');

        const issues = row.issues.filter((i) => i.type !== 'dupform');
        if (issues.length) {
            const ul = el('ul', 'roster-issues');
            issues.forEach((i) => ul.appendChild(el('li', '', i.text)));
            form.appendChild(ul);
        }

        // --- 常用：名稱、屬性、類別 ---
        const name = el('input', 'form-control form-control-sm');
        name.type = 'text';
        name.value = c.name;
        const element = selectOf([['', '（沒有）'], ...['火', '水', '木', '光', '闇'].map((e) => [e, e])], c.element);
        const kind = selectOf([['', autoKindText(c)], ...Object.entries(Roster.KINDS)], c.kind);
        kind.title = '期間限定一律套用；限定、合作只在不屬於任何卡池時才用';
        const fields = el('div', 'roster-fields');
        fields.append(labeled('名稱', name), labeled('屬性', element), labeled('類別', kind));
        form.appendChild(fields);

        // --- 形態：種類、名稱；圖鑑編號與譯名按了才顯示 ---
        const formsWrap = el('div', 'roster-forms');
        const addFormRow = (f = {}) => {
            const r = el('div', 'roster-form-row');
            const fname = el('input', 'form-control form-control-sm');
            fname.setAttribute('aria-label', '形態名稱');
            fname.type = 'text';
            fname.placeholder = f.tr ? `還沒有官方名稱（譯名：${f.tr}）` : '形態的名稱';
            fname.value = f.name || '';
            const ftype = selectOf([['', '（哪種形態）'], ...Roster.FORMS.map((x) => [x, x]),
                ...(f.form && !Roster.FORMS.includes(f.form) ? [[f.form, f.form]] : [])], f.form);
            ftype.setAttribute('aria-label', '形態種類');
            const no = el('input', 'form-control form-control-sm form-more');
            no.setAttribute('aria-label', '形態圖鑑編號');
            no.type = 'number';
            no.min = '1';
            no.placeholder = '圖鑑編號';
            no.value = f.no || '';
            const ftr = el('input', 'form-control form-control-sm form-tr form-more');
            ftr.setAttribute('aria-label', '形態譯名');
            ftr.type = 'text';
            ftr.placeholder = '譯名（只顯示與搜尋）';
            ftr.value = f.tr || '';
            const remove = smallButton('移除', 'btn-outline-secondary', () => r.remove());
            remove.setAttribute('aria-label', `移除形態「${f.name || f.tr || f.form || '空白'}」`);
            r.append(ftype, fname, remove, no, ftr);
            r.read = () => ({ name: fname.value, form: ftype.value, no: no.value, tr: ftr.value });
            formsWrap.appendChild(r);
        };
        (c.forms || []).forEach(addFormRow);
        const formsBox = el('div', 'roster-section');
        formsBox.setAttribute('role', 'group');
        formsBox.setAttribute('aria-label', '形態');
        formsBox.appendChild(el('div', 'roster-section-title', '形態'));
        Roster.duplicateForms(c).forEach((dup) => {
            const alertBox = el('div', 'roster-dup');
            alertBox.append(el('span', '', dupFormText(dup)), ...dupFormButtons(dup, async (no) => {
                // 用表單現在的內容合，其他改到一半的欄位也一起存
                const now = read();
                const same = Roster.duplicateForms(now).find((d) => dupFormText(d) === dupFormText(dup));
                if (!same) { error.textContent = '這兩筆已經改過了，直接按「儲存」就好'; return; }
                if (await submit(Roster.collapseForms(now, same, no))) showMessage(`「${c.name}」重複的形態已經合成一筆。`);
            }));
            formsBox.appendChild(alertBox);
        });
        formsBox.appendChild(formsWrap);
        const formTools = el('div', 'roster-form-tools');
        const more = smallButton('顯示圖鑑編號與譯名', 'btn-link', () => {
            const on = more.getAttribute('aria-pressed') !== 'true';
            formsWrap.classList.toggle('show-more', on);
            more.setAttribute('aria-pressed', String(on));
            more.textContent = on ? '收起圖鑑編號與譯名' : '顯示圖鑑編號與譯名';
        });
        more.setAttribute('aria-pressed', 'false');
        formTools.append(smallButton('＋ 加一個形態', 'btn-outline-secondary', () => addFormRow()), more);
        formsBox.appendChild(formTools);
        form.appendChild(formsBox);

        // --- 少用：別名、圖鑑編號、第一次推出 ---
        const aliases = el('textarea', 'form-control form-control-sm');
        aliases.rows = Math.max(2, (c.aliases || []).length);
        aliases.value = (c.aliases || []).join('\n');
        const dex = el('input', 'form-control form-control-sm');
        dex.type = 'number';
        dex.min = '1';
        dex.placeholder = '圖鑑編號';
        dex.value = c.no || '';
        const debut = el('input', 'form-control form-control-sm');
        debut.type = 'text';
        debut.value = c.debut || '';
        debut.placeholder = autoDebutText(c);
        const moreFields = el('div', 'roster-more');
        moreFields.append(labeled('別名', aliases, '同一隻角色的其他寫法，一行一個'), labeled('圖鑑編號', dex, '轉蛋抽到的這個形態'), labeled('第一次推出', debut));
        const filled = [(c.aliases || []).length ? `別名 ${c.aliases.length} 個` : '', c.no ? `No.${c.no}` : '', c.debut ? `${c.debut} 推出` : ''].filter(Boolean);
        const moreSection = foldSection('別名、圖鑑編號、第一次推出', filled.join('・') || '都沒填', moreFields);
        form.appendChild(moreSection);

        const read = () => ({
            name: name.value, no: dex.value, element: element.value, kind: kind.value, debut: debut.value,
            aliases: aliases.value.split('\n'),
            poolAliases: c.poolAliases,
            forms: [...formsWrap.children].map((r) => r.read())
        });
        // 記住實際顯示的欄位，交易重試或快取更新時仍以開表單時的內容判斷有沒有改動。
        const shown = read();
        // 回傳有沒有存成功。collapsed：不用表單上的內容，改存這份 (合掉重複的形態)
        const submit = async (collapsed) => {
            error.textContent = '';
            const invalid = [...form.querySelectorAll('input')].find((i) => i.type === 'number' && i.validity && !i.validity.valid);
            if (invalid) {
                if (invalid === dex) moreSection.open = true;
                else formsWrap.classList.toggle('show-more', true);
                error.textContent = '圖鑑編號要是正整數';
                invalid.focus();
                return false;
            }
            const character = collapsed || read();
            if (c.outside && !character.kind) {
                error.textContent = '請選類別（名冊只放限定、期間限定、合作）';
                kind.focus();
                return false;
            }
            const clash = Roster.nameClash(roster.data, c.id, character);
            if (clash) {
                error.replaceChildren(renderClash(c, clash));
                name.focus();
                return false;
            }
            const op = c.id ? { type: 'save', id: c.id, character, shown } : { type: 'add', character, original: c.name };
            const renamed = c.id && poolKey(character.name) !== poolKey(c.name);
            const ok = await saveRosterOp(op, character.name.trim(), error, openedBase);
            if (!ok && /第一次推出/.test(error.textContent)) moreSection.open = true;
            if (ok) {
                showMessage(renamed
                    ? `已存檔。舊名稱「${c.name}」自動留成別名，卡池和名冊還認得它。抽卡紀錄裡寫「${c.name}」的不會跟著改；要改的話，離開編輯模式，展開那隻角色用「管理員：名稱修正」。`
                    : `「${character.name.trim()}」已存檔。`);
            }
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
            const ok = await saveRosterOp(op, changed ? label : c.name, changed ? messageBox : error);
            if (ok) showMessage(op.type === 'pool' ? `已把「${label}」加到「${op.pool.trim()}」。` : `已把「${label}」從「${op.pool}」拿掉。`);
        };
        if (c.id) form.appendChild(renderPoolEditor(c, error, savePoolOp));

        // --- 這隻其實是另一隻角色：打名稱找到對方，開啟合併 (和勾兩隻一樣) ---
        const target = el('input', 'form-control form-control-sm');
        target.setAttribute('aria-label', '合併目標角色');
        target.type = 'text';
        target.placeholder = '輸入那隻角色的名稱';
        target.setAttribute('list', c.missing ? 'fix-names' : 'roster-names');
        const findTarget = () => {
            error.textContent = '';
            const other = mergeTargetOf(c, target.value);
            if (typeof other !== 'string') { openMerge(c, other); return; }
            error.textContent = other;
            target.focus();
        };
        target.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();   // 不要變成儲存整張表單
            findTarget();
        });
        const mergeRow = el('div', 'roster-merge');
        mergeRow.append(target, smallButton('合併過去', 'btn-outline-primary', findTarget));
        const mergeSection = foldSection('這隻其實是另一隻角色', c.missing ? '合併，或改正打錯的名稱' : '合併成一隻，也可以在清單勾兩隻', mergeRow);
        mergeSection.open = !!c.missing;
        form.appendChild(mergeSection);

        // --- 儲存 ---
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
        if (c.missing && !c.outside) actions.appendChild(smallButton('是常駐等其他角色（不放名冊）', 'btn-outline-secondary', async () => {
            if (await saveRosterOp({ type: 'regular', name: c.name }, '', error)) showMessage(`已記下「${c.name}」是常駐等其他角色，不放名冊。`);
        }));
        // 疑似重複：確認是不同角色
        row.issues.filter((i) => i.type === 'similar').forEach((i) => (i.others || []).forEach((otherId) => {
            const other = roster.data.characters.find((x) => x.id === otherId);
            if (!other || !c.id) return;
            actions.appendChild(smallButton(`和「${other.name}」是不同角色`, 'btn-outline-secondary',
                () => saveRosterOp({ type: 'distinct', a: c.id, b: otherId }, c.name, error)));
        }));
        form.append(error, actions);
        return form;
    }

    // 打的名稱 → 要合併的對方；找不到時回傳說明文字
    function mergeTargetOf(c, text) {
        const found = Roster.findCharacter(roster.data, text);
        if (found && rowKey(found) !== rowKey(c)) return found;
        if (found || sameName(text, c.name)) return '和原本的名稱一樣';
        // 抽卡紀錄打錯的名稱：正確的那隻可以是名冊以外的常駐角色
        const outside = c.missing && findNameFixTarget(text, roster.data, elementTable, Roster.readEdits(roster.edits).regulars);
        if (outside) return { id: '', name: outside, missing: true, outside: true };
        return c.missing ? '名冊和屬性表都沒有這個名稱，請先確認寫法' : '名冊裡找不到這個名稱';
    }

    // 儲存時撞名：名稱已經是別隻角色的名稱 → 說是哪一隻，是同一隻的話直接在這裡合併
    function renderClash(c, clash) {
        const { other } = clash;
        const box = el('div', 'roster-clash');
        box.appendChild(el('div', '', `存不了：「${clash.name}」已經是 ${charLabel(other)}的名稱。`));
        box.appendChild(el('div', 'roster-clash-hint', '是同一隻角色的話，在這裡直接合併（表單裡其他還沒儲存的修改不會存）；不是的話請換一個名稱。'));
        box.appendChild(smallButton('比較並合併', 'btn-outline-primary', () => openMerge(c, other)));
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
        const names = [...new Set([...groups.values()].map((g) => g.pool))];
        return foldSection('出自卡池', names.length ? `${names[0]}${names.length > 1 ? `等 ${names.length} 個` : ''}` : '還沒有卡池資料',
            wrap, el('p', 'hint', '按「加到卡池」就存，上面改過的欄位也一起存。同一個月已經有這個卡池時，會加進它的名單。'));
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
        Object.entries(els.views).forEach(([view, button]) => button.addEventListener('click', () => setView(view)));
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
