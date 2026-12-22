// =====================================================
// 角色頁的資料計算 (純函式，不碰 DOM 與 Firebase)；行事曆的「這期卡池」也用 charactersInNotes
// 瀏覽器：window.Catalog；Node (測試)：require('./js/catalog.js')
//
// 這裡只「讀」抽卡統計的紀錄。
// 解析規則必須和果實分配一致 (monster-strike-toolbox/fruit-assign/script.js 的
// parseGachaCharacters、CHARACTER_TAG_RE、baseNameOf)，三邊解析方式不同會對不起來。
// =====================================================
(function (root) {
    'use strict';

    const { poolKey, baseCharacterName, characterKey, lookupCharacter, isSpecialLimitedPool, poolSourceDate, eventMonth } = (typeof module !== 'undefined' && module.exports) ? require('../pools.js') : root.CharacterPools;
    const Roster = (typeof module !== 'undefined' && module.exports) ? require('../roster.js') : root.Roster;

    // 修正名稱時用名冊的正式名稱，其次用屬性表或剛標成常駐的寫法。
    function findNameFixTarget(name, roster, elementTable, regulars) {
        const key = poolKey(name);
        if (!key) return '';
        const character = Roster.findCharacter(roster, name);
        if (character) return character.name;
        return [...Object.keys(elementTable || {}), ...(regulars || [])].find((n) => poolKey(n) === key) || '';
    }

    // 寶珠紀錄的「獲得角色」是寶珠數量，不是角色
    const SKIP_TAGS = ['orb'];

    // 果實分配加在角色名稱最後的註記「(同族)」「（戰型）」「(擊種)」「(雙削)」
    const CHARACTER_TAG_RE = /\s*[(（](?:同族|戰型|擊種|雙削)[)）]$/;
    const stripTag = (name) => String(name).replace(CHARACTER_TAG_RE, '');
    // 「虹夏-2(同族)」→「虹夏」(拿掉註記與果實分配的同名編號)
    const baseNameOf = (name) => stripTag(name).replace(/-\d+$/, '').trim();

    // 「虹夏*3、麒麟兒*2」→ [{ name: '虹夏', count: 3 }, { name: '麒麟兒', count: 2 }]
    //   照抄果實分配的 parseGachaCharacters，改動時兩邊要一起改
    const GACHA_NOT_CHARACTER = /^(?:[\d?？]+\s*抽|\d+\s*[顆連石]?|[NnＮｎ]連|[?？]+[.…‥。]*|保底|石|無|沒有|没有|-|－)$/;   // 和抽卡統計 notes.js 的 NOT_CHARACTER 一致
    function parseGachaCharacters(notes) {
        const counts = new Map();
        let last = '';
        // 開頭的「30抽」不是角色 (和抽卡統計 notes.js 的規則一致)，「30抽亞森」只留亞森
        String(notes || '').replace(/^(?:\d+|[?？]+)\s*抽(?:[^:：\s]*[:：]|[中到得出]{0,2}\s+|(?=[^\s,，、;；+]))/, '').split(/[,，、\s+]+/).forEach((part) => {
            const p = part.trim();
            if (!p) return;
            if (GACHA_NOT_CHARACTER.test(p)) {
                last = '';
                return;
            }

            const bare = p.match(/^[*xX×](\d+)$/);   // 單獨的「*2」：上一隻角色 ×2
            if (bare) {
                if (last) counts.set(last, counts.get(last) + parseInt(bare[1], 10) - 1);
                return;
            }

            // x 只認一個：「赫拉X*2」是「赫拉X」×2，名字結尾的 X 不能當成乘號
            const m = p.match(/^(.+?)(?:(?:[*×]+|[xX])(\d+)[隻體]?|(\d+)[隻體])?$/);
            if (!m) return;
            let name = m[1].trim();
            let count = parseInt(m[2] || m[3] || '1', 10);
            const lead = !m[2] && !m[3] && name.match(/^(\d+)(\D{2,}.*)$/);
            if (lead) {
                count = parseInt(lead[1], 10);
                name = lead[2].trim();
            }
            if (GACHA_NOT_CHARACTER.test(name)) {   // 「保底*2」
                last = '';
                return;
            }
            if (!name || count <= 0) return;
            counts.set(name, (counts.get(name) || 0) + count);
            last = name;
        });
        return [...counts].map(([name, count]) => ({ name, count }));
    }

    // 活動名稱整理：和抽卡統計的 normalizeName 相同
    function normalizeName(name) {
        return String(name === undefined || name === null ? '' : name)
            .replace(/[ \t]{2,}/g, ' ')
            .trim();
    }

    // 活動清單 → 舊名稱對應新名稱 (和抽卡統計的 buildAliasMap 相同)
    function buildAliasMap(events) {
        const list = Array.isArray(events) ? events.filter((e) => e && typeof e.event === 'string') : [];
        const names = new Set(list.map((e) => normalizeName(e.event)));
        const map = new Map();
        list.forEach((e) => {
            (Array.isArray(e.aliases) ? e.aliases : []).forEach((alias) => {
                const a = normalizeName(alias);
                if (a && !names.has(a)) map.set(a, normalizeName(e.event));
            });
        });
        return map;
    }

    const isValidRecord = (r) => r && typeof r === 'object' && typeof r.notes === 'string';

    // 所有帳號名稱 (有角色的紀錄才算)，依名稱排序
    function listAccounts(records) {
        const set = new Set();
        (records || []).forEach((r) => {
            if (!isValidRecord(r) || SKIP_TAGS.includes(r.tag)) return;
            const account = normalizeName(r.account);
            if (account) set.add(account);
        });
        return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    }

    // 抽卡紀錄 → 圖鑑
    //   options.aliasMap：活動舊名稱 → 新名稱
    //   options.account：只看某個帳號 (省略 = 全部帳號合計)
    //   options.tags：只算這些活動類型 (省略或空陣列 = 全部)
    //   options.rename：角色名稱 → 修正後的名稱 (管理員的名稱修正，只影響顯示)
    //   options.index：角色名冊索引，同一個角色的各種名稱合併成一張卡
    // 回傳 [{ name, total, lastDate, oldNames: [被修正成這個名稱的原名稱], accounts: [{ account, count, entries: [{ date, event, tag, count, rawName }] }] }]
    function buildCatalog(records, options = {}) {
        const aliasMap = options.aliasMap || new Map();
        const rename = typeof options.rename === 'function' ? options.rename : (n) => n;
        const onlyAccount = options.account ? normalizeName(options.account) : '';
        const tags = Array.isArray(options.tags) && options.tags.length > 0 ? options.tags : null;
        const byCharacter = new Map();

        (records || []).forEach((r) => {
            if (!isValidRecord(r) || SKIP_TAGS.includes(r.tag)) return;
            const account = normalizeName(r.account) || '(未命名帳號)';
            if (onlyAccount && account !== onlyAccount) return;
            if (tags && !tags.includes(r.tag)) return;

            const rawEvent = normalizeName(r.event);
            const event = aliasMap.get(rawEvent) || rawEvent;
            const date = typeof r.date === 'string' ? r.date : '';

            parseGachaCharacters(r.notes).forEach(({ name: raw, count }) => {
                const rawName = baseNameOf(raw);
                if (!rawName) return;
                const fixed = rename(rawName) || rawName;
                const key = characterKey?.(options.index, rawName, fixed) ?? fixed;
                let entry = byCharacter.get(key);
                if (!entry) {
                    const name = key !== fixed ? lookupCharacter(options.index, rawName).name : fixed;
                    entry = { name, total: 0, lastDate: '', oldNames: new Set(), accounts: new Map() };
                    byCharacter.set(key, entry);
                }
                if (rawName !== fixed) entry.oldNames.add(rawName);
                entry.total += count;
                if (date > entry.lastDate) entry.lastDate = date;

                let acc = entry.accounts.get(account);
                if (!acc) {
                    acc = { account, count: 0, entries: [] };
                    entry.accounts.set(account, acc);
                }
                acc.count += count;
                acc.entries.push({ date, event, tag: r.tag || '', count, rawName });
            });
        });

        return [...byCharacter.values()].map((e) => ({
            name: e.name,
            total: e.total,
            lastDate: e.lastDate,
            oldNames: [...e.oldNames].sort((a, b) => a.localeCompare(b, 'zh-Hant')),
            accounts: [...e.accounts.values()]
                .map((a) => ({ ...a, entries: a.entries.sort((x, y) => y.date.localeCompare(x.date)) }))
                .sort((a, b) => b.count - a.count || a.account.localeCompare(b.account, 'zh-Hant'))
        }));
    }

    const byName = (a, b) => a.name.localeCompare(b.name, 'zh-Hant');
    // 只有年份時排在同年 12 月前面，未知時間排最後。
    const debutOrder = (date = '') => /^\d{4}$/.test(date) ? date + '-13' : date || '';

    function sortCatalog(list, mode = 'recent', pools = []) {
        if (mode === 'pool') return groupByPool(list, pools).flatMap((group) => group.entries);
        const compare = {
            name: byName,
            debut: (a, b) => debutOrder(b.debut).localeCompare(debutOrder(a.debut)) || byName(a, b),
            count: (a, b) => b.total - a.total || byName(a, b),
            recent: (a, b) => b.lastDate.localeCompare(a.lastDate) || byName(a, b)
        }[mode] || ((a, b) => b.lastDate.localeCompare(a.lastDate) || byName(a, b));
        return [...list].sort(compare);
    }

    // 將角色依當前卡池分組，同組依角色名稱排序。
    function groupByPool(list, pools = []) {
        const permanent = new Map();
        const limitedDates = new Map();
        const collabDates = new Map();
        const collabs = new Map();
        const keepLatest = (dates, name, date) => {
            if (!dates.has(name) || date > dates.get(name)) dates.set(name, date);
        };
        pools.forEach((p) => {
            if (p.kind === 'limited') {
                if (!p.months.length && !isSpecialLimitedPool(p.pool) && !permanent.has(p.pool)) permanent.set(p.pool, permanent.size);
                keepLatest(limitedDates, p.pool, p.months[p.months.length - 1] || '');
                return;
            }
            // 複刻：同一活動底下的「・複刻 N」，或獨立轉蛋的「（年-月 複刻）」(2026-12 起)
            const name = p.pool.replace(/・複刻\s+\d+$/, '').replace(/\s*（\d{4}-\d{2}\s*複刻）$/, '');
            const date = poolSourceDate(p.source);
            keepLatest(collabDates, name, date);
            p.chars.forEach((character) => {
                const key = poolKey(baseCharacterName(character));
                const rerun = name !== p.pool;
                const known = collabs.get(key);
                // 有原彈資料時用原彈的組名，只有複刻資料時用該期作品名稱。
                if (!known || (known.rerun && !rerun) || (known.rerun === rerun && date > known.date)) {
                    collabs.set(key, { name, date, rerun });
                }
            });
        });

        const groups = new Map();
        const add = (entry, name, rank, date = '', order = 0) => {
            const key = rank + '\u0000' + name;
            if (!groups.has(key)) groups.set(key, { name, rank, date, order, entries: [] });
            const group = groups.get(key);
            if (date > group.date) group.date = date;
            group.entries.push(entry);
        };
        list.forEach((entry) => {
            const pool = entry.pool;
            const name = pool?.pools[0];
            if (pool?.kind === 'limited' && name) {
                if (permanent.has(name)) add(entry, name, 0, '', permanent.get(name));
                else add(entry, name, 1, limitedDates.get(name));
                return;
            }
            const collab = collabs.get(poolKey(baseCharacterName(entry.characterName || entry.name)));
            if (collab) add(entry, collab.name, 2, collabDates.get(collab.name));
            else if (pool?.kind === 'collab' && name) {
                const dates = (entry.accounts || []).flatMap((a) => a.entries.filter((e) => e.event === name).map((e) => e.date));
                const date = eventMonth(name);
                if (date) dates.push(date);
                add(entry, name, 2, dates.sort().pop());
            } else if (pool?.kind === 'limited') add(entry, pool.period ? '期間限定' : '限定', 3, '', pool.period ? 1 : 0);
            else if (pool?.kind === 'collab') add(entry, '合作', 3, '', 2);
            else add(entry, '常駐與其他', 4);
        });
        return [...groups.values()]
            .sort((a, b) => a.rank - b.rank || a.order - b.order || b.date.localeCompare(a.date) || byName(a, b))
            .map(({ name, entries }) => ({ name, entries: entries.sort(byName) }));
    }

    // 名稱搜尋 (不分大小寫、忽略空白)
    //   項目可帶 searchTexts (額外搜尋字串：形態名稱、譯名、別名) 和 dexNos (圖鑑編號)，只用來搜尋顯示用
    //   純數字查詢 (可帶 No. 前綴) 對圖鑑編號比對開頭；沒帶前綴的數字也照舊比對名稱
    function filterByQuery(list, query) {
        const q = String(query || '').replace(/\s+/g, '').toLowerCase();
        if (!q) return list;
        const dex = /^(no\.?)?(\d+)$/.exec(q);
        const byDex = (e) => !!dex && (Array.isArray(e.dexNos) ? e.dexNos : []).some((n) => n && String(n).startsWith(dex[2]));
        const byText = (e) => [e.name, ...(Array.isArray(e.searchTexts) ? e.searchTexts : [])]
            .some((t) => typeof t === 'string' && t.replace(/\s+/g, '').toLowerCase().includes(q));
        return list.filter((e) => (dex && dex[1] ? byDex(e) : byDex(e) || byText(e)));
    }

    // 「疑似相同」：字數相同、只差一個中文字，例如「羌廆」和「羌瘣」。
    // 「杏子α / 杏子β」這種差在符號或英數字的是不同角色，不算。
    const CJK_RE = /[㐀-鿿豈-﫿]/;
    function differsByOneCjk(a, b) {
        const x = [...a];
        const y = [...b];
        if (x.length !== y.length || x.length < 2) return false;
        let diff = -1;
        for (let i = 0; i < x.length; i++) {
            if (x[i] === y[i]) continue;
            if (diff !== -1) return false;
            diff = i;
        }
        return diff !== -1 && CJK_RE.test(x[diff]) && CJK_RE.test(y[diff]);
    }

    // 名稱 → 疑似相同的其他名稱 (Map<string, string[]>)
    function findSimilarNames(names) {
        const unique = [...new Set(names)];
        const result = new Map();
        // 依字數分組，只比對同字數的名稱
        const groups = new Map();
        unique.forEach((n) => {
            const len = [...n].length;
            if (!groups.has(len)) groups.set(len, []);
            groups.get(len).push(n);
        });
        groups.forEach((group) => {
            for (let i = 0; i < group.length; i++) {
                for (let j = i + 1; j < group.length; j++) {
                    if (!differsByOneCjk(group[i], group[j])) continue;
                    if (!result.has(group[i])) result.set(group[i], []);
                    if (!result.has(group[j])) result.set(group[j], []);
                    result.get(group[i]).push(group[j]);
                    result.get(group[j]).push(group[i]);
                }
            }
        });
        return result;
    }

    // 卡池標記
    //   limitedOf：角色名稱 → 限定卡池 (pools.js 的 buildLimitedLookup)，沒有時不標限定
    //   { kind: 'limited', pools: ['激獸神祭'] }：官網名單上的限定角色
    //   { kind: 'collab', pools: [活動名稱...] }：在合作活動抽到的角色 (活動名稱來自抽卡紀錄)
    //   null：常駐角色，不標
    //   options.isPeriodPool(卡池名稱)：是不是期間限定的卡池 → 加上 period: true (期間限定也是限定)
    //   options.kindOf(角色名稱)：名冊裡管理員指定的類別。period (期間限定) 在卡池裡也套用 (祭典裡的特別造型)；
    //     其他類別只在沒有卡池資料時才用：
    //     limited / period → { kind: 'limited', pools: [], period }（卡池未知）；collab → { kind: 'collab', pools: [] }
    function poolOf(entry, limitedOf, options = {}) {
        const limited = limitedOf ? limitedOf(entry.name) : '';
        const kind = options.kindOf ? options.kindOf(entry.name) : '';
        if (limited) return { kind: 'limited', pools: [limited], ...((options.isPeriodPool && options.isPeriodPool(limited)) || kind === 'period' ? { period: true } : {}) };
        const events = [];
        (entry.accounts || []).forEach((a) => a.entries.forEach((e) => {
            if (e.tag === 'collab' && e.event && !events.includes(e.event)) events.push(e.event);
        }));
        if (events.length > 0) return { kind: 'collab', pools: events };
        if (kind === 'limited' || kind === 'period') return { kind: 'limited', pools: [], ...(kind === 'period' ? { period: true } : {}) };
        if (kind === 'collab') return { kind: 'collab', pools: [] };
        return null;
    }

    // 好幾筆紀錄的「獲得角色」→ 角色比對鍵 → 數量 (預設用去掉註記與同名編號、套用名稱修正後的名稱)
    //   行事曆的活動詳細用這個標出卡池裡抽到了哪些角色
    function charactersInNotes(notesList, rename, keyOf = (name, fixed) => fixed) {
        const fix = typeof rename === 'function' ? rename : (n) => n;
        const counts = new Map();
        (notesList || []).forEach((notes) => parseGachaCharacters(notes).forEach(({ name: raw, count }) => {
            const base = baseNameOf(raw);
            if (!base) return;
            const key = keyOf(base, fix(base) || base);
            counts.set(key, (counts.get(key) || 0) + count);
        }));
        return counts;
    }

    const api = {
        SKIP_TAGS, stripTag, baseNameOf, parseGachaCharacters, normalizeName, buildAliasMap,
        listAccounts, buildCatalog, sortCatalog, groupByPool, filterByQuery, differsByOneCjk, findSimilarNames,
        poolOf, charactersInNotes, findNameFixTarget
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.Catalog = api;
})(this);
