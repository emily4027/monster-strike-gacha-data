'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const R = require('../roster.js');
const { conflictWarning } = require('../scraper/fold-roster.js');

const alpha = { id: 'c0001', name: '甲' };
const beta = { id: 'c0002', name: '乙' };
const roster = (...characters) => ({ characters });
const fold = (data, edits, options) => R.foldEdits(data, { pools: [] }, edits, options);
const add = (character) => ({ adds: [character] });

test('名冊先有同名光屬限定，火屬期間限定的待新增資料仍顯示兩個衝突', () => {
    const current = { ...alpha, element: '光', kind: 'limited' };
    const data = roster(current);
    const edits = add({ name: alpha.name, element: '火', kind: 'period' });
    const first = fold(data, edits);
    const preview = R.applyEdits(data, edits);
    assert.deepEqual(preview.data.characters, [current]);
    assert.deepEqual(first.data, data);
    assert.deepEqual(preview.conflicts, first.conflicts);
    assert.deepEqual(first.conflicts.map((c) => [c.id, c.field, c.current, c.wanted]), [
        [alpha.id, 'element', '光', '火'], [alpha.id, 'kind', 'limited', 'period']
    ]);
    assert.deepEqual(R.pruneEdits(first.data, edits).adds, edits.adds);
    assert.deepEqual(fold(first.data, edits), first);
    const issues = R.rosterIssues(preview.data, { conflicts: preview.conflicts })[0].issues;
    assert.ok(issues[0].text.includes('待新增的資料'));
    assert.equal(issues[0].addName, alpha.name);
    assert.match(conflictWarning(first.conflicts[0]), /^::warning::c0001「甲」待新增的資料/);
});

test('正式名稱依池名規則比對，缺欄位與缺形態可補，已填的名冊值保留', () => {
    const current = { ...alpha, name: '甲 A', new: true, element: '光', forms: [
        { form: '進化', name: '甲一型', no: 1 },
        { form: '獸神化', name: '甲三型', no: 3 }
    ] };
    const wanted = { name: ' 甲 Ａ ', element: '火', kind: 'period', no: 25, debut: '2026-11',
        aliases: ['甲舊寫法'], poolAliases: { '祭典': ['公告甲'] }, forms: [
            { form: '進化', name: '甲一型', no: 9, tr: '補譯' },
            { form: '神化', name: '甲二型', no: 2 }
        ] };
    const edits = add(wanted);
    const data = roster(current, beta);
    const out = fold(data, edits);
    const expected = { ...current, kind: wanted.kind, no: 25, debut: wanted.debut,
        aliases: wanted.aliases, poolAliases: wanted.poolAliases, forms: [{ ...current.forms[0], tr: '補譯' }, wanted.forms[1], current.forms[1]] };
    assert.deepEqual(out.data.characters, [expected, beta]);
    assert.deepEqual(R.applyEdits(data, edits).data.characters, [expected, beta]);
    assert.deepEqual(out.conflicts.map((c) => c.field), ['element', 'forms[甲一型].no']);
    assert.deepEqual(R.pruneEdits(out.data, edits).adds, [wanted]);
    assert.deepEqual(fold(out.data, edits).data, out.data);
    const landed = roster({ ...expected, element: wanted.element,
        forms: [{ ...expected.forms[0], no: 9 }, ...expected.forms.slice(1)] }, beta);
    assert.deepEqual(R.pruneEdits(landed, edits).adds, []);
});

for (const [label, fields] of [
    ['別名', { aliases: ['甲其他名'] }],
    ['卡池別名', { poolAliases: { '祭典': ['甲其他名'] } }],
    ['形態名稱', { forms: [{ name: '甲其他名', no: 42, form: '進化' }] }]
]) {
    test(`只撞${label}不補欄位，已填內容都可在對應欄位找到才清除`, () => {
        const data = roster({ ...alpha, ...fields, element: '光', debut: '2024', new: true });
        const edits = add({ name: '甲其他名', element: '光', no: 42 });
        const out = fold(data, edits);
        assert.deepEqual(out.data, data);
        assert.deepEqual(out.conflicts.map((c) => [c.id, c.field, c.wanted]), [[alpha.id, 'no', 42]]);
        assert.deepEqual(R.pruneEdits(data, edits).adds, edits.adds);
        const sameContent = add({ name: '甲其他名', element: '光' });
        assert.deepEqual(fold(data, sameContent).conflicts, []);
        assert.deepEqual(R.pruneEdits(data, sameContent).adds, []);
    });
}

test('正式名稱優先，只有多隻角色用到同一卡池別名時留衝突', () => {
    const current = roster({ ...alpha, poolAliases: { '祭典甲': ['丙'] } }, { ...beta, poolAliases: { '祭典乙': ['丙'] } });
    const edits = add({ name: '丙', no: 123 });
    const out = fold(current, edits);
    assert.deepEqual(out.data, current);
    assert.deepEqual(out.conflicts.map((c) => c.id), [alpha.id, beta.id]);
    assert.deepEqual(R.pruneEdits(current, edits).adds, edits.adds);

    const gamma = { id: 'c0003', name: '丙' };
    const withFormal = roster(...current.characters, gamma);
    const filled = fold(withFormal, edits);
    assert.deepEqual(filled.conflicts, []);
    assert.deepEqual(filled.data.characters[2], { ...gamma, no: 123 });
});

test('正常新增先預覽、可暫緩編號、再寫回；多出的欄位與別名順序不妨礙隔天清除', () => {
    const base = roster(alpha);
    const edits = R.applyOp(base, null, { type: 'add', character: {
        name: '乙 Ａ', aliases: ['乙舊名一', '乙舊名二'], poolAliases: { '祭典': ['甲池寫法', '乙池寫法'] },
        forms: [{ name: '進化乙', form: '進化', no: 43 }]
    } });
    assert.equal(R.applyEdits(base, edits).data.characters[1].pending, true);
    const waiting = fold(base, edits, { skipAdds: true });
    assert.equal(waiting.skipped, 1);
    assert.deepEqual(waiting.data, base);
    assert.deepEqual(waiting.conflicts, []);
    assert.deepEqual(R.pruneEdits(waiting.data, edits).adds, edits.adds);
    const out = fold(waiting.data, edits);
    assert.deepEqual(out.conflicts, []);
    assert.equal(out.data.characters[1].id, beta.id);
    const moved = R.moveRosterElements(out.data, { '乙A': '木' });
    assert.deepEqual(moved.table, {});
    const character = moved.data.characters[1];
    const next = roster(alpha, { ...character, name: '乙A', kind: 'limited', debut: '2026', new: true,
        aliases: [...character.aliases].reverse(), poolAliases: { '祭典': [...character.poolAliases['祭典']].reverse() },
        forms: [{ ...character.forms[0], tr: '補譯' }, { name: '獸神乙', form: '獸神化' }] });
    assert.equal(next.characters[1].element, '木');
    assert.deepEqual(fold(next, edits).conflicts, []);
    assert.deepEqual(fold(next, edits).data, next);
    assert.deepEqual(R.pruneEdits(next, edits).adds, []);
});

test('暫緩編號時仍可補正式名稱已存在的角色，撞名的整筆退回且其他筆照常', () => {
    const data = roster(alpha, beta);
    const edits = { adds: [
        { name: '甲', no: 10, aliases: ['乙'] }, { name: '乙', element: '木' }, { name: '丙', no: 30 }
    ] };
    const waiting = fold(data, edits, { skipAdds: true });
    assert.deepEqual(waiting.data.characters, [alpha, { ...beta, element: '木' }]);
    assert.equal(waiting.skipped, 1);
    assert.deepEqual(waiting.conflicts.map((c) => [c.id, c.field]), [[alpha.id, 'character']]);
    const out = fold(data, edits);
    assert.deepEqual(out.data.characters, [alpha, { ...beta, element: '木' }, { id: 'c0003', name: '丙', no: 30 }]);
    assert.deepEqual(out.conflicts, waiting.conflicts);
    assert.deepEqual(R.pruneEdits(out.data, edits).adds, [edits.adds[0]]);
    assert.deepEqual(fold(out.data, edits).data, out.data);
});

test('兩筆同名待新增資料沒有唯一選擇，取消依名稱比對且找不到會報錯', () => {
    const data = roster(alpha);
    const edits = { adds: [{ name: '甲', no: 1 }, { name: ' 甲 ', no: 2 }, { name: '乙 Ａ', element: '光' }, { name: '乙A', element: '火' }] };
    const out = fold(data, edits);
    assert.deepEqual(out.data, data);
    assert.equal(out.conflicts.length, 4);
    assert.deepEqual(R.pruneEdits(data, edits).adds, edits.adds);
    const preview = R.applyEdits(data, edits);
    assert.equal(preview.data.characters.filter((c) => c.pending).length, 1);
    assert.ok(R.rosterIssues(preview.data, { conflicts: preview.conflicts }).some((r) =>
        r.character.pending && r.issues.some((i) => i.addName)));
    const cancelled = R.applyOp(data, edits, { type: 'cancelAdd', name: '乙 Ａ ' });
    assert.deepEqual(cancelled.adds, edits.adds.slice(0, 2));
    assert.throws(() => R.applyOp(data, cancelled, { type: 'cancelAdd', name: '乙A' }), /找不到這筆待新增的資料/);
    assert.deepEqual(R.applyOp(data, cancelled, { type: 'cancelAdd', name: '甲' }).adds, []);
});

test('同名其中一筆已落地時仍保留整組，避免清除後原有歧義的另一筆自行生效', () => {
    const data = roster({ ...alpha, no: 5 });
    const edits = { adds: [{ name: alpha.name, no: 5 }, { name: alpha.name, element: '水' }] };
    const out = fold(data, edits);
    assert.deepEqual(out.data, data);
    assert.equal(out.conflicts.length, 1);
    const rest = R.pruneEdits(data, edits);
    assert.deepEqual(rest.adds, edits.adds);
    assert.deepEqual(fold(data, rest).data, data);
    assert.deepEqual(R.pruneEdits(roster({ ...alpha, no: 5, element: '水' }), rest).adds, []);
});

test('生效或尚未生效的角色合併都不把待新增欄位塞到會消失的角色', () => {
    const data = roster(alpha, beta);
    const merge = R.applyOp(data, null, { type: 'merge', from: alpha.id, into: beta.id });
    const wanted = { name: alpha.name, no: 12 };
    const edits = { ...merge, adds: [wanted] };
    const out = fold(data, edits);
    assert.deepEqual(out.data.characters, [{ ...beta, aliases: [alpha.name] }]);
    assert.deepEqual(out.conflicts.map((c) => [c.id, c.field]), [[beta.id, 'no']]);
    const pruned = R.pruneEdits(out.data, edits);
    assert.deepEqual(pruned.adds, [wanted]);
    assert.deepEqual(fold(out.data, pruned).data, out.data);
    const modified = roster(alpha, { ...beta, aliases: ['乙新別名'] });
    const waiting = fold(modified, edits);
    assert.deepEqual(waiting.data, modified);
    assert.ok(waiting.conflicts.some((c) => c.id === alpha.id && c.addName === wanted.name));
    assert.deepEqual(R.pruneEdits(modified, edits).adds, [wanted]);
});

test('先套已有編號的修改再比待新增；另存無關欄位不會把預覽補值寫入 chars', () => {
    const current = { ...alpha, element: '光', no: 5 };
    const data = roster(current);
    const edits = { chars: { [alpha.id]: { ...current, element: '木', no: 7, base: { ...current, no: 3 } } },
        adds: [{ name: alpha.name, element: '木', no: 9, kind: 'period', aliases: ['補別名'] }] };
    const out = fold(data, edits);
    assert.deepEqual(out.data.characters, [{ ...current, element: '木', kind: 'period', aliases: ['補別名'] }]);
    assert.deepEqual(out.conflicts.map((c) => [c.field, c.current, c.wanted, c.addName]), [
        ['no', 5, 7, undefined], ['no', 5, 9, alpha.name]
    ]);
    const shown = R.applyEdits(data, edits).data.characters[0];
    const next = R.applyOp(data, edits, { type: 'save', id: alpha.id, shown, character: { ...shown, debut: '2026' } });
    assert.deepEqual(next.adds, edits.adds);
    assert.ok(!Object.hasOwn(next.chars[alpha.id], 'kind'));
    assert.ok(!Object.hasOwn(next.chars[alpha.id], 'aliases'));
    assert.deepEqual(fold(data, next).data.characters[0], { ...shown, debut: '2026' });
});

test('存檔只消解實際更動的欄位，包括清空，沒動的欄位保持待新增', () => {
    const current = { ...alpha, element: '光', kind: 'limited', no: 7 };
    const data = roster(current);
    const edits = add({ name: alpha.name, element: '火', kind: 'period', no: 9 });
    const next = R.applyOp(data, edits, { type: 'save', id: alpha.id, shown: current,
        character: { ...current, element: '木', no: '' } });
    assert.deepEqual(next.adds, [{ name: alpha.name, kind: 'period' }]);
    const out = fold(data, next);
    assert.deepEqual(out.data.characters, [{ ...alpha, element: '木', kind: 'limited' }]);
    assert.deepEqual(out.conflicts.map((c) => c.field), ['kind']);
    const shown = out.data.characters[0];
    const last = R.applyOp(out.data, next, { type: 'save', id: alpha.id, shown, character: { ...shown, kind: 'collab' } });
    const done = fold(out.data, last);
    assert.deepEqual(done.conflicts, []);
    assert.deepEqual(R.pruneEdits(done.data, last).adds, []);
    assert.deepEqual(JSON.parse(JSON.stringify(last)), last);
});

test('固定種子抽樣：待新增的欄位逐個落地或留在修改檔，寫回後可重跑', () => {
    let seed = 709;
    const draw = (n) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 2 ** 32 * n);
    };
    const values = { element: ['火', '水'], kind: ['limited', 'period'], no: [3, 4], debut: ['2025', '2026'],
        aliases: [['甲舊名一'], ['甲舊名二']], poolAliases: [{ '祭典': ['甲一'] }, { '祭典': ['甲二'] }] };
    const sample = (name) => {
        const character = { name };
        for (const [key, choices] of Object.entries(values)) {
            const value = choices[draw(choices.length + 1)];
            if (value !== undefined) character[key] = value;
        }
        const form = { name: '甲進化', form: '進化', ...([{}, { no: 11 }, { no: 12 }, { tr: '譯名' }][draw(4)]) };
        if (draw(2)) character.forms = [form];
        return character;
    };
    for (let i = 0; i < 200; i += 1) {
        const data = roster(...(draw(3) ? [{ id: alpha.id, ...sample(alpha.name) }] : []), beta);
        const wanted = sample(alpha.name);
        const edits = add(wanted);
        const out = fold(data, edits);
        const rest = R.pruneEdits(out.data, edits);
        assert.deepEqual(fold(out.data, edits).data, out.data);
        assert.deepEqual(fold(out.data, rest).data, out.data);
        const saved = R.findCharacter(out.data, wanted.name);
        assert.ok(saved && saved.id);
        for (const [field, value] of Object.entries(wanted)) {
            if (field === 'forms') {
                for (const shape of value) {
                    const persisted = saved.forms?.find((f) => f.name === shape.name);
                    for (const [key, entry] of Object.entries(shape)) {
                        if (persisted?.[key] !== entry) assert.deepEqual(rest.adds[0]?.forms, value);
                    }
                }
            } else if (!isDeepStrictEqual(saved[field], value)) {
                assert.deepEqual(rest.adds[0]?.[field], value);
            }
        }
        if (!out.conflicts.length) assert.deepEqual(rest.adds, []);
    }
});
