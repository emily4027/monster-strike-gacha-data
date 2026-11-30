'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../roster.js');
const { readPools, poolsForEvent } = require('../pools.js');
const { format, decode } = require('../scraper/snapshot.js');
const { conflictWarning } = require('../scraper/fold-roster.js');

const cases = [
    { pool: '水之遊宴', month: '2024-07', variant: '水祭 Zero Gravity LIVE!! (告別重力)', shared: ['c0270', 'c0271'] },
    { pool: '怪物彈珠世代 2013＆2014＆2017', month: '2024-09',
        variant: '怪物彈珠世代 2013＆2014＆2017 (烏列爾、諾斯特拉達姆斯)', shared: ['c0265', 'c0268'] }
];
const extra = 'c0999';
const example = ({ pool, month, variant, shared }) => ({
    data: { characters: [...shared, extra].map((id) => ({ id, name: `角色 ${id}` })) },
    pools: { pools: [
        { kind: 'limited', pool, months: [month], variant, chars: [...shared] },
        { kind: 'limited', pool, months: [month], chars: [...shared] }
    ] },
    entry: { pool, month }
});
const members = (pools) => pools.pools.map((p) => p.chars);

for (const fixture of cases) {
    for (const variant of ['', fixture.variant]) {
        test(`${fixture.pool}只加減指定的${variant ? '特別版' : '一般版'}，寫回可重跑與清除`, () => {
            const { pools, data, entry } = example(fixture);
            const id = fixture.shared[0];
            let edits = R.applyOp(data, null, { ...entry, type: 'unpool', id, variant }, pools);
            edits = R.applyOp(data, edits, { ...entry, type: 'pool', id: extra, variant }, pools);
            const expected = variant ? [[fixture.shared[1], extra], fixture.shared] : [fixture.shared, [fixture.shared[1], extra]];
            assert.deepEqual(members(R.applyPoolEdits(pools, edits)), expected);
            const first = R.foldEdits(data, pools, edits);
            assert.deepEqual(members(first.pools), expected);
            assert.deepEqual(first.conflicts, []);
            assert.deepEqual(R.foldEdits(first.data, first.pools, edits).pools, first.pools);
            const rest = R.pruneEdits(first.data, edits, first.pools);
            assert.deepEqual([rest.pools, rest.unpools], [[], []]);
        });
    }
}

test('舊快取洗掉版本、或存完才出現第二版時，多版本的舊項目留著，同一份修改檔的明確項目照常套用', () => {
    const { pools, data, entry } = example(cases[0]);
    const [id, other] = cases[0].shared;
    const single = { pools: [pools.pools[1]] };
    const original = R.applyOp(data, null, { ...entry, type: 'unpool', id, variant: '' }, single);
    const oldCache = R.readEdits({ unpools: original.unpools.map(({ variant, ...p }) => p) });
    assert.deepEqual(members(R.applyPoolEdits(single, oldCache)), [[other]]);
    const edits = R.applyOp(data, oldCache, { ...entry, type: 'pool', id: extra, variant: cases[0].variant }, pools);
    const out = R.foldEdits(data, pools, edits);
    assert.deepEqual(members(out.pools), [[id, other, extra], [id, other]]);
    assert.deepEqual(out.conflicts.map((c) => [c.id, c.field]), [[id, 'unpool']]);
    assert.match(R.conflictText(out.conflicts[0]), /水之遊宴.*2024-07.*多個/);
    assert.match(conflictWarning(out.conflicts[0]), /^::warning::/);
    assert.deepEqual(R.poolEditConflicts(pools, edits, data), out.conflicts);
    assert.deepEqual(R.pruneEdits(out.data, edits, out.pools).unpools, oldCache.unpools);
    assert.deepEqual(R.foldEdits(out.data, out.pools, edits).pools, out.pools);
    const explicit = R.foldEdits(data, pools, original);
    assert.deepEqual(members(explicit.pools), [[id, other], [other]]);
});

test('重複版本與拿掉後才會唯一的舊修改，當次都不猜測版本', () => {
    const { pools, data, entry } = example(cases[0]);
    const [id, other] = cases[0].shared;
    const variant = cases[0].variant;
    const duplicated = { pools: [pools.pools[0], { ...pools.pools[0], chars: [other] }, pools.pools[1]] };
    const edits = { pools: [{ ...entry, id, variant }], unpools: [{ ...entry, id: other, variant }] };
    const out = R.foldEdits(data, duplicated, edits);
    assert.deepEqual(members(out.pools), members(duplicated));
    assert.equal(out.conflicts.length, 2);
    assert.deepEqual(R.pruneEdits(data, edits, out.pools), R.readEdits(edits));
    const sameObject = { pools: [pools.pools[0], pools.pools[0]] };
    assert.deepEqual(R.applyPoolEdits(sameObject, edits), sameObject);
    const shrink = { pools: [{ ...pools.pools[0], chars: [id] }, pools.pools[1]] };
    const unpoolAndLegacy = { unpools: [{ ...entry, id, variant }], pools: [{ ...entry, id: extra }] };
    const result = R.foldEdits(data, shrink, unpoolAndLegacy);
    assert.deepEqual(members(result.pools), [[id, other]]);
    assert.deepEqual(result.conflicts.map((c) => c.field), ['pool']);
});

test('版本後來改名時保留加減衝突，特別版消失也不會重建', () => {
    const { pools, data, entry } = example(cases[0]);
    const [id] = cases[0].shared;
    const variant = cases[0].variant;
    const edits = { pools: [{ ...entry, id: extra, variant }], unpools: [{ ...entry, id, variant }] };
    const renamed = { pools: [{ ...pools.pools[0], variant: `${variant} 改名` }, pools.pools[1]] };
    const out = R.foldEdits(data, renamed, edits);
    assert.deepEqual(members(out.pools), members(renamed));
    assert.deepEqual(out.conflicts.map((c) => c.field), ['unpool', 'pool']);
    assert.deepEqual(R.pruneEdits(data, edits, renamed), R.readEdits(edits));
    const missing = R.foldEdits(data, { pools: [] }, edits);
    assert.deepEqual(missing.pools.pools, []);
    assert.deepEqual(missing.conflicts.map((c) => c.field), ['pool']);
    const rest = R.pruneEdits(data, edits, missing.pools);
    assert.deepEqual([rest.pools, rest.unpools], [edits.pools, []]);
});

test('該月只剩特別版時需要明確新增一般版，沒有版本時沿用新增一般版', () => {
    const { pools, data, entry } = example(cases[0]);
    const special = { pools: [pools.pools[0]] };
    const op = { ...entry, type: 'pool', id: extra, variant: '' };
    const unresolved = R.applyOp(data, null, op, special);
    const held = R.foldEdits(data, special, unresolved);
    assert.deepEqual(members(held.pools), members(special));
    assert.equal(held.conflicts.length, 1);
    assert.deepEqual(R.pruneEdits(data, unresolved, special), unresolved);
    const edits = R.applyOp(data, unresolved, { ...op, create: true }, special);
    assert.deepEqual(edits.pools, [{ ...entry, id: extra, variant: '', create: true }]);
    const created = R.foldEdits(data, special, edits);
    assert.deepEqual(created.pools.pools[1], { pool: entry.pool, kind: 'limited', months: [entry.month], chars: [extra] });
    assert.deepEqual(R.foldEdits(data, created.pools, edits).pools, created.pools);
    assert.deepEqual(R.pruneEdits(data, edits, created.pools).pools, []);
    const legacy = { pools: [{ ...entry, id: extra }] };
    for (const pending of [unresolved, legacy]) {
        assert.deepEqual(R.applyPoolEdits({ pools: [] }, pending).pools, [created.pools.pools[1]]);
    }
    const both = R.applyOp(data, edits, { ...op, variant: cases[0].variant }, special);
    assert.equal(both.pools.length, 2);
    const cancelled = R.applyOp(data, edits, { ...op, type: 'unpool' }, special);
    assert.deepEqual([cancelled.pools, cancelled.unpools], [[], []]);
});

test('明確重存清掉舊格式與消失的版本，但保留其他版本；原本就在池裡仍須拿掉', () => {
    const { pools, data, entry } = example(cases[1]);
    const [id] = cases[1].shared;
    const variant = cases[1].variant;
    const base = { ...entry, id };
    const edits = {
        pools: [base, { ...base, variant: '舊活動名稱' }, { ...base, variant: '' }],
        unpools: [{ ...base, variant: '更舊的活動名稱' }, { ...base, id: extra, variant: '' }]
    };
    const next = R.applyOp(data, edits, { ...base, type: 'unpool', variant }, pools);
    assert.deepEqual(next.pools, [{ ...base, variant: '' }]);
    assert.deepEqual(next.unpools, [{ ...base, id: extra, variant: '' }, { ...base, variant }]);
    assert.ok(!R.applyPoolEdits(pools, next).pools[0].chars.includes(id));
    const cancelled = R.applyOp(data, { pools: [{ ...base, id: extra, variant }] },
        { ...base, type: 'unpool', id: extra, variant }, pools);
    assert.deepEqual([cancelled.pools, cancelled.unpools], [[], []]);
    const fromTemporary = R.applyOp(data, { pools: [{ ...base, id: extra }] },
        { ...base, type: 'unpool', id: extra, variant: '' }, { pools: [] });
    assert.deepEqual([fromTemporary.pools, fromTemporary.unpools], [[], []]);
});

test('版本原字串含空白及全形字，不影響活動查詢；備份與還原原樣保留修改檔', () => {
    const { pools, data, entry } = example(cases[0]);
    const variant = '  Ａ 特別版　 ';
    const raw = { pools: [{ ...pools.pools[0], variant, months: [entry.month, '2024-06'] }, pools.pools[1]] };
    const read = readPools(raw, Object.fromEntries(data.characters.map((c) => [c.id, c.name])), { rawVariant: true });
    assert.equal(read[0].rawVariant, variant);
    assert.equal(read[0].variant, variant.trim());
    assert.equal(poolsForEvent(read, '2024-07月 水之遊宴 A特別版')[0], read[0]);
    const op = { ...entry, type: 'pool', id: extra, variant: read[0].rawVariant };
    const wrong = R.applyOp(data, null, { ...op, variant: 'A 特別版' }, raw);
    assert.equal(R.poolEditConflicts(raw, wrong, data).length, 1);
    let edits = R.applyOp(data, null, op, raw);
    edits = R.applyOp(data, edits, { ...entry, type: 'pool', month: '2024-08', id: extra, variant: '', create: true }, raw);
    edits = R.applyOp(data, edits, { ...entry, type: 'unpool', month: '2024-06', id: cases[0].shared[0], variant }, raw);
    assert.deepEqual(R.readEdits(decode(JSON.parse(format(edits)))), edits);
    assert.deepEqual(JSON.parse(JSON.stringify(edits)), edits);
    const out = R.foldEdits(data, raw, edits);
    assert.deepEqual(out.conflicts, []);
    assert.deepEqual(out.pools.pools[0].chars, [cases[0].shared[1], extra]);
    assert.equal(out.pools.pools[0].variant, variant);
    assert.ok(out.pools.pools.every((p) => !Object.hasOwn(p, 'create')));
});

test('拿掉：版本因為最後一隻被拿掉而消失、同月還有別版時，隔天清掉，不留假衝突', () => {
    const data = { lastId: 'c0002', characters: [{ id: 'c0001', name: '甲', element: '火' }, { id: 'c0002', name: '乙', element: '水' }] };
    const before = { pools: [
        { pool: '池', kind: 'limited', months: ['2024-07'], variant: 'V', chars: ['c0001'] },
        { pool: '池', kind: 'limited', months: ['2024-07'], chars: ['c0002'] }
    ], names: {} };
    const edits = R.applyOp(data, null, { type: 'unpool', id: 'c0002', pool: '池', month: '2024-07', variant: '' }, before);
    const day1 = R.foldEdits(data, before, edits);
    assert.deepEqual(day1.pools.pools.map((p) => p.variant), ['V']);
    assert.deepEqual(R.pruneEdits(data, edits, day1.pools).unpools, []);
    assert.deepEqual(R.poolEditConflicts(day1.pools, edits, data), []);
    // 爬蟲之後又長出一般版：已清掉的拿掉不會再生效；variant 被改名時這隻還在，照樣留著列衝突
    const renamed = { pools: [{ ...before.pools[0], chars: ['c0001', 'c0002'], variant: 'V2' }], names: {} };
    const stale = { unpools: [{ id: 'c0002', pool: '池', month: '2024-07', variant: 'V' }] };
    assert.equal(R.poolEditConflicts(renamed, stale, data).length, 1);
    assert.equal(R.pruneEdits(data, stale, renamed).unpools.length, 1);
});

test('加入：舊快取洗掉 variant、create 後，該月只有特別版就留著，不寫進特別版', () => {
    const data = { lastId: 'c0002', characters: [{ id: 'c0001', name: '甲', element: '火' }, { id: 'c0002', name: '乙', element: '水' }] };
    const pools = { pools: [{ pool: '池', kind: 'limited', months: ['2024-07'], variant: 'V', chars: ['c0001'] }], names: {} };
    const edits = { pools: [{ id: 'c0002', pool: '池', month: '2024-07' }] };
    const out = R.foldEdits(data, pools, edits);
    assert.deepEqual(out.pools.pools[0].chars, ['c0001']);
    assert.equal(out.conflicts.length, 1);
    assert.equal(R.pruneEdits(data, edits, pools).pools.length, 1);
    // 重新選版存一次就解決
    const fixed = R.applyOp(data, edits, { type: 'pool', id: 'c0002', pool: '池', month: '2024-07', variant: '', create: true }, pools);
    assert.equal(fixed.pools.length, 1);
    assert.deepEqual(R.foldEdits(data, pools, fixed).pools.pools.map((p) => [p.variant || '', p.chars]), [['V', ['c0001']], ['', ['c0002']]]);
});

test('該月沒有版本時記成一般版：寫回後多出特別版照常清除，寫回前多出特別版則列衝突不新增', () => {
    const { pools, data, entry } = example(cases[0]);
    const empty = { pools: [] };
    const edits = R.applyOp(data, null, { ...entry, type: 'pool', id: extra, variant: '' }, empty);
    const out = R.foldEdits(data, empty, edits);
    assert.deepEqual(members(out.pools), [[extra]]);
    const later = { pools: [...out.pools.pools, pools.pools[0]] };
    assert.deepEqual(R.poolEditConflicts(later, edits, data), []);
    assert.deepEqual(R.pruneEdits(data, edits, later).pools, []);
    const before = { pools: [pools.pools[0]] };
    const blocked = R.foldEdits(data, before, edits);
    assert.deepEqual(members(blocked.pools), [cases[0].shared]);
    assert.deepEqual(blocked.conflicts.map((c) => [c.id, c.field]), [[extra, 'pool']]);
    assert.deepEqual(R.pruneEdits(data, edits, before).pools, edits.pools);
    // 寫回前按「拿掉」：直接取消，不留東西
    const undone = R.applyOp(data, edits, { ...entry, type: 'unpool', id: extra, variant: '' }, empty);
    assert.deepEqual([undone.pools, undone.unpools], [[], []]);
});

test('一般版拿光而消失、那些角色還在特別版：列衝突，再加一次到特別版就清掉，名單不變', () => {
    const { pools, data, entry } = example(cases[0]);
    const shared = cases[0].shared;
    let edits = null;
    for (const id of shared) edits = R.applyOp(data, edits, { ...entry, type: 'unpool', id, variant: '' }, pools);
    const out = R.foldEdits(data, pools, edits);
    assert.deepEqual(members(out.pools), [shared]);
    edits = R.pruneEdits(data, edits, out.pools);
    assert.equal(R.poolEditConflicts(out.pools, edits, data).length, shared.length);
    for (const id of shared) edits = R.applyOp(data, edits, { ...entry, type: 'pool', id, variant: cases[0].variant }, out.pools);
    assert.deepEqual(R.poolEditConflicts(out.pools, edits, data), []);
    const next = R.foldEdits(data, out.pools, edits);
    assert.deepEqual(members(next.pools), [shared]);
    const rest = R.pruneEdits(data, edits, next.pools);
    assert.deepEqual([rest.pools, rest.unpools], [[], []]);
});
