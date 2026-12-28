// 把 scrape.js / backfill.js 存下來的卡池資料套用到 pools.json 和角色名冊 (characters.json)，並寫出 PR 說明用的 Markdown。
//
// 執行：node scraper/apply-pools.js <卡池資料.json> <說明.md> [摘要.json]
//   卡池資料：{ items: [{ event, data }], flags?: [{ event, source, message }] }
//   檔案有變動才會改寫；說明是空的代表沒有任何變動或需要確認的事
//   摘要 (選填)：{ changes, added, flags, regulars, newElementNames, autoMerge }，pool-pr.sh 用 autoMerge 決定直接合併還是開 PR
// GitHub Actions 會在 pools-update 分支上執行這支程式，再開 PR 給管理員確認 (見 scraper/pool-pr.sh)。
//
// pools.json 的 chars 是名冊的編號。pool-parse.js 內部用名稱比對，所以這裡讀檔時把編號換成名稱、
// 寫檔時換回編號。名冊沒有的名稱在限定、合作卡池會編新號，單場名單則保留名稱。
// 名冊只放卡池裡的角色 (★6 的限定、期間限定，★5、★6 的合作)；公告屬性欄的其他角色 (常駐、★4、合作禮包…) 只寫進屬性表 elements.json。
'use strict';

const fs = require('fs');
const path = require('path');
const { planPoolChanges, formatPoolsJson, describePoolChanges, mergeElements } = require('./pool-parse.js');
const R = require('../roster.js');
const { poolKey } = require('../pools.js');

const POOLS_FILE = path.join(__dirname, '..', 'pools.json');
const ROSTER_FILE = path.join(__dirname, '..', 'characters.json');
const ELEMENTS_FILE = path.join(__dirname, '..', 'elements.json');
const OVERRIDES_FILE = path.join(__dirname, 'name-overrides.json');

const readText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// 純函式：{ pools (編號), roster, elements (elements.json), overrides (name-overrides.json), items } → 要寫的內容與說明
function applyPools({ pools, roster, elements, overrides, items, flags }) {
    const table = (elements && elements.elements) || {};
    const { byKey, problems } = R.indexRoster(roster);
    if (problems.length) throw new Error('角色名冊有問題：\n' + problems.join('\n'));
    const fromRoster = R.rosterOverrides(roster);
    const all = {
        ...(overrides || {}),
        global: { ...fromRoster.global, ...((overrides && overrides.global) || {}) },
        pools: { ...fromRoster.pools, ...((overrides && overrides.pools) || {}) },
        rosterKeys: new Set(byKey.keys()),
        lineupNames: new Map([...Object.entries(table).map(([name, element]) => [poolKey(name), { name, element }]), ...byKey]),
        lineupSpellings: [...new Set([...Object.keys(table), ...(roster.characters || []).flatMap(R.namesOf)])],
        // 名冊的類別 { 比對用名稱: kind }：新系列轉蛋判斷哪些角色是限定 (角色頁標過的以名冊為準)；屬性表 (常駐等) 的名稱算 regular
        kinds: {
            ...Object.fromEntries(Object.keys((elements && elements.elements) || {}).map((n) => [poolKey(n), 'regular'])),
            ...Object.fromEntries((roster.characters || []).filter((c) => c.kind)
                .flatMap((c) => R.namesOf(c).map((n) => [poolKey(n), c.kind])))
        }
    };
    const orphanFlags = [];
    const named = R.poolsToNames(pools, roster, (o) => orphanFlags.push({ event: o.pool, source: '',
        message: `卡池用到名冊沒有的編號 ${o.id}（可能在這個 PR 開著時被合併了），改用原本的名稱「${o.name}」對回名冊；如果下面出現同名的新角色，請改成併進去的那隻` }));
    const result = planPoolChanges(named, items, all);
    result.flags.push(...orphanFlags);
    const known = Object.fromEntries(Object.entries(table).filter(([, e]) => e));
    const merged = mergeElements({ ...known, ...R.rosterElements(roster) }, items, result.data, all);
    const withElements = R.applyElements(roster, merged.elements, table);
    const converted = R.poolsToIds(result.data, withElements.data);
    // 進了卡池 (名冊) 的名稱從屬性表拿掉，屬性帶進名冊
    const moved = R.moveRosterElements(converted.data, withElements.table);
    const rosterNames = R.indexRoster(moved.data).byKey;
    const tableKeys = new Set(Object.keys(moved.table).map(poolKey));
    const regulars = result.regulars.filter((name) => !rosterNames.has(poolKey(name)) && !tableKeys.has(poolKey(name)));
    result.flags.push(...merged.flags, ...(Array.isArray(flags) ? flags : []));

    const added = [...converted.added, ...withElements.added];
    // 屬性表多出來的名稱 (含公告屬性欄帶進來的)：用套用前的屬性表比，自動合併時當成新名字
    const finalTable = { ...moved.table, ...Object.fromEntries(regulars.map((name) => [name, ''])) };
    const newElementNames = Object.keys(finalTable).filter((name) => !Object.prototype.hasOwnProperty.call(table, name));
    const lines = [];
    if (added.length) {
        lines.push('### 角色名冊', '', `- 新角色 ${added.length} 個（characters.json 編了新的編號；如果其實是既有角色的另一種寫法，請不要 Merge，告訴 Claude 是哪一隻）`);
        added.forEach((a) => lines.push(`  - ${a.id} ${a.name}${a.pool ? `（${a.pool}）` : ''}`));
    }
    if (withElements.filled) lines.push(...(added.length ? [] : ['### 角色名冊', '']), `- 補上 ${withElements.filled} 個角色的屬性`);
    if (withElements.others) lines.push(...(added.length || withElements.filled ? [] : ['### 角色名冊', '']), `- 屬性表（elements.json，名冊以外的角色）補上 ${withElements.others} 個名稱的屬性`);
    if (regulars.length) {
        const label = result.changes.some(c => c.type.endsWith('-lineup')) ? '名冊外的角色' : '新系列的常駐角色';
        lines.push(...(lines.length ? [] : ['### 角色名冊', '']), `- 屬性表（elements.json）記下 ${regulars.length} 個${label}：${regulars.join('、')}`);
    }
    return {
        poolsText: formatPoolsJson(converted.pools),
        rosterText: R.formatRoster(moved.data),
        elementsText: formatElements({ ...(elements || {}), elements: finalTable }),
        report: describePoolChanges(result) + (lines.length ? lines.join('\n') + '\n' : ''),
        changes: result.changes.length, added: added.length, flags: result.flags.length, regulars: regulars.length, newElementNames: newElementNames.length
    };
}

// elements.json：名冊以外的角色 (常駐、本家 ★5、★4、合作禮包…) 的屬性，只用來替名稱上色、認得抽卡紀錄裡的名稱。屬性不知道時是 ""
const ELEMENTS_NOTE = '名冊以外的角色 (常駐、本家 ★5、★4、合作禮包…) 的屬性：{ 名稱: 屬性 (火水木光闇，不知道時是空字串) }。網頁用來替名稱上色、認得抽卡紀錄裡的名稱；爬蟲從公告的屬性欄補上，角色頁編輯模式標成常駐的名稱也寫在這裡。名冊 (characters.json) 只放 ★6 的限定、期間限定，以及 ★5、★6 的合作 (轉蛋) 角色。';
function formatElements(data) {
    const entries = Object.entries((data && data.elements) || {}).sort(([a], [b]) => a.localeCompare(b, 'zh-Hant'));
    return ['{', `  "說明": ${JSON.stringify((data && data['說明']) || ELEMENTS_NOTE)},`, '  "elements": {',
        entries.map(([n, e]) => `    ${JSON.stringify(n)}: ${JSON.stringify(e)}`).join(',\n'), '  }', '}', ''].join('\n');
}

function main() {
    const [itemsFile, reportFile, summaryFile] = process.argv.slice(2);
    if (!itemsFile || !reportFile) {
        console.error('用法：node scraper/apply-pools.js <卡池資料.json> <說明.md>');
        process.exit(1);
    }
    const input = JSON.parse(fs.readFileSync(itemsFile, 'utf8'));
    const poolsBefore = readText(POOLS_FILE);
    const rosterBefore = readText(ROSTER_FILE);
    const elementsBefore = fs.existsSync(ELEMENTS_FILE) ? readText(ELEMENTS_FILE) : '';
    const out = applyPools({
        pools: JSON.parse(poolsBefore),
        roster: JSON.parse(rosterBefore),
        elements: elementsBefore ? JSON.parse(elementsBefore) : {},
        overrides: fs.existsSync(OVERRIDES_FILE) ? JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8')) : {},
        items: Array.isArray(input.items) ? input.items : [],
        flags: input.flags
    });
    if (out.poolsText !== poolsBefore) fs.writeFileSync(POOLS_FILE, out.poolsText);
    if (out.rosterText !== rosterBefore) fs.writeFileSync(ROSTER_FILE, out.rosterText);
    if (out.elementsText !== elementsBefore) fs.writeFileSync(ELEMENTS_FILE, out.elementsText);
    fs.writeFileSync(reportFile, out.report);
    if (summaryFile) fs.writeFileSync(summaryFile, JSON.stringify({ changes: out.changes, added: out.added, flags: out.flags, regulars: out.regulars, newElementNames: out.newElementNames, autoMerge: canAutoMerge(out) }));
    console.log(`卡池：變動 ${out.changes} 筆，新角色 ${out.added} 個，需要確認 ${out.flags} 項`);
}

if (require.main === module) main();
// 可以不經管理員確認直接合併：沒有新角色、沒有新的常駐名稱、沒有需要確認的事 (2026-12-10 使用者決定)
function canAutoMerge(out) {
    return out.changes > 0 && out.added === 0 && out.regulars === 0 && out.newElementNames === 0 && out.flags === 0;
}

module.exports = { applyPools, formatElements, canAutoMerge };
