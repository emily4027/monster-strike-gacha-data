const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPoolData, splitArticleEvents, knownNames } = require('../scraper/pool-parse.js');
const { applyPools, canAutoMerge } = require('../scraper/apply-pools.js');
const R = require('../roster.js');
const { readPools, poolsForEvent } = require('../pools.js');

const roster = { characters: [
    { id: 'c0001', name: '風火輪α', element: '火', aliases: ['風車α'], forms: [{ name: '疾走 風火輪α' }] },
    { id: 'c0002', name: '拉普拉斯α', element: '火' }
] };
const elements = { elements: { 風火輪: '火', '亡命兔 Ltd.': '火' } };
const event = { event: '2026-12月 回顧轉蛋', source: 'u', date: '2026-12-30', tag: 'honke' };
const fold = (names, title = '回顧轉蛋', group = '火屬性', suffix = '的限定角色名單') =>
    `<div class="accordion__toggle"><a>▼「${title}」${suffix}（點擊展開）</a></div>
    <div class="accordion__contents"><table><tr><td><strong>${group}</strong></td></tr>
    <tr><td>${names}</td></tr></table></div>`;
function run(html, pools = { pools: [] }, e = event) {
    return applyPools({ pools, roster, elements, items: [{ event: e, data: extractPoolData(html) }] });
}

test('單場摺疊名單按活動全名綁定，接回行內標籤，別名、形態去重，常駐保留名稱', () => {
    const e = { ...event, event: '2026-12月 回顧轉蛋～歲末～ (12/30)' };
    const out = run(fold('風車α　疾走 風火輪α<br><span>拉普拉斯</span>α　風火輪\n亡命兔 Ltd.', '回顧轉蛋 〜歲末〜'), undefined, e);
    const data = JSON.parse(out.poolsText);
    assert.deepEqual(data.pools, [{ pool: '回顧轉蛋～歲末～ (12/30)', kind: 'lineup', match: ['2026-12月=回顧轉蛋～歲末～ (12/30)'],
        source: 'u', chars: ['c0001', 'c0002', '風火輪', '亡命兔 Ltd.'] }]);
    assert.deepEqual(JSON.parse(out.elementsText).elements, elements.elements);
    assert.equal(out.added, 0);
    assert.equal(canAutoMerge(out), true, out.report);
    assert.match(out.report, /4 隻/);
    assert.doesNotMatch(out.report, /風火輪/);
    assert.deepEqual(poolsForEvent(readPools(data), e.event), []);
    assert.equal(poolsForEvent(readPools(data), e.event, { lineup: true }).length, 1);
    assert.equal(knownNames(data).size, 0);
});

const half = (n, names) => `<h3>第${n}次</h3>` + fold(names, '回顧轉蛋', n + '月', `第${n}次10連轉蛋・★6角色名單`);
const daily = body => `<h2>「回顧轉蛋」</h2><p>▼活動期間：<br>2026年12月30日 00:00～23:59</p>${body}
<h2>「彩獸神祭」</h2><p>▼活動期間：<br>2026年12月31日 00:00～23:59</p>
<table><tr><th>「彩獸神祭」限定角色</th></tr><tr><td>風火輪α</td></tr></table>`;

test('多場各自讀表，合併 h3 下兩次月份名單，祭典沿用限定表', () => {
    const data = extractPoolData(daily(half(1, '風火輪　風車α') + half(2, '風火輪α　拉普拉斯α')));
    const events = splitArticleEvents(event, data);
    assert.deepEqual(events.map(e => e.event), [event.event, '2026-12月 彩獸神祭']);
    const out = applyPools({ pools: { pools: [] }, roster, elements, items: events.map(event => ({ event, data })) });
    assert.deepEqual(JSON.parse(out.poolsText).pools.map(p => [p.kind, p.chars]), [
        ['lineup', ['風火輪', 'c0001', 'c0002']], ['limited', ['c0001']]
    ]);
});

test('整場拒寫空段、破損表格、錯場、沒有對應活動的名單', () => {
    for (const html of [fold(''), fold('甲', '別場轉蛋'), half(1, '甲') + half(2, '').replace(/<table.*<\/table>/s, '無'),
        daily(half(1, '甲') + half(2, '')), fold('甲').replace('火屬性', '不明')]) {
        const out = run(html);
        assert.equal(out.changes, 0);
        assert.ok(out.flags);
        assert.equal(out.regulars, 0);
    }
    assert.equal(run(fold('甲'), undefined, { ...event, unlogged: true }).changes, 0);
});

test('屬性衝突、新名稱與一字之差只提示，空屬性只補新名稱', () => {
    const out = run(fold('風車α　風火輪　風水輪　Two for all α　浴衣精靈 忒琪菈α', '回顧轉蛋', '木屬性'));
    assert.match(out.report, /風火輪α.*火.*木/);
    assert.match(out.report, /風水輪.*只差一個字/);
    assert.equal(out.added, 0);
    assert.equal(JSON.parse(out.rosterText).characters[0].element, '火');
    assert.deepEqual(JSON.parse(out.elementsText).elements, { ...elements.elements, 風水輪: '', 'Two for all α': '', '浴衣精靈 忒琪菈α': '' });
    assert.equal(canAutoMerge(out), false);
    assert.equal(canAutoMerge(run(fold('風車α', '回顧轉蛋', '木屬性'))), false);
    assert.equal(canAutoMerge(run(fold('阿斯卡隆'))), false);
});

test('重讀忽略順序，更新只列增減，保留同名限定與合作池', () => {
    const pools = ['limited', 'collab'].map(kind => ({ pool: '回顧轉蛋', kind, chars: ['c0001'] }));
    const first = run(fold('風車α　風火輪'), { pools });
    const data = JSON.parse(first.poolsText);
    const same = run(fold('風火輪　風火輪α'), data);
    assert.equal(same.report, '');
    assert.equal(same.poolsText, first.poolsText);
    const next = run(fold('拉普拉斯α　風火輪'), data);
    assert.match(next.report, /多了：拉普拉斯α/);
    assert.match(next.report, /少了：風火輪α/);
    assert.doesNotMatch(next.report, /名單：/);
    assert.deepEqual(JSON.parse(next.poolsText).pools.slice(0, 2), pools);
    assert.equal(JSON.parse(next.poolsText).pools.length, 3);
});

test('名冊合併同步換號去重，寫回保留常駐名稱', () => {
    const data = JSON.parse(run(fold('風火輪　風火輪α　拉普拉斯α')).poolsText);
    const edits = R.applyOp(roster, null, { type: 'merge', from: 'c0002', into: 'c0001', as: 'alias' });
    const out = R.foldEdits(roster, data, edits);
    assert.deepEqual(out.pools.pools[0].chars, ['風火輪', 'c0001']);
    assert.deepEqual(out.pools.names, { c0001: '風火輪α' });
    assert.deepEqual(out.orphans, []);
});

test('角色頁分組、選單及編輯模式都忽略單場名單', async () => {
    const { groupByPool } = require('../js/catalog.js');
    const { openPage } = require('./page-dom.js');
    const pools = readPools(JSON.parse(run(fold('風火輪　風火輪α')).poolsText));
    assert.equal(groupByPool([{ name: '風火輪' }], pools)[0].name, '常駐與其他');
    const { get } = await openPage('characters', { search: '?previewAdmin', local: [], shared: {
        loadPools: async () => pools,
        loadRoster: async () => ({ data: { characters: [{ ...roster.characters[0], kind: 'limited' }] } })
    } });
    assert.doesNotMatch(get('pool-filter').textContent, /回顧轉蛋/);
    get('edit-mode-btn').dispatch('click');
    get('roster-view-all').dispatch('click');
    get('issue-filter').value = 'nopool';
    get('issue-filter').dispatch('change');
    assert.match(get('catalog-list').textContent, /風火輪α/);
    assert.doesNotMatch(get('catalog-list').textContent, /回顧轉蛋/);
});

test('標題詞組換序仍可對應，附帶名單不取代既有限定表', () => {
    const e = { ...event, event: '2026-12月 歲末！回顧轉蛋' };
    const table = '<table><tr><th>「回顧轉蛋」限定角色</th></tr><tr><td>風火輪α</td></tr></table>';
    const before = JSON.parse(run(table, undefined, e).poolsText);
    const after = JSON.parse(run(table + fold('風火輪', '回顧轉蛋～歲末～'), undefined, e).poolsText);
    assert.deepEqual(after.pools.filter(p => p.kind === 'limited'), before.pools);
    assert.equal(after.pools.at(-1).kind, 'lineup');
});

test('單場公告有獨立小標題時，不能只靠名單標題對到活動', () => {
    const out = run('<h2>「其他轉蛋」</h2>' + fold('風火輪'));
    assert.equal(out.changes, 0);
    assert.ok(out.flags);
});

test('單場重讀時任一分段格式異常，不可以用殘缺名單覆蓋', () => {
    const first = JSON.parse(run(half(1, '風火輪') + half(2, '拉普拉斯α')).poolsText);
    for (const broken of [half(2, '乙').replace('★6', '★?'), half(2, '乙').replace('<tr><td>乙', '<tr>乙'), half(2, '乙').replace('</tr></table>', '</table>')]) {
        const out = run(half(1, '風火輪') + broken, first);
        assert.deepEqual(JSON.parse(out.poolsText).pools, first.pools);
        assert.ok(out.flags);
    }
});

test('單場只有摺疊名單也能從公告標題取得活動，回補對不到時只標示', () => {
    const { parseArticle } = require('../scraper/parse.js');
    const { buildItems } = require('../scraper/backfill.js');
    const title = '「保證★6回顧轉蛋」登場！';
    const html = '<p>▼活動期間：<br>2026年12月30日 00:00～23:59</p>' + fold('風車α', '保證★6回顧轉蛋');
    const scraped = parseArticle(html, 'u', title);
    assert.equal(scraped?.event, '2026-12月 保證★6回顧轉蛋');
    const data = extractPoolData(html);
    const out = buildItems([], [{ scraped, title, data }], '2026-01-01');
    assert.equal(out.items.length, 0);
    assert.match(out.flags[0].message, /活動/);
    assert.equal(buildItems([scraped], [{ scraped, title, data }], '2026-01-01').flags.length, 0);
});

test('寫檔時更新舊說明一次，名單只有常駐時也能讀回', () => {
    const pools = { 說明: 'kind：limited (常設轉蛋活動的限定角色) / collab (合作活動的角色)。', pools: [] };
    const first = run(fold('亡命兔 Ltd.'), pools);
    const data = JSON.parse(first.poolsText);
    assert.match(data.說明, /lineup/);
    assert.equal(run(fold('亡命兔 Ltd.'), data).poolsText, first.poolsText);
    assert.deepEqual(data.names, {});
});

test('同一場活動附帶合作表，合作池結果不受摺疊名單影響', () => {
    const e = { ...event, tag: 'collab' };
    const html = '<h2>轉蛋「回顧轉蛋」登場！</h2><table><tr><th>角色名稱</th><th>稀有度</th><th>屬性</th></tr>'
        + '<tr><td>風火輪α</td><td>★6（獸神化前）</td><td>火</td></tr></table>';
    const before = JSON.parse(run(html, undefined, e).poolsText).pools;
    assert.equal(before[0]?.kind, 'collab');
    const after = JSON.parse(run(html + fold('風火輪'), undefined, e).poolsText).pools;
    assert.deepEqual(after.filter(p => p.kind === 'collab'), before);
    assert.equal(after.at(-1).kind, 'lineup');
});

test('缺少前次名單、標題只有尾字相同或屬性分組破損時拒寫', () => {
    for (const html of [half(2, '風火輪'), fold('風火輪', '顧轉蛋'),
        fold('風火輪').replace('</table>', '<tr><td>未知屬性</td></tr><tr><td>乙</td></tr></table>')]) {
        const out = run(html);
        assert.equal(out.changes, 0, out.report);
        assert.ok(out.flags);
    }
});

test('略過註解和腳本中的名單，單場標題可略去活動宣傳前綴', () => {
    const html = '<!--' + fold('乙') + '--><script>' + fold('丙') + '</script>' + fold('風火輪');
    const out = run(html, undefined, { ...event, event: '2026-12月 今年最後機會！回顧轉蛋' });
    assert.deepEqual(JSON.parse(out.poolsText).pools[0].chars, ['風火輪']);
});

test('回補只對到同篇的另一場時標出漏掉的名單', () => {
    const data = extractPoolData(daily(half(1, '風火輪')));
    const second = splitArticleEvents(event, data)[1];
    const { buildItems } = require('../scraper/backfill.js');
    const out = buildItems([second], [{ scraped: event, data }], '2026-12-01');
    assert.equal(out.flags.length, 1);
    assert.match(out.flags[0].event, /回顧/);
    assert.equal(out.items.length, 1);
});

test('單場標題沒有引號時，從唯一轉蛋小標題取全名，仍需有期間', () => {
    const { parseArticle } = require('../scraper/parse.js');
    const heading = '<h2>「歲末！回顧轉蛋」</h2>';
    const period = '<p>▼轉蛋活動期間：<br>2026年12月30日 00:00～12月31日 23:59</p>';
    const title = '歲末回顧轉蛋登場！';
    const html = heading + period + fold('風火輪');
    const e = parseArticle(html, 'u', title);
    assert.equal(e?.event, '2026-12月 歲末！回顧轉蛋');
    assert.equal(run(html, undefined, e).changes, 1);
    assert.equal(parseArticle(heading + fold('風火輪'), 'u', title), null);
});
