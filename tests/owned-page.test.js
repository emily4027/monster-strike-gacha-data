const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../pools.js');
const { createCharacterPicker } = require('../js/owned-page.js');

const roster = {
    characters: [
        { id: 'c0001', name: '紫苑', kind: '本家', element: '水', aliases: ['別名'],
            forms: [{ form: '獸神化', name: '第一種形態' }] },
        { id: 'c0002', name: '紫苑', kind: '合作', element: '闇',
            forms: [{ form: '獸神化', tr: '第二種形態' }] }
    ]
};

test('挑選角色：同名版本都可選，選定後依名冊編號顯示正確形態', () => {
    const picker = createCharacterPicker(P, roster);
    assert.deepEqual(picker.choices('紫苑').map(({ id }) => id), ['c0001', 'c0002']);
    const unit = picker.unitInput('紫苑', 'c0002');
    assert.deepEqual(unit, { name: '紫苑', cid: 'c0002' });
    assert.equal(picker.display(unit, 'final'), '第二種形態');
    assert.equal(picker.display(unit, 'base'), '紫苑');
    assert.deepEqual(unit, { name: '紫苑', cid: 'c0002' });
    assert.throws(() => picker.unitInput('紫苑', ''), /選擇/);
});

test('挑選角色：可用別名、形態、名冊編號或名稱修正搜尋', () => {
    const fixes = P.readNameFixes({ renames: [{ from: '舊名', to: '別名' }] });
    const picker = createCharacterPicker(P, roster, fixes);
    assert.deepEqual(picker.choices('別名').map(({ id }) => id), ['c0001']);
    assert.deepEqual(picker.choices('舊名').map(({ id }) => id), ['c0001']);
    assert.deepEqual(picker.choices('第一種形態').map(({ id }) => id), ['c0001']);
    assert.deepEqual(picker.choices('c0002').map(({ id }) => id), ['c0002']);
});

test('挑選角色：允許名冊外名稱與未收錄的同名版本，原名照顯示', () => {
    const picker = createCharacterPicker(P, roster);
    assert.deepEqual(picker.choices('名冊外角色'), []);
    assert.deepEqual(picker.unitInput('名冊外角色', 'custom'), { name: '名冊外角色', cid: null });
    const custom = picker.unitInput('紫苑', 'custom');
    assert.deepEqual(custom, { name: '紫苑', cid: null });
    assert.equal(picker.display(custom, 'final'), '紫苑');
});
