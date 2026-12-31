// 執行：node --test tests/
// 公告 → 卡池的解析 (scraper/pool-parse.js)。HTML 是照官網格式手寫的簡化版本
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const X = require('../scraper/pool-parse.js');
const { poolKey } = require('../pools.js');

const FESTIVAL = `
<h2>全新限定角色登場！</h2>
<table><tbody>
<tr><th>「綠色幻想」限定角色</th></tr>
<tr><td><span>三日月宗近　</span>安朵美達　<span>麻穗呂芭波菈里絲</span>　西施　<br>艾特華爾　新角色甲</td></tr>
</tbody></table>`;

const GENERATION = `
<table><tbody>
<tr><th>轉出對象限定角色</th></tr>
<tr><td>媽祖　綿津見</td></tr>
<tr><th>轉出對象期間限定角色</th></tr>
<tr><td>新年魔術王 所羅門　與自由奪還者的共鬥 所羅門 MV</td></tr>
<tr><th>火屬性</th></tr>
<tr><td>不要收這個</td></tr>
</tbody></table>`;

const COLLAB = `
<h5>◆INDEX◆</h5>
<h5>◎轉蛋「作品A」開跑！<br>◎介紹合作活動角色！</h5>
<h4>轉蛋「作品A」開跑！</h4>
<h5>【合作活動轉蛋詳情】</h5>
<table><tbody>
<tr><th>角色名</th><th>稀有度</th><th>屬性</th></tr>
<tr><td>角色一</td><td>★4</td><td>火</td></tr>
<tr><td>角色 二</td><td>★6（獸神化前）</td><td>水</td></tr>
<tr><td>角色三</td><td>★6(獸神化前)</td><td>木</td></tr>
</tbody></table>
<h4>合作活動冒險登場！</h4>
<table><tbody>
<tr><th>角色名</th><th>稀有度</th><th>屬性</th></tr>
<tr><td>冒險角色</td><td>★6（獸神化前）</td><td>光</td></tr>
</tbody></table>`;

const POOLS = () => ({
    '說明': '測試',
    pools: [
        { pool: '作品A', kind: 'collab', match: ['2026-05月+作品A'], source: 'https://example.com/a', chars: ['角色一', '角色 二', '角色三'] },
        { pool: '舊作品', kind: 'collab', match: ['2024-01月+舊作品'], chars: ['舊角色'] },
        { pool: '綠色幻想', kind: 'limited', source: 'https://example.com/list', chars: ['三日月宗近', '安朵美達', '麻穗呂芭', '波菈里絲', '西施'] },
        { pool: '綠色幻想', kind: 'limited', months: ['2026-11'], chars: ['三日月宗近', '安朵美達', '麻穗呂芭', '波菈里絲', '西施', '艾特華爾', '新角色甲'] },
        { pool: '怪物彈珠世代 2019', kind: 'limited', match: ['世代+2019'], chars: ['媽祖', '綿津見'] }
    ]
});
const item = (event, date, tag, html) => ({
    event: { event, date, tag, source: `https://example.com/${date}` },
    data: X.extractPoolData(html)
});

test('限定角色表：全形空白與換行分隔，名稱裡的半形空白保留；屬性表不收', () => {
    assert.deepEqual(X.parseLimitedLists(FESTIVAL).map((l) => [l.poolName, l.names]), [
        ['綠色幻想', ['三日月宗近', '安朵美達', '麻穗呂芭波菈里絲', '西施', '艾特華爾', '新角色甲']]
    ]);
    assert.deepEqual(X.parseLimitedLists(GENERATION).map((l) => l.names), [
        ['媽祖', '綿津見'],
        ['新年魔術王 所羅門', '與自由奪還者的共鬥 所羅門 MV']
    ]);
    assert.deepEqual(X.splitNameCell('正宗 莫比烏斯 久遠'), ['正宗', '莫比烏斯', '久遠']);
});

test('合作角色表：只看「轉蛋「X」」段落 (目錄、冒險段落不算)', () => {
    const sections = X.parseCollabSections(COLLAB);
    assert.equal(sections.length, 1);
    assert.equal(sections[0].gachaName, '作品A');
    assert.deepEqual(sections[0].rows.filter((r) => X.isStar6Base(r.rarity)).map((r) => r.name), ['角色 二', '角色三']);
});

test('黏在一起的名稱用已知名稱拆開；新名稱、只差一個字的名稱會標出來', () => {
    const known = X.knownNames(POOLS());
    assert.deepEqual(X.splitGlued('麻穗呂芭波菈里絲', known), ['麻穗呂芭', '波菈里絲']);
    assert.equal(X.splitGlued('西施', known), null);
    const { names, notes } = X.cleanNames(['麻穗呂芭波菈里絲', '西旅', '全新角色'], known);
    assert.deepEqual(names, ['麻穗呂芭', '波菈里絲', '西旅', '全新角色']);
    assert.equal(notes.length, 3);
    assert.match(notes[1], /「西旅」和既有的 「西施」 只差一個字/);
    assert.match(notes[2], /沒出現過/);
});

test('限定卡池：名單和既有版本都不同 → 加一個只屬於這個月的版本，依月份排在同名卡池裡', () => {
    const html = FESTIVAL.replace('<br>艾特華爾　新角色甲', '圖坦卡門');
    const r = X.planPoolChanges(POOLS(), [item('2024-09月 綠色幻想', '2024-09-04', 'honke', html)]);
    assert.equal(r.changes.length, 1);
    const c = r.changes[0];
    assert.equal(c.type, 'add-version');
    assert.equal(c.month, '2024-09');
    assert.deepEqual(c.added, ['圖坦卡門']);
    assert.deepEqual(c.removed, []);
    const names = r.data.pools.map((p) => `${p.pool}${p.months ? '@' + p.months.join(',') : ''}`);
    assert.deepEqual(names, ['作品A', '舊作品', '綠色幻想', '綠色幻想@2024-09', '綠色幻想@2026-11', '怪物彈珠世代 2019']);
    assert.ok(r.flags.some((f) => /黏在一起/.test(f.message)));

    // 和某一期的名單相同 → 把月份加進那個版本，不新增
    const same = X.planPoolChanges(POOLS(), [item('2026-12月 綠色幻想', '2026-12-04', 'honke', FESTIVAL)]);
    assert.equal(same.changes[0].type, 'add-month');
    assert.deepEqual(same.data.pools.find((p) => p.months && p.months.includes('2026-12')).months, ['2026-11', '2026-12']);
    assert.equal(same.data.pools.length, POOLS().pools.length);
    // 同一個月已經有相同名單 → 不動
    const again = X.planPoolChanges(POOLS(), [item('2026-11月 綠色幻想', '2026-11-05', 'honke', FESTIVAL)]);
    assert.equal(again.changes.length, 0);
    assert.equal(again.flags.length, 0);
});

test('限定卡池：同一個月已經有不同名單的版本 → 不寫，只標出來', () => {
    const html = FESTIVAL.replace('　新角色甲', '');
    const r = X.planPoolChanges(POOLS(), [item('2026-11月 綠色幻想', '2026-11-05', 'honke', html)]);
    assert.equal(r.changes.length, 0);
    assert.match(r.flags[0].message, /2026-11 已經有一個版本.*少了：新角色甲/);
});

test('限定卡池：用活動名稱 (世代+2019) 對到卡池，期間限定角色一起收', () => {
    const r = X.planPoolChanges(POOLS(), [item('2026-07月 怪物彈珠世代2019 〜所羅門篇〜', '2026-07-12', 'honke', GENERATION)]);
    assert.equal(r.changes.length, 1);
    assert.deepEqual(r.changes[0].added, ['新年魔術王 所羅門', '與自由奪還者的共鬥 所羅門 MV']);
    const added = r.data.pools.find((p) => p.months && p.months.includes('2026-07'));
    assert.deepEqual(added.match, ['世代+2019']);
});

test('同一批依日期由舊到新：後面名單相同的期數加進前面剛加的版本', () => {
    const html = FESTIVAL.replace('<br>艾特華爾　新角色甲', '圖坦卡門');
    const r = X.planPoolChanges(POOLS(), [
        item('2025-03月 綠色幻想', '2025-03-01', 'honke', html),
        item('2024-09月 綠色幻想', '2024-09-04', 'honke', html)
    ]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.month]), [['add-version', '2024-09'], ['add-month', '2025-03']]);
    assert.deepEqual(r.data.pools.find((p) => p.months && p.months.includes('2024-09')).months, ['2024-09', '2025-03']);
});

test('合作卡池：收★6（獸神化前）和★5、★4 不收，名單不同時改那一筆；沒有卡池時新增並標出來', () => {
    const update = X.planPoolChanges(POOLS(), [item('2026-05月 作品A', '2026-05-10', 'collab', COLLAB)]);
    assert.equal(update.changes[0].type, 'update-collab');
    assert.deepEqual(update.changes[0].removed, ['角色一']);
    assert.deepEqual(update.data.pools[0].chars, ['角色 二', '角色三']);
    assert.equal(update.data.pools[0].source, 'https://example.com/a');   // 原本的來源保留

    const created = X.planPoolChanges(POOLS(), [item('2025-02月 作品A', '2025-02-10', 'collab', COLLAB)]);
    assert.equal(created.changes[0].type, 'new-collab');
    const entry = created.data.pools.find((p) => p.match && p.match[0] === '2025-02月+作品A');
    assert.ok(entry);
    // 合作卡池依年月由新到舊：2025-02 排在 2026-05 和 2024-01 之間
    assert.deepEqual(created.data.pools.slice(0, 3).map((p) => p.match[0]), ['2026-05月+作品A', '2025-02月+作品A', '2024-01月+舊作品']);
    assert.ok(created.flags.some((f) => /新的合作卡池/.test(f.message)));

    // 好幾個年月的卡池 (2024-09、2026-08 都開過) 用最新的年月排序：2025-02 的新卡池排在它後面
    const multi = POOLS();
    multi.pools.splice(1, 0, { pool: '重開作品', kind: 'collab', match: ['2024-09月+重開作品', '2026-04月+重開作品'], chars: ['重開角色'] });
    const after = X.planPoolChanges(multi, [item('2025-02月 作品A', '2025-02-10', 'collab', COLLAB)]);
    assert.deepEqual(after.data.pools.slice(0, 4).map((p) => p.pool), ['作品A', '重開作品', '作品A（2025-02 複刻）', '舊作品']);
});

test('合作卡池：找不到★6、或段落不只一個 → 只標出來', () => {
    const noStar6 = X.planPoolChanges(POOLS(), [item('2026-05月 作品A', '2026-05-10', 'collab', COLLAB.replace(/★6（獸神化前）|★6\(獸神化前\)/g, '★4'))]);
    assert.equal(noStar6.changes.length, 0);
    assert.match(noStar6.flags[0].message, /沒有「★6（獸神化前）」/);
    // ★5 也收 (只有 ★4 不收)
    const star5 = X.planPoolChanges(POOLS(), [item('2026-05月 作品A', '2026-05-10', 'collab', COLLAB.replace('<td>★4</td>', '<td>★5</td>'))]);
    assert.equal(star5.changes.length, 0);   // 角色一、角色 二、角色三 都在卡池裡，沒有變動

    // 好幾個段落、名稱都和活動名稱對不起來 → 只標出來
    const two = COLLAB.replace('<h4>轉蛋「作品A」開跑！</h4>', '<h4>轉蛋「作品B」開跑！</h4>').replace('<h4>合作活動冒險登場！</h4>', '<h4>轉蛋「作品C」再度登場！</h4>');
    const r = X.planPoolChanges(POOLS(), [item('2026-05月 作品A', '2026-05-10', 'collab', two)]);
    assert.equal(r.changes.length, 0);
    assert.match(r.flags[0].message, /好幾個轉蛋段落/);
});

test('稀有度的各種寫法、轉蛋《X》與沒有名稱的轉蛋標題都認得', () => {
    ['★6（獸神化前）', '（獸神化前）★6', '獸神化前（★6）', '★6 (獸神化前)'].forEach((r) => assert.ok(X.isStar6Base(r), r));
    assert.ok(!X.isStar6Base('★6'));
    assert.ok(!X.isStar6Base('★5'));
    // 合作卡池收 ★6（獸神化前）和 ★5，★4、★6（獸神化後）不收
    ['★6（獸神化前）', '★5', '★5（進化前）'].forEach((r) => assert.ok(X.isCollabRarity(r), r));
    ['★4', '★4（進化前）', '★6（獸神化後）', '★6', '', '★5（進化後）', '★5（神化後）', '★5以上確定', '★4～★5'].forEach((r) => assert.ok(!X.isCollabRarity(r), r));
    const html = COLLAB.replace('<h4>轉蛋「作品A」開跑！</h4>', '<h4>轉蛋《作品A》開跑！</h4>');
    assert.equal(X.parseCollabSections(html)[0].gachaName, '作品A');
    const nested = COLLAB.replace('<h4>轉蛋「作品A」開跑！</h4>', '<h4>轉蛋「《作品A》系列」開跑！</h4>');
    assert.equal(X.parseCollabSections(nested)[0].gachaName, '《作品A》系列');
    const unnamed = COLLAB.replace('<h4>轉蛋「作品A」開跑！</h4>', '<h2>第2彈合作活動轉蛋開跑＆介紹角色！</h2>')
        .replace('<h4>合作活動冒險登場！</h4>', '<h3>轉蛋《作品A 第1彈》登場</h3>');
    const sections = X.parseCollabSections(unnamed);
    assert.deepEqual(sections.map((x) => x.gachaName), ['', '作品A 第1彈']);
    assert.deepEqual(X.pickSections(sections, '2026-05月 作品A'), [sections[0]]);
});

test('好幾個轉蛋段落：名稱相同的那段 → 名稱包含在活動名稱裡的那幾段', () => {
    const s = (gachaName) => ({ gachaName, rows: [] });
    const a = [s('超獸神祭×鬼滅之刃'), s('鬼滅之刃')];
    assert.deepEqual(X.pickSections(a, '2025-10月 超獸神祭×鬼滅之刃'), [a[0]]);
    const b = [s('葬送的芙莉蓮第2彈'), s('葬送的芙莉蓮第1彈')];
    assert.deepEqual(X.pickSections(b, '2026-01月 葬送的芙莉蓮第二彈'), [b[0]]);
    const c = [s('咒術迴戰'), s('STARLIGHT MIRAGE×劇場版 咒術迴戰 0')];
    assert.deepEqual(X.pickSections(c, '2024-01月 咒術迴戰 & STARLIGHT MIRAGE×劇場版 咒術迴戰 0'), c);
    assert.equal(X.pickSections([s('X'), s('Y')], '2026-01月 Z'), null);
});

test('合作祭典：公告只用屬性分限定角色 → 用對應屬性的名單；都沒有 → 沿用這期之前最近一期的名單', () => {
    const elementTable = '<table><tbody><tr><th>木屬性</th></tr><tr><td>三日月宗近 西施</td></tr><tr><th>闇屬性</th></tr><tr><td>凱撒</td></tr></tbody></table>';
    const byElement = X.planPoolChanges(POOLS(), [item('2026-05月 綠色幻想×作品A', '2026-05-10', 'collab', COLLAB + elementTable)]);
    const v = byElement.data.pools.find((p) => p.pool === '綠色幻想' && p.months && p.months.includes('2026-05'));
    assert.deepEqual(v.chars, ['三日月宗近', '西施']);

    // 沒有限定表：沿用 2026-05 之前最近的一期 (沒有 → 標出來)；2026-12 之前最近的是 2026-11
    const early = X.planPoolChanges(POOLS(), [item('2026-05月 綠色幻想×作品A', '2026-05-10', 'collab', COLLAB)]);
    assert.ok(early.flags.some((f) => /之前也沒有可以沿用的名單/.test(f.message)));
    const late = X.planPoolChanges(POOLS(), [item('2026-12月 綠色幻想×作品A', '2026-12-10', 'collab', COLLAB)]);
    const inherit = late.changes.find((c) => c.type === 'inherit');
    assert.equal(inherit.previous, '2026-11');
    assert.deepEqual(late.data.pools.find((p) => p.pool === '綠色幻想' && p.months && p.months.includes('2026-12')).months, ['2026-11', '2026-12']);
});

test('本家：活動名稱對到好幾個卡池時，用表頭的名稱 (沒有這個卡池就新增)', () => {
    const pools = { pools: [
        { pool: '世代 2013＆2014', kind: 'limited', match: ['世代+2013'], chars: ['米迦勒'] },
        { pool: '世代 2017', kind: 'limited', match: ['世代+2017'], chars: ['彌勒'] }
    ] };
    const html = '<table><tbody><tr><th>「世代 2013＆2014＆2017」限定角色</th></tr><tr><td>米迦勒　彌勒</td></tr>'
        + '<tr><th>「世代 2013＆2014＆2017」期間限定角色</th></tr><tr><td>新年彌勒</td></tr></tbody></table>';
    const r = X.planPoolChanges(pools, [item('2024-09月 世代 2013＆2014＆2017 (烏列爾)', '2024-09-30', 'honke', html)]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool]), [['new-limited', '世代 2013＆2014＆2017']]);
    assert.deepEqual(r.changes[0].chars, ['米迦勒', '彌勒', '新年彌勒']);
});

test('pools.json 重新輸出和原本的檔案一字不差 (一個卡池一行)', () => {
    const file = path.join(__dirname, '..', 'pools.json');
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(X.formatPoolsJson(JSON.parse(text)), text);
});

test('合作祭典 (超獸神祭×作品A)：合作卡池和本家限定卡池分開更新；沒有限定表時標出來', () => {
    const limitedTable = `<table><tbody><tr><th>「綠色幻想」限定角色</th></tr><tr><td>三日月宗近　西施</td></tr></tbody></table>`;
    const combo = COLLAB + limitedTable;
    const r = X.planPoolChanges(POOLS(), [item('2026-05月 綠色幻想×作品A', '2026-05-10', 'collab', combo)]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool]), [['update-collab', '作品A'], ['add-version', '綠色幻想']]);
    const limited = r.data.pools.find((p) => p.pool === '綠色幻想' && p.months && p.months.includes('2026-05'));
    assert.deepEqual(limited.chars, ['三日月宗近', '西施']);

    const noTable = X.planPoolChanges(POOLS(), [item('2026-05月 綠色幻想×作品A', '2026-05-10', 'collab', COLLAB)]);
    assert.deepEqual(noTable.changes.map((c) => c.type), ['update-collab']);
    assert.ok(noTable.flags.some((f) => /本家限定的部分需要手動處理/.test(f.message)));
});

test('名稱對應 (name-overrides.json)：全部卡池或只在某個卡池把公告寫法換成卡池寫法', () => {
    const overrides = { global: { '角色 二': '角色二（正式）' }, pools: { '作品A': { '角色三': '角色三α' }, '別的卡池': { '角色一': 'X' } } };
    const r = X.planPoolChanges(POOLS(), [item('2026-05月 作品A', '2026-05-10', 'collab', COLLAB)], overrides);
    assert.deepEqual(r.data.pools[0].chars, ['角色二（正式）', '角色三α']);
    // 名稱對應已經搬到角色名冊的別名 (tests/roster.test.js)；規則檔只剩管理員補的角色
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scraper', 'name-overrides.json'), 'utf8'));
    assert.equal(typeof file.extras, 'object');
});

test('限定角色表的表頭：「轉出對象的激獸神祭限定角色：」「轉出對象的期間限定角色」也認得', () => {
    const html = '<table><tbody><tr><th>轉出對象的激獸神祭限定角色：</th></tr><tr><td>浮士德　基度山　<br>壽限無</td></tr>'
        + '<tr><th>轉出對象的期間限定角色</th></tr><tr><td>正宗：使命的劍士 MV　天命的統率者 麒麟兒 MV</td></tr></tbody></table>';
    assert.deepEqual(X.parseLimitedLists(html).map((l) => [l.poolName, l.names]), [
        ['激獸神祭', ['浮士德', '基度山', '壽限無']],
        ['', ['正宗：使命的劍士 MV', '天命的統率者 麒麟兒 MV']]
    ]);
});

test('同一個月有兩個名單不同的同名轉蛋：後到的 (活動清單裡的) 另存 variant 版本，各用各的', () => {
    const { readPools, poolsForEvent } = require('../pools.js');
    const special = FESTIVAL.replace('　新角色甲', '　新角色甲　特別版角色');
    const r = X.planPoolChanges(POOLS(), [item('2026-11月 動畫特別版！綠色幻想', '2026-11-20', 'honke', special)]);
    assert.equal(r.changes.length, 1);
    const v = r.data.pools.find((p) => p.variant);
    assert.equal(v.variant, '動畫特別版！綠色幻想');
    assert.deepEqual(v.months, ['2026-11']);
    const pools = readPools(r.data);
    const charsOf = (e) => poolsForEvent(pools, e)[0].chars;
    assert.ok(charsOf('2026-11月 動畫特別版！綠色幻想').includes('特別版角色'));
    assert.ok(!charsOf('2026-11月 綠色幻想').includes('特別版角色'));
    // 活動清單沒有的祭典遇到同月不同名單：不處理
    const unlogged = item('2026-11月 綠色幻想', '2026-11-25', 'honke', special);
    unlogged.event.unlogged = true;
    assert.equal(X.planPoolChanges(POOLS(), [unlogged]).changes.length, 0);
});

test('合作活動同時複刻的前幾彈：同段落後面的表存成「主卡池・複刻 N」；沒寫名稱的另一個轉蛋段落只標出來', () => {
    const table = (rows) => '<table><tbody><tr><th>角色名</th><th>稀有度</th><th>屬性</th></tr>'
        + rows.map(([n, r, e]) => `<tr><td>${n}</td><td>${r}</td><td>${e}</td></tr>`).join('') + '</tbody></table>';
    const html = '<h4>轉蛋「作品A」開跑！</h4>'
        + table([['新角色一', '★6（獸神化前）', '火'], ['新角色二', '★4', '水']])
        + table([['一彈角色', '★6（獸神化前）', '木']])
        + '<h4>第1彈合作活動的轉蛋再度登場！</h4>'
        + table([['舊角色甲', '★6（獸神化前）', '光'], ['舊角色乙', '★6（獸神化前）', '闇']]);
    const sections = X.parseCollabSections(html);
    assert.deepEqual(sections.map((x) => x.tables.length), [2, 1]);
    assert.equal(sections[0].rows[0].element, '火');

    const r = X.planPoolChanges(POOLS(), [item('2026-05月 作品A', '2026-05-10', 'collab', html)]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool]), [
        ['update-collab', '作品A'], ['new-rerun', '作品A・複刻 1']
    ]);
    assert.deepEqual(r.data.pools.slice(0, 2).map((p) => [p.pool, !!p.rerun, p.chars]), [
        ['作品A', false, ['新角色一']],
        ['作品A・複刻 1', true, ['一彈角色']]
    ]);
    // 「第1彈合作活動的轉蛋再度登場」是分開的轉蛋 (2026-12-18 起)，但沒寫名稱、和活動名稱分不開 → 不拆活動，只標出來
    assert.ok(r.flags.some((f) => /沒寫名稱的分開轉蛋/.test(f.message)));
    assert.equal(X.splitArticleEvents({ event: '2026-05月 作品A' }, X.extractPoolData(html)).length, 1);
    // 再跑一次不會重複新增；畫面上三塊都列出來
    const again = X.planPoolChanges(r.data, [item('2026-05月 作品A', '2026-05-10', 'collab', html)]);
    assert.equal(again.changes.length, 0);
    const { readPools, poolsForEvent } = require('../pools.js');
    assert.deepEqual(poolsForEvent(readPools(r.data), '2026-05月 作品A').map((p) => [p.pool, p.rerun]),
        [['作品A', false], ['作品A・複刻 1', true]]);
});

test('屬性：文字顏色、屬性表頭、合作表的屬性欄；合併到屬性表時不覆蓋既有的', () => {
    assert.deepEqual(['rgb(255, 0, 0)', 'rgb(51, 102, 255)', '#339966', 'rgb(255, 153, 0)', '#800080', '#999999', ''].map(X.colorElement),
        ['火', '水', '木', '光', '闇', '', '']);
    const cell = '<span style="color: rgb(255, 0, 0);">卡蜜菈</span>　<span style="color: rgb(51, 153, 102);">九十九　<span style="color: rgb(128, 0, 128);">馬克士威</span></span>　沒顏色';
    assert.deepEqual(X.cellElements(cell), { '卡蜜菈': '火', '九十九': '木', '馬克士威': '闇' });
    const html = '<table><tbody><tr><th>「綠色幻想」限定角色</th></tr><tr><td>' + cell + '</td></tr><tr><th>水屬性</th></tr><tr><td>甲 乙</td></tr></tbody></table>' + COLLAB;
    const data = X.extractPoolData(html);
    assert.equal(data.elementOf['卡蜜菈'], '火');
    assert.equal(data.elementOf['甲'], '水');
    assert.equal(data.elementOf['角色 二'], '水');
    assert.equal(data.elementOf['角色一'], undefined);       // ★4：優先度低
    assert.equal(data.elementOfLow['角色一'], '火');
    const it = { event: { event: 'E', date: '2026-01-01', source: 'u' }, data };
    const m = X.mergeElements({ '卡蜜菈': '水' }, [it], POOLS(), { global: { '甲': '甲（正式）' } });
    assert.equal(m.elements['卡蜜菈'], '水');
    assert.equal(m.elements['甲（正式）'], '水');
    assert.match(m.flags[0].message, /「卡蜜菈」的屬性：屬性表是水，這篇公告是火/);
});

test('一篇公告同時開好幾個卡池 (怪物彈珠世代)：各卡池各自一個版本，活動用 "=名稱" 對到每一個', () => {
    const { readPools, poolsForEvent } = require('../pools.js');
    const pools = { pools: [
        { pool: '世代 2019', kind: 'limited', match: ['世代+2019'], chars: ['所羅門'] },
        { pool: '世代 2018', kind: 'limited', match: ['世代+2018'], chars: ['瑪娜'] }
    ] };
    const html = '<table><tbody><tr><th>「世代 2019」限定角色</th></tr><tr><td>所羅門　亞伯</td></tr></tbody></table>'
        + '<table><tbody><tr><th>火屬性</th></tr><tr><td>張遼</td></tr></tbody></table>'
        + '<table><tbody><tr><th>「世代 2018」限定角色</th></tr><tr><td>瑪娜　摩西</td></tr></tbody></table>';
    const r = X.planPoolChanges(pools, [item('2026-11月 怪物彈珠世代', '2026-11-10', 'honke', html)]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool, c.chars]), [
        ['add-version', '世代 2019', ['所羅門', '亞伯']],
        ['add-version', '世代 2018', ['瑪娜', '摩西']]
    ]);
    const P = readPools(r.data);
    assert.deepEqual(poolsForEvent(P, '2026-11月 怪物彈珠世代').map((p) => [p.pool, p.chars]),
        [['世代 2019', ['所羅門', '亞伯']], ['世代 2018', ['瑪娜', '摩西']]]);
    assert.deepEqual(poolsForEvent(P, '2026-11月 怪物彈珠世代 2019 〜所羅門篇〜').map((p) => p.pool), ['世代 2019']);
    assert.deepEqual(poolsForEvent(P, '2026-12月 怪物彈珠世代'), []);
    // 下個月同樣的名單：月份加進同一個版本，這場活動一樣對得到
    const next = X.planPoolChanges(r.data, [item('2026-12月 怪物彈珠世代', '2026-12-10', 'honke', html)]);
    assert.deepEqual(next.changes.map((c) => c.type), ['add-month', 'add-month']);
    assert.equal(poolsForEvent(readPools(next.data), '2026-12月 怪物彈珠世代').length, 2);
    assert.equal(X.planPoolChanges(next.data, [item('2026-12月 怪物彈珠世代', '2026-12-10', 'honke', html)]).changes.length, 0);
});

// ---- 季節限定 (小標題的名單)、新年特別版、複刻的標題 ----
const SEASONAL = `
<p>三位新登場的角色「莫斯科蘿兒α」、「達太喵α」跟「Two for all α」登場！「奈特梅雅α」也來了。</p>
<h4>新系列轉蛋活動</h4>
<h4>新登場角色介紹！</h4>
<h5>★6 演技出色的婚禮之王 達太喵α<br>（獸神化後）</h5>
<h5>★6 爽朗的半獸新娘 莫斯科蘿兒α<br>（獸神化後）</h5>
<h5></h5>
<h5>★6 盛夏的全力偶像 Two for all α<br>（獸神化後）</h5>
<h5>★6 奈特梅雅α：聖誕風格<br>（獸神化後）</h5>
<h5>【新技能登場！】</h5>
<h4>「悄聲接近全新領域的探險貓」偶爾會出現！</h4>
<h5>★6 入迷的喵險家 柯妮修<br>（獸神化後）</h5>`;

test('季節限定：小標題的獸神化後名稱 → 獸神化前的名稱 (用內文「」引用的名稱確認)', () => {
    const lists = X.parseHeadingLists(SEASONAL);
    assert.equal(lists.length, 1);
    assert.equal(lists[0].poolName, '');
    assert.deepEqual(lists[0].names, ['達太喵α', '莫斯科蘿兒α', 'Two for all α', '奈特梅雅α']);
    assert.deepEqual(lists[0].guessed, []);
    // 內文沒有引用的名稱：用最後一段，記成推測的
    const g = X.parseHeadingLists('<h4>新登場角色介紹！</h4><h5>★6 心靈相通的宇宙冒險家 鄭和（獸神化後）</h5>');
    assert.deepEqual([g[0].names, g[0].guessed], [['鄭和'], ['鄭和']]);
    // 有限定角色表的公告不看小標題
    assert.equal(X.extractPoolData(FESTIVAL + SEASONAL).limited.every((l) => !l.fromHeadings), true);
});

test('季節限定：獸神化後的名稱裡沒有獸神化前的名稱，依內文介紹的順序對應 (新娘 5 的機光院智世α)', () => {
    const html = '<p>三位新登場的角色「三途α」、「物干竿α」跟「機光院智世α」身穿華麗禮服艷壓全場！</p>'
        + '<h4>新登場角色介紹！</h4>'
        + '<h5>★6 幻想的彼岸新娘 三途α<br>（獸神化後）</h5>'
        + '<h5>★6 守護新娘的婚儀大太刀 物干竿α<br>（獸神化後）</h5>'
        + '<h5>★6 MDT 婚禮革新者・生存α<br>（獸神化後）</h5>';
    const [l] = X.parseHeadingLists(html);
    assert.deepEqual(l.names, ['三途α', '物干竿α', '機光院智世α']);
    assert.deepEqual(l.guessed, []);
    assert.deepEqual(l.ordered, [{ name: '機光院智世α', from: 'MDT 婚禮革新者・生存α' }]);
    // 報告裡標出來請管理員確認
    const r = X.planPoolChanges(POOLS(), [item('2025-06月 祝宴！怪物彈珠新娘 5', '2025-06-02', 'honke', html)]);
    assert.deepEqual(r.changes.map((c) => c.chars), [['三途α', '物干竿α', '機光院智世α']]);
    assert.ok(r.flags.some((f) => f.message.includes('「機光院智世α」是依公告內文介紹新角色的順序') && f.message.includes('MDT 婚禮革新者・生存α')));
});

test('活動名稱對到好幾個限定卡池時，用名稱最完整的那個 (「新娘 5」不算成「新娘」)', () => {
    const data = { pools: [
        { pool: '祝宴！怪物彈珠新娘', kind: 'limited', months: ['2021-06'], chars: ['甲α'] },
        { pool: '祝宴！怪物彈珠新娘 5', kind: 'limited', months: ['2026-06'], chars: ['乙α', '丙α'] }
    ], names: {} };
    const html = '<p>「乙α」、「丙α」</p><h4>新登場角色介紹！</h4><h5>★6 稱號 乙α（獸神化後）</h5><h5>★6 稱號 丙α（獸神化後）</h5>';
    const r = X.planPoolChanges(data, [item('2025-06月 祝宴！怪物彈珠新娘 5', '2025-06-02', 'honke', html)]);
    assert.equal(r.flags.filter((f) => /好幾個限定卡池/.test(f.message)).length, 0);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool, c.month]), [['add-month', '祝宴！怪物彈珠新娘 5', '2025-06']]);
    // 名稱沒有包含關係的還是標出來
    const two = { pools: [
        { pool: '超獸神祭', kind: 'limited', months: ['2025-01'], chars: ['甲'] },
        { pool: '激獸神祭', kind: 'limited', months: ['2025-01'], chars: ['乙'] }
    ], names: {} };
    const r2 = X.planPoolChanges(two, [item('2025-01月 超獸神祭 激獸神祭', '2025-01-01', 'honke', html)]);
    assert.ok(r2.flags.some((f) => /好幾個限定卡池/.test(f.message)));
});

test('季節限定：介紹的名稱串對不上時，照舊用最後一段當推測的名稱', () => {
    const heads = '<h4>新登場角色介紹！</h4><h5>★6 甲 乙α（獸神化後）</h5><h5>★6 丙 丁α（獸神化後）</h5>';
    // 剩下的數量不一樣
    let [l] = X.parseHeadingLists('<p>「戊α」、「己α」跟「庚α」</p>' + heads);
    assert.deepEqual([l.names, l.guessed, l.ordered], [['乙α', '丁α'], ['乙α', '丁α'], undefined]);
    // 兩串都對得上：不知道用哪一串
    [l] = X.parseHeadingLists('<p>「戊α」、「己α」</p><p>「辛α」和「壬α」</p>' + heads);
    assert.deepEqual(l.guessed, ['乙α', '丁α']);
    // 有對到的名稱時，那串要包含它
    [l] = X.parseHeadingLists('<p>「乙α」只出現一次。「戊α」、「己α」</p><h4>新登場角色介紹！</h4><h5>★6 甲 乙α（獸神化後）</h5><h5>★6 MDT 丁（獸神化後）</h5>');
    assert.deepEqual([l.names, l.guessed], [['乙α', '丁'], ['丁']]);
});

test('季節限定：沒有對到既有卡池時，用活動名稱新增限定卡池 (只在那個月)', () => {
    const { readPools, poolsForEvent } = require('../pools.js');
    const r = X.planPoolChanges(POOLS(), [item('2024-06月 祝宴！怪物彈珠新娘 4', '2024-06-02', 'honke', SEASONAL)]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool, c.month, c.chars]),
        [['new-limited', '祝宴！怪物彈珠新娘 4', '2024-06', ['達太喵α', '莫斯科蘿兒α', 'Two for all α', '奈特梅雅α']]]);
    const P = readPools(r.data);
    assert.equal(poolsForEvent(P, '2024-06月 祝宴！怪物彈珠新娘 4').length, 1);
    assert.deepEqual(poolsForEvent(P, '2025-06月 祝宴！怪物彈珠新娘 4'), []);
});

test('季節限定復刻：一篇公告好幾個轉蛋，只用活動名稱點名的那個', () => {
    const html = '<p>「瑪爾大α」「格林兄弟α」</p>'
        + '<h4>「復刻！聖誕節 2021」轉蛋活動現身！</h4><h5>★6 飛過夜空的聖誕聖女 瑪爾大α（獸神化後）</h5>'
        + '<h4>「復刻！聖誕節 2019」轉蛋活動現身！</h4><h5>★6 聖誕節冒險譚 格林兄弟α（獸神化・改）</h5>';
    assert.deepEqual(X.parseHeadingLists(html).map((l) => [l.poolName, l.names]),
        [['復刻！聖誕節 2021', ['瑪爾大α']], ['復刻！聖誕節 2019', ['格林兄弟α']]]);
    const r = X.planPoolChanges(POOLS(), [item('2023-12月 復刻！聖誕節 2021', '2023-12-03', 'honke', html)]);
    assert.deepEqual(r.changes.map((c) => [c.type, c.pool, c.chars]), [['new-limited', '復刻！聖誕節 2021', ['瑪爾大α']]]);
});

test('限定角色表頭：前面有文字的「新年特別版「超獸神祭」限定角色」、只寫「限定角色」(卡池名稱看前面的標題)', () => {
    const table = (th, td) => `<table><tbody><tr><th>${th}</th></tr><tr><td>${td}</td></tr></tbody></table>`;
    assert.deepEqual(X.parseLimitedLists(table('新年特別版「超獸神祭」限定角色', '正宗　八雲：荒神之後裔 MV　凜寧')),
        [{ header: '新年特別版「超獸神祭」限定角色', poolName: '超獸神祭', names: ['正宗', '八雲：荒神之後裔 MV', '凜寧'] }]);
    const live = X.parseLimitedLists('<h4>「Zero Gravity LIVE!!」轉蛋活動開幕！</h4>' + table('限定角色', '甘露　告別重力')
        + '<h4>儲值活動</h4>' + table('限定角色', '不相干'));
    assert.deepEqual(live.map((l) => [l.poolName, l.names]), [['Zero Gravity LIVE!!', ['甘露', '告別重力']], ['', ['不相干']]]);
    assert.deepEqual(X.parseLimitedLists(table('額外附贈', '甲　乙')), []);
});

test('活動名稱對不到表頭寫的卡池：這期的版本加上 "=活動名稱"', () => {
    const { readPools, poolsForEvent } = require('../pools.js');
    const pools = POOLS();
    const pool = pools.pools.find((p) => p.kind === 'limited').pool;
    const html = `<table><tbody><tr><th>「${pool}」限定角色</th></tr><tr><td>新角色甲　新角色乙</td></tr></tbody></table>`;
    const r = X.planPoolChanges(pools, [item('2026-07月 世足特別轉蛋', '2026-07-04', 'honke', html)]);
    assert.equal(r.changes.length, 1);
    assert.deepEqual(poolsForEvent(readPools(r.data), '2026-07月 世足特別轉蛋').map((p) => [p.pool, p.chars]), [[pool, ['新角色甲', '新角色乙']]]);
});

test('合作複刻：表格前面寫的第幾彈存成複刻卡池的 label；其他有名稱的轉蛋段落是分開的活動，不當複刻', () => {
    const { readPools, poolsForEvent } = require('../pools.js');
    const rows = (names) => '<table><tbody><tr><th>角色</th><th>稀有度</th><th>屬性</th></tr>'
        + names.map((n) => `<tr><td>${n}</td><td>★6（獸神化前）</td><td>火</td></tr>`).join('') + '</tbody></table>';
    const html = '<h2>轉蛋「測試作品」開跑！</h2><p>▼轉蛋活動期間：<br>10月1日<br>▼第2彈合作活動角色：</p>' + rows(['新甲', '新乙'])
        + '<p>▼第1彈合作活動角色：</p>' + rows(['舊甲', '舊乙'])
        + '<h2>轉蛋「聖誕節 × 測試作品」再度登場！</h2><p>▼轉出對象的合作活動角色：</p>' + rows(['聖誕甲α']);
    const sections = X.parseCollabSections(html);
    assert.deepEqual(sections.map((s) => s.labels), [['第2彈', '第1彈'], ['']]);
    const r = X.planPoolChanges({ pools: [] }, [item('2026-10月 測試作品 第2彈', '2026-10-01', 'collab', html)]);
    assert.deepEqual(r.data.pools.map((p) => [p.pool, p.label || '', p.chars]), [
        ['測試作品', '', ['新甲', '新乙']],
        ['測試作品・複刻 1', '第1彈', ['舊甲', '舊乙']]
    ]);
    assert.deepEqual(poolsForEvent(readPools(r.data), '2026-10月 測試作品 第2彈').map((p) => p.label), ['', '第1彈']);
    // 「聖誕節 × 測試作品」是另一場活動 (2026-12-18 起：分開、不互通的轉蛋各算一場)
    assert.deepEqual(X.splitArticleEvents({ event: '2026-10月 測試作品 第2彈', date: '2026-10-01' }, X.extractPoolData(html)).map((e) => e.event),
        ['2026-10月 測試作品', '2026-10月 聖誕節 × 測試作品']);
    // 舊資料的複刻卡池沒有 label：名單相同也補上
    const old = { pools: r.data.pools.map(({ label, ...p }) => p) };
    const again = X.planPoolChanges(old, [item('2026-10月 測試作品 第2彈', '2026-10-01', 'collab', html)]);
    assert.deepEqual(again.changes.map((c) => [c.type, c.label]), [['update-rerun', '第1彈']]);
    assert.equal(X.planPoolChanges(again.data, [item('2026-10月 測試作品 第2彈', '2026-10-01', 'collab', html)]).changes.length, 0);
});

test('屬性：五個屬性祭典每一期的名單也補上屬性 (公告沒有用顏色標的新角色)', () => {
    const pools = { pools: [
        { pool: '綠色幻想', kind: 'limited', chars: ['舊木'] },
        { pool: '綠色幻想', kind: 'limited', months: ['2026-08'], chars: ['舊木', 'CALEzMA'] }
    ] };
    const m = X.mergeElements({}, [], pools, {});
    assert.deepEqual(m.elements, { CALEzMA: '木', '舊木': '木' });
    // 機率特別UP 的特別造型可能是別的屬性，不補
    const special = { event: { event: 'E', date: '2026-08-01', source: 'u' }, data: { limited: [{ names: ['舊木', 'CALEzMA'], specials: ['CALEzMA'] }] } };
    assert.deepEqual(X.mergeElements({}, [special], pools, {}).elements, { '舊木': '木' });
});

test('20261223_01：td 期間限定表頭與機率 UP 名單中的完整名稱', () => {
    const html = `<p>▼轉出機率特別UP角色：<br>妲己<br>傾國聖誕姬 妲己<br>（會以獸神化型態轉出）</p>
<table><tbody>
<tr bgcolor="#9944bb"><th>轉出對象限定角色</th></tr>
<tr><td><span style="color: rgb(255, 0, 0);">卑彌呼</span>　<span style="color: rgb(51, 102, 255);">天草四郎　達太喵</span>　<span style="color: rgb(51, 153, 102);">亡命兔 Ltd.</span>　<span style="color: rgb(128, 0, 128);">路西法　妲己　傑奇&amp;海德</span></td></tr>
<tr style="background-color: rgb(238, 238, 238);"><td style="text-align: center;">轉出對象期間限定角色</td></tr>
<tr><td><span style="color: rgb(128, 0, 128);">傾國聖誕姬 妲己</span></td></tr>
</tbody></table>`;
    const { limited, elementOf } = X.parseLimitedTables(html);
    assert.deepEqual(limited, [
        { header: '轉出對象限定角色', poolName: '', names: ['卑彌呼', '天草四郎', '達太喵', '亡命兔 Ltd.', '路西法', '妲己', '傑奇&海德'] },
        { header: '轉出對象期間限定角色', poolName: '', names: ['傾國聖誕姬 妲己'] },
    ]);
    assert.deepEqual(elementOf, {
        卑彌呼: '火', 天草四郎: '水', 達太喵: '水', '亡命兔 Ltd.': '木',
        路西法: '闇', 妲己: '闇', '傑奇&海德': '闇', '傾國聖誕姬 妲己': '闇',
    });
});

test('一般 td 角色名不當表頭，機率 UP 分列的角色仍按半形空白拆開', () => {
    const html = '<p>▼轉出機率特別UP角色：<br>路西法<br>妲己</p><table><tr><th>轉出對象限定角色</th></tr>'
        + '<tr><td style="text-align: center;">卑彌呼</td></tr><tr><td><span style="color: #800080">路西法 妲己</span></td></tr></table>';
    const { limited, elementOf } = X.parseLimitedTables(html);
    assert.deepEqual(limited, [{ header: '轉出對象限定角色', poolName: '', names: ['卑彌呼', '路西法', '妲己'] }]);
    assert.deepEqual(elementOf, { 路西法: '闇', 妲己: '闇' });
});

test('限定角色表前面「機率特別UP角色」裡註明轉出形態的特別造型，也算這期卡池', () => {
    const table = '<table><tbody><tr><th>「世代 2018」限定角色</th></tr><tr><td>瑪娜　摩西</td></tr></tbody></table>';
    const html = '<p>▼轉出機率特別UP角色：<br>瑪娜<br>享受年菜的慈愛天使 瑪娜（只會轉出「獸神化・改」形態）<br>'
        + '團結人心的慈愛天使 瑪娜 MV（只會轉出「獸神化・改」形態）<br>＊（修正說明：）轉出的「團結人心的慈愛天使 瑪娜 MV」為已使用的狀態</p><p>▼限定角色：</p>' + table;
    assert.deepEqual(X.parseLimitedLists(html)[0].names, ['瑪娜', '摩西', '享受年菜的慈愛天使 瑪娜', '團結人心的慈愛天使 瑪娜 MV']);
    assert.deepEqual(X.parseLimitedLists(html)[0].specials, ['享受年菜的慈愛天使 瑪娜', '團結人心的慈愛天使 瑪娜 MV']);
    // 沒有註明形態的不算：屬性祭典的機率 UP 角色、「（聖誕節造型）」這種說明
    const plain = '<p>▼出現機率超UP角色：<br>雪之女王 芙麗茲</p><p>▼出現機率特別UP角色：<br>・弁財天<br>・弁財天（聖誕節造型）</p>' + table;
    assert.deepEqual(X.parseLimitedLists(plain)[0].names, ['瑪娜', '摩西']);
    // 前一張表的機率 UP 名單不會算到下一張表
    const two = html + '<p>▼限定角色：</p>' + table.replace('2018', '2017');
    assert.deepEqual(X.parseLimitedLists(two).map((l) => l.names.length), [4, 2]);
    assert.deepEqual(X.parseLimitedLists('<p>▼轉出機率特別UP角色：<br>惡魔女神 阿波羅（會以獸神化形態轉出）</p>' + table)[0].names, ['瑪娜', '摩西', '惡魔女神 阿波羅']);
    // 說明文字 (「新年造型 潘朵拉」)、表裡已經有的同一隻 (官網漏字) 不加
    const skip = '<p>▼轉出機率特別UP角色：<br>新年造型 潘朵拉（轉出時會以獸神化・改形態現身）<br>開啟天國者 MV（只會轉出「獸神化・改」形態）</p>'
        + table + '<table><tbody><tr><th>轉出對象期間限定角色</th></tr><tr><td>開啟天國者 烏列爾 MV　另一隻</td></tr></tbody></table>';
    assert.deepEqual(X.parseLimitedLists(skip).map((l) => l.names), [['瑪娜', '摩西'], ['開啟天國者 烏列爾 MV', '另一隻']]);
});

test('管理員補的角色 (extras)：加在那篇公告、那個卡池的名單最後', () => {
    const html = '<table><tbody><tr><th>「世代 2019」限定角色</th></tr><tr><td>所羅門　亞伯</td></tr></tbody></table>'
        + '<table><tbody><tr><th>「世代 2018」限定角色</th></tr><tr><td>瑪娜　摩西</td></tr></tbody></table>';
    const pools = { pools: [
        { pool: '世代 2019', kind: 'limited', match: ['世代+2019'], chars: ['所羅門'] },
        { pool: '世代 2018', kind: 'limited', match: ['世代+2018'], chars: ['瑪娜'] }
    ] };
    const it = item('2026-11月 怪物彈珠世代', '2026-11-10', 'honke', html);
    const extras = { [it.event.source]: { '世代 2018': ['聖誕造型的瑪娜', '摩西'] }, 'https://example.com/other.html': { '世代 2019': ['不相干'] } };
    const r = X.planPoolChanges(pools, [it], { extras });
    assert.deepEqual(r.changes.map((c) => [c.pool, c.chars]), [
        ['世代 2019', ['所羅門', '亞伯']],
        ['世代 2018', ['瑪娜', '摩西', '聖誕造型的瑪娜']]
    ]);
});

test('「介紹在轉蛋中登場的期間限定角色」段落的特別造型也算這期卡池 (名稱是轉出的形態，屬性照段落)', () => {
    const html = '<table><tbody><tr><th>「激獸神祭」限定角色</th></tr><tr><td>阿露卡　伊呂波</td></tr></tbody></table>'
        + '<p>「日本國家足球隊」造型的「聖德芬」在轉蛋「激獸神祭」中登場！</p>'
        + '<h3>介紹在轉蛋中登場的期間限定角色</h3><p><img></p>'
        + '<p><span style="color: rgb(255, 204, 0);">光屬性 ★6 <span>飛舞於球場之音樂的大天使 聖德芬</span></span><br>（獸神化・改）</p>'
        + '<p class="note">「飛舞於球場之音樂的大天使 聖德芬」和「覺醒之音樂的大天使 聖德芬」的數值相同。</p>'
        + '<p>闇屬性 ★6 瞄準球門之契約的大天使 梅塔特隆<br>（獸神化・改）</p>'
        + '<h3>期間限定冒險出現</h3><p>光屬性 ★6 冒險的角色<br>（進化）</p>';
    const data = X.extractPoolData(html);
    assert.deepEqual(data.limited[0].names, ['阿露卡', '伊呂波', '飛舞於球場之音樂的大天使 聖德芬', '瞄準球門之契約的大天使 梅塔特隆']);
    assert.deepEqual(data.limited[0].specials, ['飛舞於球場之音樂的大天使 聖德芬', '瞄準球門之契約的大天使 梅塔特隆']);
    assert.equal(data.elementOf['瞄準球門之契約的大天使 梅塔特隆'], '闇');
    // 沒有限定角色表的公告不讀這個段落
    assert.deepEqual(X.extractPoolData(html.slice(html.indexOf('<p>'))).limited.flatMap((l) => l.names).includes('飛舞於球場之音樂的大天使 聖德芬'), false);
});

test('「新年造型的「A」和「B」期間限定登場！」段落的特別造型也算這期卡池，和本尊分開，屬性看文字顏色', () => {
    const html = '<table><tbody><tr><th>「超獸神祭」限定角色</th></tr><tr><td>正宗　莫比烏斯　久遠</td></tr></tbody></table>'
        + '<p>限定角色的的「莫比烏斯」和「久遠」也是轉出對象。</p>'
        + '<h3>新年造型的「莫比烏斯」和「久遠」期間限定登場！</h3><p><img></p>'
        + '<p><span style="color: rgb(255, 0, 0);">★6 初夢世界的「開運屋」 莫比烏斯</span><br><span style="color: rgb(255, 0, 0);">（真獸神化）</span></p>'
        + '<p>「初夢世界的「開運屋」 莫比烏斯」在性能和數值上跟「夢世界的「萬事屋」 莫比烏斯」同樣。</p>'
        + '<p><span style="color: rgb(51, 102, 255);">★6 久遠：迎春</span><br><span style="color: rgb(51, 102, 255);">（真獸神化）</span></p>'
        + '<p>★6 沒有顏色的造型<br>（獸神化）</p>'
        + '<h3>關於額外附贈</h3><p>★6 別的角色<br>（獸神化）</p>';
    const data = X.extractPoolData(html);
    assert.deepEqual(data.limited[0].names, ['正宗', '莫比烏斯', '久遠', '初夢世界的「開運屋」 莫比烏斯', '久遠：迎春', '沒有顏色的造型']);
    assert.equal(data.elementOf['初夢世界的「開運屋」 莫比烏斯'], '火');
    assert.equal(data.elementOf['久遠：迎春'], '水');
    assert.equal('沒有顏色的造型' in data.elementOf, false);
    // 造型的語音、冒險期間限定登場不是角色，不讀
    ['語音組合', '冒險'].forEach((what) => assert.equal(X.extractPoolData(html.replace('期間限定登場', `${what}期間限定登場`)).limited[0].names.length, 3));
    // 同一段用換行分開的兩隻，各算一隻
    const lines = '<table><tbody><tr><th>「激獸神祭」限定角色</th></tr><tr><td>阿露卡</td></tr></tbody></table>'
        + '<h3>介紹在轉蛋中登場的期間限定角色</h3><p>火屬性 ★6 甲<br>（獸神化）\n光屬性 ★6 乙<br>（獸神化）</p>';
    assert.deepEqual(X.extractPoolData(lines).limited[0].names, ['阿露卡', '甲', '乙']);
});

// ---- 新系列轉蛋：一隻一隻看是不是限定 (名稱有 α 才算，其他當常駐) ----
const NEW_SERIES = (heads, extra = '') => '<p>三位新登場的角色「鄭和」、「伊能忠敬」跟「甲α」</p><h4>新系列轉蛋活動</h4><h4>新登場角色介紹！</h4>' + heads + extra;

test('新系列轉蛋：名稱都沒有 α 的整期當常駐，不建卡池也不編號，只標出來', () => {
    const html = NEW_SERIES('<h5>★6 心靈相通的宇宙冒險家 鄭和（獸神化後）</h5><h5>★6 踏遍未知的宇宙測量家 伊能忠敬（獸神化後）</h5>');
    const r = X.planPoolChanges(POOLS(), [item('2026-11月 銀河冒險 II', '2026-11-02', 'honke', html)]);
    assert.deepEqual(r.changes, []);
    assert.equal(r.flags.length, 1);
    assert.match(r.flags[0].message, /鄭和、伊能忠敬）都當成常駐角色（名稱沒有 α），沒有建立限定卡池/);
});

test('新系列轉蛋：有 α 的收進卡池，沒有的標出來；推測名稱的提醒只留收進去的', () => {
    const html = '<p>「甲α」和「鄭和」登場</p><h4>新登場角色介紹！</h4><h5>★6 稱號 甲α（獸神化後）</h5><h5>★6 心靈相通的宇宙冒險家 鄭和（獸神化後）</h5><h5>★6 稱號 乙α（獸神化後）</h5>';
    const r = X.planPoolChanges(POOLS(), [item('2026-12月 某新系列', '2026-12-02', 'honke', html)]);
    assert.deepEqual(r.changes.map((c) => c.chars), [['甲α', '乙α']]);
    assert.ok(r.flags.some((f) => f.message.startsWith('「鄭和」當成常駐角色（名稱沒有 α）')));
    assert.ok(r.flags.some((f) => f.message.includes('「乙α」是從小標題')));
    assert.equal(r.flags.some((f) => f.message.includes('「鄭和」是從小標題')), false);
    // α 在中間 (「奈特梅雅α：聖誕風格」) 或前面有空白 (「Two for all α」) 也算
    const lists = X.planPoolChanges(POOLS(), [item('2026-12月 某新系列', '2026-12-02', 'honke', SEASONAL)]);
    assert.deepEqual(lists.changes.map((c) => c.chars), [['達太喵α', '莫斯科蘿兒α', 'Two for all α', '奈特梅雅α']]);
});

test('新系列轉蛋：公告明寫期間限定或有 α 的角色優先於屬性表，名冊標成期間限定的也收進卡池', () => {
    const period = '<h4>介紹在轉蛋中登場的期間限定角色</h4><p>水屬性 ★6 飛舞於球場之音樂的大天使 聖德芬（獸神化）</p>';
    const html = NEW_SERIES('<h5>★6 稱號 甲α（獸神化後）</h5><h5>★6 心靈相通的宇宙冒險家 鄭和（獸神化後）</h5><h5>★6 踏遍未知的宇宙測量家 伊能忠敬（獸神化後）</h5>', period);
    const data = X.extractPoolData(html);
    assert.deepEqual(data.limited[0].specials, ['飛舞於球場之音樂的大天使 聖德芬']);
    assert.equal(data.elementOf['飛舞於球場之音樂的大天使 聖德芬'], '水');
    const r = X.planPoolChanges(POOLS(), [{ event: { event: '2026-12月 某新系列', date: '2026-12-02', tag: 'honke', source: 's' }, data }],
        { kinds: { [poolKey('鄭和')]: 'period', [poolKey('甲α')]: 'regular', [poolKey('伊能忠敬')]: 'regular' } });
    assert.deepEqual(r.changes.map((c) => c.chars), [['甲α', '鄭和', '飛舞於球場之音樂的大天使 聖德芬']]);
    assert.ok(r.flags.some((f) => f.message.startsWith('「甲α」在屬性表（當成常駐）但名稱有 α')));
    assert.ok(r.flags.some((f) => f.message.startsWith('「伊能忠敬（屬性表有這個名稱）」當成常駐角色') && /名冊以外的角色/.test(f.message) && /加進名冊/.test(f.message)));
    // 獸神化後的名稱才有 α 的也照收；期間限定段落優先於屬性表。
    const event = { event: '2026-12月 某新系列', date: '2026-12-02', tag: 'honke', source: 's' };
    const full = X.extractPoolData(NEW_SERIES('<h5>★6 稱號 甲乙（獸神化後）</h5>'));
    full.limited[0].fulls = full.limited[0].names.map(() => '稱號 甲乙α');
    const byFull = X.planPoolChanges(POOLS(), [{ event, data: full }], { kinds: Object.fromEntries(full.limited[0].names.map((n) => [poolKey(n), 'regular'])) });
    assert.deepEqual(byFull.changes.map((c) => c.chars), [full.limited[0].names]);
    const special = X.planPoolChanges(POOLS(), [{ event, data: X.extractPoolData(html) }], { kinds: { [poolKey('飛舞於球場之音樂的大天使 聖德芬')]: 'regular' } });
    assert.deepEqual(special.changes.map((c) => c.chars), [['甲α', '飛舞於球場之音樂的大天使 聖德芬']]);
});

test('新系列轉蛋：有限定角色表的祭典 (世足激獸神) 不受影響，沒有 α 的特別造型照收', () => {
    const r = X.planPoolChanges(POOLS(), [item('2026-11月 綠色幻想', '2026-11-20', 'honke', FESTIVAL)]);
    assert.ok(r.flags.every((f) => !/當成常駐/.test(f.message)));
});

test('合作祭典 (合作混本家限定)：合作卡池用作品名稱，不用祭典名稱', () => {
    const html = COLLAB.replace(/轉蛋「作品A」開跑！/g, '合作活動角色也是轉出對象的轉蛋「激獸神祭」開跑！');
    const r = X.planPoolChanges({ pools: [], names: {} }, [item('2023-04月 激獸神祭×輝夜姬想讓人告白', '2023-04-08', 'collab', html)]);
    const added = r.changes.find((c) => c.type === 'new-collab');
    assert.equal(added.pool, '輝夜姬想讓人告白');
    assert.deepEqual(r.data.pools.find((p) => p.kind === 'collab').match, ['2023-04月+輝夜姬想讓人告白']);
    // 一般合作照舊用轉蛋段落的名稱
    const n = X.planPoolChanges({ pools: [], names: {} }, [item('2026-05月 作品A', '2026-05-01', 'collab', COLLAB)]);
    assert.equal(n.changes.find((c) => c.type === 'new-collab').pool, '作品A');
});

test('機率提升造型：比對完整名稱或去掉 MV 後的最後一段，期間限定段落和手動補的造型照收', () => {
    const up = ['惡魔女神 阿波羅 MV', '另一個完整名稱', '惡魔女神 阿波羅X', '名冊角色 阿波羅', '未分類角色 阿波羅'];
    const html = '<p>▼轉出機率特別UP角色：<br>' + up.map((name) => name + '（會以獸神化形態轉出）').join('<br>') + '</p>'
        + '<table><tr><th>「激獸神祭」限定角色</th></tr><tr><td>瑪娜</td></tr></table>'
        + '<h4>介紹在轉蛋中登場的期間限定角色</h4><p>水屬性 ★6 期間造型 阿波羅（獸神化）</p>';
    const entry = item('2026-12月 激獸神祭', '2026-12-02', 'honke', html);
    assert.deepEqual(entry.data.limited[0].rateUp, up);
    const r = X.planPoolChanges({ pools: [] }, [entry], {
        kinds: { [poolKey('阿波羅')]: 'regular', [poolKey(up[1])]: 'regular', [poolKey(up[3])]: 'period' },
        rosterKeys: new Set([poolKey(up[4])]),
        extras: { [entry.event.source]: { '激獸神祭': ['手動造型 阿波羅'] } }
    });
    assert.deepEqual(r.changes[0].chars, ['瑪娜', ...up.slice(2), '期間造型 阿波羅', '手動造型 阿波羅']);
    assert.deepEqual(r.flags.filter((f) => f.message.includes('是常駐角色的造型')).map((f) => f.message),
        up.slice(0, 2).map((name) => `「${name}」是常駐角色的造型（屬性表有這個角色），沒有收進卡池。`));
});

test('新系列轉蛋：回傳常駐原名、依名稱去重，略過回補活動且每次重新收集', () => {
    const make = (date, names, unlogged) => ({
        event: { event: '2026-12月 綠色幻想', date, tag: 'honke', unlogged },
        data: { limited: [{ fromHeadings: true, poolName: '綠色幻想', names }] }
    });
    const r = X.planPoolChanges(POOLS(), [
        make('2026-12-02', ['鄭・和', '伊能忠敬']),
        make('2026-12-01', ['鄭和']),
        make('2026-12-03', ['回補角色'], true)
    ], { kinds: { [poolKey('鄭和')]: 'regular' } });
    assert.deepEqual(r.regulars, ['鄭和', '伊能忠敬']);
    assert.deepEqual(X.planPoolChanges(POOLS(), []).regulars, []);
});

// 2026-12-17 公告 (20261217_5h)：轉蛋「怪物彈珠聖誕節×五等分的新娘」和轉蛋「五等分的新娘」分開、不互通，
// 另有 1 人限 1 次的「保證1體！怪物彈珠聖誕節×五等分的新娘」(沒有角色表)。爬蟲把活動命名成保證 1 體那個，卡池又把兩段合成一池
const XMAS = (() => {
    const table = (rows) => '<table><tbody><tr><th>角色名</th><th>稀有度</th><th>屬性</th></tr>'
        + rows.map(([n, e]) => `<tr><td>${n}</td><td>★6（獸神化前）</td><td>${e}</td></tr>`).join('') + '</tbody></table>';
    return '<h2>舉辦轉蛋「怪物彈珠聖誕節×五等分的新娘」！還有可以免費獲得1體的轉蛋！</h2>'
        + '<h3>舉辦轉蛋「怪物彈珠聖誕節×五等分的新娘」</h3><p>▼轉蛋活動期間：<br>2026年12月18日（五）12:00～2027年1月2日（六） 11:59</p>'
        + table([['中野一花α', '火'], ['中野二乃α', '水']])
        + '<p>轉蛋「怪物彈珠聖誕節×五等分的新娘」中不會轉出轉蛋「五等分的新娘」裡的5體合作活動角色。</p>'
        + '<h3>舉辦轉蛋「保證1體！怪物彈珠聖誕節×五等分的新娘」！</h3><p>轉蛋「保證1體！怪物彈珠聖誕節×五等分的新娘」中，保證會轉出「中野一花α」「中野二乃α」其中1體</p>'
        + '<h2>介紹合作活動角色！</h2>'
        + '<h2>轉蛋「五等分的新娘」開跑！</h2>' + table([['中野一花', '光'], ['中野二乃', '闇']])
        + '<h2>合作活動新手禮包登場！</h2>';
})();

test('一篇公告兩個分開的轉蛋：各算一場活動、各一個卡池，不合成一池；保證1體 (沒有角色表) 不算', () => {
    const { readPools, poolsForEvent } = require('../pools.js');
    const data = X.extractPoolData(XMAS);
    assert.deepEqual(X.separateGachas(data.collab), ['怪物彈珠聖誕節×五等分的新娘', '五等分的新娘']);
    const base = { event: '2026-12月 保證1體！怪物彈珠聖誕節×五等分的新娘', date: '2026-12-18', endDate: '2027-01-02', tag: 'collab', source: 'https://example.com/5h' };
    const events = X.splitArticleEvents(base, data);
    assert.deepEqual(events.map((e) => [e.event, e.date, e.endDate, e.tag, e.source]), [
        ['2026-12月 怪物彈珠聖誕節×五等分的新娘', '2026-12-18', '2027-01-02', 'collab', 'https://example.com/5h'],
        ['2026-12月 五等分的新娘', '2026-12-18', '2027-01-02', 'collab', 'https://example.com/5h']
    ]);
    // 只有一個轉蛋的公告不拆
    assert.deepEqual(X.splitArticleEvents({ event: '2026-05月 作品A' }, X.extractPoolData(COLLAB)), [{ event: '2026-05月 作品A' }]);

    // 2024 年已經有同名的「五等分的新娘」卡池
    const old = { pools: [{ pool: '五等分的新娘', kind: 'collab', match: ['2024-10月+五等分的新娘'], source: 'https://example.com/2024', chars: ['中野一花', '中野二乃'] }] };
    const items = events.map((e) => ({ event: e, data }));
    const r = X.planPoolChanges(old, items);
    assert.deepEqual(r.data.pools.map((p) => [p.pool, p.match, p.chars, !!p.rerun]), [
        ['怪物彈珠聖誕節×五等分的新娘', ['2026-12月+怪物彈珠聖誕節×五等分的新娘'], ['中野一花α', '中野二乃α'], false],
        ['五等分的新娘（2026-12 複刻）', ['2026-12月=五等分的新娘'], ['中野一花', '中野二乃'], false],
        ['五等分的新娘', ['2024-10月+五等分的新娘'], ['中野一花', '中野二乃'], false]
    ]);
    const parsed = readPools(r.data);
    const poolsOf = (name) => poolsForEvent(parsed, name).map((p) => p.pool);
    assert.deepEqual(poolsOf('2026-12月 怪物彈珠聖誕節×五等分的新娘'), ['怪物彈珠聖誕節×五等分的新娘']);
    assert.deepEqual(poolsOf('2026-12月 五等分的新娘'), ['五等分的新娘（2026-12 複刻）']);
    assert.deepEqual(poolsOf('2026-12月 保證1體！怪物彈珠聖誕節×五等分的新娘'), ['怪物彈珠聖誕節×五等分的新娘']);
    assert.deepEqual(poolsOf('2024-10月 超獸神祭×五等分的新娘'), ['五等分的新娘']);
    // 再跑一次 (包含清單裡舊名稱「保證1體！…」的活動) 不會再改
    assert.equal(X.planPoolChanges(r.data, [...items, { event: base, data }]).changes.length, 0);
    // 以後別的月份辦同名的「五等分的新娘」：不會改到 2026-12 這一池
    const later = X.planPoolChanges(r.data, [{ event: { ...events[1], event: '2028-03月 五等分的新娘', date: '2028-03-01', source: 'https://example.com/2028' }, data }]);
    assert.ok(later.changes.every((c) => c.type === 'new-collab'));
    assert.deepEqual(later.data.pools.find((p) => p.pool === '五等分的新娘（2026-12 複刻）').chars, ['中野一花', '中野二乃']);
    // 抽卡統計上兩場各自只列自己那池
    const laterPools = readPools(later.data);
    assert.deepEqual(poolsForEvent(laterPools, '2028-03月 五等分的新娘').map((p) => p.pool), ['五等分的新娘（2028-03 複刻）']);
    assert.deepEqual(poolsForEvent(laterPools, '2026-12月 五等分的新娘').map((p) => p.pool), ['五等分的新娘（2026-12 複刻）']);
});

test('好幾個轉蛋段落：短名稱只出現在另一段的長名稱裡時不算', () => {
    const s = (gachaName) => ({ gachaName, rows: [] });
    const a = [s('怪物彈珠聖誕節×五等分的新娘'), s('五等分的新娘')];
    assert.deepEqual(X.pickSections(a, '2026-12月 保證1體！怪物彈珠聖誕節×五等分的新娘'), [a[0]]);
    // 活動名稱另外寫到短名稱時兩段都算
    assert.deepEqual(X.pickSections(a, '2026-12月 五等分的新娘＆怪物彈珠聖誕節×五等分的新娘'), a);
});

test('主轉蛋標題沒寫名稱、另一個轉蛋有名稱 (2026-09 Love Live)：沒寫名稱的用原本的活動名稱，各算一場', () => {
    const table = (n) => `<table><tbody><tr><th>角色名</th><th>稀有度</th></tr><tr><td>${n}</td><td>★6（獸神化前）</td></tr></tbody></table>`;
    const html = '<h2>第2彈合作活動轉蛋開跑＆介紹合作活動角色！</h2>' + table('二彈甲')
        + '<h2>轉蛋《Love Live! 系列第1彈》登場</h2>' + table('一彈甲');
    const data = X.extractPoolData(html);
    assert.deepEqual(X.separateGachas(data.collab), ['', 'Love Live! 系列第1彈']);
    assert.deepEqual(X.splitArticleEvents({ event: '2026-09月 Love Live! 系列', date: '2026-09-01' }, data).map((e) => e.event),
        ['2026-09月 Love Live! 系列', '2026-09月 Love Live! 系列第1彈']);
    // 卡池：主活動只收第2彈，第1彈不再當成複刻子卡池
    const r = X.planPoolChanges({ pools: [] }, [{ event: { event: '2026-09月 Love Live! 系列', date: '2026-09-01', tag: 'collab', source: 'u' }, data }]);
    assert.deepEqual(r.data.pools.map((p) => [p.pool, p.chars]), [['Love Live! 系列', ['二彈甲']]]);
});

test('沒寫名稱的段落：原本的活動名稱和轉蛋名稱互相包含時不拆', () => {
    const table = (n) => `<table><tbody><tr><th>角色名</th><th>稀有度</th></tr><tr><td>${n}</td><td>★6（獸神化前）</td></tr></tbody></table>`;
    const data = X.extractPoolData('<h2>轉蛋「作品X」開跑</h2>' + table('甲') + '<h2>第1彈合作活動的轉蛋再度登場！</h2>' + table('乙'));
    assert.equal(X.splitArticleEvents({ event: '2027-01月 保證1體！作品X' }, data).length, 1);
    assert.equal(X.splitArticleEvents({ event: '2027-01月 作品X 第2彈' }, data).length, 1);
    assert.deepEqual(X.splitArticleEvents({ event: '2027-01月 別的名稱' }, data).map((e) => e.event), ['2027-01月 作品X', '2027-01月 別的名稱']);
});

// 2026-12-20 公告的寫法：標題只寫「轉蛋活動」或連這四個字都沒有、名單有的在小標題有的在內文
const XMAS_RERUNS = '<h1>12月22日起期間限定聖誕節轉蛋再現！</h1>'
    + '<h2>「復刻！聖誕節 2016＆2017」轉蛋活動</h2><p>▼轉出機率超UP角色：<br>★6 傳遞愛情的聖誕公主 茱麗葉（若轉出，會以獸神化・改形態出現）<br>★6 化身聖夜演奏者的大樂聖 貝多芬（若轉出，會以獸神化・改形態出現）</p>'
    + '<p>★6 絕世的聖誕女王 埃及豔后<br>（真獸神化）</p>'
    + '<h2>「復刻！聖誕節 2019」</h2><p>▼轉出機率超UP角色：<br>・格林兄弟α</p><h5>★6 送達美夢的聖夜童話王 格林兄弟α（獸神化・改）</h5>'
    + '<h2>「復刻！聖誕節 2020」轉蛋活動</h2><p>▼活動期間：<br>2026年12月24日 12:00〜12月26日 23:59</p><p>▼轉出機率超UP角色：<br>・亞倫杖α<br>・黑瀨火花α</p>'
    + '<h5>★6 豪侈聖夜的聖杖 亞倫杖α（獸神化・改）</h5><h5>★6 白熱聖夜戰士 夢特方程式・狂飆α（獸神化・改）</h5>'
    + '<h2>「復刻！聖誕節 2030」轉蛋活動！</h2><p>全新寫法的名單：甲α、乙α</p>'
    + '<h2>「熱鬧捏飯糰！聖誕夜米喧囂」</h2><p>冒險復活</p>';

test('一篇公告好幾個本家轉蛋：各算一場活動、各自的名單；讀不到名單的那個一定標出來', () => {
    const data = X.extractPoolData(XMAS_RERUNS);
    assert.deepEqual(data.limited.map((l) => [l.poolName, l.names, l.guessed]), [
        ['復刻！聖誕節 2016＆2017', ['傳遞愛情的聖誕公主 茱麗葉', '化身聖夜演奏者的大樂聖 貝多芬'], []],
        ['復刻！聖誕節 2019', ['格林兄弟α'], []],
        ['復刻！聖誕節 2020', ['亞倫杖α', '黑瀨火花α'], []]
    ]);
    assert.deepEqual(data.unread, ['復刻！聖誕節 2030']);
    const base = { event: '2026-12月 復刻！聖誕節 2016＆2017', date: '2026-12-22', endDate: '2026-12-25', tag: 'honke', source: 'u' };
    const events = X.splitArticleEvents(base, data);
    assert.deepEqual(events.map((e) => [e.event, e.date, e.endDate]), [
        ['2026-12月 復刻！聖誕節 2016＆2017', '2026-12-22', '2026-12-25'],
        ['2026-12月 復刻！聖誕節 2019', '2026-12-22', '2026-12-25'],
        ['2026-12月 復刻！聖誕節 2020', '2026-12-24', '2026-12-26'],
        ['2026-12月 復刻！聖誕節 2030', '2026-12-22', '2026-12-25']
    ]);
    const r = X.planPoolChanges({ pools: [] }, events.map((event) => ({ event, data })));
    assert.deepEqual(r.changes.map((c) => [c.pool, c.chars.length]), [['復刻！聖誕節 2016＆2017', 2], ['復刻！聖誕節 2019', 1], ['復刻！聖誕節 2020', 2]]);
    assert.deepEqual(r.flags.filter((f) => /讀不到/.test(f.message)).map((f) => f.event), ['2026-12月 復刻！聖誕節 2030']);
    // 再跑一次不會重複
    assert.equal(X.planPoolChanges(r.data, events.map((event) => ({ event, data }))).changes.length, 0);
});

test('新系列加復刻：沒寫名稱的「新登場角色介紹」是原本的活動，復刻另外算一場', () => {
    const data = X.extractPoolData('<h3>新登場角色介紹！</h3><h5>★6 新來的 甲α（獸神化後）</h5><h3>「復刻！新娘 4」轉蛋活動現身！</h3><h5>★6 舊的 乙α（獸神化後）</h5>');
    const events = X.splitArticleEvents({ event: '2027-06月 祝宴！新娘 6', date: '2027-06-01', tag: 'honke', source: 'u' }, data);
    assert.deepEqual(events.map((e) => e.event), ['2027-06月 祝宴！新娘 6', '2027-06月 復刻！新娘 4']);
    const r = X.planPoolChanges({ pools: [] }, events.map((event) => ({ event, data })));
    assert.deepEqual(r.changes.map((c) => [c.pool, c.chars]), [['祝宴！新娘 6', ['甲α']], ['復刻！新娘 4', ['乙α']]]);
    // 「轉蛋活動現身」後面接「新登場角色介紹」是同一個轉蛋，不拆也不標
    const one = X.extractPoolData('<h3>「新娘 6」轉蛋活動現身！</h3><h4>新登場角色介紹！</h4><h5>★6 新來的 甲α（獸神化後）</h5>');
    assert.deepEqual([one.limited.map((l) => l.names), one.unread, one.gachas.length], [[['甲α']], [], 1]);
    // 公告的活動名稱對不上任何一段時不拆
    const two = X.extractPoolData('<h3>「甲轉蛋」轉蛋活動</h3><h5>★6 甲α（獸神化後）</h5><h3>「乙轉蛋」轉蛋活動</h3><h5>★6 乙α（獸神化後）</h5>');
    assert.equal(X.splitArticleEvents({ event: '2027-06月 夏日祭典', date: '2027-06-01', tag: 'honke' }, two).length, 1);
});

test('本家公告讀不到名單：標出來；這個月已經有卡池、免費轉蛋、回補的祭典不標', () => {
    const plan = (pools, extra) => X.planPoolChanges({ pools }, [{ event: { event: '2026-12月 某祭', date: '2026-12-02', tag: 'honke', source: 's', ...extra }, data: X.extractPoolData('<p>換了寫法</p>') }]).flags.length;
    const pool = (months) => [{ pool: '某祭', kind: 'limited', months, chars: ['甲'] }];
    assert.equal(plan([]), 1);
    assert.equal(plan(pool(['2026-11'])), 1);
    assert.equal(plan(pool(['2026-11', '2026-12'])), 0);
    assert.equal(plan([], { tag: 'free' }), 0);
    assert.equal(plan([], { unlogged: true }), 0);
});

test('兩個復刻各有自己的 UP 名單 (沒有「・」)：用自己那段的，不拿開頭混著舉例的那串 (2023-12 聖誕節)', () => {
    const section = (name, list) => `<h4>「${name}」轉蛋活動現身！</h4><p>▼出現機率超UP角色：<br>${list.map((x) => x[1]).join('<br>')}</p>`
        + list.map(([title, base]) => `<h5>★6 ${title} ${base}<br>（獸神化後）</h5>`).join('');
    const html = '<p>高人氣的角色「牛頓α」、「岡格尼爾α」、「神農α」等等再度登場</p>'
        + section('復刻！怪物彈珠聖誕節 2021', [['聖誕聖女', '瑪爾大α'], ['聖夜仙帝', '神農α'], ['聖誕節偶像', '牛頓α']])
        + section('復刻！怪物彈珠聖誕節 2019', [['冒險譚', '格林兄弟α'], ['神仙', '太公望α'], ['夜神槍', '岡格尼爾α']]);
    assert.deepEqual(X.parseHeadingLists(html).map((l) => [l.names, l.guessed, l.ordered]), [
        [['瑪爾大α', '神農α', '牛頓α'], [], undefined],
        [['格林兄弟α', '太公望α', '岡格尼爾α'], [], undefined]
    ]);
});

// 一篇公告 → 各場活動的卡池變動與提示
const H = (text, level = 3) => `<h${level}>${text}</h${level}>`;
const star6 = (name) => H(`★6 稱號 ${name}（獸神化後）`, 5);
function planArticle(html, name, pools = [], extra = {}) {
    const data = X.extractPoolData(html);
    const event = { event: `2027-06月 ${name}`, date: '2027-06-01', endDate: '2027-06-05', tag: 'honke', source: 'u', ...extra };
    const events = X.splitArticleEvents(event, data);
    const r = X.planPoolChanges({ pools }, events.map((e) => ({ event: e, data })));
    return { events: events.map((e) => [e.event.slice(9), e.endDate]), pools: r.changes.map((c) => [c.pool, c.chars]), flags: r.flags.map((f) => f.message).join('\n') };
}
const oldBride = { pool: '新娘', kind: 'limited', months: ['2021-06'], chars: ['舊乙α'] };

test('新系列「新娘 7」同篇復刻「新娘」：各進各的卡池，復刻讀不到名單也不影響新系列', () => {
    for (const first of [H('新登場角色介紹！'), H('「新娘 7」轉蛋活動')]) {
        const r = planArticle(first + star6('七甲α') + H('「新娘」轉蛋活動') + star6('舊乙α'), '新娘 7', [oldBride]);
        assert.deepEqual(r.events.map((e) => e[0]), ['新娘 7', '新娘']);
        assert.deepEqual(r.pools[0], ['新娘 7', ['七甲α']]);
        assert.ok(r.pools.slice(1).every(([pool]) => pool === '新娘'));
    }
    const r = planArticle(H('新登場角色介紹！') + star6('七甲α') + H('「新娘」轉蛋活動') + '<p>新寫法</p>', '新娘 7', [oldBride]);
    assert.deepEqual(r.pools, [['新娘 7', ['七甲α']]]);
    assert.match(r.flags, /讀不到這個轉蛋/);
    assert.deepEqual(planArticle(H('新登場角色介紹！') + star6('七甲α'), '新娘 7', [oldBride]).pools, [['新娘 7', ['七甲α']]]);
});

test('同一篇有轉蛋沒處理到：標出來；特玉、冒險標題不算', () => {
    const first = H('「甲祭」轉蛋活動') + star6('甲α');
    for (const heading of ['「乙祭」轉蛋再現！', '復刻！「乙祭」轉蛋活動', '「乙祭」復刻轉蛋活動', '「乙祭」轉蛋活動舉辦中']) {
        assert.match(planArticle(first + H(heading) + star6('乙α'), '甲祭').flags, /還提到「乙祭」轉蛋/, heading);
    }
    assert.match(planArticle(first + H('「乙祭」轉蛋活動') + '<p>新寫法</p>', '夏日祭典').flags, /還提到「乙祭」轉蛋/);
    const r = planArticle(first + H('「降臨冒險」') + '<p>★6 掉落角色（獸神化形態）</p>' + H('消耗「特玉」轉蛋'), '甲祭');
    assert.deepEqual(r.events.map((e) => e[0]), ['甲祭']);
    assert.doesNotMatch(r.flags, /還提到/);
});

test('段落裡登入獎勵的期間不當成轉蛋期間；合作祭典內文的★6 不收進本家卡池', () => {
    const r = planArticle(H('「甲祭」轉蛋活動') + star6('甲α') + H('「乙祭」轉蛋活動') + star6('乙α')
        + H('登入獎勵', 4) + '<p>▼活動期間：<br>2027年7月1日 04:00〜7月9日 03:59</p>', '甲祭');
    assert.deepEqual(r.events, [['甲祭', '2027-06-05'], ['乙祭', '2027-06-05']]);
    const fest = { pool: '超獸神祭', kind: 'limited', months: ['2021-06'], chars: ['舊'] };
    assert.deepEqual(planArticle(H('「作品X」轉蛋活動') + '<p>★6 作品角色（獸神化形態）</p>', '超獸神祭×作品X', [fest], { tag: 'collab' }).pools, [['超獸神祭', ['舊']]]);   // 沿用之前的名單
});

test('小標題的文字顏色讀成屬性 (2026-12 聖誕節)', () => {
    const colored = (color, name) => `<h5><span style="color: ${color};">★6 稱號 ${name}</span><br><span style="color: rgb(153, 153, 153);">（獸神化後）</span></h5>`;
    const { elementOf } = X.extractPoolData('<p>「厄莉絲α」、「莉莉涅薇α」跟「璐璐涅薇α」</p>' + H('新登場角色介紹！')
        + colored('rgb(255, 0, 0)', '厄莉絲α') + colored('rgb(255, 153, 0)', '莉莉涅薇α') + colored('rgb(128, 0, 128)', '璐璐涅薇α') + star6('無色α'));
    assert.deepEqual(elementOf, { 厄莉絲α: '火', 莉莉涅薇α: '光', 璐璐涅薇α: '闇' });
});
