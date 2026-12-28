// =====================================================
// 卡池：活動 → 可以抽到的角色 (純函式，不碰 DOM)
// 瀏覽器：window.CharacterPools；Node (測試)：require('./pools.js')
//
// 抽卡統計會從 /monster-strike-gacha-data/pools.js 載入這支檔案和 pools.json，
// 選好活動後把卡池角色列成按鈕。改動函式名稱或 pools.json 格式時，抽卡統計要一起確認。
// characterKey(index, name, fallback)：用角色編號分組，查不到時沿用原名稱鍵 (預設去掉同名編號與註記)。
// 名稱修正的來源若是名冊本名，且修正目標在名冊查無對應角色，仍以來源的名冊角色為準；要更改本名應直接編輯名冊。
// characterNames(index, name)：列出本名、形態名稱、別名供搜尋；查不到時回傳 [name]。
// =====================================================
(function (root) {
    'use strict';

    // 比對用的名稱：全形英數轉半形、去掉空白與間隔號、不分大小寫、拿掉結尾標點
    //   「彩・獸神祭」→「彩獸神祭」、「惠比天少女組。」→「惠比天少女組」、「Midnight Party」→「midnightparty」
    function poolKey(name) {
        const key = String(name || '')
            .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
            .replace(/[Ⅰ-ⅿ]/g, (c) => c.normalize('NFKC'))   // 官網同一隻有時寫「海盜Ⅱ」、有時寫「海盜 II」
            .replace(/[\s·・‧•.]/g, '')
            .toLowerCase();
        let end = key.length;   // 從尾端往前去標點，標點很長也只看一遍
        while (end > 0 && '。，,、!?'.includes(key[end - 1])) end--;
        return key.slice(0, end);
    }

    // pools.json → [{ pool, kind, match: [[關鍵字...]], months: ['YYYY-MM'...], chars }]
    //   kind：limited (常設轉蛋活動的限定角色) | collab (合作活動的角色)
    //   match：活動名稱含有其中一組的「全部」關鍵字就算這個卡池，例如 "世代+2015"；省略時用卡池名稱
    //          "=名稱" 表示活動名稱 (去掉開頭的年月) 要和它完全相同。一篇公告同時開好幾個卡池時用
    //          "年-月月=名稱" (例 "2026-12月=五等分的新娘")：活動年月也要相同。同一篇公告的轉蛋名稱互相包含
    //          (「怪物彈珠聖誕節×五等分的新娘」和「五等分的新娘」) 時用，別的年份同名活動不會對到
    //          (「怪物彈珠世代」同時開 2019、2018…各年份的卡池：各年份那個月的版本都加上 "=怪物彈珠世代")
    //   months：限定卡池用。這個名單是哪幾個月的活動 (取自那期官網公告)，例如 ["2024-09"]。
    //           同一個卡池每期的角色不同 (新增限定角色、移到別的卡池)，所以每期公告各自一個版本；
    //           名單相同的期數共用一個版本。活動只用「自己那個月」的版本，不會沿用別期的名單，
    //           沒有那個月的版本時不顯示這個卡池 (寧可沒有，也不要顯示錯的)。
    //           沒有 months 的是預設版本 (官網限定角色名單)，只用來標出角色屬於哪個限定卡池。
    //           舊格式的 since ("YYYY-MM") 當成 months: [since] 讀
    //   rerun：合作卡池用。true = 那期合作活動同時複刻的前幾彈 (卡池名稱是「主卡池・複刻 N」)，畫面上和這期的新角色分開顯示
    //   label：選填。複刻的卡池在畫面上的標題 (「第1彈」，或那個轉蛋自己的名稱)，沒有時顯示卡池名稱
    //   variant：選填。同一個月有兩個名單不同的同名轉蛋時，活動名稱含有這段文字的才用這個版本
    //   chars：角色名冊 (characters.json) 的編號，例如 "c0012"。讀進來時換成名稱：
    //          用傳入的 names ({ 編號: 名稱 })，沒有傳時用 pools.json 自己附的 names (寫檔時從名冊產生)。
    //          查不到名稱的編號會略過；不是編號的字串當成名稱 (舊格式)
    const ID_RE = /^c\d{4,}$/;
    const MONTH_RE = /^\d{4}-\d{2}$/;
    function readMonths(p) {
        const list = Array.isArray(p.months) ? p.months : (typeof p.since === 'string' ? [p.since] : []);
        return [...new Set(list.filter((m) => typeof m === 'string' && MONTH_RE.test(m)))].sort();
    }
    function readPools(data, names, options = {}) {
        const list = data && Array.isArray(data.pools) ? data.pools : [];
        const nameOf = names || (data && data.names) || {};
        const toName = (c) => (ID_RE.test(c) ? String(nameOf[c] || '').trim() : c);
        return list
            .filter((p) => p && typeof p.pool === 'string' && Array.isArray(p.chars)
                && (p.kind === 'limited' || p.kind === 'collab' || p.kind === 'lineup'))
            .map((p) => ({
                pool: p.pool,
                kind: p.kind,
                match: (Array.isArray(p.match) && p.match.length > 0 ? p.match : [p.pool])
                    .map((m) => {
                        const text = String(m);
                        // "年-月月=名稱" (2026-12-18 起)：活動年月相同，而且去掉年月後的名稱完全相同 → ['=名稱', '年-月月']
                        const dated = text.match(/^(\d{4}-\d{1,2}月)=(.+)$/);
                        if (dated) return ['=' + poolKey(dated[2]), poolKey(dated[1])];
                        return text.startsWith('=') ? ['=' + poolKey(text.slice(1))] : text.split('+').map(poolKey).filter(Boolean);
                    })
                    .filter((parts) => parts.length > 0),
                months: readMonths(p),
                variant: typeof p.variant === 'string' ? p.variant.trim() : '',
                ...(options.rawVariant ? { rawVariant: typeof p.variant === 'string' ? p.variant : '' } : {}),
                rerun: p.rerun === true,
                ...(typeof p.source === 'string' ? { source: p.source } : {}),
                label: typeof p.label === 'string' ? p.label.trim() : '',
                chars: p.chars.filter((c) => typeof c === 'string' && c.trim()).map((c) => toName(c.trim())).filter(Boolean)
            }));
    }

    // 活動名稱開頭的年月：「2026-11月 彩獸神祭」→ "2026-11"；沒有時回傳空字串
    function eventMonth(eventName) {
        const m = String(eventName || '').trim().match(/^(\d{4})-(\d{1,2})月/);
        return m ? `${m[1]}-${m[2].padStart(2, '0')}` : '';
    }

    // 活動名稱對到的所有卡池 (含每個版本)，依 pools.json 的順序
    function matchingPools(pools, eventName) {
        const key = poolKey(eventName);
        if (!key) return [];
        // "=名稱"：活動名稱 (去掉開頭的年月) 要和它完全相同；"年-月月=名稱" 另外要活動年月相同
        const bare = poolKey(String(eventName || '').trim().replace(/^\d{4}-\d{1,2}月\s*/, ''));
        return pools.filter((p) => p.match.some((parts) => (parts[0][0] === '='
            ? parts[0].slice(1) === bare && parts.slice(1).every((part) => key.startsWith(part))
            : parts.every((part) => key.includes(part)))));
    }

    // 限定卡池在這個月、這場活動要用的版本 (沒有時回傳 null)
    //   同一個月有兩個名單不同的同名轉蛋時 (一般的激獸神祭和「怪物彈珠動畫 特別版！激獸神祭」)，
    //   其中一個版本會有 variant：活動名稱含有 variant 的用那個版本，其他活動用沒有 variant 的版本
    function limitedVersion(pools, pool, month, eventName) {
        if (!month) return null;
        const key = poolKey(eventName);
        const versions = pools.filter((v) => v.pool === pool && v.kind === 'limited' && v.months.includes(month));
        const special = versions.filter((v) => v.variant && key.includes(poolKey(v.variant)))
            .sort((a, b) => b.variant.length - a.variant.length)[0];
        return special || versions.find((v) => !v.variant) || null;
    }

    // 活動名稱 → 這期的卡池 (合作在前，同類依 pools.json 的順序)
    //   合作卡池：match 本身帶年月，對到就算
    //   限定卡池：只用 months 含有活動年月的版本 (見 readPools 的說明)
    //   「2025-10月 超獸神祭×鬼滅之刃」→ [鬼滅之刃 (collab), 超獸神祭 (limited，有 2025-10 的版本時)]
    //   lineup (只屬於那一場活動的大名單，全明星、α轉蛋…) 要呼叫端傳 { lineup: true } 才給：
    //   還沒有大名單畫面的舊版抽卡統計，才不會把一百多隻全部攤開
    function poolsForEvent(pools, eventName, options = {}) {
        const month = eventMonth(eventName);
        const found = [];
        const seen = new Set();
        matchingPools(pools, eventName).forEach((p) => {
            if (seen.has(p.kind + '\u0000' + p.pool)) return;
            const use = p.kind !== 'limited' ? p : limitedVersion(pools, p.pool, month, eventName);
            if (!use) return;
            seen.add(p.kind + '\u0000' + p.pool);
            found.push(use);
        });
        return [...found.filter((p) => p.kind === 'collab'), ...found.filter((p) => p.kind === 'limited'),
            ...(options.lineup ? found.filter((p) => p.kind === 'lineup') : [])];
    }

    const isSpecialLimitedPool = (name) => /世代|精選角色/.test(name);

    function poolSourceDate(source, section = 'news') {
        const match = String(source || '').match(/\/(tips|news)\/(\d{4})(0[1-9]|1[0-2])(\d{2})(?!\d)/);
        return match && match[1] === section ? match.slice(2).join('-') : '';
    }

    // 角色名稱 → 它所在的限定卡池 (不在名單上回傳空字串)
    //   先看預設版本 (官網限定角色名單，每隻角色只屬於一個卡池)；
    //   預設版本沒有的角色 (之後才登場) 再看各期版本：常設祭典 (有預設版本) 優先，再來是最早的月份、名單短的。
    //   各期版本是「那期轉蛋抽得到的角色」，可能包含其他祭典的限定角色，所以不能先看
    function buildLimitedLookup(pools) {
        const byKey = new Map();
        const limited = pools.filter((p) => p.kind === 'limited');
        const add = (p) => p.chars.forEach((name) => {
            const key = poolKey(name);
            if (key && !byKey.has(key)) byKey.set(key, p.pool);
        });
        limited.filter((p) => p.months.length === 0).forEach(add);
        // 有預設版本的常設祭典優先 (新祭典的名單常混著別的祭典的角色)，再來是最早的月份、名單短的
        const regular = new Set(limited.filter((p) => p.months.length === 0).map((p) => p.pool));
        limited.filter((p) => p.months.length > 0)
            .sort((a, b) => (regular.has(b.pool) - regular.has(a.pool))
                || a.months[0].localeCompare(b.months[0]) || a.chars.length - b.chars.length)
            .forEach(add);
        // 檢查官網名單之後的最新一期，確認角色是否移到另一個常設卡池。
        const permanent = new Map();
        limited.forEach((p) => {
            if (p.months.length || isSpecialLimitedPool(p.pool) || permanent.has(p.pool)) return;
            permanent.set(p.pool, { baseline: poolSourceDate(p.source, 'tips').slice(0, 7), month: '', names: new Set(), first: new Map() });
        });
        limited.forEach((p) => {
            const info = permanent.get(p.pool);
            if (!info || !p.months.length) return;
            const names = p.chars.map(poolKey);
            const earliest = p.months[0];
            const latest = p.months[p.months.length - 1];
            names.forEach((key) => {
                if (!info.first.has(key) || earliest < info.first.get(key)) info.first.set(key, earliest);
            });
            if (latest >= info.month) {
                info.month = latest;
                info.names = new Set(names);
            }
        });
        byKey.forEach((home, key) => {
            const current = permanent.get(home);
            if (!current || !current.baseline || current.month <= current.baseline || current.names.has(key)) return;
            const candidates = [...permanent].filter(([, info]) => info.month > current.baseline && info.names.has(key));
            candidates.sort(([, a], [, b]) => b.month.localeCompare(a.month) || b.first.get(key).localeCompare(a.first.get(key)));
            if (candidates.length) byKey.set(key, candidates[0][0]);
        });
        return (name) => byKey.get(poolKey(name)) || '';
    }

    // 合作卡池的月份：比對條件裡最早的活動年月 (公告常在前一個月發)，沒有寫年月時用公告日期
    function collabMonth(pool) {
        const months = pool.match.flat().map((part) => eventMonth(part.replace(/^=/, ''))).filter(Boolean).sort();
        return months[0] || poolSourceDate(pool.source).slice(0, 7);
    }

    // 角色名稱 → 第一次推出的時間與來源
    function buildDebutLookup(pools, roster) {
        const index = buildCharacterIndex(roster);
        const characters = Array.isArray(roster?.characters) ? roster.characters : [];
        const manual = new Map(characters.filter((c) => c && c.debut).map((c) => [poolKey(c.name), c.debut]));
        const defaults = new Set();
        const firstVersion = new Map();
        const generations = new Map();
        const appearances = new Map();
        pools.forEach((p) => {
            if (p.kind !== 'limited' || p.months.length) return;
            defaults.add(p.pool);
            const year = p.pool.match(/世代\s*(20\d{2})\s*$/);
            if (year) p.chars.forEach((name) => {
                const key = poolKey(name);
                if (!generations.has(key)) generations.set(key, year[1]);
            });
        });
        pools.forEach((p) => {
            if (isSpecialLimitedPool(p.pool)) return;
            const month = p.kind === 'limited' ? p.months[0] : collabMonth(p);
            if (!month) return;
            if (p.kind === 'limited' && (!firstVersion.has(p.pool) || month < firstVersion.get(p.pool))) firstVersion.set(p.pool, month);
            p.chars.forEach((name) => {
                const key = poolKey(name);
                if (!appearances.has(key) || month < appearances.get(key).month) appearances.set(key, { pool: p, month });
            });
        });
        return (name) => {
            const character = lookupCharacter(index, name);
            const key = poolKey(character ? character.name : baseCharacterName(name));
            const debut = manual.get(key);
            if (debut) return { date: debut, source: 'roster' };
            const first = appearances.get(key);
            if (first) {
                const { pool: p, month } = first;
                const known = p.kind === 'collab' || !defaults.has(p.pool)
                    ? !p.pool.includes('複刻')
                    : month >= '2023-04' && month > firstVersion.get(p.pool);
                if (known) return { date: month, source: 'pool' };
            }
            const year = generations.get(key);
            return year ? { date: year, source: 'generation' } : { date: '', source: '' };
        };
    }

    // 期間限定的卡池：特定活動或節日才開的轉蛋 (聖誕節、暑假、新娘、學院)，不像祭典每個月都有。
    //   期間限定也是限定，只是畫面上標「期間限定」。其他沒有預設版本的卡池不確定，照一般的限定顯示
    const PERIOD_POOL_RE = /聖誕|暑假|新娘|學院/;
    const isPeriodPool = (pool) => PERIOD_POOL_RE.test(String(pool || ''));

    // =====================================================
    // 名稱修正 (Firestore shared/characters，管理員維護，所有人可讀)
    //   { renames: [{ from, to }], distinct: [{ a, b }] }
    //   renames：抽卡紀錄裡寫錯的名稱 → 正確名稱 (只影響顯示，不改寫紀錄)
    //   distinct：「疑似相同」但確認是不同角色的兩個名稱，不再提示
    // =====================================================
    const cleanName = (n) => (typeof n === 'string' ? n.trim() : '');
    const pairKey = (a, b) => [a, b].sort().join('\u0000');

    function readNameFixes(data) {
        const renames = new Map();
        const distinct = new Set();
        (data && Array.isArray(data.renames) ? data.renames : []).forEach((r) => {
            const from = cleanName(r && r.from);
            const to = cleanName(r && r.to);
            if (from && to && from !== to) renames.set(from, to);
        });
        (data && Array.isArray(data.distinct) ? data.distinct : []).forEach((d) => {
            const a = cleanName(d && d.a);
            const b = cleanName(d && d.b);
            if (a && b && a !== b) distinct.add(pairKey(a, b));
        });
        return { renames, distinct };
    }

    // 名稱 → 修正後的名稱 (可以連續修正 A→B→C；繞回自己時停在原本的名稱)
    function resolveName(fixes, name) {
        let current = name;
        const seen = new Set([current]);
        while (fixes && fixes.renames.has(current)) {
            const next = fixes.renames.get(current);
            if (seen.has(next)) return name;
            seen.add(next);
            current = next;
        }
        return current;
    }

    const isDistinct = (fixes, a, b) => !!fixes && fixes.distinct.has(pairKey(a, b));

    // 在 shared/characters 的資料上套用一個修改，回傳新的資料 (不改動傳入的物件)
    //   { type: 'rename', from, to }：from 改顯示成 to
    //   { type: 'unrename', from }：取消 from 的修正
    //   { type: 'distinct', a, b } / { type: 'undistinct', a, b }：標記 / 取消「不同角色」
    // 不合理的修改 (空白名稱、改成自己、會繞回自己) 會丟出錯誤，訊息可以直接顯示給使用者
    function applyNameFix(data, op) {
        const renames = (data && Array.isArray(data.renames) ? data.renames : [])
            .filter((r) => r && cleanName(r.from) && cleanName(r.to)).map((r) => ({ from: cleanName(r.from), to: cleanName(r.to) }));
        let distinct = (data && Array.isArray(data.distinct) ? data.distinct : [])
            .filter((d) => d && cleanName(d.a) && cleanName(d.b)).map((d) => ({ a: cleanName(d.a), b: cleanName(d.b) }));
        const type = op && op.type;

        if (type === 'rename') {
            const from = cleanName(op.from);
            const to = cleanName(op.to);
            if (!from || !to) throw new Error('名稱不能是空白');
            if (from === to) throw new Error('新名稱和原本的名稱一樣');
            const next = renames.filter((r) => r.from !== from);
            next.push({ from, to });
            // from 有修正卻解析回自己 = 形成循環 (例如原本就有 to → from)
            if (resolveName(readNameFixes({ renames: next }), from) === from) {
                throw new Error(`「${to}」已經被修正成其他名稱，會繞回「${from}」`);
            }
            // 兩個名稱合併成同一隻後，「不同角色」的標記就沒有意義了
            distinct = distinct.filter((d) => pairKey(d.a, d.b) !== pairKey(from, to));
            return { renames: next, distinct };
        }
        if (type === 'unrename') {
            const from = cleanName(op.from);
            return { renames: renames.filter((r) => r.from !== from), distinct };
        }
        if (type === 'distinct' || type === 'undistinct') {
            const a = cleanName(op.a);
            const b = cleanName(op.b);
            if (!a || !b || a === b) throw new Error('要選兩個不同的名稱');
            const rest = distinct.filter((d) => pairKey(d.a, d.b) !== pairKey(a, b));
            return { renames, distinct: type === 'distinct' ? [...rest, { a, b }] : rest };
        }
        throw new Error('不認得的修改');
    }

    // =====================================================
    // 抽卡紀錄與果實分配裡的角色名稱：結尾可能有同名編號「-2」和果實分配的註記「(擊種)」
    //   「虹夏-2(擊種)」→ base「虹夏」、suffix「-2(擊種)」
    //   抽卡統計 (notes.js、script.js) 和果實分配都用這裡的規則，改規則只改這裡
    // =====================================================
    const CHARACTER_NOTE_TAGS = ['同族', '戰型', '擊種', '雙削'];
    const NAME_SUFFIX_RE = new RegExp(String.raw`^(.*?)((?:-\d+)?(?:\s*[(（](?:${CHARACTER_NOTE_TAGS.join('|')})[)）])?)$`);

    // 名稱 → { base, suffix }，兩個都去掉前後空白
    function splitCharacterName(name) {
        const text = typeof name === 'string' ? name : (name == null ? '' : String(name));
        const m = text.match(NAME_SUFFIX_RE);
        return m ? { base: m[1].trim(), suffix: m[2].trim() } : { base: text.trim(), suffix: '' };
    }

    // 拿掉同名編號與註記後的名稱：「虹夏-2(擊種)」→「虹夏」
    const baseCharacterName = (name) => splitCharacterName(name).base;

    // 套用名稱修正 (shared/characters)，保留同名編號與註記：「砲姐-2(擊種)」→「御坂美琴-2(擊種)」
    //   新名稱裡的空白拿掉 (抽卡紀錄用空白分隔角色)；沒有修正 (或繞回自己) 時原樣回傳
    function fixCharacterName(fixes, name) {
        const { base, suffix } = splitCharacterName(name);
        if (!base) return name;
        const resolved = resolveName(fixes, base);
        if (resolved === base) return name;
        return resolved.replace(/\s+/g, '') + suffix;
    }

    // =====================================================
    // 共用的角色查詢：各工具用名稱找名冊 (characters.json) 裡的角色，之後可以用 id 跨工具連結同一隻角色
    //   buildCharacterIndex(roster, { fixes })：roster 是 characters.json 的內容；fixes 是 readNameFixes 的結果 (選填)
    //   lookupCharacter(index, name) → { id, name, element, kind, forms } 或 null
    //     - 先拿掉同名編號與註記 (「洛基-2」「洛基(同族)」→「洛基」)，再套名稱修正 (舊名 → 新名)，最後用名稱、別名、各形態的名稱比對
    //       (比對規則同 poolKey：忽略空白、間隔號、全形半形、大小寫)
    //     - forms 是名冊的形態資料，只能讀不可改
    //     - element、kind 沒有時是空字串；名冊只放 ★6 的限定、期間限定，★5、★6 的合作角色，常駐等其他角色 (elements.json) 一律回傳 null，
    //       呼叫端照常顯示名稱、不連結。角色之後補進名冊，重新讀取時就自動連上
    //   已知限制：同名不同版本 (本家的「紫苑」和史萊姆合作的「紫苑」) 只用名稱分不出來，名冊裡有哪一隻就回傳哪一隻；
    //   只在某個卡池才算的寫法 (poolAliases) 不比對
    // =====================================================
    function buildCharacterIndex(roster, options = {}) {
        const byKey = new Map();
        const namesById = new Map();
        const list = roster && Array.isArray(roster.characters) ? roster.characters : [];
        list.forEach((c) => {
            if (!c || !c.id || !c.name) return;
            const entry = { id: c.id, name: c.name, element: c.element || '', kind: c.kind || '', forms: formsOf(c) };
            const names = [c.name, ...entry.forms.map((f) => f.name), ...(Array.isArray(c.aliases) ? c.aliases : [])]
                .filter((name) => typeof name === 'string' && name.trim());
            namesById.set(c.id, [...new Set(names)]);
            names.forEach((n) => {
                const key = poolKey(n);
                if (key && !byKey.has(key)) byKey.set(key, entry);   // 名冊不會有兩隻用同一個名稱 (roster.js 會擋)；萬一有，先出現的為準
            });
        });
        return { byKey, namesById, fixes: options.fixes || null };
    }

    function lookupCharacter(index, name) {
        if (!index || !index.byKey) return null;
        const base = baseCharacterName(name);
        if (!base) return null;
        const find = (n) => index.byKey.get(poolKey(n)) || null;
        const fixed = resolveName(index.fixes, base);
        return find(fixed) || (fixed !== base ? find(base) : null);
    }

    function characterKey(index, name, fallback = baseCharacterName(name)) {
        const character = lookupCharacter(index, name);
        return character ? 'cid:' + character.id : fallback;
    }

    function characterNames(index, name) {
        const character = lookupCharacter(index, name);
        return index?.namesById?.get(character?.id)?.slice() || [name];
    }

    // =====================================================
    // 角色名稱顯示：只換畫面文字，不可回填輸入框、紀錄、存檔、匯出、比對或搜尋鍵
    //   設定存 localStorage 'ms.shared.nameMode' (純字串，各工具共用)，選 base 也要寫入；
    //   讀不到才看舊鍵 characters_name_mode_v1 (只讀不刪)，都沒有或不認得就是 base
    // =====================================================
    const NAME_MODE_KEY = 'ms.shared.nameMode';
    const NAME_MODE_OLD_KEY = 'characters_name_mode_v1';
    const NAME_MODES = [
        { value: 'base', label: '進化前' }, { value: '進化', label: '進化' }, { value: '神化', label: '神化' },
        { value: '獸神化', label: '獸神化' }, { value: '獸神化・改', label: '獸神化・改' },
        { value: '真獸神化', label: '真獸神化' }, { value: 'final', label: '最終形態' }
    ];
    // 這些階段沒有填名稱時，顯示名稱就是角色本名
    const BASE_FORMS = ['進化前', '獸神化前', '真獸神化前'];
    const trimText = (s) => (typeof s === 'string' ? s.trim() : '');
    const formsOf = (c) => (c && Array.isArray(c.forms) ? c.forms : []).filter((f) => f && typeof f === 'object');

    // get：讀設定的函式 (key → 字串或 null)；丟例外 (無痕模式等) 當作沒有設定
    function readNameMode(get) {
        let mode = null;
        try {
            mode = get(NAME_MODE_KEY);
            if (mode === null || mode === undefined) mode = get(NAME_MODE_OLD_KEY);
        } catch (e) { /* 用 base */ }
        return NAME_MODES.some((m) => m.value === mode) ? mode : 'base';
    }

    // 顯示用的形態列表 (只供顯示，不參與名稱比對) → [{ form, no, name, translated }]
    //   name：官方名稱優先，沒有就用 tr (translated: true)；「進化前」類階段都沒有時顯示角色本名；其他沒有就是空字串
    function displayForms(c) {
        return formsOf(c).map((f) => {
            const official = trimText(f.name);
            const tr = trimText(f.tr);
            const form = trimText(f.form);
            const name = official || tr || (BASE_FORMS.includes(form) ? trimText(c.name) : '');
            return { form, no: f.no || null, name, translated: !official && !!tr };
        });
    }

    // 指定形態的名稱 → { name, translated } 或 null (沒有那個形態)。mode 'final'：最後一個有名稱或譯名的形態；
    //   其他是階段 (「獸神化」等)：那個階段的名稱，同階段有好幾個時取最後一個
    function formName(c, mode) {
        if (!NAME_MODES.some((m) => m.value === mode) || mode === 'base') return null;
        const forms = formsOf(c).filter((f) => (trimText(f.name) || trimText(f.tr))
            && (mode === 'final' || trimText(f.form) === mode));
        const last = forms[forms.length - 1];
        if (!last) return null;
        return trimText(last.name) ? { name: trimText(last.name), translated: false } : { name: trimText(last.tr), translated: true };
    }

    // 角色要顯示的名稱 → { name, translated }；'base' 或角色沒有那個形態就用本名
    const displayName = (c, mode) => formName(c, mode) || { name: trimText(c && c.name), translated: false };

    // 各工具把存的名稱換成要顯示的名稱 → { name, translated }，保留同名編號與註記：「惠比壽-2(同族)」→「福運之神 惠比壽-2(同族)」
    //   mode 是 base 或不認得、名冊查不到、沒有那個形態：原樣回傳輸入的名稱
    function displayCharacterName(index, name, mode) {
        const shown = formName(lookupCharacter(index, name), mode);
        return shown ? { name: shown.name + splitCharacterName(name).suffix, translated: shown.translated } : { name, translated: false };
    }

    const api = {
        poolKey, readPools, eventMonth, matchingPools, poolsForEvent, buildLimitedLookup, buildDebutLookup, isPeriodPool,
        isSpecialLimitedPool, poolSourceDate,
        readNameFixes, resolveName, isDistinct, applyNameFix,
        CHARACTER_NOTE_TAGS, splitCharacterName, baseCharacterName, fixCharacterName,
        buildCharacterIndex, lookupCharacter, characterKey, characterNames,
        NAME_MODES, NAME_MODE_KEY, readNameMode, displayForms, displayName, displayCharacterName
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.CharacterPools = api;
})(this);
