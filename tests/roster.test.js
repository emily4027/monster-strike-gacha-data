// 角色名冊 (roster.js、characters.json) 的測試
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../roster.js');
const { readPools } = require('../pools.js');
const { formatPoolsJson } = require('../scraper/pool-parse.js');
const { applyPools, canAutoMerge } = require('../scraper/apply-pools.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');
const ROSTER = () => ({ characters: [
    { id: 'c0001', name: '瑪娜', element: '光', forms: [{ no: 1234, name: '慈愛天使 瑪娜', form: '獸神化' }] },
    { id: 'c0002', name: '約翰・皮耶爾・波魯那雷夫', aliases: ['皮耶爾・波魯那雷夫'] },
    { id: 'c0003', name: '約兒・佛傑' },
    { id: 'c0004', name: '佛傑家的妻子 約兒・佛傑α', poolAliases: { 'SPY×FAMILY 夏季造型': ['約兒・佛傑'] } }
] });

test('找角色：名稱、別名、形態的名稱都找得到；只在某個卡池才算的寫法要給卡池', () => {
    const r = ROSTER();
    assert.equal(R.findCharacter(r, '瑪娜').id, 'c0001');
    assert.equal(R.findCharacter(r, '慈愛天使　瑪娜').id, 'c0001');
    assert.equal(R.findCharacter(r, '皮耶爾·波魯那雷夫').id, 'c0002');
    assert.equal(R.findCharacter(r, '約兒・佛傑').id, 'c0003');
    assert.equal(R.findCharacter(r, '約兒・佛傑', 'SPY×FAMILY 夏季造型').id, 'c0004');
    assert.equal(R.findCharacter(r, '沒有這隻'), null);
});

test('名冊檢查：重複的編號、兩隻角色用到同一個名稱', () => {
    assert.deepEqual(R.indexRoster(ROSTER()).problems, []);
    const bad = { characters: [{ id: 'c0001', name: '甲' }, { id: 'c0001', name: '乙' }, { id: 'c0002', name: '丙', aliases: ['甲'] }, { id: 'x1', name: '丁' }] };
    assert.equal(R.indexRoster(bad).problems.length, 3);
});

test('新角色的編號接在最大的編號後面，不重複使用', () => {
    const r = { characters: [{ id: 'c0001', name: '甲' }, { id: 'c0007', name: '乙' }] };
    const added = R.addCharacter(r, ' 丙 ', '火');
    assert.deepEqual(added.character, { id: 'c0008', name: '丙', element: '火' });
    assert.deepEqual(R.addCharacter(r, '丁', '', { new: true }).character, { id: 'c0008', name: '丁', new: true });
    assert.equal(r.characters.length, 2);
    assert.throws(() => R.addCharacter(r, '  '));
});

test('卡池：編號 ↔ 名稱；名冊沒有的名稱編新的編號，names 只列用到的', () => {
    const r = ROSTER();
    const named = { '說明': 'x', pools: [{ pool: 'A', kind: 'limited', chars: ['瑪娜', '新角色', '皮耶爾・波魯那雷夫'] }] };
    const out = R.poolsToIds(named, r);
    assert.deepEqual(out.pools.pools[0].chars, ['c0001', 'c0005', 'c0002']);
    assert.deepEqual(out.pools.names, { c0001: '瑪娜', c0002: '約翰・皮耶爾・波魯那雷夫', c0005: '新角色' });
    assert.deepEqual(out.added, [{ id: 'c0005', name: '新角色', pool: 'A' }]);
    assert.deepEqual(R.poolsToNames(out.pools, out.data).pools[0].chars, ['瑪娜', '新角色', '約翰・皮耶爾・波魯那雷夫']);
    assert.equal('names' in R.poolsToNames(out.pools, out.data), false);
    assert.throws(() => R.poolsToNames({ pools: [{ pool: 'A', chars: ['c9999'] }] }, r), /c9999/);
    // 直接讀 pools.json 的程式 (抽卡統計) 拿到的是名稱
    assert.deepEqual(readPools(out.pools)[0].chars, ['瑪娜', '新角色', '約翰・皮耶爾・波魯那雷夫']);
    assert.deepEqual(readPools(out.pools, { c0001: '改名後' })[0].chars, ['改名後']);
});

test('別名 → 爬蟲的名稱對應；屬性寫回名冊時不覆蓋已經有的', () => {
    const r = ROSTER();
    assert.deepEqual(R.rosterOverrides(r), {
        global: { '皮耶爾・波魯那雷夫': '約翰・皮耶爾・波魯那雷夫' },
        pools: { 'SPY×FAMILY 夏季造型': { '約兒・佛傑': '佛傑家的妻子 約兒・佛傑α' } }
    });
    assert.deepEqual(R.rosterElements(r), { '瑪娜': '光' });
    const out = R.applyElements(r, { '瑪娜': '闇', '約兒・佛傑': '光', '全新': '火', '壞的': '風', '舊常駐': '木' }, { '舊 常駐': '', '別的': '水' });
    assert.equal(R.findCharacter(out.data, '瑪娜').element, '光');
    assert.equal(R.findCharacter(out.data, '約兒・佛傑').element, '光');
    // 名冊沒有的名稱不編號，寫進屬性表 (已經在屬性表的補上屬性)
    assert.deepEqual(out.added, []);
    assert.equal(R.findCharacter(out.data, '全新'), null);
    assert.deepEqual(out.table, { '舊 常駐': '木', '別的': '水', '全新': '火' });
    assert.equal(out.others, 2);
    assert.equal(out.filled, 1);
    assert.equal(r.characters[2].element, undefined);
});

test('characters.json：沒有問題，重新輸出和原本的檔案一字不差', () => {
    const text = read('characters.json');
    const data = JSON.parse(text);
    assert.deepEqual(R.indexRoster(data).problems, []);
    assert.equal(R.formatRoster(data), text);
});

test('pools.json：只用名冊有的編號 (大名單的常駐角色寫名稱，要查得到屬性表)，附的 names 和名冊一致', () => {
    const roster = JSON.parse(read('characters.json'));
    const text = read('pools.json');
    const pools = JSON.parse(text);
    const table = JSON.parse(read('elements.json')).elements;
    pools.pools.forEach((p) => p.chars.forEach((c) => {
        if (p.kind === 'lineup' && !R.ID_RE.test(c)) {
            assert.ok(Object.hasOwn(table, c), `${p.pool}：${c} 不在屬性表`);
            assert.equal(R.findCharacter(roster, c), null, `${p.pool}：${c} 在名冊裡，要寫編號`);
        } else assert.match(c, R.ID_RE, p.pool);
    }));
    const again = R.poolsToIds(R.poolsToNames(pools, roster), roster);
    assert.deepEqual(again.added, []);
    assert.equal(formatPoolsJson(again.pools), text);
});

test('套用卡池資料：沒有公告時檔案不變；新名稱編新的編號並寫在說明裡', () => {
    const roster = ROSTER();
    const pools = R.poolsToIds({ pools: [{ pool: '作品A', kind: 'collab', match: ['2026-05月+作品A'], chars: ['瑪娜'] }] }, roster).pools;
    const same = applyPools({ pools, roster, overrides: {}, items: [] });
    assert.equal(same.poolsText, formatPoolsJson(pools));
    assert.equal(same.rosterText, R.formatRoster(roster));
    assert.equal(same.report, '');

    const html = '<h3>「世代 2019」轉蛋活動</h3><table><tbody><tr><th>「世代 2019」限定角色</th></tr><tr><td>瑪娜　皮耶爾・波魯那雷夫　全新角色</td></tr></tbody></table>';
    const X = require('../scraper/pool-parse.js');
    const event = { event: '2026-11月 世代 2019', date: '2026-11-10', tag: 'honke', source: 'https://www.monster-strike.com.tw/news/x.html' };
    const out = applyPools({ pools, roster, overrides: {}, items: [{ event, data: X.extractPoolData(html) }] });
    const newPools = JSON.parse(out.poolsText);
    const added = newPools.pools.find((p) => p.pool === '世代 2019');
    assert.deepEqual(added.chars, ['c0001', 'c0002', 'c0005']);
    assert.equal(JSON.parse(out.rosterText).characters.find((c) => c.id === 'c0005').name, '全新角色');
    assert.match(out.report, /c0005 全新角色/);
});

test('卡池自動合併：只有沒新名字、沒要確認的變動才直接合併', () => {
    assert.equal(canAutoMerge({ changes: 2, added: 0, flags: 0, regulars: 0, newElementNames: 0 }), true);
    assert.equal(canAutoMerge({ changes: 2, added: 0, flags: 0, regulars: 0, newElementNames: 1 }), false);   // 屬性表多了名字
    assert.equal(canAutoMerge({ changes: 0, added: 0, flags: 0, regulars: 0 }), false);   // 沒變動
    assert.equal(canAutoMerge({ changes: 2, added: 1, flags: 0, regulars: 0 }), false);   // 新角色
    assert.equal(canAutoMerge({ changes: 2, added: 0, flags: 1, regulars: 0 }), false);   // 要確認
    assert.equal(canAutoMerge({ changes: 2, added: 0, flags: 0, regulars: 1 }), false);   // 新常駐名稱
    const roster = ROSTER();
    const pools = R.poolsToIds({ pools: [{ pool: '作品A', kind: 'collab', match: ['2026-05月+作品A'], chars: ['瑪娜'] }] }, roster).pools;
    const X = require('../scraper/pool-parse.js');
    const html = '<h3>「世代 2019」轉蛋活動</h3><table><tbody><tr><th>「世代 2019」限定角色</th></tr><tr><td>瑪娜　全新角色</td></tr></tbody></table>';
    const out = applyPools({ pools, roster, overrides: {}, items: [{ event: { event: '2026-11月 世代 2019', date: '2026-11-10', tag: 'honke', source: 'https://www.monster-strike.com.tw/news/x.html' }, data: X.extractPoolData(html) }] });
    assert.equal(canAutoMerge(out), false);
    assert.equal(typeof out.regulars, 'number');
});

// ---- 管理員的修改檔 ----
const BASE = () => ({ characters: [
    { id: 'c0001', name: '洛基', element: '闇' },
    { id: 'c0002', name: '終結九界者 洛基', new: true },
    { id: 'c0003', name: '雷姆' },
    { id: 'c0004', name: '拉姆' },
    { id: 'c0005', name: '伏姬α', kind: 'period' }
] });

test('修改檔：存檔、新增、合併、確認不同角色；套用後網頁看到的名冊', () => {
    const base = BASE();
    let e = R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: ' 雷姆 ', element: '水', aliases: ['蕾姆', '雷姆', '蕾姆'], forms: [{ no: '1234', name: '鬼族的女僕 雷姆', form: '獸神化' }, { name: '', no: '' }] } });
    assert.deepEqual(e.chars.c0003, { id: 'c0003', name: '雷姆', element: '水', aliases: ['蕾姆'], forms: [{ no: 1234, name: '鬼族的女僕 雷姆', form: '獸神化' }], base: base.characters[2] });
    e = R.applyOp(base, e, { type: 'merge', from: 'c0002', into: 'c0001', as: 'form' });
    assert.deepEqual(e.chars.c0001, { id: 'c0001', name: '洛基', element: '闇', forms: [{ name: '終結九界者 洛基' }], base: base.characters[0] });
    assert.deepEqual(e.merged, { c0002: 'c0001' });
    e = R.applyOp(base, e, { type: 'add', character: { name: '一休', element: '光', kind: 'collab' } });
    e = R.applyOp(base, e, { type: 'distinct', a: 'c0004', b: 'c0003' });
    assert.deepEqual(e.distinct, ['c0003|c0004']);

    const applied = R.applyEdits(base, e);
    assert.deepEqual(applied.data.characters.map((c) => c.name), ['洛基', '雷姆', '拉姆', '伏姬α', '一休']);
    assert.equal(applied.data.characters[4].pending, true);
    assert.equal(applied.names.c0002, '洛基');   // 被合併的編號 → 併進去的那隻 (卡池還沒改寫時用)
    assert.equal(R.findCharacter(applied.data, '終結九界者 洛基').id, 'c0001');
    assert.equal(base.characters.length, 5);

    // 還沒編號的新角色可以再併到別隻 (變成別名)
    const e2 = R.applyOp(base, e, { type: 'merge', fromName: '一休', into: 'c0004', as: 'alias' });
    assert.deepEqual(e2.adds, []);
    assert.deepEqual(e2.chars.c0004.aliases, ['一休']);
});

test('撞名：編輯中的名稱已經是別隻角色的名稱', () => {
    const base = BASE();
    const other = base.characters.find((c) => c.id !== 'c0003' && !c.pending);
    const hit = R.nameClash(base, 'c0003', { name: other.name });
    assert.equal(hit.other.id, other.id);
    assert.equal(hit.name, other.name);
    assert.equal(R.nameClash(base, 'c0003', { name: '沒有這個名字', aliases: [other.name] }).other.id, other.id);
    assert.equal(R.nameClash(base, other.id, { name: other.name }), null, '自己的名稱不算撞名');
    assert.equal(R.nameClash(base, 'c0003', { name: '沒有這個名字' }), null);
});

test('修改檔：不合理的修改會丟出錯誤', () => {
    const base = BASE();
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '' } }), /空白/);
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '拉姆' } }), /「拉姆」同時是 c\d{4}.* 和 c\d{4}.*的名稱。如果是同一隻角色/);
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '雷姆', aliases: ['洛基'] } }), /同時是/);
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '雷姆', element: '風' } }), /屬性/);
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '雷姆', forms: [{ no: '1.5', name: 'x' }] } }), /圖鑑編號/);
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c9999', character: { name: '甲' } }), /找不到/);
    assert.throws(() => R.applyOp(base, null, { type: 'add', character: { name: '洛基' } }), /已經在名冊裡/);
    const withForm = { characters: [{ id: 'c0001', name: '洛基', forms: [{ name: '終結九界者 洛基' }] }] };
    assert.throws(() => R.applyOp(withForm, null, { type: 'add', character: { name: '新名字', forms: [{ name: '終結九界者 洛基' }] } }), /「終結九界者 洛基」已經是「洛基」的名稱/);
    assert.throws(() => R.applyOp(base, null, { type: 'merge', from: 'c0001', into: 'c0001' }), /找不到|自己/);
    assert.throws(() => R.applyOp(base, null, { type: 'x' }), /不認得/);
});

test('修改檔寫回檔案：新角色編號、被合併的編號在卡池裡換掉、寫回後從修改檔清掉', () => {
    const base = BASE();
    const pools = { pools: [{ pool: 'A', kind: 'limited', chars: ['c0001', 'c0002', 'c0003'] }], names: {} };
    let e = R.applyOp(base, null, { type: 'merge', from: 'c0002', into: 'c0001', as: 'form' });
    e = R.applyOp(base, e, { type: 'save', id: 'c0003', character: { name: '蕾姆', aliases: ['雷姆'] } });
    e = R.applyOp(base, e, { type: 'add', character: { name: '一休', element: '光' } });
    e = R.applyOp(base, e, { type: 'distinct', a: 'c0003', b: 'c0004' });
    const out = R.foldEdits(base, pools, e);
    assert.equal(out.changed, 5);
    assert.deepEqual(out.pools.pools[0].chars, ['c0001', 'c0003']);
    assert.deepEqual(out.pools.names, { c0001: '洛基', c0003: '蕾姆' });
    assert.deepEqual(out.data.characters.map((c) => c.id + c.name), ['c0001洛基', 'c0003蕾姆', 'c0004拉姆', 'c0005伏姬α', 'c0006一休']);
    assert.deepEqual(out.data.distinct, [['c0003', 'c0004']]);
    assert.equal(out.data.characters[4].pending, undefined);
    assert.deepEqual(R.indexRoster(out.data).problems, []);
    // 輸出 → 讀回來不變
    assert.deepEqual(JSON.parse(R.formatRoster(out.data)).distinct, [['c0003', 'c0004']]);
    // 寫回後，修改檔清空；再套一次不會變
    assert.deepEqual(R.pruneEdits(out.data, e), { chars: {}, merged: {}, adds: [], distinct: [], pools: [], unpools: [], regulars: [] });
    assert.equal(R.foldEdits(out.data, out.pools, R.pruneEdits(out.data, e)).changed, 0);
    // 還沒寫回的留著
    assert.deepEqual(Object.keys(R.pruneEdits(base, e).chars).sort(), ['c0001', 'c0003']);
    // 有開著的卡池 PR 時，新角色先不編號 (留在修改檔)
    const held = R.foldEdits(base, pools, e, { skipAdds: true });
    assert.equal(held.skipped, 1);
    assert.equal(held.data.characters.some((c) => c.name === '一休'), false);
    assert.equal(R.pruneEdits(held.data, e).adds.length, 1);
    // 沒有修改時檔案不變
    const same = R.foldEdits(base, { pools: pools.pools }, null);
    assert.equal(R.formatRoster(same.data), R.formatRoster(base));
});

test('有狀況的角色：依嚴重程度排前面，並說明是什麼狀況', () => {
    const base = BASE();
    const rows = R.rosterIssues(base, {
        inPool: (n) => n === '洛基',
        similarOf: new Map([['雷姆', ['拉姆']], ['拉姆', ['雷姆']]]),
        recordNames: ['洛基', '打錯的名子', '打錯的名子']
    });
    assert.deepEqual(rows.map((r) => [r.character.name, r.issues.map((i) => i.type).join('+')]), [
        ['終結九界者 洛基', 'new+noelement'],
        ['打錯的名子', 'missing'],
        ['伏姬α', 'nopool+noelement'],
        ['雷姆', 'noelement+similar'],
        ['拉姆', 'noelement+similar'],
        ['洛基', '']
    ]);
    assert.match(rows[2].issues[0].text, /期間限定，還沒有卡池資料/);
    // 確認是不同角色後不再提示
    const confirmed = R.rosterIssues({ ...base, distinct: [['c0004', 'c0003']] }, { similarOf: new Map([['雷姆', ['拉姆']]]) });
    assert.equal(confirmed.find((r) => r.character.name === '雷姆').issues.some((i) => i.type === 'similar'), false);
});

test('角色本身 (轉蛋抽到的形態) 的圖鑑編號', () => {
    const base = BASE();
    const e = R.applyOp(base, null, { type: 'save', id: 'c0005', character: { name: '伏姬α', no: '7794', kind: 'period', forms: [{ name: '甘美的狼仙女 伏姬α', form: '獸神化', no: 7795 }] } });
    assert.deepEqual(e.chars.c0005, { id: 'c0005', name: '伏姬α', no: 7794, kind: 'period', forms: [{ no: 7795, name: '甘美的狼仙女 伏姬α', form: '獸神化' }], base: base.characters[4] });
    assert.equal(R.hasDexNumbers({ name: 'x', no: 1 }), true);
    assert.equal(R.hasDexNumbers({ name: 'x' }), false);
    assert.throws(() => R.applyOp(base, null, { type: 'save', id: 'c0005', character: { name: '伏姬α', no: '0' } }), /圖鑑編號/);
    const out = R.foldEdits(base, { pools: [] }, e);
    assert.match(R.formatRoster(out.data), /\{"id": "c0005", "name": "伏姬α", "no": 7794, "kind": "period", "forms"/);
});

test('手動補卡池：加進那個月的版本、新增版本、拿掉、寫回後清掉', () => {
    const roster = ROSTER();
    const pools = { pools: [
        { pool: '祝宴！怪物彈珠新娘 4', kind: 'limited', months: ['2024-06'], chars: ['c0001'] }
    ] };
    let e = R.applyOp(roster, null, { type: 'pool', id: 'c0003', pool: '祝宴！怪物彈珠新娘4', month: '2024-06' });
    e = R.applyOp(roster, e, { type: 'pool', id: 'c0002', pool: '怪物彈珠暑假2022', month: '2022-08', source: 'https://example.com/a.html' });
    const applied = R.applyPoolEdits(pools, e);
    assert.deepEqual(applied.pools[0].chars, ['c0001', 'c0003']);
    assert.deepEqual(applied.pools[1], { pool: '怪物彈珠暑假2022', kind: 'limited', months: ['2022-08'], source: 'https://example.com/a.html', chars: ['c0002'] });
    assert.equal(pools.pools.length, 1);   // 不改動傳入的物件
    // 名稱查得到 (網頁用)
    const named = readPools(applied, { c0001: '瑪娜', c0002: '波魯那雷夫', c0003: '約兒' });
    assert.deepEqual(named[1].chars, ['波魯那雷夫']);
    // 還沒寫回的「加」，拿掉時直接取消
    const undone = R.applyOp(roster, e, { type: 'unpool', id: 'c0002', pool: '怪物彈珠暑假2022', month: '2022-08' });
    assert.equal(undone.pools.length, 1);
    assert.equal(undone.unpools.length, 0);
    // 已經在 pools.json 裡的，記一筆「拿掉」；名單空了整個版本拿掉
    const removed = R.applyOp(roster, null, { type: 'unpool', id: 'c0001', pool: '祝宴！怪物彈珠新娘 4', month: '2024-06' });
    assert.deepEqual(R.applyPoolEdits(pools, removed).pools, []);
    // 寫回 pools.json，下一次執行時從修改檔清掉
    const out = R.foldEdits(roster, pools, e);
    assert.equal(out.changed, 2);
    assert.deepEqual(out.pools.pools[0].chars, ['c0001', 'c0003']);
    assert.equal(out.pools.names.c0002, '約翰・皮耶爾・波魯那雷夫');
    const pruned = R.pruneEdits(out.data, e, out.pools);
    assert.deepEqual([pruned.pools, pruned.unpools], [[], []]);
    assert.equal(R.pruneEdits(roster, removed, pools).unpools.length, 1);
    assert.equal(R.pruneEdits(roster, removed, R.applyPoolEdits(pools, removed)).unpools.length, 0);
});

test('手動補卡池：不合理的輸入', () => {
    const roster = ROSTER();
    assert.throws(() => R.applyOp(roster, null, { type: 'pool', id: 'c0001', pool: ' ', month: '2024-06' }), /卡池名稱/);
    assert.throws(() => R.applyOp(roster, null, { type: 'pool', id: 'c0001', pool: '甲', month: '2024-13' }), /哪個月/);
    assert.throws(() => R.applyOp(roster, null, { type: 'pool', id: 'c0001', pool: '甲', month: '2024-06', source: 'javascript:alert(1)' }), /網址/);
    assert.throws(() => R.applyOp(roster, null, { type: 'pool', id: 'c0999', pool: '甲', month: '2024-06' }), /找不到/);
    assert.throws(() => R.applyOp(roster, null, { type: 'pool', id: '', pool: '甲', month: '2024-06' }), /編號後/);
    // 修改檔裡格式不對的會被略過
    assert.deepEqual(R.readEdits({ pools: [{ id: 'c0001', pool: '甲', month: '2024-6' }, { id: 'c0001', pool: '甲', month: '2024-06', source: 'http://x' }] }).pools,
        [{ id: 'c0001', pool: '甲', month: '2024-06' }]);
});

test('修改檔：改名稱時舊名稱自動留成別名', () => {
    const base = BASE();
    let e = R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '雷姆α', aliases: ['蕾姆'] } });
    assert.deepEqual(e.chars.c0003.aliases, ['蕾姆', '雷姆']);
    // 舊名稱已經在別名或形態裡就不重複加
    e = R.applyOp(base, null, { type: 'save', id: 'c0004', character: { name: '拉姆α', forms: [{ name: '拉姆' }] } });
    assert.equal(e.chars.c0004.aliases, undefined);
    // 名稱沒變 (只差空白) 不加
    e = R.applyOp(base, null, { type: 'save', id: 'c0001', character: { name: ' 洛基 ' } });
    assert.equal(e.chars.c0001.aliases, undefined);
    // 第二次改名：用的是已存的名稱「雷姆α」當舊名稱
    e = R.applyOp(base, R.applyOp(base, null, { type: 'save', id: 'c0003', character: { name: '雷姆α' } }), { type: 'save', id: 'c0003', character: { name: '雷姆β', aliases: ['雷姆'] } });
    assert.deepEqual(e.chars.c0003.aliases, ['雷姆', '雷姆α']);
});

test('修改檔寫回檔案：卡池裡名冊沒有的編號 (卡池 PR 開著時 main 合併了角色) 不會讓整步失敗', () => {
    // c0002 已在 main 併成 c0001 的形態並寫回 (名冊沒有 c0002、修改檔也清掉了)，PR 合併後 pools.json 還留著 c0002
    const base = { characters: [{ id: 'c0001', name: '洛基', forms: [{ name: '終結九界者 洛基' }] }, { id: 'c0003', name: '雷姆' }] };
    const pools = { pools: [
        { pool: 'A', kind: 'limited', chars: ['c0002', 'c0003'] },
        { pool: 'B', kind: 'limited', chars: ['c0001', 'c0002', 'c0009'] }
    ], names: { c0001: '洛基', c0002: '終結九界者 洛基', c0003: '雷姆', c0009: '不見了' } };
    const out = R.foldEdits(base, pools, null);
    assert.deepEqual(out.pools.pools.map((p) => p.chars), [['c0001', 'c0003'], ['c0001']]);
    assert.deepEqual(out.pools.names, { c0001: '洛基', c0003: '雷姆' });
    assert.deepEqual(out.orphans, [
        { pool: 'A', month: undefined, id: 'c0002', name: '終結九界者 洛基', into: 'c0001' },
        { pool: 'B', month: undefined, id: 'c0002', name: '終結九界者 洛基', into: 'c0001' },
        { pool: 'B', month: undefined, id: 'c0009', name: '不見了', into: null }
    ]);
    assert.deepEqual(R.foldEdits(base, { pools: [{ pool: 'A', chars: ['c0001'] }] }, null).orphans, []);
    // 卡池 PR (poolsToNames)：改用 names 記的原本名稱並通知；names 也沒有才丟錯
    const seen = [];
    assert.deepEqual(R.poolsToNames(pools, base, (o) => seen.push(o.id)).pools[0].chars, ['終結九界者 洛基', '雷姆']);
    assert.deepEqual(seen, ['c0002', 'c0002', 'c0009']);
    assert.throws(() => R.poolsToNames({ pools: [{ pool: 'A', chars: ['c0002'] }] }, base), /c0002/);
});

test('卡池 PR：pools.json 有名冊沒有的編號時照常產生，並在報告標出來', () => {
    const roster = { characters: [{ id: 'c0001', name: '洛基', aliases: ['終結九界者 洛基'] }] };
    const pools = { pools: [{ pool: 'A', kind: 'limited', chars: ['c0001', 'c0002'] }], names: { c0001: '洛基', c0002: '終結九界者 洛基' } };
    const out = applyPools({ pools, roster, overrides: {}, items: [] });
    assert.deepEqual(JSON.parse(out.poolsText).pools[0].chars, ['c0001']);
    assert.equal(out.added, 0);
    assert.match(out.report, /名冊沒有的編號 c0002/);
});

test('名冊只放 ★6 限定、期間限定、合作：編號不重複使用、標成常駐的名稱寫進屬性表', () => {
    // lastId：移出名冊的角色用過的編號不再使用
    assert.equal(R.nextId({ lastId: 'c0918', characters: [{ id: 'c0003', name: 'a' }] }), 'c0919');
    assert.equal(R.nextId({ characters: [{ id: 'c0003', name: 'a' }] }), 'c0004');
    assert.match(R.formatRoster({ lastId: 'c0918', characters: [] }), /"lastId": "c0918",\n  "characters"/);
    assert.throws(() => R.cleanCharacter({ name: 'x', kind: 'regular' }, false), /類別/);
    // 標成常駐
    const base = BASE();
    let e = R.applyOp(base, null, { type: 'regular', name: ' 一休 ' });
    e = R.applyOp(base, e, { type: 'regular', name: '一休' });
    assert.deepEqual(e.regulars, ['一休']);
    assert.throws(() => R.applyOp(base, e, { type: 'regular', name: '雷姆' }), /在名冊裡/);
    const out = R.foldEdits(base, { pools: [] }, e);
    assert.deepEqual(out.regulars, ['一休']);
    assert.equal(out.changed, 1);
    assert.deepEqual(R.pruneEdits(base, e, null, { '一 休': '' }).regulars, []);
    assert.deepEqual(R.pruneEdits(base, e, null, {}).regulars, ['一休']);
});

test('卡池 PR：公告屬性欄的名冊以外角色寫進 elements.json，進了卡池的從屬性表拿掉', () => {
    const roster = { lastId: 'c0009', characters: [{ id: 'c0001', name: '洛基' }] };
    const pools = { pools: [{ pool: 'A', kind: 'limited', chars: ['c0001'] }], names: { c0001: '洛基' } };
    const elements = { elements: { '一休': '闇', '新卡池角色': '火' } };
    const items = [{ event: { event: '2026-12月 A', date: '2026-12-01', tag: 'honke', source: 's' },
        data: { limited: [{ header: '「A」限定角色', poolName: 'A', names: ['洛基', '新卡池角色'] }], elements: {}, elementOf: { '常駐甲': '水', '洛基': '闇' }, elementOfLow: {}, collab: [] } }];
    const out = applyPools({ pools, roster, elements, overrides: {}, items });
    const r = JSON.parse(out.rosterText);
    assert.deepEqual(r.characters.map((c) => [c.id, c.name, c.element]), [['c0001', '洛基', '闇'], ['c0010', '新卡池角色', '火']]);
    assert.deepEqual(JSON.parse(out.elementsText).elements, { '一休': '闇', '常駐甲': '水' });
});

test('卡池自動合併：卡池只是既有角色，但公告帶進新的常駐名稱（有屬性）也不自動合併', () => {
    const roster = { lastId: 'c0009', characters: [{ id: 'c0001', name: '洛基' }] };
    const pools = { pools: [{ pool: 'A', kind: 'limited', chars: ['c0001'] }], names: { c0001: '洛基' } };
    const items = (elementOf) => [{ event: { event: '2026-12月 A', date: '2026-12-01', tag: 'honke', source: 's' },
        data: { limited: [{ header: '「A」限定角色', poolName: 'A', names: ['洛基'] }], elements: {}, elementOf, elementOfLow: {}, collab: [] } }];
    const withNew = applyPools({ pools, roster, elements: { elements: { '一休': '闇' } }, overrides: {}, items: items({ '常駐甲': '水', '洛基': '闇' }) });
    assert.ok(withNew.changes > 0);
    assert.equal(withNew.newElementNames, 1);
    assert.equal(canAutoMerge(withNew), false);
    const plain = applyPools({ pools, roster, elements: { elements: { '一休': '闇' } }, overrides: {}, items: items({ '洛基': '闇' }) });
    assert.ok(plain.changes > 0);
    assert.equal(canAutoMerge(plain), true);
});

test('名冊以外的角色：列出屬性表和剛標成常駐的名稱，名冊有的 (別名、形態、還沒編號的) 不列', () => {
    const base = ROSTER();
    let e = R.applyOp(base, null, { type: 'regular', name: '一休' });
    e = R.applyOp(base, e, { type: 'add', character: { name: '鄭和', kind: 'period' }, original: '鄭和' });
    const data = R.applyEdits(base, e).data;
    const table = { '伊能忠敬': '水', '鄭 和': '火', '慈愛天使 瑪娜': '光', '一休': '', '空': '' };
    const names = (q) => R.outsideRows(data, e, table, q).map((r) => r.character.name);
    assert.deepEqual(names(), ['伊能忠敬', '一休', '空']);
    const [first, second] = R.outsideRows(data, e, table);
    assert.deepEqual(first.character, { id: '', name: '伊能忠敬', element: '水', missing: true, outside: true });
    assert.equal('element' in second.character, false);
    assert.equal(first.issues[0].type, 'outside');
    // 搜尋：完整名稱兩邊都沒有時多一列可以加
    assert.deepEqual(names('伊能忠敬'), ['伊能忠敬']);
    assert.deepEqual(names('新角色'), ['新角色']);
    assert.match(R.outsideRows(data, e, table, '新角色')[0].issues[0].text, /都沒有這個名稱/);
    assert.deepEqual(names('瑪娜'), []);
    assert.deepEqual(names('鄭和'), []);
});

test('判錯成常駐的加回名冊：標常駐的紀錄拿掉，編號後從屬性表移出並帶屬性，還沒編號的留著', () => {
    const base = ROSTER();
    const table = { '鄭和': '火', '心靈相通的宇宙冒險家 鄭和': '火', '伊能忠敬': '水' };
    let e = R.applyOp(base, null, { type: 'regular', name: '鄭和' });
    e = R.applyOp(base, e, { type: 'regular', name: '一休' });
    e = R.applyOp(base, e, { type: 'add', original: '鄭和',
        character: { name: '鄭和', kind: 'period', forms: [{ name: '心靈相通的宇宙冒險家 鄭和' }] } });
    assert.deepEqual(e.regulars, ['一休']);
    // 卡池 PR 開著 (skipAdds)：還沒編號，屬性表不動
    const wait = R.foldEdits(base, { pools: [] }, e, { skipAdds: true });
    assert.deepEqual(R.moveRosterElements(wait.data, table).table, table);
    const moved = R.moveRosterElements(R.foldEdits(base, { pools: [] }, e).data, table);
    assert.deepEqual(moved.table, { '伊能忠敬': '水' });
    assert.equal(R.findCharacter(moved.data, '鄭和').element, '火');
    assert.equal(R.findCharacter(moved.data, '鄭和').kind, 'period');
    // 下次執行：修改檔只剩還沒寫回的，不會再加回屬性表
    const pruned = R.pruneEdits(moved.data, e, null, moved.table);
    assert.deepEqual([pruned.adds, pruned.regulars], [[], ['一休']]);
    assert.deepEqual(R.pruneEdits(moved.data, { regulars: ['鄭和'] }, null, moved.table).regulars, []);
});

test('屬性表的名稱合併成名冊角色的別名：帶進來的屬性不會被下次寫回蓋掉', () => {
    const base = { characters: [{ id: 'c0003', name: '約兒・佛傑' }] };
    let e = R.applyOp(base, null, { type: 'regular', name: '約兒' });
    e = R.applyOp(base, e, { type: 'merge', fromName: '約兒', into: 'c0003', as: 'alias' });
    assert.deepEqual(e.regulars, []);
    const moved = R.moveRosterElements(R.foldEdits(base, { pools: [] }, e).data, { '約兒': '闇' });
    assert.deepEqual(moved.table, {});
    assert.equal(moved.data.characters[0].element, '闇');
    const pruned = R.pruneEdits(moved.data, e, null, {});
    assert.deepEqual(pruned.chars, {});
    assert.equal(R.foldEdits(moved.data, { pools: [] }, pruned).data.characters[0].element, '闇');
    // 還有別的修改沒寫回的照舊留著
    const more = R.applyOp(moved.data, e, { type: 'save', id: 'c0003', character: { name: '約兒・佛傑', element: '闇', kind: 'collab', aliases: ['約兒'] } });
    assert.equal(Object.keys(R.pruneEdits(moved.data, more, null, {}).chars).length, 1);
});

test('套用卡池：只把名冊和屬性表都沒有的新系列常駐名稱寫進屬性表', () => {
    const roster = ROSTER();
    const elements = { elements: { '鄭・和': '火', '一・休': '' } };
    const items = [{
        event: { event: '2026-12月 某新系列', date: '2026-12-02', tag: 'honke', source: 's' },
        data: { limited: [{ fromHeadings: true, names: ['鄭和', '一休', '伊能忠敬', '慈愛天使　瑪娜', '皮耶爾·波魯那雷夫'] }] }
    }];
    const input = { pools: { pools: [] }, roster, elements, items };
    const out = applyPools(input);
    assert.deepEqual(JSON.parse(out.elementsText).elements, { ...elements.elements, '伊能忠敬': '' });
    assert.match(out.report, /屬性表（elements\.json）記下 1 個新系列的常駐角色：伊能忠敬/);
    assert.equal(out.added, 0);
    const again = applyPools({ ...input, elements: JSON.parse(out.elementsText) });
    assert.equal(again.elementsText, out.elementsText);
    assert.doesNotMatch(again.report, /個新系列的常駐角色/);
});

test('第一次推出驗證年月與年份，依欄位順序寫入名冊', () => {
    const character = { id: 'c0001', name: '甲', kind: 'limited', new: true };
    for (const debut of ['2024', ' 2024-05 ', '2024-12']) {
        assert.equal(R.cleanCharacter({ ...character, debut }).debut, debut.trim());
    }
    for (const debut of ['2024-00', '2024-13', '2024-5', '2024-05-01', 2024]) {
        assert.throws(() => R.cleanCharacter({ ...character, debut }), /第一次推出要寫成 2024 或 2024-05/);
    }
    assert.equal(R.cleanCharacter({ ...character, debut: '  ' }).debut, undefined);
    assert.match(R.formatRoster({ characters: [{ ...character, debut: '2024-05' }] }),
        /"kind": "limited", "debut": "2024-05", "new": true/);
});

test('第一次推出隨新增與儲存保留，合併時只補上目標缺少的時間', () => {
    const roster = { characters: [
        { id: 'c0001', name: '甲' }, { id: 'c0002', name: '乙', debut: '2024-05' }
    ] };
    const added = R.applyOp(roster, {}, { type: 'add', character: { name: '丙', debut: '2023' } });
    assert.equal(R.applyEdits(roster, added).data.characters.find((c) => c.name === '丙').debut, '2023');
    const merge = { type: 'merge', from: 'c0002', into: 'c0001' };
    assert.equal(R.applyOp(roster, {}, merge).chars.c0001.debut, '2024-05');
    const saved = R.applyOp(roster, {}, { type: 'save', id: 'c0001', character: { name: '甲', debut: '2022' } });
    assert.equal(saved.chars.c0001.debut, '2022');
    assert.equal(R.applyOp(roster, saved, merge).chars.c0001.debut, '2022');
});

// ---- 形態譯名 tr、圖鑑編號顯示 (只供顯示與搜尋) ----
test('cleanCharacter：保留 tr (去空白、空的不寫)，只有階段的形態也留著', () => {
    const out = R.cleanCharacter({ id: 'c0001', name: '瑪娜', forms: [
        { form: '進化前' },
        { form: '神化', tr: '  慈愛天使 瑪娜  ', no: '5' },
        { form: '獸神化', name: '慈愛天使', tr: '   ' },
        {}
    ] });
    assert.deepEqual(out.forms, [
        { form: '進化前' },
        { no: 5, form: '神化', tr: '慈愛天使 瑪娜' },
        { name: '慈愛天使', form: '獸神化' }
    ]);
    assert.ok(R.FORMS.indexOf('獸神化前') === R.FORMS.indexOf('進化前') + 1 && R.FORMS.includes('真獸神化前'));
});

test('tr 不參與名稱比對：namesOf、findCharacter、buildCharacterIndex 都看不到', () => {
    const r = { characters: [{ id: 'c0001', name: '瑪娜', forms: [{ form: '神化', tr: '譯名瑪娜' }] }] };
    assert.deepEqual(R.namesOf(r.characters[0]), ['瑪娜']);
    assert.equal(R.findCharacter(r, '譯名瑪娜'), null);
    assert.equal(require('../pools.js').lookupCharacter(require('../pools.js').buildCharacterIndex(r), '譯名瑪娜'), null);
    assert.deepEqual(R.indexRoster(r).problems, []);
});

test('displayForms / displayName：譯名標記、進化前顯示本名、進化後取最後一個有名稱或譯名的形態', () => {
    const c = { id: 'c0001', name: '瑪娜', no: 10, forms: [
        { form: '進化前', no: 10 },
        { form: '神化', no: 11, tr: '譯神化' },
        { form: '獸神化', no: 12, name: '官方獸神化', tr: '另一個譯名' },
        { form: '獸神化・改', no: 13 }
    ] };
    assert.deepEqual(R.displayForms(c), [
        { form: '進化前', no: 10, name: '瑪娜', translated: false },
        { form: '神化', no: 11, name: '譯神化', translated: true },
        { form: '獸神化', no: 12, name: '官方獸神化', translated: false },
        { form: '獸神化・改', no: 13, name: '', translated: false }
    ]);
    assert.deepEqual(R.displayName(c, 'base'), { name: '瑪娜', translated: false });
    assert.deepEqual(R.displayName(c, 'final'), { name: '官方獸神化', translated: false });
    assert.deepEqual(R.displayName({ name: '瑪娜', forms: [{ form: '神化', tr: '譯神化' }, { form: '獸神化' }] }, 'final'), { name: '譯神化', translated: true });
    assert.deepEqual(R.displayName({ name: '瑪娜', forms: [{ form: '真獸神化前' }] }, 'final'), { name: '瑪娜', translated: false });
    assert.deepEqual(R.displayName({ name: '瑪娜' }, 'final'), { name: '瑪娜', translated: false });
    const staged = { name: '瑪娜', forms: [{ form: '神化', tr: '譯神化' }, { form: '獸神化', name: '分支一' }, { form: '獸神化', name: '分支二' }, { form: '獸神化・改' }] };
    assert.deepEqual(R.displayName(staged, '神化'), { name: '譯神化', translated: true });
    assert.deepEqual(R.displayName(staged, '獸神化'), { name: '分支二', translated: false });
    assert.deepEqual(R.displayName(staged, '獸神化・改'), { name: '瑪娜', translated: false });
    assert.deepEqual(R.displayName(staged, '真獸神化'), { name: '瑪娜', translated: false });
    assert.deepEqual(R.displayForms({ name: '瑪娜' }), []);
});

test('foldEdits 與 applyOp：往返不丟 tr', () => {
    const base = { characters: [{ id: 'c0001', name: '瑪娜', forms: [{ form: '神化', tr: '譯神化' }] }, { id: 'c0002', name: '尼奧' }] };
    const pools = { pools: [] };
    // 儲存時帶 tr
    let edits = R.applyOp(base, {}, { type: 'save', id: 'c0002', character: { name: '尼奧', forms: [{ form: '獸神化', tr: ' 譯尼奧 ', no: 7 }] } });
    assert.deepEqual(edits.chars.c0002.forms, [{ no: 7, form: '獸神化', tr: '譯尼奧' }]);
    const out = R.foldEdits(base, pools, edits);
    assert.deepEqual(out.data.characters.find((c) => c.id === 'c0002').forms, [{ no: 7, form: '獸神化', tr: '譯尼奧' }]);
    assert.deepEqual(out.data.characters.find((c) => c.id === 'c0001').forms, [{ form: '神化', tr: '譯神化' }]);
    // 合併時被併進來的角色的 tr 也留著
    const merged = R.applyOp(out.data, {}, { type: 'merge', from: 'c0002', into: 'c0001', as: 'alias' });
    assert.deepEqual(merged.chars.c0001.forms.map((f) => f.tr), ['譯神化', '譯尼奧']);
    // 寫回後修改檔沒有差異 (pruneEdits 認得 tr 相同)
    assert.deepEqual(R.pruneEdits(out.data, edits).chars, {});
    // 輸出的 characters.json 一行一隻也帶 tr
    assert.ok(R.formatRoster(out.data).includes('"tr":"譯尼奧"'));
});

test('編號不重複使用：最新那隻被合併掉後，下一隻也拿新的編號', () => {
    const one = R.addCharacter({ characters: [{ id: 'c0001', name: '甲' }] }, '乙');
    const merged = { ...one.data, characters: one.data.characters.filter((c) => c.id !== one.character.id) };
    assert.equal(R.addCharacter(merged, '丙').character.id, 'c0003');
    const file = require('../characters.json');
    assert.ok(file.characters.every((c) => c.id <= file.lastId), 'characters.json 的 lastId 要是最大的編號');
});

test('羅馬數字：「海盜Ⅱ」和「海盜 II」是同一個名稱', () => {
    const { poolKey } = require('../pools.js');
    assert.equal(poolKey('海盜Ⅱ'), poolKey('海盜 II'));
    assert.notEqual(poolKey('海盜Ⅱ'), poolKey('海盜Ⅲ'));
});
