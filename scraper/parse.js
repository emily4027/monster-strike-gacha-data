// 官網公告的解析與合併：純函式，不連網路、不碰資料庫 (有自動化測試，見 tests/scraper.test.js)
'use strict';

const SITE = 'https://www.monster-strike.com.tw';

// 標題或轉蛋名稱有這些字的公告不算轉蛋活動 (送給好友的轉蛋、集能量召喚之類)
// 「寶珠大增量祭」是賣寶珠的活動，不是轉蛋
const EXCLUDE_KEYWORDS = ['禮物轉蛋', '轉蛋小龍', '寶珠大增量'];

// ---- HTML → 純文字 ----
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, code) => {
        if (code[0] === '#') {
            const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            return Number.isFinite(n) ? String.fromCodePoint(n) : m;
        }
        return ENTITIES[code.toLowerCase()] !== undefined ? ENTITIES[code.toLowerCase()] : m;
    });
}

// 區塊元素換行，行內元素 (span、strong…) 直接拿掉，同一句話才不會被拆開
function htmlToLines(html) {
    const body = String(html)
        .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|article|header|footer|dt|dd|dl)\b[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, '');
    return decodeEntities(body)
        .split('\n')
        .map((line) => line.replace(/[ \t　]+/g, ' ').trim())
        .filter(Boolean);
}

// ---- 公告列表 ----
// <a href="/news/xxx.html" class="news-item__link" data-tracking="公告,お知らせ一覧,標題">
function parseNewsList(html) {
    const items = [];
    const seen = new Set();
    const re = /<a\b[^>]*class="news-item__link"[^>]*>/g;
    let m;
    while ((m = re.exec(html))) {
        const tag = m[0];
        const href = (tag.match(/href="([^"]+)"/) || [])[1];
        const tracking = (tag.match(/data-tracking="([^"]*)"/) || [])[1] || '';
        if (!href) continue;
        const url = new URL(decodeEntities(href), SITE + '/news/').href;
        if (!url.startsWith(SITE + '/news/') || seen.has(url)) continue;
        seen.add(url);
        const title = decodeEntities(tracking).split(',').slice(2).join(',').trim();
        items.push({ url, title });
    }
    return items;
}

// ---- 公告內容 ----
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

// 「2026年11月2日（一）12:00～11月14日（六）11:59」→ { date, endDate }
// 結束日沒寫年份時沿用開始的年份；結束月份比開始小代表跨年
const PERIOD_RE = /(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日[^～〜~\n]*?[～〜~]\s*(?:(\d{4})年\s*)?(\d{1,2})月\s*(\d{1,2})日/;
const DAY_RE = /(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日(?:（[一二三四五六日]）)?\s*([01]?\d|2[0-3])[:：]([0-5]\d)\s*[～〜~]\s*([01]?\d|2[0-3])[:：]([0-5]\d)\s*$/;
function parsePeriod(line) {
    const m = String(line).match(PERIOD_RE);
    if (!m) {
        const day = String(line).match(DAY_RE);
        if (!day) return null;
        const [, y, month, d, h1, min1, h2, min2] = day.map(Number);
        if (h2 * 60 + min2 < h1 * 60 + min1) return null;
        const date = ymd(y, month, d);
        if (new Date(Date.UTC(y, month - 1, d)).toISOString().slice(0, 10) !== date) return null;
        return { date, endDate: date };
    }
    const [, y1, m1, d1, y2, m2, d2] = m.map((v) => (v === undefined ? v : Number(v)));
    let endYear = y2 || y1;
    if (!y2 && m2 < m1) endYear += 1;
    const date = ymd(y1, m1, d1);
    const endDate = ymd(endYear, m2, d2);
    if (endDate < date) return null;
    return { date, endDate };
}

// 期間：優先找「▼轉蛋活動期間」，其次「▼活動期間」(販售期間、BGM 變更期間等不算)
function findPeriod(lines, allowDay = true) {
    const labels = [/^▼?轉蛋(活動)?期間/, /^▼?活動期間/];
    for (const label of labels) {
        for (let i = 0; i < lines.length; i++) {
            if (!label.test(lines[i])) continue;
            for (let j = i; j < Math.min(i + 3, lines.length); j++) {
                if (!allowDay && !PERIOD_RE.test(lines[j])) continue;
                const period = parsePeriod(lines[j]);
                if (period) return period;
            }
        }
    }
    return null;
}

// 「★5或以上角色的出現機率」這種不是轉蛋名稱
const NOT_GACHA_NAME_RE = /機率|★|[%％]/;
const quoted = (s) => [...String(s).matchAll(/「([^「」]+)」/g)].map((m) => m[1].trim())
    .filter((x) => x && !NOT_GACHA_NAME_RE.test(x));
// 標題只寫「超獸神祭」、內文沒有「轉蛋」字樣的祭典公告
const FESTIVAL_NAME_RE = /祭$|^(?:MIDNIGHT PARTY|STARLIGHT MIRAGE|綠色幻想|水之遊宴|火焰之星)$/i;

// 轉蛋名稱：
//   1. 標題裡「X」，而且內文有「X」轉蛋 或 轉蛋「X…」 (彩獸神祭、銀河冒險 II…；標題前面的角色名不會被選到。
//      內文寫 轉蛋「超獸神祭 -特別版-」時，用標題的「超獸神祭」)
//   2. 內文的 轉蛋「X」 (合作活動常見的寫法：轉蛋「藍色監獄」)
//   3. 內文的「X」轉蛋活動
//   4. 標題裡的祭典名稱 (「超獸神祭」「激獸神祭」「MIDNIGHT PARTY」…)
function findGachaName(title, text) {
    const fromTitle = quoted(title).find((x) => text.includes(`「${x}」轉蛋`) || text.includes(`轉蛋「${x}`));
    if (fromTitle) return fromTitle;
    const m2 = [...text.matchAll(/轉蛋「([^「」]+)」/g)].map((m) => m[1].trim()).find((x) => !NOT_GACHA_NAME_RE.test(x));
    if (m2) return m2;
    const m3 = [...text.matchAll(/「([^「」]+)」轉蛋活動/g)].map((m) => m[1].trim()).find((x) => !NOT_GACHA_NAME_RE.test(x));
    if (m3) return m3;
    return quoted(title).find((x) => FESTIVAL_NAME_RE.test(x)) || null;
}

const COLLAB_RE = /×\s*怪物彈珠|怪物彈珠\s*×|合作/;
const FREE_RE = /免費|登入|無料/;
// 標題只看「免費 10 連／免費轉蛋」這類寫法；「網路商店免費贈送獸神玉」之類的贈品不算 (2026-12 彩獸神祭被誤標免費)
const FREE_TITLE_RE = /(免費|無料)\s*(\d+\s*連|轉蛋|抽|單抽|十連)|登入.{0,6}(轉蛋|抽)/;
function guessTag(title, name) {
    if (COLLAB_RE.test(title)) return 'collab';
    if (FREE_TITLE_RE.test(title) || FREE_RE.test(name)) return 'free';
    return 'honke';
}

// 同篇多個單日轉蛋。只看主段落自己的期間，避免借用下層的優惠或第幾次十連。
function dailyGachas(html) {
    const sections = String(html).replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, '')
        .split(/<h2\b[^>]*>/i).slice(1);
    const found = [];
    for (const section of sections) {
        const [heading, body] = section.split(/<\/h2>/i);
        if (!body) continue;
        const m = htmlToLines(heading).join('').match(/^(?:(\d{1,2})月(\d{1,2})日限定[！!])?「([^「」]+)」$/);
        if (!m) continue;
        const name = m[3].trim();
        if (!/(?:轉蛋|獸神祭)(?:[～〜~][^～〜~]+[～〜~])?$/.test(name)
            || /^第\d+次/.test(name) || EXCLUDE_KEYWORDS.some(k => name.includes(k))) continue;
        // 官網有時用 h4 包住純圖片，仍屬於同一段。
        const lead = body.replace(/<h([3-6])\b[^>]*>\s*<img\b[^>]*>\s*<\/h\1>/gi, '').split(/<h[1-6]\b/i, 1)[0];
        const lines = htmlToLines(lead);
        const labels = lines.filter(l => /^▼(?:轉蛋)?活動期間(?:[：:]|$)/.test(l));
        if (labels.length !== 1) continue;
        const line = DAY_RE.test(labels[0]) ? labels[0] : lines[lines.indexOf(labels[0]) + 1];
        if (!DAY_RE.test(line)) continue;
        const period = parsePeriod(line);
        if (!period || period.date !== period.endDate) continue;
        if (m[1] && !period.date.endsWith('-' + pad(m[1]) + '-' + pad(m[2]))) continue;
        // 限定表仍只讀開頭，分次摺疊名單可能在後面的 h3 下。
        found.push({ name, period, body: lead, section: body });
    }
    return found.length >= 2 && new Set(found.map(g => matchKey(g.name))).size === found.length ? found : [];
}

// 解析一篇公告：是轉蛋活動就回傳 { event, date, endDate, tag, source }，不是就回傳 null
function parseArticle(html, url, listTitle = '') {
    const lines = htmlToLines(html);
    const text = lines.join('\n');
    const ogTitle = (String(html).match(/<meta\s+property="og:title"\s+content="([^"]*)"/) || [])[1];
    const title = listTitle || (ogTitle ? decodeEntities(ogTitle) : '');
    const general = /冒險|販售|商店|解禁|寶珠優惠/.test(title);
    const daily = !general && /轉蛋/.test(title) && !COLLAB_RE.test(title) ? dailyGachas(html)[0] : null;
    let name = daily?.name || findGachaName(title, text);
    // 單場大名單可能只有「保證★6…轉蛋」標題，沒有一般的「X」轉蛋活動字樣。
    if (!name && !general && title.includes('轉蛋') && /▼\s*「[^「」]+」[^\n]*角色名單[（(]點擊展開/.test(text)) {
        const titles = [...title.matchAll(/「([^「」]*轉蛋[^「」]*)」/g)].map(m => m[1].trim());
        const headings = lines.map(l => l.match(/^(?:\d+月\d+日限定[！!])?「([^「」]*轉蛋[^「」]*)」$/)?.[1]).filter(Boolean);
        if (headings.length === 1) name = headings[0];
        else if (!headings.length && titles.length === 1) name = titles[0];
    }
    if (!name) return null;
    if (EXCLUDE_KEYWORDS.some((k) => title.includes(k) || name.includes(k))) return null;
    // 保留原本完整日期區間的優先順序。只有單日時段時，另需轉蛋標題或專屬期間佐證。
    const allowDay = !general && (/轉蛋|獸神祭/.test(title) || lines.some(l => /^▼轉蛋(活動)?期間/.test(l)));
    const period = daily?.period || findPeriod(lines, false) || (allowDay && findPeriod(lines));
    if (!period) return null;
    return {
        event: `${period.date.slice(0, 4)}-${period.date.slice(5, 7)}月 ${name}`,
        date: period.date,
        endDate: period.endDate,
        tag: guessTag(title, name),
        source: url
    };
}

// ---- 合併到活動清單 ----
// 比對用的名稱：去掉「YYYY-MM月」、括號、空白與標點，英文轉小寫，全形英數轉半形
const CHINESE_DIGITS = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' };
function matchKey(name) {
    return String(name)
        .replace(/^\d{4}[-年/]\d{1,2}月?\s*/, '')
        .replace(/第([一二三四五六七八九])彈/g, (m, d) => `第${CHINESE_DIGITS[d]}彈`)
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s「」『』《》【】()（）・･\-‐－—~〜～!！?？.,，、:：]/g, '');
}

function sameEvent(existing, scraped) {
    if (existing.date !== scraped.date) return false;
    const a = matchKey(existing.event);
    const b = matchKey(scraped.event);
    return !!a && !!b && (a.includes(b) || b.includes(a));
}

// 抽卡統計用名稱認活動，清單裡不能有兩場同名：和別的日期撞名時，後來的加上開始日 (「2026-12月 彩獸神祭 (12/30)」)
const dayMark = (date) => ` (${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))})`;
function uniqueName(events, { event, date }) {
    return events.some((e) => e.event === event) ? event + dayMark(date) : event;
}

function dailySection(data, event) {
    const mark = dayMark(event.date);
    const name = event.event.endsWith(mark) ? event.event.slice(0, -mark.length) : event.event;
    return data.gachas.find(g => g.period.date === event.date && matchKey(g.name) === matchKey(name));
}

// 只新增、不刪除，也不改你手動設定的名稱、日期、標籤。
// 已經抓過的公告 (source 相同) 跳過；同一天開始、名稱互相包含的活動視為同一場，只補上缺少的 endDate / source。
// 同一篇公告拆成好幾場活動時 (分開的轉蛋，見 pool-parse.js splitArticleEvents)：
//   名稱長的先對，清單裡的一場活動只對給其中一場；對不到的照樣新增，不會被名稱包含它的另一場吃掉
//   (「五等分的新娘」不會併進「怪物彈珠聖誕節×五等分的新娘」)。清單裡已經有這篇公告的活動時，也補上還沒有的那幾場
// 回傳 links：[{ scraped, event }]，每一場公告活動對到的清單活動 (卡池資料用清單裡的名稱)
function mergeEvents(existing, scrapedList) {
    const events = existing.map((e) => ({ ...e }));
    const added = [];
    const updated = [];
    const links = [];
    const valid = scrapedList.filter(Boolean);
    const perSource = new Map();
    valid.forEach((s) => perSource.set(s.source, (perSource.get(s.source) || 0) + 1));
    const firstAt = (src) => valid.findIndex((x) => x.source === src);
    const order = [...valid].sort((a, b) => firstAt(a.source) - firstAt(b.source) || matchKey(b.event).length - matchKey(a.event).length);
    const claimed = new Set();
    const linked = new Map();
    // 同一篇拆出的活動先全部用「名稱完全相同」對過一輪，再用 sameEvent，避免長名稱先搶走短名稱自己那一場
    order.filter((s) => perSource.get(s.source) > 1).forEach((s) => {
        const exact = events.find((e) => !claimed.has(e) && e.event === s.event && (e.source ? e.source === s.source : e.date === s.date));
        if (exact) { claimed.add(exact); linked.set(s, exact); }
    });
    for (const s of order) {
        const siblings = perSource.get(s.source) > 1;
        // 只有同一篇拆出的活動才要避開已經對過的；單一場活動照舊可以對到任何一場
        const free = siblings ? events.filter((e) => !claimed.has(e)) : events;
        if (linked.has(s)) {
            const match = linked.get(s);
            links.push({ scraped: s, event: match });
            let changed = false;
            if (!match.endDate && s.endDate) { match.endDate = s.endDate; changed = true; }
            if (!match.source) { match.source = s.source; changed = true; }
            if (changed) updated.push(match);
            continue;
        }
        if (!siblings) {
            const own = events.find((e) => e.source === s.source);
            if (own) { links.push({ scraped: s, event: own }); continue; }
        }
        // 同名但日期不同：清單那場已經有別篇公告時是另一場；沒有公告的是手動加的，日期差 7 天內視為同一場
        const match = free.find((e) => e.event === s.event && (e.date === s.date
            || (!siblings && !e.source && Math.abs(Date.parse(e.date) - Date.parse(s.date)) <= 7 * 86400000)))
            || free.find((e) => (!siblings || !e.source || e.source === s.source) && sameEvent(e, s));
        if (match) {
            claimed.add(match);
            links.push({ scraped: s, event: match });
            let changed = false;
            if (!match.endDate && s.endDate) { match.endDate = s.endDate; changed = true; }
            if (!match.source) { match.source = s.source; changed = true; }
            if (changed) updated.push(match);
            continue;
        }
        const entry = { event: uniqueName(events, s), date: s.date, endDate: s.endDate, tag: s.tag, source: s.source };
        events.push(entry);
        added.push(entry);
        claimed.add(entry);
        links.push({ scraped: s, event: entry });
    }
    // 和抽卡統計一樣，新的活動排前面
    events.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return { events, added, updated, links };
}

// 清單裡的哪一場活動：先比名稱＋公告網址 (一篇公告可能有好幾場)，再退回只比網址
function findEvent(events, { event, source }) {
    return events.find((e) => e.source === source && e.event === event) || events.find((e) => e.source === source);
}

// 官網公告網址裡最新的日期距離今天幾天 (網址是 /news/YYYYMMDD_…)；一篇都沒有時回傳 null
function daysSinceLatest(urls, today) {
    const days = urls.map((u) => String(u).match(/\/news\/(\d{4})(\d{2})(\d{2})/)).filter(Boolean)
        .map((m) => Date.UTC(m[1], m[2] - 1, m[3])).filter(Number.isFinite);
    return days.length ? Math.floor((Date.parse(today) - Math.max(...days)) / 86400000) : null;
}

// 管理員貼了公告網址的活動：公告的結束日補進清單 (只補空的結束日，其他欄位不動)
//   fills：[{ source, event?, endDate }]；同篇多場時依活動名稱分開補
function fillEndDates(existing, fills) {
    const filled = [];
    const events = existing.map((e) => {
        const f = fills.find((x) => x.source && x.source === e.source && (!x.event || x.event === e.event));
        if (!f || e.endDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(f.endDate)) || f.endDate < e.date) return e;
        const next = { ...e, endDate: f.endDate };
        filled.push(next);
        return next;
    });
    return { events, filled };
}

module.exports = {
    SITE, EXCLUDE_KEYWORDS,
    htmlToLines, parseNewsList, parsePeriod, findPeriod, findGachaName, guessTag, parseArticle, dailyGachas,
    matchKey, sameEvent, dailySection, mergeEvents, fillEndDates, findEvent, daysSinceLatest
};
