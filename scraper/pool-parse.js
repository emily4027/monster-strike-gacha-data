// 官網公告 → 卡池 (pools.json) 的解析與更新：純函式，不連網路、不寫檔 (有自動化測試，見 tests/pool-parse.test.js)
//
// 規則 (使用者確認過)：
//   - 祭典等本家轉蛋：公告表格「「X」限定角色」「轉出對象限定角色」「轉出對象期間限定角色」下面的角色都算這期卡池
//   - 限定角色表前面「▼轉出機率特別UP角色：」裡註明轉出形態的角色 (「享受年菜的慈愛天使 瑪娜（只會轉出「獸神化・改」形態）」)
//     是那期才有的特別造型，表格沒列，也算這期卡池
//   - 季節限定等新系列轉蛋 (聖誕節、暑假、新娘、學院…)：公告沒有限定角色表，角色寫在「新登場角色介紹」
//     或「「X」轉蛋活動現身」段落下面的小標題 (「★6 稱號 名稱α（獸神化後）」)，取獸神化前的名稱
//     只收限定角色 (名稱有 α、期間限定角色段落裡的、名冊標成期間限定的)，其他當成常駐不收 (headingListLimited)
//   - 合作活動：標題有「轉蛋「…」」的段落裡的角色表，收稀有度「★6（獸神化前）」和「★5」的角色 (★4 不收)
//   - 卡池依每期公告各自一個版本：限定卡池的版本記下它是哪幾個月 (months)，活動只用自己那個月的版本。
//     名單和某一期相同時把月份加進那個版本；同一個月已經有不同名單的版本時不寫，只標出來
//   - 合作卡池依「年-月月+作品名」對應單一期活動，名單不同時直接改那一筆
//   - lineup 是單場活動的摺疊名單，依「年-月月=活動全名」對應，常駐保留名稱
//   - 名稱和既有角色相似但不同 (只差一個中文字) 時標出來，不自己判斷成同一隻
//   - 解析不確定 (格式不同、找不到★6、名單黏在一起拆不開、段落不只一個) 時只標出來，不寫入
'use strict';

const { poolKey, readPools, matchingPools, poolsForEvent, eventMonth } = require('../pools.js');
const { differsByOneCjk } = require('../js/catalog.js');
const { matchKey, htmlToLines, findPeriod, dailyGachas, dailySection } = require('./parse.js');

// ---- HTML 小工具 ----
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeEntities(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, code) => {
        if (code[0] === '#') {
            const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            return Number.isFinite(n) ? String.fromCodePoint(n) : m;
        }
        return ENTITIES[code.toLowerCase()] !== undefined ? ENTITIES[code.toLowerCase()] : m;
    });
}
const BR = '\u0001';   // <br> 的暫時記號
const cellText = (html) => decodeEntities(String(html)
    .replace(/<br\s*\/?>/gi, BR)
    .replace(/<[^>]+>/g, ''));
const plainText = (html) => cellText(html).replace(new RegExp(BR, 'g'), ' ').replace(/\s+/g, ' ').trim();

// <table> → [[{ tag: 'th'|'td', html }]]
function tableRows(tableHtml) {
    return [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) =>
        [...row[1].matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) => ({ tag: c[1].toLowerCase(), html: c[2] })));
}

// 一格角色名單 → 名稱陣列
//   官網用全形空白或換行分隔；名稱本身可能有半形空白 (「新年魔術王 所羅門」)，
//   所以有全形空白或換行時只用它們切，都沒有時才用半形空白切
function splitNameCell(html) {
    const text = cellText(html).replace(/ /g, ' ');
    const wide = /[　\u0001]/.test(text);
    return text.split(wide ? /[　\u0001]+/ : /\s+/)
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
}

// ---- 屬性 ----
// 文字顏色 → 屬性 (官網的限定角色名單用顏色標屬性：紅=火、藍=水、綠=木、橘黃=光、紫=闇)；灰、黑、白不算
function colorElement(color) {
    const c = String(color || '').trim().toLowerCase();
    let rgb = null;
    const m = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    const h6 = c.match(/^#([0-9a-f]{6})$/);
    const h3 = c.match(/^#([0-9a-f]{3})$/);
    if (m) rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
    else if (h6) rgb = [0, 2, 4].map((i) => parseInt(h6[1].slice(i, i + 2), 16));
    else if (h3) rgb = [...h3[1]].map((x) => parseInt(x + x, 16));
    if (!rgb) return '';
    const [r, g, b] = rgb.map((v) => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 0.2) return '';
    const d = max - min;
    let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue = (hue * 60 + 360) % 360;
    if (hue < 20 || hue >= 335) return '火';
    if (hue < 70) return '光';
    if (hue < 170) return '木';
    if (hue < 262) return '水';
    return '闇';
}

// 一格角色名單 → { 名稱: 屬性 } (依每個名稱第一個字的文字顏色)
function cellElements(html, singleName = false) {
    const chars = [];
    const stack = [];
    const re = /<br\s*\/?>|<(\/?)([a-z0-9]+)\b([^>]*)>|([^<]+)/gi;
    let m;
    while ((m = re.exec(String(html)))) {
        if (m[0].toLowerCase().startsWith('<br')) { chars.push({ ch: BR, color: '' }); continue; }
        if (m[2]) {
            if (m[1]) stack.pop();
            else if (!/\/\s*$/.test(m[3])) {
                const color = (m[3].match(/color\s*[:=]\s*["']?\s*(#[0-9a-f]{3,6}|rgba?\([^)]*\))/i) || [])[1] || '';
                stack.push(color || (stack.length ? stack[stack.length - 1] : ''));
            }
            continue;
        }
        const color = stack.length ? stack[stack.length - 1] : '';
        [...decodeEntities(m[4]).replace(/\u00a0/g, ' ')].forEach((ch) => chars.push({ ch, color }));
    }
    const text = chars.map((c) => c.ch).join('');
    const wide = singleName || /[\u3000\u0001]/.test(text);
    const isSep = (ch) => (wide ? ch === '\u3000' || ch === BR : /\s/.test(ch));
    const out = {};
    let name = '';
    let color = '';
    const flush = () => {
        const n = name.replace(/\s+/g, ' ').trim();
        const e = colorElement(color);
        if (n && e) out[n] = e;
        name = '';
        color = '';
    };
    chars.forEach((c) => {
        if (isSep(c.ch)) return flush();
        if (!name.trim() && c.ch.trim()) color = c.color;
        name += c.ch;
    });
    flush();
    return out;
}

// ---- 解析公告 ----
// 「「彩獸神祭」限定角色」「新年特別版「超獸神祭」限定角色」「轉出對象限定角色」「轉出對象期間限定角色」
// 「轉出對象的激獸神祭限定角色：」「轉出對象的期間限定角色」，或只寫「限定角色」
const LIMITED_HEADER_RE = /^(?:[^「」：:]*「([^「」]+)」|轉出對象的?([^「」：:]*?))?(?:期間)?限定角色[：:]?$/;
// 只寫「限定角色」的表：卡池名稱看前面最近的標題 (「「Zero Gravity LIVE!!」轉蛋活動開幕！」)
const GACHA_EVENT_HEADING_RE = /「([^「」]+)」\s*轉蛋活動/;
const ELEMENT_HEADER_RE = /^([火水木光闇])屬性$/;

// 限定角色表前面的「▼轉出機率特別UP角色：」名單裡，註明轉出形態的名稱 (那期才有的特別造型，表格裡沒有)：
//   「享受年菜的慈愛天使 瑪娜（只會轉出「獸神化・改」形態）」「惡魔女神 阿波羅（會以獸神化形態轉出）」→ 名稱
//   沒有註明形態的不算 (屬性祭典的機率 UP 角色是一般角色；「弁財天（聖誕節造型）」是說明不是名稱)；
//   「新年造型 潘朵拉」這種寫法是說明、不是角色名稱，也不算
const FORM_NOTE_RE = /^[・･\s]*(.+?)\s*[（(][^（）()]*(?:形態|型態)[^（）()]*[）)]$/;
function rateUpLines(leadHtml) {
    const text = decodeEntities(String(leadHtml).replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/\u00a0/g, ' ');
    const at = text.lastIndexOf('UP角色');
    if (at === -1) return [];
    return text.slice(at).split('▼')[0].split('\n').slice(1);
}
function rateUpSpecials(lines) {
    return lines
        .map((line) => line.trim().match(FORM_NOTE_RE))
        .filter(Boolean)
        .map((m) => m[1].replace(/\s+/g, ' ').trim())
        .filter((name) => !/^\S*造型\s/.test(name));
}

// 「介紹在轉蛋中登場的期間限定角色」段落 (到下一個標題為止) 裡的角色：
//   「光屬性 ★6 飛舞於球場之音樂的大天使 聖德芬<br>（獸神化・改）」→ { name, element }。名稱就是轉出來的那個形態 (特別造型)
//   gacha：段落前後「在轉蛋「激獸神祭」中登場」寫的轉蛋名稱 (沒有時空字串)
//   「新年造型的「莫比烏斯」和「久遠」期間限定登場！」段落 (2027-01 超獸神祭) 也一樣，只是沒寫屬性：
//   「★6 久遠：迎春<br>（真獸神化）」，屬性看文字顏色
const PERIOD_SECTION_RE = /轉蛋中登場的期間限定角色|造型的?「[^「」]+」(?:[和與及跟、]?\s*「[^「」]+」)*\s*期間限定登場/;
const PERIOD_CHAR_RE = /^(?:([火水木光闇])屬性\s*)?★6\s*(.+?)\s*[（(][^（）()]*(?:獸神化|神化|進化)[^（）()]*[）)]$/;
function periodSections(html) {
    const text = String(html);
    const headings = [...text.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)];
    return headings.flatMap((h, i) => {
        if (!PERIOD_SECTION_RE.test(plainText(h[2]))) return [];
        const start = h.index + h[0].length;
        const body = text.slice(start, i + 1 < headings.length ? headings[i + 1].index : text.length);
        const before = text.slice(i > 0 ? headings[i - 1].index : 0, h.index);
        const g = plainText(before + body).match(/轉蛋「([^「」]+)」/);
        const names = body.split(/<\/p>|<\/div>|<\/li>|\n/i).flatMap((part) => {
            const line = decodeEntities(part.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
            const m = line.match(PERIOD_CHAR_RE);
            return m ? [{ element: m[1] || Object.values(cellElements(part))[0] || '', name: m[2].trim() }] : [];
        });
        return names.length ? [{ gacha: g ? g[1].trim() : '', names }] : [];
    });
}

// 限定角色表：
//   limited：[{ header, poolName (「X」限定角色的 X，沒有時空字串), names }]
//   elements：{ 木: [...], 闇: [...] }，「木屬性」「闇屬性」這種依屬性分的名單
//             (合作祭典的公告有時只用屬性分，例如「綠色幻想×MIDNIGHT PARTY×藥師少女的獨語」)
function parseLimitedTables(html) {
    const limited = [];
    const elements = {};
    const elementOf = {};   // 名稱 → 屬性 (文字顏色、或「木屬性」這種表頭)
    let headingPool = '';   // 前面最近的「「X」轉蛋活動…」標題
    const specials = [];    // 表格前面「機率特別UP角色」裡的特別造型
    let previousEnd = 0;
    for (const token of String(html).matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>|<table\b[\s\S]*?<\/table>/gi)) {
        const lead = String(html).slice(previousEnd, token.index);
        previousEnd = token.index + token[0].length;
        if (token[1]) {
            const g = plainText(token[2]).match(GACHA_EVENT_HEADING_RE);
            headingPool = g ? g[1].trim() : '';
            continue;
        }
        const table = token[0];
        const lines = rateUpLines(lead);
        const forms = rateUpSpecials(lines);
        const upNames = new Set([...forms, ...lines.map((line) => line.replace(/^[・･\s]+/, '').replace(/\s+/g, ' ').trim())]);
        const before = limited.length;
        let current = null;
        for (const cells of tableRows(table)) {
            if (cells.length === 0) continue;
            if (cells.every((c) => c.tag === 'th') ||
                (cells.length === 1 && LIMITED_HEADER_RE.test(plainText(cells[0].html)))) {
                const header = plainText(cells.map((c) => c.html).join(''));
                const m = header.match(LIMITED_HEADER_RE);
                const e = header.match(ELEMENT_HEADER_RE);
                if (m) {
                    current = { header, poolName: (m[1] || m[2] || (header.replace(/[：:]$/, '') === '限定角色' ? headingPool : '') || '').trim(), names: [] };
                    limited.push(current);
                } else if (e) {
                    elements[e[1]] = elements[e[1]] || [];
                    current = { names: elements[e[1]], element: e[1] };
                } else {
                    current = null;
                }
                continue;
            }
            if (current) {
                cells.forEach((c) => {
                    // 整格與機率 UP 名單的一個名稱相符時，名單和屬性都保留名稱內的半形空白。
                    const text = cellText(c.html).trim();
                    const name = text.replace(/\s+/g, ' ');
                    const singleName = name.includes(' ') && !/[　\u0001]/.test(text) && upNames.has(name);
                    const names = singleName ? [name] : splitNameCell(c.html);
                    current.names.push(...names);
                    if (current.element) names.forEach((n) => { elementOf[n] = current.element; });
                    else Object.assign(elementOf, cellElements(c.html, singleName));
                });
            }
        }
        // 這張表前面的特別造型：記在這張表的第一份名單，全部讀完再加 (見下面)
        if (limited[before]) specials.push({ list: limited[before], names: forms, rateUp: true });
    }
    // 「介紹在轉蛋中登場的期間限定角色」段落：那期才有的特別造型 (「日本國家足球隊」造型的聖德芬)，表格裡沒有
    if (limited.length > 0) periodSections(html).forEach(({ gacha, names }) => {
        const list = limited.find((l) => gacha && poolKey(l.poolName) === poolKey(gacha)) || limited[0];
        specials.push({ list, names: names.map((n) => n.name) });
        names.forEach((n) => { if (n.element) elementOf[n.name] = n.element; });
    });
    // 特別造型加在名單最後。公告的名單裡已經有同一隻時不加：名稱相同，或這個名稱的每一段都在某個名稱裡
    // (官網漏字：「賜予神之光開啟天國者 MV」，後面的期間限定角色表是「賜予神之光開啟天國者 烏列爾 MV」)
    const listed = limited.flatMap((l) => l.names);
    const known = (n) => listed.some((x) => poolKey(x) === poolKey(n) || n.split(' ').every((part) => x.split(' ').includes(part)));
    specials.forEach(({ list, names, rateUp }) => names.forEach((n) => {
        if (known(n)) return;
        list.names.push(n);
        list.specials = [...(list.specials || []), n];
        if (rateUp) list.rateUp = [...(list.rateUp || []), n];
        listed.push(n);
    }));
    return { limited: limited.filter((l) => l.names.length > 0), elements, elementOf };   // (specials 已經加進 names)
}
const parseLimitedLists = (html) => parseLimitedTables(html).limited;

// 季節限定等新系列轉蛋的角色：寫在段落下面的小標題，不是表格
//   段落：「新登場角色介紹！」(卡池名稱看活動名稱)，或「「復刻！怪物彈珠聖誕節 2021」轉蛋活動現身！」(一篇公告好幾個轉蛋)
//   小標題：「★6 演技出色的婚禮之王 達太喵α（獸神化後）」→ 獸神化前的名稱「達太喵α」
//   → [{ header, poolName, names, fulls: [各名稱的獸神化後全名], guessed: [推測的名稱], fromHeadings: true }]
const NEW_CHARS_HEADING_RE = /新登場角色介紹/;
const GACHA_LIST_HEADING_RE = /^「([^「」]+)」\s*轉蛋活動(?:現身|開幕|登場|開跑|\s*[！!]?$)/;
const BARE_NAME_HEADING_RE = /^「([^「」]+)」$/;
const EVOLVED_HEADING_RE = /^★6\s*(.+?)\s*[（(]\s*(?:獸神化後|獸神化・改|真獸神化)\s*[）)]$/;
// 內文的名單：「★6 傳遞愛情的聖誕公主 茱麗葉（若轉出，會以獸神化・改形態出現）」→ 名稱就是轉出來的特別造型
const STAR6_LINE_RE = /^[・･\s]*★6\s*(.+?)\s*[（(][^（）()]*(?:形態|型態)[^（）()]*[）)]$/;

// 公告切成轉蛋段落：[{ header, poolName, body (標題後面到段落結束的 HTML), explicit (標題有寫「轉蛋活動」) }]
//   只寫「「X」」的標題：同一篇有別的「「Y」轉蛋活動」標題、而且下面有「UP角色」名單才當成段落
//   (2026-12 聖誕節 2019 那段漏寫「轉蛋活動」；冒險等其他介紹不算)
function headingSections(html) {
    const tokens = [...String(html).matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
        .map((t) => ({ depth: Number(t[1]), heading: plainText(t[2]), element: Object.values(cellElements(t[2]))[0] || '', start: t.index, end: t.index + t[0].length }));
    const siblings = new Set(tokens.filter((t) => GACHA_LIST_HEADING_RE.test(t.heading)).map((t) => t.depth));
    return tokens.flatMap((t, i) => {
        const named = t.heading.match(GACHA_LIST_HEADING_RE);
        const bare = named || !siblings.has(t.depth) ? null : t.heading.match(BARE_NAME_HEADING_RE);
        if (!named && !bare && !NEW_CHARS_HEADING_RE.test(t.heading)) return [];
        const isStart = (x) => NEW_CHARS_HEADING_RE.test(x.heading) || GACHA_LIST_HEADING_RE.test(x.heading);
        const next = tokens.slice(i + 1).find((x) => x.depth <= t.depth || isStart(x));
        const body = String(html).slice(t.end, next ? next.start : undefined);
        if (bare && !/UP角色/.test(plainText(body))) return [];
        return [{ header: t.heading, poolName: ((named || bare || [])[1] || '').trim(), explicit: !!named, body,
            headings: tokens.filter((x) => x.start >= t.end && (!next || x.start < next.start)).map((x) => ({ text: x.heading, element: x.element })) }];
    });
}

// 「▼轉出機率超UP角色：」下面的「・名稱」(2023-12 沒有「・」)：獸神化前的名稱，順序和下面的小標題相同
function rateUpNames(lines) {
    const at = lines.findIndex((l) => /UP角色/.test(l));
    if (at === -1) return [];
    const names = [];
    for (const line of lines.slice(at + 1)) {
        const m = line.match(/^[・･]\s*([^（）()「」]+)$/) || line.match(/^([^（）()「」★▼＊※，。！：]{1,16})$/);
        if (!m) break;
        names.push(m[1].trim());
    }
    return names;
}

// 回傳 { lists: 讀到名單的段落, gachas: [{ name, period }] 各個轉蛋 (名稱空字串＝新登場角色介紹), unread: [標題寫「轉蛋活動」但讀不到名單的名稱] }
function readHeadingSections(html) {
    const text = plainText(html);
    const quoted = new Set([...text.matchAll(/「([^「」]+)」/g)].map((m) => poolKey(m[1])));
    const runs = quotedRuns(text);
    const lists = [];
    const gachas = [];
    const unread = [];
    const elementOf = {};   // 小標題的文字顏色就是屬性 (紅字「★6 點綴聖夜的冒失女神 厄莉絲α」= 火)
    headingSections(html).forEach(({ header, poolName, explicit, body, headings }) => {
        const lines = htmlToLines(body);
        const list = { header, poolName, names: [], guessed: [], fromHeadings: true };
        const evolved = [];
        const up = rateUpNames(lines);
        const known = new Set([...quoted, ...up.map(poolKey)]);
        const elements = [];
        headings.forEach(({ text: heading, element }) => {
            const m = heading.match(EVOLVED_HEADING_RE);
            if (!m) return;
            const base = baseName(m[1], known);
            list.names.push(base.name);
            elements.push(element);
            list.fulls = [...(list.fulls || []), m[1]];
            evolved.push({ full: m[1], verified: base.verified });
            if (!base.verified) list.guessed.push(base.name);
        });
        if (!list.names.length && poolName) {
            list.names = [...new Set(lines.map((l) => l.match(STAR6_LINE_RE)).filter(Boolean).map((m) => m[1].trim()))];
            if (list.names.length) { list.specials = [...list.names]; list.fromText = true; }
        }
        if (!list.names.length && !explicit) return;
        const period = findPeriod(htmlToLines(body.split(/<h[1-6]\b/i)[0]));   // 只看第一個小標題之前，下面登入獎勵等的期間不算
        gachas.push({ name: poolName, ...(period ? { period } : {}) });
        if (!list.names.length) { unread.push(poolName); return; }
        // 這段自己的 UP 名單優先；對不上才用內文的，內文那串常是幾個轉蛋混著舉例
        const own = list.guessed.length && up.length ? matchByIntroOrder(list, evolved, [up]) : list;
        // 這段有 UP 名單卻對不上時，也不拿內文的來猜，留著推測的名稱讓管理員確認
        const final = own.guessed.length && !up.length ? matchByIntroOrder(own, evolved, runs) : own;
        elements.forEach((e, i) => { if (e && !elementOf[final.names[i]]) elementOf[final.names[i]] = e; });
        lists.push(final);
    });
    // 「「X」轉蛋活動現身」後面緊接「新登場角色介紹」：是同一個轉蛋，名單在後面那段
    const same = new Set(gachas.filter((g, i) => unread.includes(g.name) && gachas[i + 1] && !gachas[i + 1].name).map((g) => g.name));
    // 標題提到「X」和轉蛋、但不是認得的寫法 (「「X」轉蛋再現！」)：記在 unknown 讓管理員確認，不要無聲漏掉
    const seen = new Set(gachas.map((g) => matchKey(g.name)));
    const unknown = [...new Set([...String(html).matchAll(/<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
        .map((m) => plainText(m[2]).match(/「([^「」]+)」\s*(?:復刻)?\s*轉蛋(?!券|連打)/)).filter(Boolean).map((m) => m[1].trim()))]
        .filter((n) => n !== '特玉' && !seen.has(matchKey(n)));
    return { lists, gachas: gachas.filter((g) => !same.has(g.name)), unread: unread.filter((n) => !same.has(n)), unknown, elementOf };
}
const parseHeadingLists = (html) => readHeadingSections(html).lists;

// 內文裡一串並列的「」名稱：「三位新登場的角色「三途α」、「物干竿α」跟「機光院智世α」」→ [三途α, 物干竿α, 機光院智世α]
function quotedRuns(text) {
    const runs = [];
    for (const m of String(text).matchAll(/「[^「」]+」(?:\s*(?:、|，|,|跟|和|與|及|以及)\s*「[^「」]+」)+/g)) {
        runs.push([...m[0].matchAll(/「([^「」]+)」/g)].map((x) => x[1].trim()));
    }
    return runs;
}

// 獸神化後的名稱裡沒有獸神化前的名稱 (「MDT 婚禮革新者・生存α」其實是「機光院智世α」)：
// 用內文介紹新角色的那一串名稱，扣掉已經對到的，剩下的依順序對應推測的那幾個。
// 只有剛好一串對得上 (剩下的數量和推測的一樣，有對到的名稱時那串也要包含它) 才用，結果記在 ordered 讓管理員確認
function matchByIntroOrder(list, evolved, runs) {
    const verified = list.names.filter((_, i) => evolved[i].verified).map(poolKey);
    const unknown = evolved.map((e, i) => (e.verified ? -1 : i)).filter((i) => i >= 0);
    const fits = runs.map((run) => {
        const keys = run.map(poolKey);
        if (verified.length && !verified.some((k) => keys.includes(k))) return null;
        const rest = run.filter((n) => !verified.includes(poolKey(n)));
        return rest.length === unknown.length ? rest : null;
    }).filter(Boolean);
    const unique = [...new Map(fits.map((r) => [r.map(poolKey).join('|'), r])).values()];
    if (unique.length !== 1) return list;
    const names = [...list.names];
    const ordered = unknown.map((i, k) => {
        names[i] = unique[0][k];
        return { name: unique[0][k], from: evolved[i].full };
    });
    return { ...list, names, guessed: [], ordered };
}

// 獸神化後的名稱 (「稱號 名稱」「名稱：造型」) → 獸神化前的名稱
//   用公告內文裡「」引用過的名稱確認 (「達太喵α」「Two for all α」)；內文沒引用時用最後一段，verified = false
function baseName(full, quoted) {
    const parts = full.replace(/\s+/g, ' ').trim().split(' ');
    const candidates = [];
    for (let i = parts.length - 1; i >= 0; i--) candidates.push(parts.slice(i).join(' '));
    if (/[：:]/.test(full)) candidates.push(full.split(/[：:]/)[0].trim());
    const found = candidates.find((c) => !/^[αβ]$/.test(c) && quoted.has(poolKey(c)));
    if (found) return { name: found, verified: true };
    const last = /^[αβ]$/.test(parts[parts.length - 1]) && parts.length > 1 ? parts.slice(-2).join(' ') : parts[parts.length - 1];
    return { name: last, verified: false };
}

// 轉蛋段落的標題：「轉蛋「X」」「轉蛋《X》」，或沒有名稱的「…轉蛋開跑」(目錄那種有換行的標題不算)
const GACHA_NAME_RE = /轉蛋(?:「([^「」]+)」|《([^《》]+)》)/;
function gachaHeading(inner) {
    if (/<br/i.test(inner)) return null;
    const text = plainText(inner);
    if (/INDEX/i.test(text)) return null;
    const named = text.match(GACHA_NAME_RE);
    if (named) return { heading: text, gachaName: (named[1] || named[2]).trim() };
    // 沒有名稱的轉蛋標題：「…轉蛋開跑」「第1彈合作活動的轉蛋再度登場！」
    if (/轉蛋[^「《]*(?:開跑|再度登場)/.test(text)) return { heading: text, gachaName: '' };
    return null;
}

// 合作活動的角色表：轉蛋段落裡，表頭有「角色…」和「稀有度」的表格
//   → [{ heading, gachaName, rows: [{ name, rarity, element }], tables: [[row...]] }] (一個段落一筆)
//   tables：段落裡每張角色表各一組 (第一張是這期的新角色，後面的是同時複刻的前幾彈)
//   labels：每張表前面寫的第幾彈 (「▼第1彈合作活動角色：」→「第1彈」)，沒寫時空字串
//   轉蛋標題 (任何層級) 開始新的段落；其他標題只有層級不深於第一個轉蛋標題時才結束段落
function parseCollabSections(html) {
    const tokens = [...String(html).matchAll(/<(h[2-6])\b[^>]*>([\s\S]*?)<\/\1>|<table\b[\s\S]*?<\/table>/gi)];
    const first = tokens.find((t) => t[1] && gachaHeading(t[2]));
    if (!first) return [];
    const level = Number(first[1][1]);

    const sections = [];
    let section = null;
    let previousEnd = 0;
    for (const t of tokens) {
        const lead = String(html).slice(previousEnd, t.index);
        previousEnd = t.index + t[0].length;
        if (t[1]) {
            const g = gachaHeading(t[2]);
            if (g) {
                section = { ...g, rows: [], tables: [], labels: [] };
                sections.push(section);
            } else if (Number(t[1][1]) <= level) {
                section = null;
            }
            continue;
        }
        if (!section) continue;
        const rows = tableRows(t[0]);
        const head = rows.findIndex((cells) => cells.some((c) => c.tag === 'th' && /^角色/.test(plainText(c.html)))
            && cells.some((c) => /稀有度/.test(plainText(c.html))));
        if (head === -1) continue;
        const nameCol = rows[head].findIndex((c) => /^角色/.test(plainText(c.html)));
        const rarityCol = rows[head].findIndex((c) => /稀有度/.test(plainText(c.html)));
        const elementCol = rows[head].findIndex((c) => /屬性/.test(plainText(c.html)));
        const table = [];
        rows.slice(head + 1).forEach((cells) => {
            const name = cells[nameCol] ? plainText(cells[nameCol].html) : '';
            const rarity = cells[rarityCol] ? plainText(cells[rarityCol].html) : '';
            const element = elementCol !== -1 && cells[elementCol] ? plainText(cells[elementCol].html) : '';
            if (name) table.push({ name, rarity, ...(/^[火水木光闇]$/.test(element) ? { element } : {}) });
        });
        if (table.length) {
            section.tables.push(table);
            section.labels.push(waveLabel(lead));
            section.rows.push(...table);
        }
    }
    return sections.filter((s) => s.rows.length > 0);
}

// 角色表前面最後一個「▼…：」說明裡的第幾彈 (剛好寫一個時才算)
function waveLabel(leadHtml) {
    const text = plainText(leadHtml).normalize('NFKC');
    const last = text.slice(text.lastIndexOf('▼') + 1);
    if (text.lastIndexOf('▼') === -1) return '';
    const waves = [...new Set([...last.matchAll(/第\s*(\d+)\s*彈/g)].map((m) => m[1]))];
    return waves.length === 1 ? `第${waves[0]}彈` : '';
}

// 「★6（獸神化前）」「（獸神化前）★6」「獸神化前（★6）」都算
const isStar6Base = (rarity) => {
    const s = String(rarity).normalize('NFKC').replace(/[\s()]/g, '');
    return /★6/.test(s) && /獸神化前/.test(s);
};

// 合作卡池收的稀有度：★6（獸神化前）和 ★5，只有 ★4 不收 (使用者 2026-12-18 決定；例：遊戲王 2025-11 第1彈的 ★5)
const isCollabRarity = (rarity) => {
    const s = String(rarity).normalize('NFKC').replace(/[\s()]/g, '');
    // ★5 只收「★5」與「★5（…前）」：「★5（進化後）」「★5以上確定」這類不是轉蛋抽到的形態
    return isStar6Base(rarity) || /^★5(?:.*前)?$/.test(s);
};

// 一個屬性或月份一組。任一組讀不全，整張表交給管理員確認。
function lineupGroups(table) {
    const groups = [];
    const rows = tableRows(table);
    if (rows.length !== (table.match(/<tr\b/gi) || []).length) return [];
    for (const cells of rows) {
        if (cells.length !== 1) return [];
        const text = cellText(cells[0].html).trim();
        const element = text.match(ELEMENT_HEADER_RE);
        if (element || /^(?:0?[1-9]|1[012])月$/.test(text)) {
            groups.push({ element: element?.[1] || '', names: [] });
            continue;
        }
        // 單人一格時半形空白仍是名稱的一部分。編號格式不可當作名稱寫入。
        const names = text.split(/[　\r\n\u0001]+/).map(n => n.trim()).filter(Boolean);
        if (!groups.length || !names.length || /屬性$|^\d+月$/.test(text)
            || names.some(n => !poolKey(n) || /^c\d{4,}$/.test(n))) return [];
        groups.at(-1).names.push(...names);
    }
    return groups;
}

// 只認名單標題緊接的表格，不能跳過壞掉的段落去借下一張表。
// 取走摺疊表，避免屬性標題也被當成一般限定表的屬性資料。
function readLineups(html) {
    const lists = [];
    if (!html.includes('角色名單')) return { lists, rest: html };
    html = html.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, '');
    const marker = /▼\s*「([^「」<>]+)」([^<>▼]*?)角色名單[（(]點擊展開[）)]/gi;
    const adjacent = /^(?:\s*<\/?(?:a|div|span|p|strong|br)\b[^>]*>)*\s*(<table\b[^>]*>(?:(?!<table\b|▼)[\s\S])*?<\/table>)/i;
    let rest = '';
    let start = 0;
    for (const m of html.matchAll(marker)) {
        const before = html.slice(start, m.index);
        rest += before;
        start = m.index + m[0].length;
        const table = html.slice(start).match(adjacent);
        if (table) start += table[0].length;
        const turn = m[2].match(/^第(\d+)次10連轉蛋[・･]★6$/);
        const supported = m[2] === '的限定' || (turn && Number(turn[1]) === lists.length + 1);
        const groups = supported && table ? lineupGroups(table[1]) : [];
        const heading = [...before.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].at(-1);
        const section = heading && plainText(heading[1]).match(/「([^「」]+)」/)?.[1];
        lists.push({ title: decodeEntities(m[1]), section, groups });
    }
    return { lists, rest: rest + html.slice(start) };
}

// 公告 → 卡池需要的資料 (存起來，之後再和 pools.json 比對)
//   elementOf：{ 名稱: 屬性 }，來自限定角色名單的文字顏色、屬性表頭、合作角色表的屬性欄
function extractPoolData(html) {
    const daily = dailyGachas(html);
    if (daily.length) {
        // 各段獨立讀表，只採用表頭明確對到該場的唯一名單。
        const limited = [];
        const elementOf = {};
        const gachas = daily.map(({ name, period, body, section }) => {
            const { lists } = readLineups(section);
            const tables = parseLimitedTables(lists.length ? readLineups(body).rest : body);
            const [list] = tables.limited;
            if (tables.limited.length === 1 && list.poolName && list.poolName === name.split(/[～〜~]/)[0]) {
                limited.push({ ...list, section: name });
                Object.assign(elementOf, tables.elementOf);
            }
            return { name, period, ...(lists.length ? { lineups: lists } : {}) };
        });
        return { daily: true, gachas, limited, elementOf, elements: {}, elementOfLow: {}, collab: [], unread: [], unknown: [] };
    }
    const { lists, rest } = readLineups(html);
    html = rest;
    const tables = parseLimitedTables(html);
    const { elements, elementOf } = tables;
    // 沒有限定角色表的公告 (季節限定等新系列轉蛋) 才看小標題的名單
    const sections = tables.limited.length > 0 ? { lists: tables.limited, gachas: [], unread: [], unknown: [], elementOf: {} } : readHeadingSections(html);
    const limited = tables.limited.length > 0 ? tables.limited : withPeriodSections(sections.lists, html, elementOf);
    Object.entries(sections.elementOf).forEach(([n, e]) => { if (!elementOf[n]) elementOf[n] = e; });
    const collab = parseCollabSections(html);
    // 合作角色表：★6（獸神化前）、★5 的屬性優先 (卡池收的是這些)；同名的★4 等舊版本放在 elementOfLow，
    // 只有屬性表還沒有這個名稱時才用。同一篇公告裡同名的以先出現的為準
    const elementOfLow = {};
    collab.forEach((sec) => sec.rows.forEach((r) => {
        if (!r.element) return;
        const target = isCollabRarity(r.rarity) ? elementOf : elementOfLow;
        if (!target[r.name]) target[r.name] = r.element;
    }));
    return { limited, elements, elementOf, elementOfLow, collab, gachas: sections.gachas, unread: sections.unread, unknown: sections.unknown,
        ...(lists.length ? { lineups: lists } : {}) };
}

// 小標題的名單也看「介紹在轉蛋中登場的期間限定角色」段落：名稱沒有 α 的期間限定特別造型靠這段認出來 (記在 specials)
function withPeriodSections(lists, html, elementOf) {
    if (lists.length === 0) return lists;
    periodSections(html).forEach(({ gacha, names }) => {
        const list = lists.find((l) => gacha && poolKey(l.poolName) === poolKey(gacha)) || lists[0];
        names.forEach((n) => {
            if (n.element) elementOf[n.name] = n.element;
            list.specials = [...(list.specials || []), n.name];
            if (!list.names.some((x) => poolKey(x) === poolKey(n.name))) list.names.push(n.name);
        });
    });
    return lists;
}

// 新系列轉蛋 (小標題的名單) 的角色是不是限定：名稱 (獸神化前或後) 有 α、在期間限定角色段落裡、
// 或名冊標成期間限定／限定的才算；有 α 或公告明寫期間限定的，即使在屬性表也照收。其他的 (例如「銀河冒險 II」的鄭和) 當成常駐
//   公告的文字格式分不出季節限定和常駐的新系列，所以看角色。名冊的類別由 apply-pools.js 放在 overrides.kinds
const HAS_ALPHA_RE = /α/;
function headingListLimited(list) {
    const kinds = overrides.kinds || {};
    const kindOf = (n) => kinds[poolKey(n)] || kinds[poolKey((overrides.global || {})[n] || '')] || '';
    const specials = new Set((list.specials || []).map(poolKey));
    const keep = [];
    const regular = [];
    const alphaInTable = [];
    list.names.forEach((n, i) => {
        const kind = kindOf(n);
        const full = (list.fulls || [])[i] || '';
        const alpha = HAS_ALPHA_RE.test(n) || HAS_ALPHA_RE.test(full);
        if (alpha && kind === 'regular') alphaInTable.push(n);
        if (alpha || kind === 'period' || kind === 'limited' || specials.has(poolKey(n))) keep.push(n);
        else regular.push({ name: n, inTable: kind === 'regular' });
    });
    return { keep, regular, alphaInTable };
}

// ---- 名稱比對 ----
// 黏在一起的名稱 (「麻穗呂芭波菈里絲」) 用已知的角色名稱拆開；拆不開回傳 null
function splitGlued(name, known) {
    const key = poolKey(name);
    if (!key || known.has(key)) return null;
    const best = new Array(key.length + 1).fill(null);
    best[0] = [];
    for (let i = 0; i < key.length; i++) {
        if (!best[i]) continue;
        known.forEach((original, k) => {
            if (k.length >= 2 && key.startsWith(k, i) && !best[i + k.length]) best[i + k.length] = [...best[i], original];
        });
    }
    const parts = best[key.length];
    return parts && parts.length >= 2 ? parts : null;
}

// 限定及合作卡池出現過的角色：比對用名稱 → 原本的寫法
function knownNames(data) {
    const map = new Map();
    readPools(data).filter(p => p.kind !== 'lineup').forEach((p) => p.chars.forEach((c) => {
        const k = poolKey(c);
        if (k && !map.has(k)) map.set(k, c);
    }));
    return map;
}

// 整理一期的名單：拆開黏在一起的名稱、去掉重複；標出新名稱和相似的名稱
function cleanNames(names, known) {
    const result = [];
    const notes = [];
    const seen = new Set();
    names.forEach((raw) => {
        const parts = splitGlued(raw, known);
        if (parts) notes.push(`「${raw}」看起來是 ${parts.map((p) => `「${p}」`).join('')} 黏在一起，已拆開`);
        (parts || [raw]).forEach((n) => {
            const k = poolKey(n);
            if (!k || seen.has(k)) return;
            seen.add(k);
            result.push(known.get(k) || n);
            if (known.has(k)) return;
            const similar = [...known.values()].filter((o) => differsByOneCjk(n, o));
            notes.push(similar.length
                ? `「${n}」和既有的 ${similar.map((s) => `「${s}」`).join('')} 只差一個字，請確認是不是同一隻`
                : `「${n}」是卡池裡沒出現過的名稱（新角色，或官網寫法不同）`);
        });
    });
    return { names: result, notes };
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.some((y) => poolKey(y) === poolKey(x)));
const diffNames = (next, prev) => ({
    added: next.filter((n) => !prev.some((p) => poolKey(p) === poolKey(n))),
    removed: prev.filter((p) => !next.some((n) => poolKey(n) === poolKey(p)))
});

// ---- 寫回 pools.json ----
// pools.json 一筆卡池的月份 (舊格式的 since 當成一個月)
const rawMonths = (p) => (Array.isArray(p.months) ? p.months : (typeof p.since === 'string' && p.since ? [p.since] : []));
const maxMonth = (p) => rawMonths(p).slice().sort().pop() || '';

// 好幾組比對各有年月時 (香格里拉 2024-09、2026-08 都開過) 用最新的
const monthOfMatch = (entry) => {
    const months = (entry.match || []).map((x) => (String(x).match(/^(\d{4}-\d{2})月/) || [])[1]).filter(Boolean).sort();
    if (months.length) return months[months.length - 1];
    const s = String(entry.source || '').match(/\/news\/(\d{4})(\d{2})\d{2}/);
    return s ? `${s[1]}-${s[2]}` : '';
};

//   month：選填，entry 的 match 看不出年月時用這個
function insertEntry(list, entry, month) {
    const next = [...list];
    if (entry.kind === 'collab') {
        // 合作卡池依年月由新到舊
        month = monthOfMatch(entry) || month || '';
        const at = next.findIndex((p) => p.kind === 'collab' && monthOfMatch(p) < month);
        const lastCollab = next.reduce((idx, p, i) => (p.kind === 'collab' ? i : idx), -1);
        next.splice(at === -1 ? lastCollab + 1 : at, 0, entry);
        return next;
    }
    // 限定卡池的新版本接在同名卡池裡月份比它早的最後一個版本後面 (同名卡池依月份排序，預設版本在最前面)
    const same = next.map((p, i) => [p, i]).filter(([p]) => p.pool === entry.pool && p.kind === entry.kind);
    if (same.length === 0) return [...next, entry];
    const first = rawMonths(entry)[0];
    const after = same.filter(([p]) => rawMonths(p).length === 0 || rawMonths(p)[0] < first).pop();
    next.splice(after ? after[1] + 1 : same[0][1], 0, entry);
    return next;
}

// 管理員確認過的名稱對應 (scraper/name-overrides.json)：公告上的寫法 → 卡池裡的寫法
let overrides = { global: {}, pools: {} };
let headingRegulars = new Map();
function applyOverrides(names, pool) {
    const own = (overrides.pools && overrides.pools[pool]) || {};
    const all = overrides.global || {};
    return names.map((n) => own[n] || all[n] || n);
}

// 合作祭典公告只用屬性分限定角色時，屬性對應的本家卡池
const ELEMENT_OF_POOL = { '綠色幻想': '木', 'Midnight Party': '闇', '水之遊宴': '水', '火焰之星': '火', 'Starlight Mirage': '光' };

// 一篇公告有好幾個轉蛋段落時，挑這場活動的段落：
//   名稱和活動名稱相同的那段 → 名稱包含在活動名稱裡的那幾段 (活動同時包含好幾個轉蛋，例如
//   「咒術迴戰 & STARLIGHT MIRAGE×劇場版 咒術迴戰 0」) → 唯一一個沒有名稱的段落；都不符合時回傳 null
function pickSections(sections, eventName) {
    if (sections.length <= 1) return sections;
    const key = matchKey(eventName);
    const exact = sections.filter((s) => s.gachaName && matchKey(s.gachaName) === key);
    if (exact.length) return exact.slice(0, 1);
    const contained = sections.filter((s) => s.gachaName && key.includes(matchKey(s.gachaName)));
    // 短名稱只出現在另一段的長名稱裡時不算 (「保證1體！怪物彈珠聖誕節×五等分的新娘」裡的「五等分的新娘」)；
    // 活動名稱另外寫到它時才算 (「咒術迴戰 & STARLIGHT MIRAGE×劇場版 咒術迴戰 0」的「咒術迴戰」)
    const own = contained.filter((s) => !onlyInside(key, matchKey(s.gachaName),
        contained.map((o) => matchKey(o.gachaName)).filter((k) => k !== matchKey(s.gachaName) && k.includes(matchKey(s.gachaName)))));
    if (own.length) return own;
    const unnamed = sections.filter((s) => !s.gachaName);
    return unnamed.length === 1 ? unnamed : null;
}

// short 在 key 裡的每一次出現，都落在某個 longer 的出現範圍內
function onlyInside(key, short, longers) {
    if (!longers.length) return false;
    const covered = [];
    longers.forEach((long) => {
        for (let i = key.indexOf(long); i !== -1; i = key.indexOf(long, i + 1)) covered.push([i, i + long.length]);
    });
    for (let i = key.indexOf(short); i !== -1; i = key.indexOf(short, i + 1)) {
        if (!covered.some(([a, b]) => a <= i && i + short.length <= b)) return false;
    }
    return true;
}

// 一篇公告有好幾個各自有★6（獸神化前）或★5 角色表的轉蛋段落 = 分開、不互通的轉蛋，各算一場活動
//   (2026-12「怪物彈珠聖誕節×五等分的新娘」和「五等分的新娘」；使用者 2026-12-18 確認兩池分開，其他複刻也照辦)
//   同一段落裡的好幾張表 (第1彈、第2彈) 仍是同一個轉蛋。段落標題沒寫名稱的 (「第2彈合作活動轉蛋開跑」) 名稱記成 ''。
//   回傳轉蛋名稱 (依公告順序，去掉重複的名稱)；不到兩個段落時回傳 []
function separateGachas(collab) {
    const names = [];
    (collab || []).forEach((s) => {
        if (!(s.tables || [s.rows]).some((t) => t.some((r) => isCollabRarity(r.rarity)))) return;
        if (!s.gachaName || !names.some((n) => n && matchKey(n) === matchKey(s.gachaName))) names.push(s.gachaName || '');
    });
    return names.length >= 2 ? names : [];
}

// 小標題的轉蛋裡，哪幾個名稱是這場活動的 (names 裡的 '' 是沒寫名稱的「新登場角色介紹」)
//   完全相同 → 只差「復刻」→ 有「新登場角色介紹」時活動就是它，回傳 [] (「怪物彈珠新娘 5」不是同篇復刻的「怪物彈珠新娘」)
//   → 包含在活動名稱裡的，短名稱只出現在另一個長名稱裡時不算
function ownGachas(eventName, names) {
    const key = matchKey(eventName);
    const bare = (n) => matchKey(n).replace(/復刻/g, '');
    const named = [...new Set(names.filter(Boolean))];
    const exact = named.filter((n) => matchKey(n) === key);
    if (exact.length) return exact;
    const same = named.filter((n) => bare(n) === bare(eventName));
    if (same.length) return same;
    if (names.includes('')) return [];
    const inside = named.filter((n) => key.includes(matchKey(n)));
    return inside.filter((n) => !onlyInside(key, matchKey(n), inside.map(matchKey).filter((k) => k !== matchKey(n) && k.includes(matchKey(n)))));
}

// 小標題的轉蛋段落分成幾場活動 ({ name, period })：公告的活動名稱要對得上其中一段，或剛好是沒寫名稱的「新登場角色介紹」；
//   對不上時不拆 (整篇仍是一場活動，各段落照舊各自一個卡池)
function separateHeadingGachas(eventName, poolData) {
    const all = (poolData && poolData.gachas) || [];
    const list = all.filter((g, i) => all.findIndex((x) => matchKey(x.name) === matchKey(g.name)) === i);
    if (list.length < 2) return [];
    const key = matchKey(eventName);
    const unnamed = list.some((g) => !g.name);
    const matches = ownGachas(eventName, list.map((g) => g.name)).length > 0 || (!unnamed && list.some((g) => matchKey(g.name).includes(key)));
    return matches !== unnamed ? list : [];
}

// 公告解析出的一場活動 → 分開的轉蛋各一場 (名稱「年-月月 轉蛋名稱」，日期、標籤、來源相同)；不用拆時原樣回傳
//   沒寫名稱的段落用公告原本的活動名稱 (只有一個、而且和其他轉蛋名稱不同時；否則不拆出來，卡池那邊會標出來)
//   本家也一樣：小標題分成好幾個「「X」轉蛋活動」段落的 (2026-12 聖誕節復刻一次開 6 個) 各算一場；段落自己有寫期間時用它的
function splitArticleEvents(event, poolData) {
    const month = String(event.event).match(/^\d{4}-\d{2}月/);
    const gachas = event.tag === 'collab' || !month ? [] : separateHeadingGachas(event.event, poolData);
    if (gachas.length) {
        return gachas.map(({ name, period }) => {
            const own = { ...event, ...(period || {}) };
            return { ...own, event: name ? `${own.date ? `${own.date.slice(0, 7)}月` : month[0]} ${name}` : event.event };
        });
    }
    const names = separateGachas(poolData && poolData.collab);
    if (!names.length || !month) return [event];
    const named = names.filter(Boolean);
    const unnamed = names.length - named.length;
    // 原本的活動名稱包含某個轉蛋名稱 (「保證1體！作品X」和「作品X」) 時分不出是哪一段，不拆
    const key = matchKey(event.event);
    const own = unnamed === 1 && !named.some((n) => key.includes(matchKey(n))) ? [event.event] : [];
    const list = names.flatMap((n) => (n ? [`${month[0]} ${n}`] : own));
    return list.length >= 2 ? list.map((name) => ({ ...event, event: name })) : [event];
}

const result = (data, change, flags) => ({ data, changes: change ? [change] : [], flags });

// 合作卡池：轉蛋段落裡「★6（獸神化前）」和「★5」的角色 (isCollabRarity)
//   這期的卡池 = 選到的段落的第一張表；同一段落後面的表 (以及沒有分開轉蛋時的其他段落)
//   是同時複刻的前幾彈 (分開、不互通的轉蛋見 separateGachas，是另一場活動)，每張表各存成一個「主卡池名稱・複刻 N」的卡池 (rerun: true)，在畫面上分開顯示。
//   畫面上的標題用 label：表格前面寫的「第1彈」，或那個轉蛋段落自己的名稱 (「怪物彈珠聖誕節 × Re:從零開始的異世界生活」)
function planCollab(poolsData, item) {
    const { event, data } = item;
    const flags = [];
    const flag = (message) => flags.push({ event: event.event, source: event.source, message });
    const month = eventMonth(event.event);
    const raw = Array.isArray(poolsData.pools) ? poolsData.pools : [];
    const parsed = readPools(poolsData);
    const none = { data: poolsData, changes: [], flags };

    const collabNames = (rows) => rows.filter((r) => isCollabRarity(r.rarity)).map((r) => r.name);
    const all = data.collab
        .map((s) => {
            const kept = (s.tables || [s.rows]).map((t, i) => ({ names: collabNames(t), label: (s.labels && s.labels[i]) || '' }))
                .filter((l) => l.names.length > 0);
            return { ...s, lists: kept.map((l) => l.names), listLabels: kept.map((l) => l.label) };
        })
        .filter((s) => s.lists.length > 0)
        .map((s) => ({ ...s, star6: s.lists.flat() }));
    if (all.length === 0) {
        if (data.collab.length > 0) flag('轉蛋段落的角色表裡沒有「★6（獸神化前）」或「★5」的角色，需要手動處理');
        else flag('找不到轉蛋段落的角色表（公告格式可能不同），需要手動處理');
        return none;
    }
    const sections = pickSections(all, event.event);
    if (!sections) {
        flag('公告裡有好幾個轉蛋段落，不確定這期是哪一個，需要手動處理：'
            + all.map((s) => `「${s.heading}」→ ${s.star6.join('、')}`).join('；'));
        return none;
    }
    // 分開的轉蛋 (separateGachas)：其他有名稱的段落是另一場活動，不當成這期的複刻
    const separate = separateGachas(all);
    const exactOnly = (p) => p.match.length > 0 && p.match.every((parts) => parts[0][0] === '=');
    const existing = poolsForEvent(parsed, event.event).filter((p) => p.kind === 'collab' && !p.rerun
        && !(exactOnly(p) && p.source && p.source !== event.source));
    if (existing.length > 1) {
        flag(`活動名稱對到好幾個合作卡池（${existing.map((p) => p.pool).join('、')}），需要手動處理`);
        return none;
    }
    if (existing.length === 0 && !month) {
        flag('活動名稱沒有年月，無法建立合作卡池，需要手動處理');
        return none;
    }
    // 卡池名稱：轉蛋段落的名稱。合作祭典 (合作角色混本家限定，轉蛋名稱是「激獸神祭」) 用活動名稱「激獸神祭×作品」的作品
    const bare = event.event.replace(/^\d{4}-\d{2}月\s*/, '');
    const combo = bare.match(/^[^×]*祭\s*×\s*(.+)$/);
    const gacha = sections.map((s) => s.gachaName).find(Boolean) || '';
    const baseName = existing.length === 1 ? existing[0].pool
        : (gacha && !(combo && /祭$/.test(gacha)) ? gacha : (combo ? combo[1].trim() : (gacha || bare)));
    // 新卡池和既有的合作卡池同名 = 舊作品的復刻 (2026-12「五等分的新娘」是 2024-10 那 5 體的復刻)：
    // 名稱加上「（年-月 複刻）」，看得出是復刻，也避免之後改到別期 (不用「・複刻 N」，那是同一活動底下的子卡池)
    const poolName = existing.length === 0 && raw.some((p) => p.kind === 'collab' && p.pool === baseName) ? `${baseName}（${month} 複刻）` : baseName;
    // 這個轉蛋名稱也出現在同一篇另一個轉蛋的名稱裡時，「年-月月+名稱」會對到另一場活動，改用 "年-月月=活動名稱"
    // 分開的轉蛋裡沒寫名稱、這期又沒選到的段落：不知道是哪一場活動，只標出來 (不再當成複刻)
    //   寧可多標：只有一個沒名稱段落時通常已由公告原本那場活動處理 (splitArticleEvents)，那時這則可忽略
    all.filter((s) => separate.length && !sections.includes(s) && !s.gachaName)
        .forEach((s) => flag(`公告裡有沒寫名稱的分開轉蛋「${s.heading}」（${s.star6.join('、')}），這場活動沒有收；如果清單裡沒有另一場活動收它，需要手動處理`));
    const nested = separate.some((n) => n && matchKey(n) !== matchKey(gacha) && matchKey(n).includes(matchKey(gacha || bare)));
    const mainRaw = sections.flatMap((s) => s.lists[0]);
    const mainGacha = sections.map((s) => s.gachaName).find(Boolean) || '';
    const reruns = [
        ...sections.flatMap((s) => s.lists.slice(1).map((names, i) => ({ names, label: s.listLabels[i + 1] }))),
        // 其他轉蛋段落：表格寫了第幾彈就用它；沒寫時用段落自己的轉蛋名稱 (和這期的不同才用)
        ...all.filter((s) => !sections.includes(s) && !separate.length).flatMap((s) => s.lists.map((names, i) => ({
            names,
            label: s.listLabels[i] || (s.gachaName && matchKey(s.gachaName) !== matchKey(mainGacha) ? s.gachaName : '')
        })))
    ];

    let current = poolsData;
    const changes = [];
    const clean = (list) => {
        const r = cleanNames(applyOverrides(list, poolName), knownNames(current));
        return r;
    };
    // 名稱的提醒只在這期真的有變動時列出
    const apply = (next, change, notes) => {
        current = next;
        changes.push(change);
        notes.forEach(flag);
    };

    // 這期的卡池
    const main = clean(mainRaw);
    let matchKeys;
    if (existing.length === 1) {
        const index = raw.findIndex((p) => p.pool === poolName && p.kind === 'collab' && !p.rerun);
        matchKeys = raw[index].match;
        if (!sameSet(main.names, existing[0].chars)) {
            const pools = current.pools.map((p, i) => (i === index ? { ...p, ...(p.source ? {} : { source: event.source }), chars: main.names } : p));
            apply({ ...current, pools },
                { type: 'update-collab', pool: poolName, event: event.event, source: event.source, chars: main.names, ...diffNames(main.names, existing[0].chars) },
                main.notes);
        }
    } else {
        matchKeys = nested ? [`${month}月=${bare}`] : [`${month}月+${baseName}`];
        const entry = { pool: poolName, kind: 'collab', match: matchKeys, source: event.source, chars: main.names };
        flag(`新的合作卡池「${poolName}」（比對關鍵字 ${matchKeys[0]}），請確認卡池名稱`);
        apply({ ...current, pools: insertEntry(current.pools, entry, month) },
            { type: 'new-collab', pool: poolName, event: event.event, source: event.source, chars: main.names, added: main.names, removed: [] },
            main.notes);
    }

    // 複刻的前幾彈：每張表一個卡池，接在主卡池後面
    reruns.forEach(({ names: list, label }, i) => {
        const name = `${poolName}・複刻 ${i + 1}`;
        const r = clean(list);
        const index = current.pools.findIndex((p) => p.pool === name && p.kind === 'collab');
        if (index !== -1) {
            const old = current.pools[index];
            if (sameSet(r.names, old.chars) && (old.label || '') === (label || '')) return;
            const before = old.chars;
            const relabel = ({ label: unused, chars, ...rest }) => ({ ...rest, ...(label ? { label } : {}), chars: r.names });
            apply({ ...current, pools: current.pools.map((p, j) => (j === index ? relabel(p) : p)) },
                { type: 'update-rerun', pool: name, label, event: event.event, source: event.source, chars: r.names, ...diffNames(r.names, before) }, r.notes);
            return;
        }
        const entry = { pool: name, kind: 'collab', ...(matchKeys ? { match: matchKeys } : {}), rerun: true, ...(label ? { label } : {}), source: event.source, chars: r.names };
        const pools = [...current.pools];
        const anchor = pools.reduce((idx, p, j) => (p.kind === 'collab' && (p.pool === poolName || p.pool.startsWith(`${poolName}・複刻 `)) ? j : idx), -1);
        pools.splice(anchor + 1, 0, entry);
        apply({ ...current, pools },
            { type: 'new-rerun', pool: name, label, event: event.event, source: event.source, chars: r.names, added: r.names, removed: [] }, r.notes);
    });
    return { data: current, changes, flags };
}

// 本家限定卡池的一期名單 → 變動 (pool 不存在時新增卡池)
//   exact：選填。活動名稱本身對不到這個卡池時 (「怪物彈珠世代」同時開各年份的卡池)，
//          在這期的版本加上 "=活動名稱" 的比對，讓這場活動也列出這個卡池
function planLimitedList(poolsData, event, pool, rawNames, exact, daily = false) {
    const exactKey = exact ? `=${exact}` : '';
    const withExact = (match, fallback) => {
        const list = Array.isArray(match) && match.length ? match : [fallback];
        return exactKey && !list.includes(exactKey) ? [...list, exactKey] : list;
    };
    const linkExact = (data2, index) => (!exactKey ? data2 : { ...data2, pools: data2.pools.map((p, i) => (i === index ? { ...p, match: withExact(p.match, p.pool) } : p)) });
    const needsExact = (p) => exactKey && !(Array.isArray(p.match) && p.match.includes(exactKey));
    const flags = [];
    const flag = (message) => flags.push({ event: event.event, source: event.source, message });
    const month = eventMonth(event.event);
    const raw = Array.isArray(poolsData.pools) ? poolsData.pools : [];
    const none = result(poolsData, null, flags);
    const { names, notes } = cleanNames(applyOverrides(rawNames, pool), knownNames(poolsData));
    const done = (data2, change) => {
        if (change) notes.forEach(flag);
        return result(data2, change, flags);
    };

    const versions = raw.map((p, i) => [p, i]).filter(([p]) => p.pool === pool && p.kind === 'limited');
    if (versions.length === 0) {
        const entry = { pool, kind: 'limited', months: [month], source: event.source, chars: names };
        flag(`新的限定卡池「${pool}」（比對關鍵字用卡池名稱），請確認卡池名稱`);
        return done({ ...poolsData, pools: insertEntry(raw, entry) },
            { type: 'new-limited', pool, month, event: event.event, source: event.source, chars: names, added: names, removed: [] });
    }
    // 這個月已經有版本：這場活動會用到的那個 (名稱含有 variant 的版本優先，其次是沒有 variant 的)
    const inMonth = versions.filter(([p]) => rawMonths(p).includes(month));
    const eventKey = poolKey(event.event);
    const own = inMonth.filter(([p]) => p.variant && eventKey.includes(poolKey(p.variant)))
        .sort(([a], [b]) => b.variant.length - a.variant.length)[0] || inMonth.find(([p]) => !p.variant);
    if (own) {
        if (sameSet(names, own[0].chars)) {
            if (!needsExact(own[0])) return none;
            return done(linkExact(poolsData, own[1]),
                { type: 'add-month', pool, month, event: event.event, source: event.source, chars: names, added: [], removed: [], previous: rawMonths(own[0]).join('、') });
        }
        const d = diffNames(names, own[0].chars);
        // 活動清單沒有的祭典：先到的那期為準，不處理
        if (event.unlogged) return none;
        const variant = event.event.replace(/^\d{4}-\d{1,2}月\s*/, '').trim();
        // 已經是 variant 版本、或活動名稱就只是卡池名稱 (分不出是哪一個轉蛋) → 只標出來
        if (daily || own[0].variant || poolKey(variant) === poolKey(pool)) {
            flag(`「${pool}」${month}${own[0].variant ? `（${own[0].variant}）` : ''} 已經有一個版本，這期公告的名單不同（多了：${d.added.join('、') || '無'}；少了：${d.removed.join('、') || '無'}），需要手動處理`);
            return none;
        }
        // 同一個月有另一個名單不同的同名轉蛋：這期另外一個版本，只用在名稱含有 variant 的活動
        const template = raw.find((p) => p.pool === pool && p.kind === 'limited' && Array.isArray(p.match));
        const entry = { pool, kind: 'limited', ...(template ? { match: template.match.filter((m) => !String(m).startsWith('=')) } : {}), months: [month], variant, source: event.source, chars: names };
        flag(`「${pool}」${month} 有兩個名單不同的轉蛋，這期的名單另外存成一個版本，只用在名稱含有「${variant}」的活動（活動改名時要一起改 pools.json 的 variant）`);
        return done({ ...poolsData, pools: insertEntry(raw, entry) },
            { type: 'add-version', pool, month, event: event.event, source: event.source, chars: names, ...d, previous: `同月的另一期` });
    }
    // 和前一期的名單比較 (報告用)：月份比這期早的最後一個版本，沒有時用預設版本
    const earlier = latestBefore(versions, month);
    const base = versions.find(([p]) => rawMonths(p).length === 0);
    const previous = earlier || base;
    const diff = previous ? diffNames(names, previous[0].chars) : { added: names, removed: [] };

    // 名單和某一期相同 → 把這個月加進那個版本
    const same = versions.find(([p]) => rawMonths(p).length > 0 && !p.variant && sameSet(names, p.chars));
    if (same) {
        return done(linkExact(addMonth(poolsData, same[1], month), same[1]),
            { type: 'add-month', pool, month, event: event.event, source: event.source, chars: names, added: [], removed: [], previous: rawMonths(same[0]).join('、') });
    }
    const template = raw.find((p) => p.pool === pool && p.kind === 'limited' && Array.isArray(p.match));
    const baseMatch = template ? template.match.filter((m) => !String(m).startsWith('=')) : null;
    const entry = { pool, kind: 'limited', ...(baseMatch || exactKey ? { match: withExact(baseMatch, pool) } : {}), months: [month], source: event.source, chars: names };
    return done({ ...poolsData, pools: insertEntry(raw, entry) },
        { type: 'add-version', pool, month, event: event.event, source: event.source, chars: names, ...diff,
            previous: earlier ? `${maxMonth(earlier[0])} 的版本` : '預設版本' });
}

// 同名卡池裡，月份比 month 早的最後一個版本 ([entry, index])
function latestBefore(versions, month) {
    return versions.filter(([p]) => rawMonths(p).some((m) => m < month))
        .sort(([a], [b]) => maxBefore(a, month).localeCompare(maxBefore(b, month))).pop() || null;
}
const maxBefore = (p, month) => rawMonths(p).filter((m) => m < month).sort().pop() || '';

function addMonth(poolsData, index, month) {
    const pools = poolsData.pools.map((p, i) => (i === index ? { ...p, months: [...rawMonths(p), month].sort() } : p));
    return { ...poolsData, pools };
}

// 合作祭典的公告沒列出本家限定角色時 (官網漏寫)：沿用這個卡池在這期之前最近一期的名單
function inheritEarlier(poolsData, event, pool) {
    const flags = [];
    const month = eventMonth(event.event);
    const raw = poolsData.pools;
    const versions = raw.map((p, i) => [p, i]).filter(([p]) => p.pool === pool && p.kind === 'limited');
    if (versions.some(([p]) => rawMonths(p).includes(month))) return result(poolsData, null, flags);
    const earlier = latestBefore(versions, month);
    if (!earlier) {
        flags.push({ event: event.event, source: event.source,
            message: `公告沒有列出「${pool}」的本家限定角色，之前也沒有可以沿用的名單，本家限定的部分需要手動處理` });
        return result(poolsData, null, flags);
    }
    const from = maxBefore(earlier[0], month);
    return result(addMonth(poolsData, earlier[1], month),
        { type: 'inherit', pool, month, event: event.event, source: event.source, chars: earlier[0].chars, added: [], removed: [], previous: from },
        flags);
}

// 合作祭典 (「超獸神祭×孤獨搖滾！」)：活動名稱對到的每個本家限定卡池
//   公告有「「超獸神祭」限定角色」表 → 用那張表；只用屬性分 → 用那個屬性的名單；都沒有 → 沿用之前最近一期
function planComboLimited(poolsData, item) {
    const { event, data } = item;
    const pools = [...new Set(matchingPools(readPools(poolsData), event.event).filter((p) => p.kind === 'limited').map((p) => p.pool))];
    let current = poolsData;
    const changes = [];
    const flags = [];
    pools.forEach((pool) => {
        let tables = data.limited.filter((t) => t.poolName && poolKey(t.poolName) === poolKey(pool));
        if (tables.length === 0 && pools.length === 1) tables = data.limited.filter((t) => !t.fromText);   // 內文列的★6 可能是合作角色
        const element = ELEMENT_OF_POOL[pool];
        const elementNames = element && data.elements ? data.elements[element] : null;
        const r = tables.length > 0 ? planLimitedList(current, event, pool, tables.flatMap((t) => t.names))
            : elementNames && elementNames.length ? planLimitedList(current, event, pool, elementNames)
                : inheritEarlier(current, event, pool);
        current = r.data;
        changes.push(...r.changes);
        flags.push(...r.flags);
    });
    return { data: current, changes, flags };
}

// 本家 (祭典等)：限定角色表 → 活動名稱對到的限定卡池
function planHonke(poolsData, item, earlierFlags) {
    const { event } = item;
    let { data } = item;
    const flags = earlierFlags || [];
    const flag = (message) => flags.push({ event: event.event, source: event.source, message });
    const kinds = overrides.kinds || {};
    const limited = data.limited.map((list) => {
        if (!list.rateUp || !list.rateUp.length) return list;
        const skipped = new Set();
        list.rateUp.forEach((name) => {
            const key = poolKey(name);
            const kind = kinds[key];
            // 名冊裡的完整名稱優先，包含沒有設定類別的角色。
            if (overrides.rosterKeys?.has(key) || (kind && kind !== 'regular')) return;
            const base = name.trim().replace(/\s+MV$/, '').split(/\s+/).at(-1);
            if (kind !== 'regular' && kinds[poolKey(base)] !== 'regular') return;
            skipped.add(key);
            flag(`「${name}」是常駐角色的造型（屬性表有這個角色），沒有收進卡池。`);
        });
        if (!skipped.size) return list;
        const keep = (name) => !skipped.has(poolKey(name));
        const names = list.names.filter(keep);
        return names.length ? { ...list, names, specials: (list.specials || []).filter(keep), rateUp: list.rateUp.filter(keep) } : null;
    }).filter(Boolean);
    data = { ...data, limited };
    const month = eventMonth(event.event);
    const covers = (name) => poolsForEvent(readPools(poolsData), name).some((p) => p.months.includes(month));
    const gachaNames = data.gachas && data.gachas.length ? data.gachas.map((g) => g.name) : data.limited.filter((l) => l.fromHeadings).map((l) => l.poolName);
    const ownNames = new Set(ownGachas(event.event, gachaNames));
    const quiet = event.unlogged || event.tag === 'free';
    const unread = (data.unread || []).some((n) => ownNames.has(n));
    if (item.data.limited.length === 0 || unread) {
        // 讀不到名單一定要說 (公告換了寫法時才有人知道)；這個月已經有這場活動的卡池就不用
        if (!covers(event.event) && !quiet) flag('公告裡讀不到這個轉蛋的角色名單（公告格式可能不同，或這個轉蛋沒有限定角色），卡池沒有更新，請確認');
        return result(poolsData, null, flags);
    }
    if (!earlierFlags && !quiet) {
        // 同一篇裡沒有任何一場活動會處理到的轉蛋 (已經拆開的各自會標)
        const split = separateHeadingGachas(event.event, data).length > 0;
        [...(split ? [] : data.unread || []), ...(data.unknown || [])]
            .filter((n) => matchKey(n) !== matchKey(event.event) && !(month && covers(`${month}月 ${n}`)))
            .forEach((n) => flag(`同一篇公告還提到「${n}」轉蛋，但讀不到它的角色名單（公告格式可能不同），請確認有沒有漏掉`));
    }
    if (data.limited.length === 0) return result(poolsData, null, flags);
    if (!eventMonth(event.event)) {
        flag('活動名稱沒有年月，無法決定卡池版本，需要手動處理');
        return result(poolsData, null, flags);
    }
    // 一篇公告有好幾個各自獨立的轉蛋 (小標題的名單：聖誕節 2021、2020、2019 的復刻)、
    // 活動名稱點名其中的 (「復刻！怪物彈珠聖誕節 2021」)：只用點名的那幾個
    const named = data.limited.filter((l) => l.fromHeadings && ownNames.has(l.poolName));
    const distinct = new Set(data.limited.map((l) => poolKey(l.poolName)).filter(Boolean));
    const own = named.length > 0 && data.limited.some((l) => !l.poolName);   // 另一場是「新登場角色介紹」
    if (named.length > 0 && named.length < data.limited.length && (own || distinct.size > new Set(named.map((l) => poolKey(l.poolName))).size)) {
        return planHonke(poolsData, { event, data: { ...data, limited: named } }, flags);
    }
    // 其他段落已經拆成別場活動，這場是沒寫名稱的「新登場角色介紹」
    if (named.length === 0 && separateHeadingGachas(event.event, data).some((g) => !g.name)) {
        const unnamed = data.limited.filter((l) => !l.poolName);
        if (unnamed.length && unnamed.length < data.limited.length) return planHonke(poolsData, { event, data: { ...data, limited: unnamed } }, flags);
    }
    // 小標題的名單 (新系列轉蛋)：只留限定角色，常駐的拿掉並標出來；整期都沒有限定角色就不建卡池
    if (data.limited.some((l) => l.fromHeadings)) {
        const lists = data.limited.map((l) => {
            if (!l.fromHeadings) return l;
            const { keep, regular, alphaInTable } = headingListLimited(l);
            alphaInTable.forEach((n) => flag(`「${n}」在屬性表（當成常駐）但名稱有 α，已當成限定收進卡池。`));
            if (regular.length) {
                if (!event.unlogged) regular.forEach(({ name }) => {
                    const key = poolKey(name);
                    if (key && !headingRegulars.has(key)) headingRegulars.set(key, name);
                });
                const labels = regular.map(({ name, inTable }) => inTable ? `${name}（屬性表有這個名稱）` : name);
                const skipped = keep.length
                    ? `「${labels.join('」「')}」當成常駐角色（名稱沒有 α），沒有收進卡池`
                    : `這期新系列的角色（${labels.join('、')}）都當成常駐角色（名稱沒有 α），沒有建立限定卡池`;
                flag(skipped + '；如果其實是限定，請到角色頁編輯模式，在「狀況」選「名冊以外的角色（屬性表）」，找到角色並選好類別後按「加進名冊」，隔天編號後用「出自卡池」加回這期。');
            }
            const kept = new Set(keep.map(poolKey));
            return { ...l, names: keep,
                guessed: (l.guessed || []).filter((n) => kept.has(poolKey(n))),
                ordered: (l.ordered || []).filter((o) => kept.has(poolKey(o.name))) };
        }).filter((l) => l.names.length > 0);
        data = { ...data, limited: lists };
        if (lists.length === 0) return result(poolsData, null, flags);
    }
    // 小標題的名單：內文沒有引用到的名稱是推測的，標出來
    data.limited.forEach((l) => (l.guessed || []).forEach((n) => flag(`「${n}」是從小標題「${l.header}」下面的獸神化後名稱推測的獸神化前名稱（公告內文沒有寫），請確認`)));
    data.limited.forEach((l) => (l.ordered || []).forEach((o) => flag(`「${o.name}」是依公告內文介紹新角色的順序，對應到小標題「${o.from}」的獸神化前名稱（獸神化後的名稱裡沒有它），請確認`)));
    // 一篇公告同時開好幾個卡池 (「怪物彈珠世代」：2019、2018… 各有一張「「X」限定角色」表)：
    // 每個卡池各自一個版本，畫面上分開顯示。沒寫卡池名稱的表 (轉出對象期間限定角色) 歸到第一個卡池
    const groups = [];
    data.limited.forEach((l) => {
        const g = l.poolName ? groups.find((x) => poolKey(x.name) === poolKey(l.poolName)) : groups[0];
        if (g) g.names.push(...l.names);
        else if (l.poolName) groups.push({ name: l.poolName, names: [...l.names] });
    });
    if (groups.length >= 2) {
        const bare = event.event.replace(/^\d{4}-\d{1,2}月\s*/, '').trim();
        let current = poolsData;
        const changes = [];
        groups.forEach((g) => {
            const pools = readPools(current);
            const existing = pools.find((p) => p.kind === 'limited' && poolKey(p.pool) === poolKey(g.name));
            if (!existing && event.unlogged) return;   // 活動清單沒有的祭典不新增卡池
            const pool = existing ? existing.pool : g.name;
            const matched = matchingPools(pools, event.event).some((p) => p.kind === 'limited' && p.pool === pool && !p.match.some((m) => m[0][0] === '='));
            const r = planLimitedList(current, event, pool, g.names, matched ? '' : bare);
            current = r.data;
            changes.push(...r.changes);
            flags.push(...r.flags);
        });
        return { data: current, changes, flags };
    }
    const parsed = readPools(poolsData);
    const header = data.limited.map((l) => l.poolName).find(Boolean) || '';
    const byHeader = header ? parsed.find((p) => p.kind === 'limited' && poolKey(p.pool) === poolKey(header)) : null;
    let poolNames = [...new Set(matchingPools(parsed, event.event).filter((p) => p.kind === 'limited').map((p) => p.pool))];
    // 新的一代 (「祝宴！怪物彈珠新娘 7」只對到最早的「祝宴！怪物彈珠新娘」)：名稱是卡池名稱加數字的，是另一個還沒建的卡池
    const bareKey = poolKey(event.event.replace(/^\d{4}-\d{1,2}月\s*/, ''));
    poolNames = poolNames.filter((n) => !(bareKey.startsWith(poolKey(n)) && /^\d+$/.test(bareKey.slice(poolKey(n).length))));
    if (poolNames.length > 1) {
        // 好幾個卡池都對到 (「怪物彈珠世代 2013＆2014＆2017」)：表頭寫的是哪個就用哪個，都不是時當成新的卡池
        // 都不是時，名稱是別的卡池名稱一部分的拿掉 (「祝宴！怪物彈珠新娘 5」也對到「祝宴！怪物彈珠新娘」→ 用 5)
        const specific = poolNames.filter((n) => !poolNames.some((o) => o !== n && poolKey(o).includes(poolKey(n))));
        if (byHeader && poolNames.includes(byHeader.pool)) poolNames = [byHeader.pool];
        else if (header && !byHeader) poolNames = [header];
        else if (specific.length === 1) poolNames = specific;
        else {
            flag(`活動名稱對到好幾個限定卡池（${poolNames.join('、')}），需要手動處理`);
            return result(poolsData, null, flags);
        }
    }
    // 活動名稱對不到表頭寫的卡池 (「世足激獸神」的公告是「激獸神祭」限定角色)：這期的版本加上 "=活動名稱"，讓這場活動列出這個卡池
    let exact = '';
    if (poolNames.length === 0) {
        poolNames = [byHeader ? byHeader.pool : (header || event.event.replace(/^\d{4}-\d{2}月\s*/, ''))];
        if (byHeader && !event.unlogged) exact = event.event.replace(/^\d{4}-\d{1,2}月\s*/, '').trim();
    }
    // 前面標出來的 (推測的名稱等) 也要帶著，不然會被這裡的結果蓋掉
    const r = planLimitedList(poolsData, event, poolNames[0], data.limited.flatMap((l) => l.names), exact);
    return { ...r, flags: [...flags, ...r.flags] };
}

// 摺疊標題有時略去前綴，或把驚嘆號、波浪號隔開的詞組換序。
function lineupMatches(name, title) {
    const key = matchKey(name);
    const short = matchKey(title);
    if (!short) return false;
    if (key === short) return true;
    if (short !== '轉蛋' && matchKey(name.replace(/^[^！!]+[！!]/, '')) === short) return true;
    const parts = s => s.split(/[！!～〜~\s]+/).map(matchKey).filter(Boolean).sort();
    return parts(name).join('|') === parts(title).join('|');
}

function planLineup(data, event, lists) {
    const month = eventMonth(event.event);
    const pool = event.event.replace(/^\d{4}-\d{1,2}月\s*/, '');
    const eventName = pool.replace(/ \(\d+\/\d+\)$/, '');
    const flags = [];
    const flag = message => flags.push({ event: event.event, source: event.source, message });
    if (!month || event.unlogged || !lists.length || lists.some(l => !lineupMatches(eventName, l.title)
        || (l.section && !lineupMatches(l.section, l.title))
        || !l.groups.length || l.groups.some(g => !g.names.length))) {
        flag('摺疊角色名單無法對應活動或有段落讀不到，沒有更新，需要手動處理');
        return result(data, null, flags);
    }
    const names = new Map();
    for (const group of lists.flatMap(l => l.groups)) {
        for (const raw of group.names) {
            const known = overrides.lineupNames?.get(poolKey(raw));
            const name = known?.name || raw;
            if (group.element && known?.element && group.element !== known.element) {
                flag(`「${name}」的屬性：${known.id ? '名冊' : '屬性表'}是${known.element}，這篇公告是${group.element}（沒有改，請確認）`);
            }
            if (!known && !names.has(poolKey(name))) {
                headingRegulars.set(poolKey(name), name);
                const similar = (overrides.lineupSpellings || []).filter(n => differsByOneCjk(name, n));
                if (similar.length) flag(`「${name}」和既有的「${similar.join('」「')}」只差一個字，請確認是不是同一隻`);
            }
            names.set(poolKey(name), name);
        }
    }
    const chars = [...names.values()];
    const match = [`${month}月=${pool}`];
    const pools = [...(data.pools || [])];
    const index = pools.findIndex(p => p.kind === 'lineup' && p.match?.includes(match[0]));
    const old = pools[index];
    if (old && sameSet(chars, old.chars)) return result(data, null, flags);
    const entry = { pool, kind: 'lineup', match, source: event.source, chars };
    pools[old ? index : pools.length] = entry;
    return result({ ...data, pools }, { type: old ? 'update-lineup' : 'new-lineup', pool, chars,
        event: event.event, source: event.source, ...(old ? diffNames(chars, old.chars) : { added: [], removed: [] }) }, flags);
}

// 一期活動 → 限定及合作卡池的變動 { data, changes, flags }
function planOne(poolsData, item) {
    if (item.data.daily) {
        const { event, data } = item;
        const own = dailySection(data, event);
        const list = own && data.limited.find(l => l.section === own.name);
        if (event.unlogged) return result(poolsData, null, []);
        if (!list || event.tag !== 'honke' || !eventMonth(event.event)) {
            return result(poolsData, null, [{ event: event.event, source: event.source,
                message: '無法確認這場轉蛋專屬的限定角色表，卡池沒有更新，需要手動處理' }]);
        }
        return planLimitedList(poolsData, event, list.poolName, list.names, '', true);
    }
    if (item.event.unlogged && item.event.tag !== 'collab') {
        // 活動清單沒有的本家祭典 (回補用)：只加進已經有的卡池，不新增卡池、不標出來
        const parsed = readPools(poolsData);
        const header = item.data.limited.map((l) => l.poolName).find(Boolean) || '';
        const exists = matchingPools(parsed, item.event.event).some((p) => p.kind === 'limited')
            || (header && parsed.some((p) => p.kind === 'limited' && poolKey(p.pool) === poolKey(header)));
        if (!exists) return { data: poolsData, changes: [], flags: [] };
        const r = planHonke(poolsData, item);
        if (r.changes.some((c) => c.type === 'new-limited')) return { data: poolsData, changes: [], flags: [] };
        return { data: r.data, changes: r.changes.map((c) => ({ ...c, unlogged: true })), flags: [] };
    }
    if (item.event.tag !== 'collab') return planHonke(poolsData, item);
    const collab = planCollab(poolsData, item);
    const limited = planComboLimited(collab.data, item);
    return { data: limited.data, changes: [...collab.changes, ...limited.changes], flags: [...collab.flags, ...limited.flags] };
}

// 管理員補的角色 (scraper/name-overrides.json 的 extras)：公告只寫了說明、沒寫名稱的特別造型
//   (「新年造型 潘朵拉」→「新年祈願的希望少女 潘朵拉」)。{ 公告網址: { 表頭寫的卡池名稱: [名稱...] } }
//   加在那篇公告、那個卡池的名單最後，當成特別造型 (不套用屬性祭典的屬性)
function withExtras(item, extras) {
    const own = extras && item.event && extras[item.event.source];
    if (!own || !item.data || !Array.isArray(item.data.limited)) return item;
    const used = new Set();
    const limited = item.data.limited.map((l) => {
        const key = Object.keys(own).find((k) => !used.has(k) && poolKey(k) === poolKey(l.poolName));
        if (!key) return l;
        used.add(key);
        const add = own[key].filter((n) => !l.names.some((x) => poolKey(x) === poolKey(n)));
        return { ...l, names: [...l.names, ...add], specials: [...(l.specials || []), ...add] };
    });
    return { ...item, data: { ...item.data, limited } };
}

// 好幾期活動依開始日由舊到新套用 (後面的期數會和前面剛加的版本比較)
//   nameOverrides：scraper/name-overrides.json 的內容 (選填)
function planPoolChanges(poolsData, items, nameOverrides) {
    overrides = { global: {}, pools: {}, ...(nameOverrides || {}) };
    headingRegulars = new Map();
    items = items.map((item) => withExtras(item, overrides.extras));
    let data = poolsData;
    const changes = [];
    const flags = [];
    const apply = r => {
        data = r.data;
        changes.push(...r.changes);
        flags.push(...r.flags);
    };
    [...items].sort((a, b) => String(a.event.date).localeCompare(String(b.event.date))).forEach((item) => {
        const section = item.data.daily ? dailySection(item.data, item.event) : item.data;
        const lists = section?.lineups;
        const hasTable = item.data.daily ? item.data.limited.some(l => l.section === section?.name)
            : item.data.limited?.length || item.data.collab?.length;
        if (!lists || hasTable) apply(planOne(data, item));
        if (lists) apply(planLineup(data, item.event, lists));
    });
    return { data, changes, flags, regulars: [...headingRegulars.values()] };
}

// 屬性表 ({ 名稱: 屬性 }，取自角色名冊) 加上公告讀到的屬性。
//   名稱用卡池裡的寫法 (套用名稱對應)；已經有的不覆蓋，和既有的屬性不一致時標出來。
//   五個屬性祭典 (綠色幻想 = 木…) 預設名單裡的角色也補上
function mergeElements(elements, items, poolsData, nameOverrides) {
    const next = { ...(elements || {}) };
    const keyed = new Map(Object.entries(next).map(([n, e]) => [poolKey(n), e]));
    const flags = [];
    let added = 0;
    const put = (name, element, item) => {
        const key = poolKey(name);
        if (!key || !/^[火水木光闇]$/.test(element)) return;
        if (keyed.has(key)) {
            if (keyed.get(key) !== element && item) {
                flags.push({ event: item.event.event, source: item.event.source,
                    message: `「${name}」的屬性：屬性表是${keyed.get(key)}，這篇公告是${element}（沒有改，請確認）` });
            }
            return;
        }
        keyed.set(key, element);
        next[name] = element;
        added += 1;
    };
    readPools(poolsData).filter((p) => p.kind === 'limited' && p.months.length === 0 && ELEMENT_OF_POOL[p.pool])
        .forEach((p) => p.chars.forEach((c) => put(c, ELEMENT_OF_POOL[p.pool])));
    const all = (nameOverrides && nameOverrides.global) || {};
    const byDate = [...items].sort((a, b) => String(a.event.date).localeCompare(String(b.event.date)));
    byDate.forEach((item) => {
        Object.entries((item.data && item.data.elementOf) || {}).forEach(([name, element]) => put(all[name] || name, element, item));
    });
    // 五個屬性祭典每一期的名單 (公告的名單沒有用顏色標屬性，例如新角色「CALEzMA」)：還沒有屬性的才補。
    // 機率特別UP 的特別造型不算 (「水祭 Zero Gravity LIVE!!」的特別造型是別的屬性)
    const extraNames = Object.values((nameOverrides && nameOverrides.extras) || {}).flatMap((byPool) => Object.values(byPool).flat());
    const specialKeys = new Set([...items.flatMap((item) => ((item.data && item.data.limited) || []).flatMap((l) => l.specials || [])), ...extraNames].map(poolKey));
    readPools(poolsData).filter((p) => p.kind === 'limited' && p.months.length > 0 && ELEMENT_OF_POOL[p.pool])
        .forEach((p) => p.chars.filter((c) => !specialKeys.has(poolKey(c))).forEach((c) => put(c, ELEMENT_OF_POOL[p.pool])));
    // ★4 等舊版本的屬性：只補還沒有的名稱，不一致時不用標出來
    byDate.forEach((item) => {
        Object.entries((item.data && item.data.elementOfLow) || {}).forEach(([name, element]) => put(all[name] || name, element, null));
    });
    const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b, 'zh-Hant')));
    return { elements: sorted, added, flags };
}

// pools.json 的寫法：一個卡池一行，欄位順序照原本；names (編號 → 名稱) 放最後，一個編號一行
function formatPoolsJson(data) {
    if (data.說明 && data.pools?.some(p => p.kind === 'lineup') && !data.說明.includes('lineup')) {
        data = { ...data, 說明: data.說明.replace('collab (合作活動的角色)。',
            'collab (合作活動的角色) / lineup (只屬於單場活動的名單，match 用「年-月月=活動全名」)。')
            .replace('chars 是角色名冊 (characters.json) 的編號', 'chars 是角色名冊 (characters.json) 的編號，lineup 中名冊以外的角色直接寫名稱') };
    }
    const value = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
    const line = (p) => `{${Object.entries(p).map(([k, v]) => `${JSON.stringify(k)}: ${value(v)}`).join(', ')}}`;
    const head = Object.entries(data).filter(([k]) => k !== 'pools' && k !== 'names').map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
    const names = data.names ? ['  "names": {', Object.entries(data.names).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n'), '  }'] : [];
    return ['{', ...head, '  "pools": [', (data.pools || []).map((p) => `    ${line(p)}`).join(',\n'), names.length ? '  ],' : '  ]', ...names, '}', ''].join('\n');
}

// PR 說明 / 紀錄用的 Markdown
const TYPE_LABELS = {
    'new-lineup': '新增活動名單',
    'update-lineup': '修改活動名單',
    'add-version': '新增限定卡池版本',
    'add-month': '限定卡池加上這個月',
    'inherit': '限定卡池沿用之前的名單',
    'new-limited': '新的限定卡池',
    'update-collab': '修改合作卡池',
    'new-collab': '新的合作卡池',
    'new-rerun': '合作活動同時複刻的前幾彈',
    'update-rerun': '修改複刻的卡池'
};
function describePoolChanges({ changes, flags }) {
    const lines = [];
    const describe = (c) => {
        const since = c.type === 'inherit' ? `（${c.month}，公告沒列出本家限定角色，沿用 ${c.previous} 的名單）`
            : c.type === 'add-month' ? `（${c.month}，名單和 ${c.previous} 相同）`
            : c.month ? `（${c.month}${c.previous ? `，和前一期（${c.previous}）比較` : ''}）` : '';
        lines.push(`- **${TYPE_LABELS[c.type]}「${c.pool}」**${c.label ? `（${c.label}）` : ''}${since} ← ${c.event} [公告](${c.source})`);
        if (c.added.length) lines.push(`  - 多了：${c.added.join('、')}`);
        if (c.removed.length) lines.push(`  - 少了：${c.removed.join('、')}`);
        lines.push(c.type.endsWith('-lineup') ? `  - 共 ${c.chars.length} 隻` : `  - 名單：${c.chars.join('、')}`);
    };
    const logged = changes.filter((c) => !c.unlogged);
    const unlogged = changes.filter((c) => c.unlogged);
    if (logged.length) {
        lines.push('### 卡池變動', '');
        logged.forEach(describe);
        lines.push('');
    }
    if (unlogged.length) {
        lines.push('### 活動清單沒有的祭典（只記下那期名單，之後的合作祭典公告漏寫本家限定角色時沿用）', '');
        unlogged.forEach(describe);
        lines.push('');
    }
    if (flags.length) {
        lines.push('### 需要確認或手動處理', '');
        flags.forEach((f) => lines.push(`- ${f.event}${f.source ? ` [公告](${f.source})` : ''}：${f.message}`));
        lines.push('');
    }
    return lines.join('\n');
}

module.exports = {
    splitNameCell, parseLimitedLists, parseLimitedTables, parseHeadingLists, pickSections, parseCollabSections, isStar6Base, isCollabRarity, extractPoolData,
    separateGachas, separateHeadingGachas, splitArticleEvents,
    colorElement, cellElements, mergeElements,
    splitGlued, knownNames, cleanNames, planPoolChanges, formatPoolsJson, describePoolChanges
};
