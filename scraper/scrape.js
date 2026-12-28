// 抓官網公告裡的轉蛋活動，新增到 Firestore 的 shared/events (抽卡統計和行事曆共用的活動清單)。
// 同時把公告裡的卡池角色存成 --pool-items 指定的檔案，之後由 apply-pools.js 開 PR 更新 pools.json。
//
// 執行：
//   node scraper/scrape.js            正式執行，需要環境變數 FIREBASE_SERVICE_ACCOUNT (service account 金鑰 JSON)
//   node scraper/scrape.js --dry-run  只顯示會新增什麼，不寫入；活動清單改讀抽卡統計網站上的 events.json
//   加上 --pool-items <檔案>         把這次讀到的卡池資料存成檔案 (給 apply-pools.js 用)
//   環境變數 RECHECK=<公告網址,...>   這幾篇公告即使處理過也重讀一次 (一篇公告有好幾個分開的轉蛋時，補上清單還沒有的那幾場；
//                                     已經在清單裡的不改名、不重複新增)。workflow 手動執行的「重讀公告」就是填這個
//
// GitHub Actions 一天執行三次 (見 .github/workflows/scrape.yml)。
'use strict';

const fs = require('fs');
const path = require('path');
const { SITE, parseNewsList, parseArticle, mergeEvents, fillEndDates, findEvent, dailySection } = require('./parse.js');
const { extractPoolData, splitArticleEvents } = require('./pool-parse.js');

const NEWS_URL = `${SITE}/news/`;
const FALLBACK_EVENTS_URL = 'https://emily4027.github.io/monster-strike-toolbox/gacha/events.json';
const LOG_FILE = path.join(__dirname, 'log.md');
// 處理過的轉蛋公告網址。活動被管理員刪掉後，公告還在列表上也不會再加回去
const SEEN_FILE = path.join(__dirname, 'seen.json');
// 已經整理過卡池的公告網址。管理員在行事曆替活動貼上公告網址後，不在這份清單裡的會在下次執行時讀取
const POOL_SEEN_FILE = path.join(__dirname, 'pool-seen.json');
const USER_AGENT = 'monster-strike-gacha-data-bot (+https://github.com/emily4027/monster-strike-gacha-data)';
const REQUEST_DELAY_MS = 1000;   // 每篇公告間隔，避免對官網送太多請求
const TAG_LABELS = { honke: '本家', collab: '合作', free: '免費', orb: '寶珠' };

function readSeen() {
    try {
        const list = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'));
        return Array.isArray(list) ? list.filter((u) => typeof u === 'string') : [];
    } catch (e) {
        return [];
    }
}

function saveSeen(seen, scraped) {
    const next = [...new Set([...seen, ...scraped.map((e) => e.source)])].sort();
    if (next.length !== seen.length) fs.writeFileSync(SEEN_FILE, JSON.stringify(next, null, 2) + '\n');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url) {
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
    return response.text();
}

// 抓列表上還沒處理過的公告，回傳解析出的轉蛋活動 (poolData：公告裡的卡池角色，見 pool-parse.js)
//   recheck：即使處理過也要重讀的公告網址
async function scrapeGachaEvents(knownSources, recheck = new Set()) {
    const items = parseNewsList(await fetchText(NEWS_URL));
    // 一篇都讀不到 = 官網版面改了，讓 workflow 失敗，GitHub 會寄信通知
    if (items.length === 0) throw new Error('公告列表一篇都讀不到，官網版面可能改了，請檢查 scraper/parse.js');

    const found = [];
    for (const item of items) {
        if (knownSources.has(item.url) && !recheck.has(item.url)) continue;
        try {
            const html = await fetchText(item.url);
            const event = parseArticle(html, item.url, item.title);
            if (event) {
                // 一篇公告有好幾個分開的轉蛋時各算一場活動 (卡池資料共用整篇，卡池那邊依活動名稱挑段落)
                const poolData = extractPoolData(html);
                splitArticleEvents(event, poolData).forEach((e) => found.push({ ...e, poolData }));
            }
        } catch (error) {
            console.warn(`[略過] ${item.url}：${error.message}`);
        }
        await sleep(REQUEST_DELAY_MS);
    }
    console.log(`公告 ${items.length} 篇，轉蛋活動 ${found.length} 篇（已處理過的不重抓）`);
    return found;
}

// 環境變數 RECHECK：逗號或空白分隔的官網公告網址
function readRecheck() {
    return new Set(String(process.env.RECHECK || '').split(/[\s,]+/).filter((u) => u.startsWith(`${SITE}/news/`)));
}

const taipeiDate = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const describe = (e) => `${e.event}（${e.date}${e.endDate ? ` ～ ${e.endDate}` : ''}，${TAG_LABELS[e.tag] || '未分類'}）`;

function printResult({ added, updated }) {
    added.forEach((e) => console.log(`[新增] ${describe(e)} ${e.source}`));
    updated.forEach((e) => console.log(`[補上] ${describe(e)} ${e.source || ''}`));
    if (!added.length && !updated.length) console.log('沒有新的轉蛋活動');
}

// 有變動時記到 scraper/log.md (新的在上面)；workflow 會 commit 這個檔案
function readPoolSeen() {
    try {
        const list = JSON.parse(fs.readFileSync(POOL_SEEN_FILE, 'utf8'));
        return Array.isArray(list) ? list.filter((u) => typeof u === 'string') : [];
    } catch (e) {
        return [];
    }
}

function savePoolSeen(seen, sources) {
    const next = [...new Set([...seen, ...sources])].sort();
    if (next.length !== seen.length) fs.writeFileSync(POOL_SEEN_FILE, JSON.stringify(next, null, 2) + '\n');
}

// 管理員在行事曆貼了公告網址、但還沒整理過卡池的活動：讀那篇公告
//   回傳 [{ event (清單裡的活動), endDate (公告的結束日，可能沒有), poolData }]；讀不到的公告下次再試
async function scrapeLinkedEvents(events, poolSeen, skip) {
    const todo = events.filter((e) => typeof e.source === 'string' && e.source.startsWith(`${SITE}/`)
        && !poolSeen.has(e.source) && !skip.has(e.source));
    const found = [];
    // 同一網址只抓一次，整組處理完才記入 pool-seen。
    const sources = new Set(todo.map(e => e.source));
    for (const source of sources) {
        try {
            const html = await fetchText(source);
            const parsed = parseArticle(html, source);
            const poolData = extractPoolData(html);
            for (const event of todo.filter(e => e.source === source)) {
                const period = poolData.daily ? dailySection(poolData, event)?.period : parsed;
                found.push({ event, endDate: period?.endDate || '', poolData });
                console.log(`[貼上的公告] ${event.event} ${source}`);
            }
        } catch (error) {
            console.warn(`[略過] ${source}：${error.message}`);
        }
        await sleep(REQUEST_DELAY_MS);
    }
    return found;
}

// 卡池資料：用活動清單裡的名稱和標籤 (公告和既有活動視為同一場時，以清單為準)
//   links：mergeEvents 回傳的對應 (同一篇公告拆成好幾場時，各自對到清單裡的那一場)
function savePoolItems(scraped, events, linked = [], links = []) {
    const index = process.argv.indexOf('--pool-items');
    if (index === -1 || !process.argv[index + 1]) return;
    const items = scraped.map((s) => {
        const link = links.find((l) => l.scraped === s);
        const match = (link && link.event) || findEvent(events, s) || s;
        return { event: { event: match.event, date: match.date, tag: match.tag, source: s.source }, data: s.poolData };
    });
    const flags = [];
    linked.forEach((l) => {
        const e = findEvent(events, l.event) || l.event;
        items.push({ event: { event: e.event, date: e.date, tag: e.tag, source: e.source }, data: l.poolData });
        if (!l.poolData.daily && !l.poolData.lineups && l.poolData.limited.length === 0 && l.poolData.collab.length === 0) {
            flags.push({ event: e.event, source: e.source, message: '管理員貼上的公告裡找不到卡池的角色表，卡池沒有更新' });
        }
    });
    if (items.length === 0) return;
    fs.writeFileSync(process.argv[index + 1], JSON.stringify({ items, flags }, null, 2));
    console.log(`卡池資料 ${items.length} 篇存到 ${process.argv[index + 1]}`);
}

function appendLog({ added, updated }) {
    if (!added.length && !updated.length) return;
    const lines = [`## ${taipeiDate()}`, ''];
    added.forEach((e) => lines.push(`- 新增：${describe(e)} [公告](${e.source})`));
    updated.forEach((e) => lines.push(`- 補上結束日 / 來源：${describe(e)}${e.source ? ` [公告](${e.source})` : ''}`));
    lines.push('', '');
    const header = '# 爬蟲紀錄\n\n每天自動新增到活動清單的轉蛋活動。名稱、標籤判斷錯誤時，請到抽卡統計的管理員介面修改。\n\n';
    const old = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8').replace(header, '') : '';
    fs.writeFileSync(LOG_FILE, header + lines.join('\n') + old);
}

async function dryRun() {
    const existing = JSON.parse(await fetchText(FALLBACK_EVENTS_URL));
    console.log(`[試跑] 活動清單讀抽卡統計的 events.json（${existing.length} 筆），不會寫入任何地方`);
    const scraped = await scrapeGachaEvents(new Set([...readSeen(), ...existing.map((e) => e.source).filter(Boolean)]), readRecheck());
    const merged = mergeEvents(existing, scraped);
    printResult(merged);
    savePoolItems(scraped, merged.events, [], merged.links);
}

async function run() {
    const { initializeApp, cert } = require('firebase-admin/app');
    const { getFirestore, FieldValue } = require('firebase-admin/firestore');
    initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
    const db = getFirestore();
    const ref = db.collection('shared').doc('events');

    // 先讀一次清單，已處理過的公告就不用再抓
    const snap = await ref.get();
    const before = snap.exists && Array.isArray(snap.data().events) ? snap.data().events : [];
    if (before.length === 0) throw new Error('雲端活動清單是空的，為避免建立不完整的清單，先不寫入');
    const seen = readSeen();
    const scraped = await scrapeGachaEvents(new Set([...seen, ...before.map((e) => e.source).filter(Boolean)]), readRecheck());
    // 管理員在行事曆貼了公告網址的活動
    const poolSeen = readPoolSeen();
    const linked = await scrapeLinkedEvents(before, new Set(poolSeen), new Set(scraped.map((s) => s.source)));
    if (scraped.length === 0 && linked.length === 0) { console.log('沒有新的轉蛋活動'); return; }

    // 寫入時在交易裡重新讀取，以最新的清單合併 (管理員剛好在改也不會被蓋掉)
    const fills = linked.filter((l) => l.endDate).map((l) => ({ source: l.event.source, event: l.event.event, endDate: l.endDate }));
    const result = await db.runTransaction(async (tx) => {
        const current = await tx.get(ref);
        const events = current.exists && Array.isArray(current.data().events) ? current.data().events : [];
        const merged = mergeEvents(events, scraped);
        const filled = fillEndDates(merged.events, fills);
        if (merged.added.length || merged.updated.length || filled.filled.length) {
            tx.set(ref, { events: filled.events, updatedAt: FieldValue.serverTimestamp() });
        }
        return { ...merged, events: filled.events, updated: [...merged.updated, ...filled.filled] };
    });
    printResult(result);
    appendLog(result);
    saveSeen(seen, scraped);
    savePoolSeen(poolSeen, [...scraped.map((s) => s.source), ...linked.map((l) => l.event.source)]);
    savePoolItems(scraped, result.events, linked, result.links);
}

const main = process.argv.includes('--dry-run') ? dryRun : run;
if (main === run && !process.env.FIREBASE_SERVICE_ACCOUNT) {
    console.error('缺少環境變數 FIREBASE_SERVICE_ACCOUNT。只想看結果請加 --dry-run。');
    process.exit(1);
}
main().catch((error) => {
    console.error(error);
    process.exit(1);
});
