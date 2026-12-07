const test = require('node:test');
const assert = require('node:assert/strict');
const { displayForms, poolKey } = require('../pools.js');
const { choiceLabels, filterUnits, sortUnits, tileSubtitles } = require('../js/owned-view.js');

test('候選顯示文字相同時加上圖鑑編號，缺編號時用名冊 ID', () => {
    const first = { id: 'c0001', no: 1234, name: '信', element: '木', forms: [{ form: '進化' }] };
    const withoutNumber = { ...first, id: 'c0002', no: null };
    const otherForm = { ...first, id: 'c0003', forms: [{ form: '神化' }] };
    assert.deepEqual(choiceLabels([first, withoutNumber, otherForm], displayForms),
        ['信（木・進化／No.1234）', '信（木・進化／c0002）', '信（木・神化）']);
    assert.deepEqual(choiceLabels([first], displayForms), ['信（木・進化）']);
});

function row(id, name, { character, names = [], tags = [], createdAt = 0 } = {}) {
    return { unit: { id, name, cid: character?.id ?? null, tags, createdAt }, name, character, names };
}

const fire = { id: 'c0001', element: '火', no: 200 };
const water = { id: 'c0002', element: '水', no: 30 };
const dark = { id: 'c0003', element: '闇' };
const rows = [
    row('a', '甲', { character: fire, names: ['獸神化的 甲', 'Ａ・ＣＥ'], tags: ['戰型', '果實'], createdAt: 10 }),
    row('b', '乙', { character: water, createdAt: 20 }),
    row('c', '丙', { tags: ['擊種'], createdAt: 30 }),
    row('d', '丁', { character: dark, createdAt: 20 }),
    row('e', '戊', { createdAt: 20 })
];
const ids = (entries) => entries.map(({ unit }) => unit.id);
const filter = (options) => ids(filterUnits(rows, options, poolKey));

test('搜尋比對原名、顯示名稱、形態、別名及所有註記', () => {
    assert.deepEqual(filter({ query: '乙' }), ['b']);
    assert.deepEqual(filter({ query: '獸神化的甲' }), ['a']);
    assert.deepEqual(filter({ query: 'ace' }), ['a']);
    assert.deepEqual(filter({ query: '果實' }), ['a']);
    assert.equal(filterUnits([{ ...rows[0], name: '顯示名' }], { query: '顯示名' }, poolKey).length, 1);
    assert.equal(filterUnits([{ ...rows[0], name: '顯示名' }], { query: '甲' }, poolKey).length, 1);
});

test('多選屬性取聯集，並與狀態、搜尋共同篩選', () => {
    assert.deepEqual(filter({}), ['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(filter({ elements: ['闇', '火'] }), ['a', 'd']);
    assert.deepEqual(filter({ status: 'tagged' }), ['a', 'c']);
    assert.deepEqual(filter({ status: 'unlinked' }), ['c', 'e']);
    assert.deepEqual(filter({ elements: ['火', '水'], status: 'tagged', query: '戰型' }), ['a']);
    assert.deepEqual(filter({ elements: ['水'], status: 'unlinked' }), []);
});

test('取得時間以新到舊排序，同時間維持原陣列順序，且不變動來源', () => {
    assert.deepEqual(ids(sortUnits(rows)), ['c', 'b', 'd', 'e', 'a']);
    assert.deepEqual(ids(rows), ['a', 'b', 'c', 'd', 'e']);
});

test('可依顯示名稱、屬性、數字圖鑑編號排序，缺圖鑑編號的對應角色排在未對應角色之前', () => {
    const names = [row('z', 'Z'), row('a', 'A'), row('a2', 'A')];
    assert.deepEqual(ids(sortUnits(names, 'name')), ['a', 'a2', 'z']);
    assert.deepEqual(ids(sortUnits(rows, 'element')), ['a', 'b', 'd', 'c', 'e']);
    assert.deepEqual(ids(sortUnits(rows, 'number')), ['b', 'a', 'd', 'c', 'e']);
});

test('格子小字優先顯示同名序號、第一個註記、未對應提示，並可留空', () => {
    const all = [...rows, row('a2', '甲', { character: fire, createdAt: 100 }), row('c2', '丙')];
    const subtitles = tileSubtitles(all);
    assert.deepEqual([...subtitles], [
        ['a', '第 1 隻'], ['b', ''], ['c', '第 1 隻'], ['d', ''], ['e', '⚠ 未對應'], ['a2', '第 2 隻'], ['c2', '第 2 隻']
    ]);
    assert.equal(tileSubtitles(rows).get('a'), '戰型');
    assert.equal(tileSubtitles(rows).get('c'), '擊種');
    const shown = sortUnits(filterUnits(all, { query: '甲' }, poolKey));
    assert.deepEqual(shown.map(({ unit }) => subtitles.get(unit.id)), ['第 2 隻', '第 1 隻']);
});
