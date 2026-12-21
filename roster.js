// =====================================================
// 角色名冊 (characters.json)：純函式，不連網路、不寫檔、不碰 DOM (測試見 tests/roster.test.js)
// 瀏覽器：window.Roster (要先載入 pools.js)；Node (爬蟲、測試)：require('./roster.js')
//
// characters.json：
//   { "說明": "...", "characters": [
//       { "id": "c0001", "name": "瑪娜", "no": 1234, "element": "光",   // no：選填，轉蛋抽到的這個形態的圖鑑編號
//         "kind": "period",                              // 選填：類別，只在角色不屬於任何卡池時才用 (見 KINDS)
//         "new": true,                                   // 選填：爬蟲新編的編號，管理員還沒確認
//         "aliases": ["別的寫法"],                       // 選填：同一隻角色的其他寫法 (管理員確認過)
//         "poolAliases": { "卡池名稱": ["公告上的寫法"] },  // 選填：只在那個卡池才算這隻角色的寫法
//         "forms": [{ "no": 1234, "name": "慈愛天使 瑪娜", "form": "獸神化", "tr": "..." }] }  // 選填：各形態與遊戲的圖鑑編號，依進化順序排
//     ],
//     "distinct": [["c0001", "c0002"]],                  // 選填：名稱只差一個字、管理員確認是不同角色的兩隻
//     "replaced": { "c0003": "c0001" } }                  // 選填：合併掉的編號 → 併進去的編號 (「我的角色」存的舊編號靠它找到現在那隻)
//   id：內部編號，編了就不改、不重複使用。pools.json 的 chars 寫的是這個編號。
//   name：台版官網的寫法 (轉蛋抽到的那個形態)。名稱、別名、各形態的名稱都能找到這隻角色。
//   forms 每項：no (圖鑑編號)、name (官方名稱)、form (階段)、tr (自己翻譯的形態全名，非台版官方寫法)；都是選填，可以只有階段。
//     tr 只供顯示與搜尋，絕不參與名稱比對 (不進 namesOf、卡池、抽卡紀錄的比對)。
//
// 管理員在角色頁的編輯模式做的修改，先存在 Firestore shared/roster (「修改檔」)：
//   { chars: { 編號: 整筆角色資料 (base 選填，記錄修改的底稿) }, merged: { 被合併的編號: 併進去的編號 },
//     adds: [還沒有編號的新角色], distinct: ["編號|編號"],
//     pools: [{ id, pool, month, source, variant, create }]：把角色加進那個月的限定卡池，
//     unpools: [{ id, pool, month, variant }]：把角色從那個月的限定卡池拿掉 }
//   variant 選填，空字串指一般版；create: true 表示明確要求新增一般版。
//   網頁讀 characters.json 後套上修改檔 (applyEdits)，所以修改立刻生效；
//   爬蟲每天把修改檔寫回 characters.json 和 pools.json (foldEdits)，寫回去的部分下次執行時從修改檔清掉 (pruneEdits)。
//
// 爬蟲 (pool-parse.js) 內部仍然用名稱比對；讀檔時把編號換成名稱、寫檔時換回編號 (見 scraper/apply-pools.js)。
// =====================================================
(function (root) {
    'use strict';

    const { poolKey, displayForms, displayName } = (typeof module !== 'undefined' && module.exports) ? require('./pools.js') : root.CharacterPools;

    const ID_RE = /^c\d{4,}$/;
    const ELEMENT_RE = /^[火水木光闇]$/;
    // 類別：由管理員指定。期間限定在卡池裡也套用 (祭典裡的特別造型標「期間限定：激獸神祭」)；其他只在角色不屬於任何卡池時才用
    // 名冊只放這三種 (★6 限定、期間限定，★5、★6 合作)；常駐等其他角色在 elements.json
    const KINDS = { limited: '限定', period: '期間限定', collab: '合作' };
    const FORMS = ['進化前', '獸神化前', '真獸神化前', '進化', '神化', '獸神化', '獸神化・改', '真獸神化'];
    const NOTE = '角色名冊：只放 ★6 的限定、期間限定，以及 ★5、★6 的合作 (轉蛋) 角色；常駐、本家 ★5、★4、合作禮包等其他角色的屬性在 elements.json。id：內部編號，編了就不改、不重複使用 (lastId：用過的最大編號，移出名冊的角色編號也不再使用)，pools.json 的 chars 寫的是這個編號。name：台版官網的寫法。no：轉蛋抽到的這個形態在遊戲裡的圖鑑編號。element：屬性 (火水木光闇)，網頁用來替名稱上色。kind：類別 (limited 限定 / period 期間限定 / collab 合作)。期間限定在卡池裡也套用 (祭典裡的特別造型)，其他只在角色不屬於任何卡池時才用。new：爬蟲新編的編號，管理員還沒確認。aliases：同一隻角色的其他寫法。poolAliases：只在那個卡池才算這隻角色的寫法 { 卡池名稱: [寫法] }。forms：各形態 [{ no: 遊戲的圖鑑編號, name: 名稱, form: 形態, tr: 自己翻譯的形態全名 (非官方寫法，只供顯示與搜尋，不參與名稱比對) }]，依進化順序排。distinct：名稱只差一個字、確認是不同角色的兩隻。平常在角色頁的編輯模式修改 (爬蟲每天寫回這個檔案)；爬蟲讀到卡池裡名冊沒有的名稱時會編新的編號，已經有的資料不會被爬蟲覆蓋。';

    const listOf = (data) => (data && Array.isArray(data.characters) ? data.characters : []);
    const clean = (s) => (typeof s === 'string' ? s.trim() : '');
    function same(a, b) {
        if (a === b) return true;
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
        if (Array.isArray(a) && a.length !== b.length) return false;
        const keys = Object.keys(a);
        return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
    }
    const fieldsOf = (...objects) => [...new Set(objects.flatMap((o) => Object.keys(o || {})))];
    const withoutBase = ({ base, ...character }) => character;
    // 修改檔只包含可寫成 JSON 的資料；遞迴去掉未填的欄位，Firestore 不接受 undefined。
    const writableEdits = (edits) => JSON.parse(JSON.stringify(edits));
    const pairKey = (a, b) => [a, b].sort().join('|');

    // 這隻角色所有的名稱 (名稱、別名、各形態的名稱)；不含只在某個卡池才算的寫法
    function namesOf(c) {
        return [c.name, ...(Array.isArray(c.aliases) ? c.aliases : []),
            ...(Array.isArray(c.forms) ? c.forms.map((f) => f && f.name) : [])].map(clean).filter(Boolean);
    }

    // displayForms、displayName (顯示用的形態與名稱) 在 pools.js，各工具共用

    // 錯誤訊息裡的角色：編號，名稱和衝突的名稱不同時再附上名稱 (「c0390」、「c0282「無敵的…」」)
    const charLabel = (c, n) => `${c.pending || !c.id ? '新角色' : c.id}${poolKey(c.name) === poolKey(n) ? '' : `「${c.name}」`}`;

    // 名冊 → { byId: Map<編號, 角色>, byKey: Map<比對用名稱, 角色>, problems: [說明] }
    //   problems：重複的編號、格式不對的編號、兩隻角色用到同一個名稱
    //   還沒有編號的新角色 (修改檔的 adds，pending: true) 不檢查編號
    function indexRoster(data, onProblem = () => {}) {
        const byId = new Map();
        const byKey = new Map();
        const problems = [];
        const report = (message, key, ...characters) => {
            problems.push(message);
            onProblem(message, key, characters);
        };
        listOf(data).forEach((c) => {
            if (!c || !clean(c.name) || (!c.pending && !ID_RE.test(c.id))) { report(`格式不對：${JSON.stringify(c)}`, '', c); return; }
            if (!c.pending) {
                if (byId.has(c.id)) { report(`編號重複：${c.id}`, '', byId.get(c.id), c); return; }
                byId.set(c.id, c);
            }
            namesOf(c).forEach((n) => {
                const key = poolKey(n);
                const other = byKey.get(key);
                if (other && other !== c) report(`「${n}」同時是 ${charLabel(other, n)} 和 ${charLabel(c, n)} 的名稱`, key, other, c);
                else byKey.set(key, c);
            });
        });
        return { byId, byKey, problems };
    }

    // 名稱 → 角色 (找不到回傳 null)。pool：卡池名稱，有給時先看只在那個卡池才算的寫法
    function findCharacter(data, name, pool) {
        const key = poolKey(name);
        if (!key) return null;
        if (pool) {
            const scoped = listOf(data).find((c) => Object.entries(c.poolAliases || {})
                .some(([p, list]) => poolKey(p) === poolKey(pool) && list.some((n) => poolKey(n) === key)));
            if (scoped) return scoped;
        }
        return indexRoster(data).byKey.get(key) || null;
    }

    // 編輯中的角色 (id；新角色沒有) 用到的名稱，有沒有已經是別隻有編號的角色的名稱
    //   → { name: 撞到的名稱, other: 那隻角色 }，沒撞名回傳 null
    function nameClash(data, id, character) {
        for (const n of namesOf(character || {})) {
            const other = findCharacter(data, n);
            if (other && other.id && !other.pending && other.id !== id) return { name: n, other };
        }
        return null;
    }

    // 新編號：名冊裡最大的編號和 lastId (移出名冊的角色用過的編號) 再往後一號，編過的編號不再使用
    function nextId(data) {
        const last = data && ID_RE.test(data.lastId || '') ? Number(data.lastId.slice(1)) : 0;
        const max = listOf(data).reduce((m, c) => Math.max(m, ID_RE.test(c.id) ? Number(c.id.slice(1)) : 0), last);
        return 'c' + String(max + 1).padStart(4, '0');
    }

    // 加一隻新角色 (不改動傳入的物件)。回傳 { data, character }
    //   extra：其他欄位 (爬蟲新增的角色帶 { new: true })
    function addCharacter(data, name, element, extra) {
        const character = { id: nextId(data), name: clean(name) };
        if (!character.name) throw new Error('角色名稱不能是空白');
        if (ELEMENT_RE.test(element || '')) character.element = element;
        Object.assign(character, extra || {});
        // lastId 一起往後：這隻之後就算被合併掉，編號也不會再發給別隻
        return { data: { ...data, lastId: character.id, characters: [...listOf(data), character] }, character };
    }

    // pools.json (chars 是編號) → 爬蟲用的格式 (chars 是名稱)
    //   名冊沒有的編號 (例如卡池 PR 開著時 main 合併了角色)：改用 pools.json 的 names 記的原本名稱 (名冊裡變成別名的話之後會對回那隻)，
    //   並呼叫 onOrphan({ pool, id, name })；names 也沒有這個編號才丟出錯誤
    function poolsToNames(poolsData, data, onOrphan) {
        const { byId } = indexRoster(data);
        const { names, ...rest } = poolsData || {};
        return {
            ...rest,
            pools: ((poolsData && poolsData.pools) || []).map((p) => ({
                ...p,
                chars: (p.chars || []).map((c) => {
                    if (!ID_RE.test(c)) return c;   // 舊格式：直接寫名稱
                    if (byId.has(c)) return byId.get(c).name;
                    if (!names || !names[c]) throw new Error(`pools.json「${p.pool}」用到名冊沒有的編號 ${c}`);
                    if (onOrphan) onOrphan({ pool: p.pool, id: c, name: names[c] });
                    return names[c];
                })
            }))
        };
    }

    // 爬蟲用的格式 (chars 是名稱) → pools.json (chars 是編號，另外附上 names：編號 → 名稱)
    //   名冊沒有的名稱編新的編號 (標 new，等管理員確認)。回傳 { pools, data (名冊), added: [{ id, name, pool }] }
    //   names 是給直接讀 pools.json 的程式用的 (抽卡統計的角色按鈕)，每次寫檔時從名冊重新產生
    function poolsToIds(namePools, data) {
        let roster = { ...data, characters: [...listOf(data)] };
        const { byKey } = indexRoster(roster);
        const added = [];
        const used = new Map();
        const pools = ((namePools && namePools.pools) || []).map((p) => ({
            ...p,
            chars: (p.chars || []).map((name) => {
                let c = byKey.get(poolKey(name));
                if (!c) {
                    const result = addCharacter(roster, name, '', { new: true });
                    roster = result.data;
                    c = result.character;
                    byKey.set(poolKey(name), c);
                    added.push({ id: c.id, name: c.name, pool: p.pool });
                }
                used.set(c.id, c.name);
                return c.id;
            }).filter((id, i, list) => list.indexOf(id) === i)   // 兩個寫法對到同一隻 (例如合併後的別名) 只留一個
        }));
        const names = Object.fromEntries([...used.entries()].sort(([a], [b]) => a.localeCompare(b)));
        const { names: old, pools: oldPools, ...head } = namePools || {};
        return { pools: { ...head, pools, names }, data: roster, added };
    }

    // 名冊的別名 → 爬蟲的名稱對應 { global: { 寫法: 名稱 }, pools: { 卡池: { 寫法: 名稱 } } }
    function rosterOverrides(data) {
        const global = {};
        const pools = {};
        listOf(data).forEach((c) => {
            (c.aliases || []).forEach((a) => { if (clean(a)) global[clean(a)] = c.name; });
            Object.entries(c.poolAliases || {}).forEach(([pool, list]) => list.forEach((a) => {
                if (!clean(a)) return;
                pools[pool] = pools[pool] || {};
                pools[pool][clean(a)] = c.name;
            }));
        });
        return { global, pools };
    }

    // 名冊 → 屬性表 { 名稱: 屬性 }
    function rosterElements(data) {
        return Object.fromEntries(listOf(data).filter((c) => ELEMENT_RE.test(c.element || '')).map((c) => [c.name, c.element]));
    }

    // 已編號的角色從屬性表移出，有缺的屬性帶進名冊。
    function moveRosterElements(data, table) {
        const roster = { ...data, characters: listOf(data).map((c) => ({ ...c })) };
        const { byKey } = indexRoster(roster);
        const nextTable = Object.fromEntries(Object.entries(table || {}).filter(([name, element]) => {
            const c = byKey.get(poolKey(name));
            if (!c || c.pending) return true;
            if (!c.element && ELEMENT_RE.test(element || '')) c.element = element;
            return false;
        }));
        return { data: roster, table: nextTable };
    }

    // 公告讀到的屬性寫回：名冊有的角色補上屬性 (已經有的不覆蓋)；名冊沒有的 (常駐、本家 ★5、★4、合作禮包…) 寫進屬性表，不編號。
    //   名冊只放 ★6 的限定、期間限定，★5、★6 的合作 (轉蛋) 角色，這些都會從卡池進來。
    //   table：elements.json 的 elements ({ 名稱: 屬性 })。回傳 { data, table, added: [] (相容，永遠是空的), others: 寫進屬性表的數量, filled }
    function applyElements(data, elements, table) {
        let roster = { ...data, characters: listOf(data).map((c) => ({ ...c })) };
        const { byKey } = indexRoster(roster);
        const nextTable = { ...(table || {}) };
        const tableKeys = new Map(Object.keys(nextTable).map((n) => [poolKey(n), n]));
        let filled = 0;
        let others = 0;
        Object.entries(elements || {}).forEach(([name, element]) => {
            if (!ELEMENT_RE.test(element) || !poolKey(name)) return;
            const c = byKey.get(poolKey(name));
            if (c) {
                if (!c.element) { c.element = element; filled += 1; }
                return;
            }
            const known = tableKeys.get(poolKey(name));
            if (known === undefined) { nextTable[clean(name)] = element; tableKeys.set(poolKey(name), clean(name)); others += 1; }
            else if (!nextTable[known]) { nextTable[known] = element; others += 1; }
        });
        return { data: roster, table: nextTable, added: [], others, filled };
    }

    // characters.json 的寫法：一隻角色一行，依編號排序
    function formatRoster(data) {
        const order = ['id', 'name', 'no', 'element', 'kind', 'debut', 'new', 'aliases', 'poolAliases', 'forms'];
        const line = (c) => {
            const keys = [...order.filter((k) => k in c), ...Object.keys(c).filter((k) => !order.includes(k))];
            return `{${keys.map((k) => `${JSON.stringify(k)}: ${JSON.stringify(c[k])}`).join(', ')}}`;
        };
        const chars = listOf(data).map(withoutBase).sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const distinct = data && Array.isArray(data.distinct) && data.distinct.length
            ? [`  "distinct": ${JSON.stringify(data.distinct)}`] : [];
        const lastId = data && ID_RE.test(data.lastId || '') ? [`  "lastId": ${JSON.stringify(data.lastId)},`] : [];
        const replaced = Object.entries((data && data.replaced) || {}).sort(([a], [b]) => a.localeCompare(b));
        if (replaced.length) lastId.push(`  "replaced": ${JSON.stringify(Object.fromEntries(replaced))},`);
        return ['{', `  "說明": ${JSON.stringify((data && data['說明']) || NOTE)},`, ...lastId, '  "characters": [',
            chars.map((c) => `    ${line(c)}`).join(',\n'), distinct.length ? '  ],' : '  ]', ...distinct, '}', ''].join('\n');
    }

    // =====================================================
    // 管理員的修改檔 (Firestore shared/roster)
    // =====================================================
    function readEdits(raw) {
        const o = raw && typeof raw === 'object' ? raw : {};
        const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
        return {
            chars: isObj(o.chars) ? Object.fromEntries(Object.entries(o.chars).filter(([id, c]) => ID_RE.test(id) && isObj(c) && clean(c.name))) : {},
            merged: isObj(o.merged) ? Object.fromEntries(Object.entries(o.merged).filter(([a, b]) => ID_RE.test(a) && ID_RE.test(b) && a !== b)) : {},
            adds: Array.isArray(o.adds) ? o.adds.filter((c) => isObj(c) && clean(c.name)) : [],
            distinct: Array.isArray(o.distinct) ? o.distinct.filter((k) => typeof k === 'string' && /^c\d{4,}\|c\d{4,}$/.test(k)) : [],
            pools: Array.isArray(o.pools) ? o.pools.filter(isPoolEdit).map((p) => readPoolEdit(p, true)) : [],
            unpools: Array.isArray(o.unpools) ? o.unpools.filter(isPoolEdit).map((p) => readPoolEdit(p)) : [],
            regulars: Array.isArray(o.regulars) ? [...new Set(o.regulars.map(clean).filter(Boolean))] : []
        };
    }

    // =====================================================
    // 管理員手動補的卡池 (修改檔的 pools / unpools)
    // =====================================================
    const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
    const isPoolEdit = (p) => p && typeof p === 'object' && ID_RE.test(p.id || '') && clean(p.pool) && MONTH_RE.test(p.month || '')
        && (!Object.hasOwn(p, 'variant') || typeof p.variant === 'string');
    const cleanSource = (s) => (/^https:\/\/\S+$/.test(clean(s)) ? clean(s) : '');
    function readPoolEdit(p, adding) {
        const source = adding && cleanSource(p.source);
        return { id: p.id, pool: clean(p.pool), month: p.month,
            ...(source ? { source } : {}),
            ...(Object.hasOwn(p, 'variant') ? { variant: p.variant } : {}),
            ...(p.create === true ? { create: true } : {}) };
    }

    const poolMonthKey = (p) => JSON.stringify([poolKey(p.pool), p.month]);
    const monthsOf = (p) => (Array.isArray(p.months) ? p.months : typeof p.since === 'string' ? [p.since] : []);
    const poolVariant = (p) => typeof p.variant === 'string' ? p.variant : '';
    const poolVersions = (list, pool, month) => list.filter((p) => p && p.kind === 'limited'
        && poolKey(p.pool) === poolKey(pool) && monthsOf(p).includes(month));

    function resolvePoolEdit(list, edit, adding) {
        const versions = poolVersions(list, edit.pool, edit.month);
        const explicit = Object.hasOwn(edit, 'variant');
        const matches = explicit ? versions.filter((p) => poolVariant(p) === edit.variant) : versions;
        // 沒有記版本的「加」，那個月只有特別版：分不出是不是要加一般版 (舊快取網頁可能洗掉了 variant、create)
        if (adding && !explicit && matches.length === 1 && poolVariant(matches[0])) {
            return { versions, reason: '這個月只有特別版，沒有記是哪一版' };
        }
        if (matches.length === 1) return { version: matches[0] };
        // 已經不在這個月的任何版本裡：拿掉就算完成 (版本文字被改過時，這隻還會在改過的版本裡，不會走到這裡)
        if (!adding && !versions.some((p) => (p.chars || []).includes(edit.id))) return { missing: true };
        if (matches.length > 1) return { versions, reason: '這個月有多個符合的版本，無法確定要修改哪一個' };
        if (adding && !edit.variant && (!versions.length || (explicit && edit.create === true))) return { create: true };
        return { versions, missing: true, reason: '找不到指定的卡池版本' };
    }

    // 每筆都以同一份卡池為準，避免先拿掉一個版本後，把原本不明的修改套到剩下的版本。
    function resolvePoolEdits(poolsData, edits) {
        const list = (poolsData && poolsData.pools) || [];
        const rows = (entries, adding) => entries.map((edit) => ({ edit, adding, ...resolvePoolEdit(list, edit, adding) }));
        return [...rows(edits.unpools, false), ...rows(edits.pools, true)];
    }

    function resolvedPoolConflicts(rows, data) {
        const byId = new Map(listOf(data).map((c) => [c.id, c]));
        return rows.filter(({ edit, reason }) => reason && byId.has(edit.id)).map(({ edit, adding, versions, reason }) => ({
            id: edit.id, name: byId.get(edit.id).name, field: adding ? 'pool' : 'unpool',
            current: versions.map(poolVariant), wanted: edit, reason
        }));
    }

    // pools.json (chars 是編號) 套上修改檔的 pools / unpools，不改動傳入的物件。
    function applyResolvedPools(poolsData, rows) {
        if (!rows.length) return poolsData;
        const originals = (poolsData && poolsData.pools) || [];
        const versions = new Map(originals.map((p) => [p, { ...p, chars: [...(p.chars || [])] }]));
        const created = new Map();
        const removed = new Set();
        for (const { edit, adding, version, create } of rows) {
            let target = versions.get(version);
            if (create) {
                const key = poolMonthKey(edit);
                if (!created.has(key)) {
                    const known = originals.find((p) => p.kind === 'limited' && poolKey(p.pool) === poolKey(edit.pool));
                    created.set(key, { pool: known ? known.pool : edit.pool, kind: 'limited', months: [edit.month], chars: [] });
                }
                target = created.get(key);
            }
            if (!target) continue;
            if (adding) {
                if (!target.source && edit.source) target.source = edit.source;
                if (!target.chars.includes(edit.id)) target.chars.push(edit.id);
            } else {
                target.chars = target.chars.filter((id) => id !== edit.id);
                removed.add(target);
            }
        }
        return { ...poolsData, pools: [...originals.map((p) => versions.get(p)), ...created.values()]
            .filter((p) => p.chars.length || !removed.has(p)) };
    }

    function applyPoolEdits(poolsData, rawEdits) {
        return applyResolvedPools(poolsData, resolvePoolEdits(poolsData, readEdits(rawEdits)));
    }

    function poolEditConflicts(poolsData, rawEdits, data) {
        return resolvedPoolConflicts(resolvePoolEdits(poolsData, readEdits(rawEdits)), data);
    }

    // 被合併的編號最後併到哪一隻 (A 併到 B、B 又併到 C → C)
    function mergeTarget(merged, id) {
        const seen = new Set();
        let current = id;
        while (merged[current] && !seen.has(current)) { seen.add(current); current = merged[current]; }
        return current;
    }

    // 整理一筆角色資料：去掉空白與空欄位、重複的別名；格式不對時丟出錯誤 (訊息可以直接顯示)
    function cleanCharacter(c, keepNew) {
        const name = clean(c && c.name);
        if (!name) throw new Error('名稱不能是空白');
        const out = {};
        if (c.id) out.id = c.id;
        out.name = name;
        const dexNo = (v) => {
            if (v === undefined || v === null || v === '') return null;
            const n = Number(v);
            if (!Number.isInteger(n) || n < 1) throw new Error('圖鑑編號要是正整數');
            return n;
        };
        if (dexNo(c.no) !== null) out.no = dexNo(c.no);
        if (c.element) {
            if (!ELEMENT_RE.test(c.element)) throw new Error('屬性要是火、水、木、光、闇其中一個');
            out.element = c.element;
        }
        if (c.kind) {
            if (!KINDS[c.kind]) throw new Error('類別不正確');
            out.kind = c.kind;
        }
        const debut = clean(c.debut);
        if (c.debut != null && (typeof c.debut !== 'string' || (debut && !/^\d{4}$/.test(debut) && !MONTH_RE.test(debut)))) {
            throw new Error('第一次推出要寫成 2024 或 2024-05');
        }
        if (debut) out.debut = debut;
        if (keepNew && c.new === true) out.new = true;
        const seen = new Set([poolKey(name)]);
        const uniq = (n) => { const k = poolKey(n); if (!k || seen.has(k)) return false; seen.add(k); return true; };
        const aliases = (Array.isArray(c.aliases) ? c.aliases : []).map(clean).filter(uniq);
        if (aliases.length) out.aliases = aliases;
        const poolAliases = {};
        Object.entries((c.poolAliases && typeof c.poolAliases === 'object') ? c.poolAliases : {}).forEach(([pool, list]) => {
            const names = (Array.isArray(list) ? list : []).map(clean).filter(Boolean);
            if (clean(pool) && names.length) poolAliases[clean(pool)] = names;
        });
        if (Object.keys(poolAliases).length) out.poolAliases = poolAliases;
        const forms = (Array.isArray(c.forms) ? c.forms : []).map((f) => {
            const form = {};
            const no = f && f.no !== undefined && f.no !== null && f.no !== '' ? Number(f.no) : null;
            if (no !== null) {
                if (!Number.isInteger(no) || no < 1) throw new Error('圖鑑編號要是正整數');
                form.no = no;
            }
            const formName = clean(f && f.name);
            // 形態的名稱和角色名稱相同時 (進化前) 可以留著，不算重複
            if (formName) form.name = formName;
            if (clean(f && f.form)) form.form = clean(f.form);
            if (clean(f && f.tr)) form.tr = clean(f.tr);   // 譯名只供顯示與搜尋，不進名稱比對
            return form;
        }).filter((f) => f.name || f.no || f.tr || f.form);
        if (forms.length) out.forms = forms;
        return out;
    }

    const FORM_FIELDS = ['no', 'name', 'form', 'tr'];
    const formList = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
    const formName = (f) => poolKey(f.name || '');
    const anonymousNo = (f) => !f.name && !f.form && f.no ? String(f.no) : '';
    const anonymousTranslation = (f) => !f.name && !f.form && !f.no ? f.tr : '';

    // 先對名稱，再對兩份清單都只有一筆的階段。同階段有分支時，靠名稱分辨。
    // 只有圖鑑編號的形態也能以相同編號對上。每組同一份清單最多一筆。
    function alignForms(...values) {
        const lists = values.map(formList);
        const groups = lists.map((list, i) => list.map((form, index) => {
            const group = Array(lists.length).fill(undefined);
            group[i] = { form, index };
            return group;
        }));
        for (const keyOf of [formName, (f) => f.form, anonymousNo, anonymousTranslation]) {
            const keys = lists.map((list) => {
                const map = new Map();
                list.forEach((f, i) => {
                    const key = keyOf(f);
                    if (key) map.set(key, map.has(key) ? -1 : i);
                });
                return map;
            });
            keys.forEach((map, i) => {
                for (let j = i + 1; j < keys.length; j += 1) {
                    for (const [key, index] of map) {
                        const other = keys[j].get(key);
                        if (index < 0 || other === undefined || other < 0) continue;
                        const a = groups[i][index];
                        const b = groups[j][other];
                        if (a.some((row, k) => row && b[k])) continue;
                        b.forEach((row, k) => {
                            if (!row) return;
                            a[k] = row;
                            groups[k][row.index] = a;
                        });
                    }
                }
            });
        }
        return [...new Set(groups.flat())].map((group) => group.map((row) => row && row.form));
    }

    // 新增或合併的形態依進化階段排序；同階段保持名冊在前、使用者新增的在後。
    function orderForms(forms) {
        const rank = (f) => FORMS.includes(f.form) ? FORMS.indexOf(f.form) : FORMS.length;
        return forms.sort((a, b) => rank(a) - rank(b));
    }

    function mergeValue(base, wanted, current, legacy, ignoreMissing = false) {
        if (same(wanted, current)) return { value: current };
        if (legacy) {
            if (current === undefined) return { value: wanted };
            if (ignoreMissing && wanted === undefined) return { value: current };
            return { value: current, reason: wanted === undefined ? '缺少底稿，無法確認刪除' : '缺少底稿，兩邊的值不同' };
        }
        if (same(wanted, base)) return { value: current };
        if (same(current, base)) return { value: wanted };
        return { value: current, reason: '兩邊的修改不同' };
    }

    // 明確的刪除與另一邊編輯整筆形態互斥。其餘情況逐欄合併。
    function mergeForm(base, wanted, current, legacy, report, field, addition = false) {
        if (!wanted || !current) {
            const result = mergeValue(base, wanted, current, legacy, addition);
            if (result.reason) report(field, current, wanted, result.reason);
            return result.value;
        }
        const result = Object.fromEntries([...new Set([...FORM_FIELDS, ...fieldsOf(current, wanted, base)])].flatMap((key) => {
            const merged = mergeValue(base?.[key], wanted[key], current[key], legacy, addition);
            if (merged.reason) report(`${field}.${key}`, current[key], wanted[key], merged.reason);
            return merged.value === undefined ? [] : [[key, merged.value]];
        }));
        return Object.keys(result).length ? result : undefined;
    }

    const formField = (f) => `forms[${f.name || f.form || f.no || f.tr}]`;
    function mergeForms(base, wanted, current, legacy, report, addition = false) {
        let forms;
        if (same(wanted, current) || (!legacy && same(wanted, base))) return current;
        if (!legacy && same(current, base)) forms = wanted;
        else {
            forms = alignForms(current, wanted, base).flatMap(([c, w, b]) => {
                const value = mergeForm(b, w, c, legacy, report, formField(c || w || b), addition);
                return value ? [value] : [];
            });
            forms = forms.length ? addition && forms.length === current?.length ? forms : orderForms(forms) : undefined;
        }
        if (!forms) return forms;
        const seen = new Map();
        return forms.filter((f) => {
            const key = formName(f);
            const other = key ? seen.get(key) : [...seen.values()].find((v) => same(v, f));
            if (other) {
                if (!same(other, f)) report(formField(f), other, f, '同名形態無法確定如何合併');
                return false;
            }
            seen.set(key || f, f);
            return true;
        });
    }

    const ADD_FIELDS = ['element', 'kind', 'no', 'debut', 'aliases', 'poolAliases', 'forms'];
    const unorderedAliases = (a, b) => Array.isArray(a) && Array.isArray(b) && same([...a].sort(), [...b].sort());
    function sameAddValue(key, wanted, current) {
        if (key === 'aliases') return unorderedAliases(wanted, current);
        if (key === 'poolAliases' && wanted && current) {
            const keys = Object.keys(wanted);
            return keys.length === Object.keys(current).length && keys.every((k) => unorderedAliases(wanted[k], current[k]));
        }
        return false;
    }

    function mergeCharacter(edit, current, addition = false) {
        const { base: ancestor, ...wanted } = edit;
        const base = addition ? undefined : ancestor;
        const legacy = addition || !base || typeof base !== 'object' || Array.isArray(base);
        const conflicts = [];
        const report = (field, currentValue, wantedValue, reason) => {
            conflicts.push({ id: current.id, name: current.name, field, current: currentValue, wanted: wantedValue, reason });
        };
        const character = { ...current };
        if (!addition) delete character.new;
        for (const key of addition ? ADD_FIELDS.filter((k) => wanted[k] !== undefined) : fieldsOf(wanted, current, base)) {
            if (['id', 'base', 'new'].includes(key)) continue;
            let result;
            if (key === 'forms') {
                const forms = mergeForms(base?.forms, wanted.forms, current.forms, legacy, report, addition);
                // 名稱和階段都可能變動。若合併會讓下次比對到不同的形態，先保留名冊的形態。
                if (!same(forms, current.forms) && !same(forms, mergeForms(base?.forms, wanted.forms, forms, legacy, () => {}, addition))) {
                    result = { value: current.forms, reason: '形態名稱或階段有歧義，無法穩定比對' };
                } else result = { value: forms };
            } else {
                // 舊修改沒有屬性時，保留爬蟲從屬性表帶進名冊的值，其他欄位一樣就能清掉。
                result = addition && sameAddValue(key, wanted[key], current[key]) ? { value: current[key] }
                    : mergeValue(base?.[key], wanted[key], current[key], legacy, key === 'element');
            }
            if (result.reason) report(key, current[key], wanted[key], result.reason);
            if (result.value === undefined) delete character[key];
            else character[key] = result.value;
        }
        // 改了名稱但別名衝突：舊名稱仍要找得到 (抽卡紀錄寫的是舊名稱)，補進名冊現有的別名；管理員存的別名照樣留在修改檔
        const has = (c, name) => namesOf(c).some((n) => poolKey(n) === poolKey(name));
        if (!addition && conflicts.some((c) => c.field === 'aliases') && has(wanted, current.name) && !has(character, current.name)) {
            character.aliases = [...(character.aliases || []), current.name];
        }
        return { character, conflicts };
    }

    // 有衝突而留在修改檔的角色：已經寫進名冊的欄位，底稿改成名冊現值。
    // 不然名冊之後改回舊值時會被當成沒動過，又被蓋一次。衝突的欄位和底稿不動；forms 整個相同才算
    function settleBase(edit, current) {
        if (!edit.base || typeof edit.base !== 'object' || Array.isArray(edit.base)) return edit;
        const base = { ...edit.base };
        fieldsOf(edit, current).forEach((key) => {
            if (['id', 'base', 'new'].includes(key)) return;
            if (!same(edit[key], current[key])) return;
            if (current[key] === undefined) delete base[key];
            else base[key] = current[key];
        });
        // 兩邊都沒有、底稿還有的欄位 (使用者刪除、名冊也已刪除)
        fieldsOf(edit.base).forEach((key) => { if (key !== 'id' && edit[key] === undefined && current[key] === undefined) delete base[key]; });
        return { ...edit, base };
    }

    function resolveEdits(data, edits) {
        // 名冊原本就有的問題不在這裡擋 (網頁仍要能顯示)，寫回時由 foldEdits 先檢查。
        const originals = listOf(data).filter((c) => c && c.id).map((c) => (Object.hasOwn(c, 'base') ? withoutBase(c) : c));
        const { byId, byKey } = indexRoster({ characters: originals });
        const candidates = new Map(originals.map((c) => [c.id, c]));
        const conflicts = [];
        for (const [id, edit] of Object.entries(edits.chars)) {
            if (!byId.has(id)) continue;
            const result = mergeCharacter(edit, byId.get(id));
            candidates.set(id, result.character);
            conflicts.push(...result.conflicts);
        }

        const depth = (id) => {
            const seen = new Set();
            while (edits.merged[id] && !seen.has(id)) { seen.add(id); id = edits.merged[id]; }
            return seen.size;
        };
        const order = Object.keys(edits.merged).sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
        // 先檢查合併鏈的下游。退回角色之後，從原始合併紀錄重新判斷。
        const evaluate = () => {
            const merged = { ...edits.merged };
            const blocked = [];
            for (const from of order) {
                if (!merged[from]) continue;
                const to = mergeTarget(merged, from);
                const source = byId.get(from);
                const target = candidates.get(to);
                const requested = [edits.chars[edits.merged[from]], edits.chars[mergeTarget(edits.merged, from)]].filter(Boolean);
                const expected = new Set(requested.flatMap(namesOf).map(poolKey));
                const actual = new Set(target ? namesOf(target).map(poolKey) : []);
                const sourceNames = source ? [...namesOf(source), ...namesOf(edits.chars[from] || {})] : [];
                const missing = sourceNames.filter((n) => expected.has(poolKey(n)) && !actual.has(poolKey(n)));
                if (target && !merged[to] && !missing.length) continue;
                blocked.push({ id: from, name: source?.name || '', field: 'merged', current: source?.name,
                    wanted: { into: to, names: missing }, reason: '目標角色沒有套用合併所需的名稱，暫時保留原角色' });
                delete merged[from];
            }
            const characters = originals.filter((c) => !merged[c.id]).map((c) => candidates.get(c.id));
            const issues = [];
            indexRoster({ characters }, (message, key, owners) => {
                const changed = owners.filter((c) => !same(c, byId.get(c.id)) && (!key || byKey.get(key)?.id !== c.id));
                if (changed.length) issues.push({ message, changed });
            });
            return { characters, merged, blocked, issues };
        };
        const rejected = new Map();
        let result = evaluate();
        while (result.issues.length) {
            // 優先保留原名冊的名稱；兩筆修改同時搶新名稱時，讓編號較小者優先。
            result.issues.sort((a, b) => a.changed.length - b.changed.length || a.message.localeCompare(b.message));
            const { message, changed } = result.issues[0];
            const wanted = [...changed].sort((a, b) => b.id.localeCompare(a.id))[0];
            const current = byId.get(wanted.id);
            candidates.set(wanted.id, current);
            rejected.set(wanted.id, { wanted, message });
            result = evaluate();
        }
        // 有些撞名只存在於兩筆修改都套用時。重新試套，留下已不會撞名的修改。
        let restored;
        do {
            restored = false;
            for (const id of [...rejected.keys()].sort()) {
                candidates.set(id, rejected.get(id).wanted);
                const retry = evaluate();
                if (retry.issues.length || Object.keys(result.merged).some((from) => !retry.merged[from])) {
                    candidates.set(id, byId.get(id));
                } else {
                    rejected.delete(id);
                    result = retry;
                    restored = true;
                }
            }
        } while (restored);
        for (const [id, { message }] of rejected) {
            const current = byId.get(id);
            conflicts.push({ id, name: current.name, field: 'character', current,
                wanted: withoutBase(edits.chars[id]), reason: message });
        }
        return { characters: result.characters, merged: result.merged, conflicts: [...conflicts, ...result.blocked], rejected };
    }

    function addOwners(characters, name, data, merged) {
        const key = poolKey(name);
        const hasName = (c) => namesOf(c).some((n) => poolKey(n) === key)
            || Object.values(c.poolAliases || {}).some((list) => Array.isArray(list) && list.some((n) => poolKey(n) === key));
        const formal = characters.filter((c) => poolKey(c.name) === key);
        if (formal.length) return formal;
        const targets = new Set(listOf(data).filter((c) => merged?.[c.id] && hasName(c)).map((c) => mergeTarget(merged, c.id)));
        return characters.filter((c) => hasName(c) || targets.has(c.id));
    }

    const addConflict = (add, owner, field, current, wanted, reason) => ({
        id: owner?.id || '', name: owner?.name || add.name, field, current, wanted, reason, addName: add.name
    });

    function compareAdd(add, owner) {
        const { character, conflicts } = mergeCharacter(add, owner, true);
        const changes = ADD_FIELDS.filter((k) => !same(character[k], owner[k]));
        return { character, changes, conflicts: conflicts.map((c) => ({ ...c, addName: add.name })) };
    }

    function addLanded(add, owner, edits) {
        if (!owner || owner.pending || edits.merged[owner.id]) return false;
        const { changes, conflicts } = compareAdd(add, owner);
        return !changes.length && !conflicts.length;
    }

    function resolveAdds(data, edits, resolved) {
        const characters = [...resolved.characters];
        const conflicts = [...resolved.conflicts];
        const pending = [];
        const withheld = new Map();
        const counts = new Map();
        for (const add of edits.adds) {
            const key = poolKey(add.name);
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        for (const add of edits.adds) {
            const key = poolKey(add.name);
            const owners = addOwners([...characters, ...pending], add.name, data, resolved.merged);
            const owner = owners[0];
            if (counts.get(key) > 1 || owners.length > 1) {
                if (owners.length === 1 && addLanded(add, owner, edits)) continue;
                const reason = owners.length > 1 ? '這個名稱對到多隻角色' : '有多筆同名的待新增資料';
                conflicts.push(...(owners.length ? owners : [null]).map((c) => addConflict(add, c, 'character', c?.name, add, reason)));
                if (!owner) withheld.set(key, { id: '', name: add.name, pending: true });
                continue;
            }
            if (owner) {
                const result = compareAdd(add, owner);
                conflicts.push(...result.conflicts);
                // 只撞到別名或形態時，所有已填欄位都要在對應欄位找得到才算落地。
                // 別名清單比較整組，順序不限；形態逐筆對齊後確認已填的欄位。
                // 形態編號不等於角色本身的圖鑑編號。這種比對只用來確認，不補欄位。
                if (poolKey(owner.name) !== key || owner.pending || edits.merged[owner.id]) {
                    const reason = edits.merged[owner.id] ? '這隻角色正在等待合併' : '名稱只對到別名、形態或另一筆待新增資料';
                    for (const field of result.changes) {
                        conflicts.push(addConflict(add, owner, field, owner[field], add[field], reason));
                    }
                    continue;
                }
                if (!result.changes.length) continue;
                const candidate = characters.map((c) => c === owner ? result.character : c);
                const priorNames = new Set(namesOf(owner).map(poolKey));
                let problem;
                indexRoster({ characters: [...candidate, ...pending] }, (message, name, owners) => {
                    if (owners.includes(result.character) && !priorNames.has(name)) problem ||= message;
                });
                if (problem) conflicts.push(addConflict(add, owner, 'character', owner, add, problem));
                else characters[characters.indexOf(owner)] = result.character;
                continue;
            }
            const candidate = { ...withoutBase(add), id: '', pending: true };
            let problem;
            let other;
            indexRoster({ characters: [...characters, ...pending, candidate] }, (message, name, owners) => {
                if (owners.includes(candidate) && !problem) {
                    problem = message;
                    other = owners.find((c) => c !== candidate);
                }
            });
            if (problem) conflicts.push(addConflict(add, other, 'character', other?.name, add, problem));
            else pending.push(candidate);
        }
        const display = [...characters, ...pending];
        return { characters, pending,
            withheld: [...withheld.values()].filter((c) => !addOwners(display, c.name, data, resolved.merged).length), conflicts };
    }

    // 舊編號對照加上這次合併的，一律指到最後那隻 (之前併到 B、這次 B 併到 C → 都指到 C)；最後那隻不在名冊的不留
    function withReplaced(data, merged, characters) {
        const all = { ...((data && data.replaced) || {}), ...merged };
        const ids = new Set(characters.map((c) => c.id));
        const rows = Object.keys(all).map((id) => [id, mergeTarget(all, id)]).filter(([id, to]) => !ids.has(id) && ids.has(to));
        return rows.length ? { replaced: Object.fromEntries(rows) } : {};
    }

    // characters.json 套上修改檔 → 網頁用的名冊
    //   回傳 { data, names: { 編號: 名稱 } (含被合併的編號，給 pools.js 的 readPools 用), conflicts: 還沒套用的衝突 }
    //   還沒有編號的新角色：id 是空字串、pending: true
    function applyEdits(data, rawEdits) {
        const edits = readEdits(rawEdits);
        return applyResolved(data, edits, resolveEdits(data, edits));
    }

    function applyResolved(data, edits, resolved, adds = resolveAdds(data, edits, resolved)) {
        const { merged } = resolved;
        const { conflicts } = adds;
        const characters = [...adds.characters, ...adds.pending, ...adds.withheld];
        const distinct = [...new Set([...((data && data.distinct) || []).map(([a, b]) => pairKey(a, b)), ...edits.distinct])];
        const names = Object.fromEntries(characters.filter((c) => c.id).map((c) => [c.id, c.name]));
        Object.keys(merged).forEach((id) => { const to = mergeTarget(merged, id); if (names[to]) names[id] = names[to]; });
        const { replaced, ...rest } = data || {};
        return { data: { ...rest, ...withReplaced(data, merged, characters), characters, distinct: distinct.map((k) => k.split('|')) }, names, conflicts };
    }

    // 舊格式的衝突沒有可找回的舊值。用 null 記錄未知的底稿欄位，避免再次儲存後把缺值當成已確認的刪除。
    function unknownForm(form) {
        const key = [...FORM_FIELDS].reverse().find((k) => form[k] === undefined) || 'no';
        return { ...form, [key]: null };
    }

    function rebaseForms(raw, previous, ancestor, visible, shown, submitted, legacy, rejected) {
        const unchanged = same(shown, submitted);
        const rows = unchanged ? alignForms(visible, submitted, shown, raw, previous, ancestor)
            .map(([v, s, ...rest]) => [s, v, ...rest]) : alignForms(submitted, visible, shown, raw, previous, ancestor);
        const wanted = [];
        const base = [];
        const indices = new Map(formList(raw).map((f, i) => [f, i]));
        for (const [s, v, h, c, w, b] of rows) {
            const recordBase = (form) => { if (form) base.push({ form, index: indices.get(c) ?? Infinity }); };
            const next = same(s, h) ? v : s;
            // 新增、刪除或保留整個形態的衝突；有改到這筆時，改用開表單時的名冊形態當底稿。
            if (!w || !c || !next || (!h && s)) {
                const wholeConflict = (!w || !c) && mergeValue(b, w, c, legacy).reason;
                const normal = rejected && mergeForm(b, w, c, legacy, () => {}, '');
                if (same(s, h) && (wholeConflict || (rejected && !same(normal, v)))) {
                    if (w) wanted.push(w);
                    recordBase(b || (legacy && c && unknownForm(c)));
                } else {
                    if (next) wanted.push(next);
                    recordBase(c);
                }
                continue;
            }
            const desired = {};
            const original = {};
            for (const key of fieldsOf(c, w, b, v, h, s)) {
                const { value, reason } = mergeValue(b?.[key], w[key], c[key], legacy);
                const untouched = same(s?.[key], h?.[key]);
                const keep = untouched && (reason || (rejected && !same(value, v?.[key])));
                const newValue = keep ? w[key] : untouched ? v?.[key] : s?.[key];
                const oldValue = keep ? (legacy ? null : b?.[key]) : c[key];
                if (newValue !== undefined) desired[key] = newValue;
                if (oldValue !== undefined) original[key] = oldValue;
            }
            if (Object.keys(desired).length) wanted.push(desired);
            if (Object.keys(original).length) recordBase(original);
        }
        // 底稿沿用名冊的形態順序，避免把表單拖動或刪除形態誤記成名冊異動。
        const preferred = unchanged ? visible : submitted;
        return {
            wanted: wanted.length ? wanted : preferred?.length === 0 ? preferred : undefined,
            base: base.length ? base.sort((a, b) => a.index - b.index).map((row) => row.form) : raw?.length === 0 ? raw : undefined
        };
    }

    function rebaseCharacter(raw, previous, visible, shown, submitted, rejected, ambiguousForms) {
        const { base: ancestor, ...prior } = previous || { base: raw, ...visible };
        const legacy = !ancestor || typeof ancestor !== 'object' || Array.isArray(ancestor);
        const character = { id: raw.id };
        const base = { ...raw };
        for (const key of fieldsOf(raw, prior, visible, shown, submitted, ancestor)) {
            if (['id', 'base', 'new'].includes(key)) continue;
            let value;
            let original;
            if (key === 'forms') {
                if (ambiguousForms && !legacy && same(shown.forms, submitted.forms)) {
                    value = prior.forms;
                    original = ancestor.forms;
                } else {
                    const forms = rebaseForms(raw.forms, prior.forms, ancestor?.forms, visible.forms, shown.forms, submitted.forms, legacy, rejected);
                    value = forms.wanted;
                    original = previous ? forms.base : raw.forms;
                }
            } else {
                const result = mergeValue(ancestor?.[key], prior[key], raw[key], legacy, key === 'element');
                const untouched = same(shown[key], submitted[key]);
                const keep = untouched && (result.reason || (rejected && !same(result.value, visible[key])));
                value = keep ? prior[key] : untouched ? visible[key] : submitted[key];
                original = keep ? (legacy ? null : ancestor?.[key]) : raw[key];
            }
            if (value !== undefined) character[key] = value;
            if (original === undefined) delete base[key];
            else base[key] = original;
        }
        return { ...character, base };
    }

    // 在修改檔上套用一個修改，回傳新的修改檔 (不改動傳入的物件)。data：characters.json
    //   { type: 'save', id, character }：存這隻角色 (同時當成確認過，拿掉 new)；改了名稱時舊名稱自動加進別名
    //   { type: 'add', character, original }：加一隻還沒有編號的新角色 (original：要取代的那筆還沒編號的角色名稱)
    //   { type: 'cancelAdd', name }：取消以這個名稱儲存的待新增資料
    //   { type: 'merge', from, fromName, into, as }：from (編號；還沒編號的角色給 fromName) 其實是 into 這隻，
    //        名稱併成 into 的別名 (as: 'alias') 或形態 (as: 'form')
    //   { type: 'distinct', a, b }：確認是不同角色 (不再提示)
    //   { type: 'regular', name }：名冊沒有的名稱是常駐角色，寫進屬性表 (elements.json)
    // 不合理的修改會丟出錯誤，訊息可以直接顯示給使用者
    function applyOp(data, rawEdits, op, poolsData) {
        const edits = readEdits(rawEdits);
        const next = { chars: { ...edits.chars }, merged: { ...edits.merged }, adds: [...edits.adds], distinct: [...edits.distinct],
            pools: [...edits.pools], unpools: [...edits.unpools], regulars: [...edits.regulars] };
        const resolved = resolveEdits(data, edits);
        const current = applyResolved(data, edits, resolved).data;
        const rawById = new Map(listOf(data).map((c) => [c.id, withoutBase(c)]));
        const checkProblems = (problems) => {
            if (problems.length) throw new Error(problems[0] + (/同時是/.test(problems[0]) ? '。如果是同一隻角色，請用「這隻其實是另一隻角色」合併過去' : ''));
        };
        const check = (candidate) => {
            const problems = indexRoster(applyEdits(data, candidate).data).problems;
            checkProblems(problems);
        };
        const save = (old, shown, character, from) => {
            const preview = withoutBase(rebaseCharacter(old, null, old, shown, character));
            // 等著併到這隻、還沒生效的角色，名稱本來就要給這隻，不算撞名
            const waiting = (c) => c !== old && c.id && mergeTarget(edits.merged, c.id) === old.id;
            const characters = listOf(current).filter((c) => c !== from && !waiting(c)).map((c) => c === old ? preview : c);
            const { byKey } = indexRoster({ characters: characters.filter((c) => !c.pending) });
            const problems = indexRoster({ characters: characters.filter((c) => !c.pending || !byKey.has(poolKey(c.name))) }).problems;
            checkProblems(problems);
            const ambiguousForms = resolved.conflicts.some((c) => c.id === old.id && c.field === 'forms');
            const visible = resolved.characters.find((c) => c.id === old.id);
            next.chars[old.id] = rebaseCharacter(rawById.get(old.id), edits.chars[old.id], visible, shown, character,
                resolved.rejected.has(old.id), ambiguousForms);
        };
        // 合併因為衝突還沒生效的角色：這時再改它，等合併生效就會不見，所以先擋下
        const checkWaiting = (c) => {
            if (!edits.merged[c.id]) return;
            const into = listOf(current).find((x) => x.id === mergeTarget(edits.merged, c.id));
            throw new Error(`「${c.name}」已經合併到「${into ? into.name : edits.merged[c.id]}」，因為衝突還沒生效。請再用「合併過去」併到「${into ? into.name : edits.merged[c.id]}」一次`);
        };
        const type = op && op.type;
        if (type === 'save') {
            const old = listOf(current).find((c) => c.id === op.id && !c.pending);
            if (!old) throw new Error('找不到這隻角色（可能已經被合併）');
            checkWaiting(old);
            const character = cleanCharacter({ ...op.character, id: op.id }, false);
            const shown = op.shown ? cleanCharacter(op.shown, false) : old;
            const touched = ADD_FIELDS.filter((k) => !same(shown[k], character[k]));
            // 改了名稱：舊名稱自動留成別名，卡池和舊紀錄寫的舊名稱還認得 (使用者自己刪掉別名就不會再加回來，因為下次存檔時舊名稱就是現在的名稱)
            if (poolKey(shown.name) !== poolKey(character.name) && !namesOf(character).some((n) => poolKey(n) === poolKey(shown.name))) {
                character.aliases = [...(character.aliases || []), shown.name];
            }
            save(old, shown, character);
            next.adds = next.adds.map((add) => {
                const owners = addOwners(listOf(current).filter((c) => c.id), add.name, data, resolved.merged);
                if (owners.length !== 1 || owners[0].id !== op.id) return add;
                return Object.fromEntries(Object.entries(add).filter(([k]) => !touched.includes(k)));
            });
        } else if (type === 'cancelAdd') {
            next.adds = next.adds.filter((c) => poolKey(c.name) !== poolKey(op.name));
            if (next.adds.length === edits.adds.length) throw new Error('找不到這筆待新增的資料');
            return writableEdits(next);
        } else if (type === 'add') {
            const character = cleanCharacter({ ...op.character, id: undefined }, false);
            if (next.adds.filter((c) => poolKey(c.name) === poolKey(op.original || character.name)).length > 1) {
                throw new Error('有多筆同名的待新增資料，請先取消再新增');
            }
            const others = indexRoster({ characters: listOf(current).filter((c) => !(c.pending && poolKey(c.name) === poolKey(op.original || character.name))) }).byKey;
            const taken = namesOf(character).find((n) => others.has(poolKey(n)));
            if (taken) {
                const owner = others.get(poolKey(taken));
                throw new Error(poolKey(owner.name) === poolKey(taken)
                    ? `「${taken}」已經在名冊裡。是同一隻的話請用「合併過去」`
                    : `「${taken}」已經是「${owner.name}」的名稱。是同一隻的話請用「合併過去」`);
            }
            next.adds = next.adds.filter((c) => poolKey(c.name) !== poolKey(op.original || character.name));
            next.adds.push(character);
            const keys = new Set(namesOf(character).map(poolKey));
            next.regulars = next.regulars.filter((n) => !keys.has(poolKey(n)));
        } else if (type === 'merge') {
            const target = listOf(current).find((c) => c.id === op.into && !c.pending);
            const source = op.from ? listOf(current).find((c) => c.id === op.from && !c.pending)
                : (listOf(current).find((c) => c.pending && poolKey(c.name) === poolKey(op.fromName)) || { name: clean(op.fromName) });
            if (!target) throw new Error('找不到要併進去的角色');
            if (!source || !clean(source.name)) throw new Error('找不到要合併的角色');
            if (source === target) throw new Error('不能和自己合併');
            checkWaiting(target);
            if (source.id && mergeTarget(edits.merged, source.id) !== target.id) checkWaiting(source);   // 再併到同一隻可以，等於重新確認
            const merged = { ...target };
            if (op.as === 'form') {
                merged.forms = [...(target.forms || []), { name: source.name }, ...(source.forms || [])];
                merged.aliases = [...(target.aliases || []), ...(source.aliases || [])];
            } else {
                merged.aliases = [...(target.aliases || []), source.name, ...(source.aliases || [])];
                merged.forms = [...(target.forms || []), ...(source.forms || [])];
            }
            if (!merged.element && source.element) merged.element = source.element;
            if (!merged.debut && source.debut) merged.debut = source.debut;
            if (source.poolAliases) merged.poolAliases = { ...source.poolAliases, ...(target.poolAliases || {}) };
            if (op.from) {
                delete next.chars[op.from];
                next.merged[op.from] = op.into;
            } else if (source.pending) {
                next.adds = next.adds.filter((c) => poolKey(c.name) !== poolKey(source.name));
            }
            save(target, target, cleanCharacter({ ...merged, id: op.into }, false), source);
            if (op.fromName) next.regulars = next.regulars.filter((n) => poolKey(n) !== poolKey(op.fromName));
        } else if (type === 'regular') {
            // 抽卡紀錄裡、名冊沒有的名稱是常駐 (或 ★5 等) 角色：不放名冊，寫進屬性表 (elements.json)，不再提示
            const name = clean(op.name);
            if (!name) throw new Error('要填角色名稱');
            if (findCharacter(current, name)) throw new Error(`「${name}」在名冊裡，名冊的角色要用「合併過去」或改類別`);
            if (!next.regulars.some((n) => poolKey(n) === poolKey(name))) next.regulars.push(name);
            return writableEdits(next);
        } else if (type === 'distinct') {
            if (!ID_RE.test(op.a || '') || !ID_RE.test(op.b || '') || op.a === op.b) throw new Error('要選兩隻有編號的角色');
            if (!next.distinct.includes(pairKey(op.a, op.b))) next.distinct.push(pairKey(op.a, op.b));
            return writableEdits(next);
        } else if (type === 'pool' || type === 'unpool') {
            const c = listOf(current).find((x) => x.id === op.id && !x.pending);
            if (!c) throw new Error(op.id ? '找不到這隻角色（可能已經被合併）' : '新角色要等爬蟲編號後才能加卡池');
            const explicit = Object.hasOwn(op, 'variant');
            if (explicit && typeof op.variant !== 'string') throw new Error('卡池版本格式不正確');
            const entry = { id: op.id, pool: clean(op.pool), month: clean(op.month), ...(explicit ? { variant: op.variant } : {}) };
            if (!entry.pool) throw new Error('要填卡池名稱');
            if (!MONTH_RE.test(entry.month)) throw new Error('要選哪一年哪個月');
            const list = poolsData?.pools || [];
            const remove = (p, adding) => p.id === entry.id && poolMonthKey(p) === poolMonthKey(entry)
                && (p.variant === entry.variant || (explicit && (!Object.hasOwn(p, 'variant')
                    || (poolsData && resolvePoolEdit(list, p, adding).missing))));
            next.pools = next.pools.filter((p) => !remove(p, true));
            next.unpools = next.unpools.filter((p) => !remove(p, false));
            if (type === 'pool') {
                const source = clean(op.source);
                if (source && !cleanSource(source)) throw new Error('公告網址要是 https:// 開頭的網址');
                next.pools.push({ ...entry, ...(source ? { source } : {}),
                    ...(entry.variant === '' && op.create === true ? { create: true } : {}) });
            } else {
                const { version } = resolvePoolEdit(list, entry, false);
                const cancel = edits.pools.some((p) => {
                    if (!remove(p, true)) return false;
                    if (!explicit) return true;   // 舊快取網頁的取消行為
                    if (!poolsData) return false;
                    const add = resolvePoolEdit(list, p, true);
                    return (add.version && add.version === version) || (add.create && entry.variant === '');
                });
                // 只有尚未寫回的「加」可直接取消；原本就在該版本裡的角色仍要記一筆「拿掉」。
                if (!cancel || (explicit && version?.chars?.includes(entry.id))) next.unpools.push(entry);
            }
            return writableEdits(next);
        } else {
            throw new Error('不認得的修改');
        }
        check(next);
        return writableEdits(next);
    }

    // 爬蟲：把修改檔寫回 characters.json 和 pools.json (chars 是編號)
    //   還沒有編號的新角色在這裡編號；被合併的角色從名冊拿掉，卡池裡的編號換成併進去的那隻
    //   options.skipAdds：還沒有編號的新角色這次先不編號 (有開著的卡池 PR 時，免得兩邊撞號)
    //   回傳 { data, pools, changed: 幾項修改, skipped: 先不編號的新角色數, conflicts: 尚未套用的衝突,
    //          orphans: [{ pool, month, id, name, into }] 卡池裡名冊沒有的編號 (into：換成的編號；null＝從卡池拿掉) }
    function foldEdits(data, poolsData, rawEdits, options = {}) {
        const edits = readEdits(rawEdits);
        // 名冊原本就有問題：整個失敗，不寫檔 (和單一修改造成的撞名不同，那種只退回那一隻)
        const original = indexRoster(data).problems;
        if (original.length) throw new Error('套用管理員的修改前名冊就有問題：\n' + original.join('\n'));
        const resolved = resolveEdits(data, edits);
        const adds = resolveAdds(data, edits, resolved);
        const applied = applyResolved(data, edits, resolved, adds).data;
        let roster = { ...data, characters: adds.characters };
        let added = 0;
        let skipped = 0;
        adds.pending.forEach((c) => {
            if (options.skipAdds) { skipped += 1; return; }
            const { pending, id, ...rest } = c;
            const result = addCharacter(roster, c.name, '', rest);
            roster = result.data;
            added += 1;
        });
        if (applied.distinct.length) roster.distinct = applied.distinct.map(([a, b]) => [a, b].sort()).sort();
        else delete roster.distinct;
        delete roster.replaced;
        Object.assign(roster, withReplaced(data, resolved.merged, roster.characters));
        const problems = indexRoster(roster).problems;
        if (problems.length) throw new Error('套用管理員的修改後名冊有問題：\n' + problems.join('\n'));

        const { byId, byKey: rosterByKey } = indexRoster(roster);
        const poolRows = resolvePoolEdits(poolsData, edits);
        const withPools = applyResolvedPools(poolsData, poolRows);
        const oldNames = (poolsData && poolsData.names) || {};
        // 名冊沒有的編號 (孤兒)：通常是卡池 PR 開著時 main 上合併了角色，PR 合併後 pools.json 還留著舊編號。
        //   pools.json 的 names 記著它原本的名稱，名冊裡找得到這個名稱 (合併後變成別名或形態) 就換成那隻，找不到就從卡池拿掉
        const orphans = [];
        const remapped = {
            ...withPools,
            pools: ((withPools && withPools.pools) || []).map((p) => {
                const chars = [];
                (p.chars || []).forEach((id) => {
                    let to = ID_RE.test(id) ? mergeTarget(resolved.merged, id) : id;
                    if (!byId.has(to)) {
                        const owner = oldNames[to] && rosterByKey.get(poolKey(oldNames[to]));
                        orphans.push({ pool: p.pool, month: p.month, id: to, name: oldNames[to] || '', into: owner ? owner.id : null });
                        if (!owner) return;
                        to = owner.id;
                    }
                    if (!chars.includes(to)) chars.push(to);
                });
                return { ...p, chars };
            })
        };
        const names = {};
        remapped.pools.forEach((p) => p.chars.forEach((id) => { names[id] = byId.get(id).name; }));
        remapped.names = Object.fromEntries(Object.entries(names).sort(([a], [b]) => a.localeCompare(b)));
        // 沿用修改檔的計數：包含已套用、尚未清除，或這次遇到衝突的項目。
        const changed = Object.keys(edits.chars).length + Object.keys(edits.merged).length + added + edits.distinct.length
            + edits.pools.length + edits.unpools.length + edits.regulars.length;
        // 管理員標成常駐的名稱：寫進屬性表 (fold-roster.js)；名冊裡已經有的不算
        const regulars = edits.regulars.filter((n) => !rosterByKey.has(poolKey(n)));
        return { data: roster, pools: remapped, changed, skipped, orphans, regulars,
            conflicts: [...adds.conflicts, ...resolvedPoolConflicts(poolRows, data)] };
    }

    // 修改檔裡已經寫回 characters.json 的部分拿掉。data：已經 commit 的 characters.json
    //   poolsData：已經 commit 的 pools.json (有給時，手動補的卡池也清掉已經寫回的部分)
    //   table：已經 commit 的 elements.json 的 elements (有給時，已經寫進屬性表的常駐名稱清掉)
    function pruneEdits(data, rawEdits, poolsData, table) {
        const edits = readEdits(rawEdits);
        const { byId, byKey } = indexRoster(data);
        const resolved = resolveEdits(data, edits);
        const conflicted = new Set(resolved.conflicts.map((c) => c.id));
        const have = new Set(((data && data.distinct) || []).map(([a, b]) => pairKey(a, b)));
        const keepPool = ({ edit, adding, version, reason }) => {
            if (!byId.has(edit.id)) return false;
            if (reason) return true;
            const inPool = !!version?.chars?.includes(edit.id);
            return adding ? !inPool : inPool;
        };
        const poolRows = poolsData ? resolvePoolEdits(poolsData, edits).filter(keepPool) : [];
        const tableKeys = new Set(Object.keys(table || {}).map(poolKey));
        // 有多筆同名時整組保留，避免只清已落地的一筆，卻在下次把原本有歧義的另一筆套上。
        const unsettledAdds = new Set(edits.adds.filter((add) => {
            const [owner, other] = addOwners(listOf(data), add.name);
            return other || !addLanded(add, owner, edits);
        }).map((add) => poolKey(add.name)));
        // 角色已經被合併掉 (名冊沒有這個編號) 的也清掉：寫回時已經換成併進去的那隻
        return writableEdits({
            chars: Object.fromEntries(Object.entries(edits.chars).filter(([id, c]) => byId.has(id)
                && (conflicted.has(id) || !same(mergeCharacter(c, byId.get(id)).character, byId.get(id))))
                .map(([id, c]) => [id, settleBase(c, byId.get(id))])),
            merged: Object.fromEntries(Object.entries(edits.merged).filter(([from]) => byId.has(from))),
            adds: edits.adds.filter((add) => unsettledAdds.has(poolKey(add.name))),
            distinct: edits.distinct.filter((k) => !have.has(k)),
            pools: poolsData ? poolRows.filter((r) => r.adding).map((r) => r.edit) : edits.pools,
            unpools: poolsData ? poolRows.filter((r) => !r.adding).map((r) => r.edit) : edits.unpools,
            regulars: edits.regulars.filter((n) => !byKey.has(poolKey(n)) && !tableKeys.has(poolKey(n)))
        });
    }

    // =====================================================
    // 編輯模式：有狀況的角色
    // =====================================================
    // data 是已套用修改檔的名冊，包含還沒編號的新角色。
    function outsideRows(data, edits, table, search) {
        const { byKey } = indexRoster(data);
        const rows = new Map();
        const makeRow = (name, text, element) => ({
            character: { id: '', name, ...(element ? { element } : {}), missing: true, outside: true },
            issues: [{ type: 'outside', text }]
        });
        const entries = [...Object.entries(table || {}), ...readEdits(edits).regulars.map((name) => [name, ''])];
        entries.forEach(([name, element]) => {
            const key = poolKey(name);
            if (key && !byKey.has(key) && !rows.has(key)) rows.set(key, makeRow(name, '在屬性表，當成常駐等其他角色', element));
        });
        const q = poolKey(search);
        const shown = [...rows].filter(([key]) => key.includes(q)).map(([, row]) => row);
        if (q && !byKey.has(q) && !rows.has(q)) shown.push(makeRow(clean(search), '名冊和屬性表都沒有這個名稱'));
        return shown;
    }

    const FIELD_NAMES = { name: '名稱', no: '圖鑑編號', element: '屬性', kind: '類別', debut: '第一次推出', aliases: '別名', poolAliases: '卡池別名', forms: '形態', form: '階段', tr: '譯名' };
    // 衝突 (mergeCharacter、resolveEdits 的 conflicts) 給管理員看的說明
    function conflictText({ field, current, wanted, reason, addName }) {
        if (field === 'merged') return '合併還沒生效（和名冊衝突），請再按一次「合併過去」';
        const prefix = addName ? `「${addName}」待新增的資料：` : '';
        if (field === 'character') return `${prefix}修改還沒套用：${reason}`;
        if (field === 'pool' || field === 'unpool') {
            const variant = Object.hasOwn(wanted, 'variant') ? `・${wanted.variant || '一般版'}` : '';
            return `「${wanted.pool}」（${wanted.month}${variant}）還沒${field === 'pool' ? '加入' : '拿掉'}：${reason}`;
        }
        const show = (key, v) => {
            if (v === undefined || v === null || v === '') return '（沒有）';
            if (key === 'kind') return KINDS[v] || v;
            if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : x.name || x.tr || x.form || x.no)).join('、') || '（沒有）';
            if (key === 'poolAliases' && typeof v === 'object') return Object.entries(v).map(([pool, names]) => `${pool}：${[].concat(names).join('、')}`).join('；');
            return typeof v === 'object' ? v.name || v.tr || v.form || v.no || '（沒有）' : v;
        };
        const part = /^forms\[(.*)\](?:\.(\w+))?$/.exec(field);
        const key = part ? part[2] || 'forms' : field;
        const label = part ? `形態「${part[1]}」${part[2] ? `的${FIELD_NAMES[part[2]] || part[2]}` : ''}` : FIELD_NAMES[field] || field;
        return `${prefix}${label}和名冊不同，還沒套用（名冊：${show(key, current)}；你的：${show(key, wanted)}）`;
    }

    // 每隻角色的狀況，依嚴重程度排序。回傳 [{ character, issues: [{ type, text }] }]，有狀況的在前
    //   options.inPool(name)：這個名稱在不在任何卡池裡
    //   options.similarOf：Map<名稱, [只差一個字的其他名稱]> (catalog.js 的 findSimilarNames)
    //   options.conflicts：applyEdits 的 conflicts
    //   options.recordNames：抽卡紀錄裡的角色名稱 (名冊沒有的會另外列出來，character.id 是空字串、missing: true)
    const ISSUE_ORDER = ['conflict', 'new', 'missing', 'nopool', 'noelement', 'similar'];
    function rosterIssues(data, options = {}) {
        const { byKey } = indexRoster(data);
        const distinct = new Set(((data && data.distinct) || []).map(([a, b]) => pairKey(a, b)));
        const inPool = options.inPool || (() => false);
        const similarOf = options.similarOf || new Map();
        const rows = listOf(data).map((c) => {
            const issues = (options.conflicts || []).filter((x) => c.id ? x.id === c.id : c.pending && !x.id && poolKey(x.name) === poolKey(c.name))
                .map((x) => ({ type: 'conflict', text: conflictText(x), ...(x.addName ? { addName: x.addName } : {}) }));
            if (c.new) issues.push({ type: 'new', text: '爬蟲新增，請確認不是既有角色的另一種寫法' });
            if (c.pending) issues.push({ type: 'pending', text: '已加進名冊，等爬蟲下次執行時編號' });
            if ((c.kind === 'limited' || c.kind === 'period') && !namesOf(c).some((n) => inPool(n))) {
                issues.push({ type: 'nopool', text: `${KINDS[c.kind]}，還沒有卡池資料` });
            }
            if (!c.element) issues.push({ type: 'noelement', text: '沒有屬性，名稱不會上色' });
            const others = (similarOf.get(c.name) || []).map((n) => byKey.get(poolKey(n)))
                .filter((o) => o && o !== c && !(c.id && o.id && distinct.has(pairKey(c.id, o.id))));
            if (others.length) issues.push({ type: 'similar', text: `和「${others.map((o) => o.name).join('」「')}」只差一個字，請確認是不是同一隻`, others: others.map((o) => o.id).filter(Boolean) });
            return { character: c, issues };
        });
        const seen = new Set();
        (options.recordNames || []).forEach((name) => {
            const key = poolKey(name);
            if (!key || seen.has(key) || byKey.has(key)) return;
            seen.add(key);
            rows.push({ character: { id: '', name: clean(name), missing: true }, issues: [{ type: 'missing', text: '抽卡紀錄裡有這個名稱，名冊和屬性表都沒有（★6 限定／期間限定、★5／★6 合作就加進名冊；常駐、本家 ★5、★4、合作禮包就標成常駐；打錯字用名稱修正）' }] });
        });
        const rank = (r) => {
            const ranks = r.issues.map((i) => ISSUE_ORDER.indexOf(i.type)).filter((i) => i >= 0);
            return ranks.length ? Math.min(...ranks) : ISSUE_ORDER.length;
        };
        return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
    }

    const hasDexNumbers = (c) => !!c.no || (Array.isArray(c.forms) && c.forms.some((f) => f && f.no));

    const api = {
        ID_RE, KINDS, FORMS, NOTE, namesOf, displayForms, displayName, indexRoster, findCharacter, nextId, addCharacter,
        poolsToNames, poolsToIds, rosterOverrides, rosterElements, applyElements, moveRosterElements, formatRoster,
        readEdits, mergeTarget, cleanCharacter, applyEdits, applyOp, foldEdits, pruneEdits, rosterIssues, hasDexNumbers,
        applyPoolEdits, poolEditConflicts, poolVersions, poolVariant, nameClash, outsideRows, conflictText
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.Roster = api;
})(this);
