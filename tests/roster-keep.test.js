// 合併、合成、寫回、復原都不會讓原本查得到的名稱或圖鑑編號無聲消失
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../roster.js');

const noPools = { pools: [] };
const roster = (...characters) => ({ characters });
const visible = (data, edits) => R.applyEdits(data, edits).data;
const find = (data, edits, id) => visible(data, edits).characters.find((c) => c.id === id);
const merge = (data, edits, op) => R.applyOp(data, edits, { type: 'merge', as: 'alias', ...op });
const undo = (data, edits, m = R.recentMerges(data, edits)[0]) => R.applyOp(data, edits, { type: 'unmerge', ...m });
const undoOf = (data, edits, from) => undo(data, edits, R.recentMerges(data, edits).find((m) => m.from === from || m.fromName === from));
const fold = (data, edits) => R.foldEdits(data, noPools, edits);
const owner = (data, name) => R.findCharacter(data, name)?.id;
const numbers = (c) => [c.no, ...(c.forms || []).map((f) => f.no)].filter(Boolean);

const A = { id: 'c0001', name: 'A' };
const B = { id: 'c0002', name: 'B' };
const C = { id: 'c0003', name: 'C' };

test('審查 1：兩台裝置送出同一次合併，第二次擋下，復原後待新增角色完整回來', () => {
    const data = roster(B);
    const before = R.applyOp(data, null, { type: 'add', character: { name: 'A', no: 42, element: '火' } });
    const merged = merge(data, before, { fromName: 'A', into: 'c0002' });
    assert.throws(() => merge(data, merged, { fromName: 'A', into: 'c0002' }), /已經是「B」的名稱/);
    assert.throws(() => merge(data, merged, { fromName: 'A', into: 'c0002', as: 'form', form: '獸神化' }), /已經是「B」的名稱/);
    const back = undo(data, merged);
    assert.deepEqual(back.adds, before.adds);
    assert.deepEqual(visible(data, back), visible(data, before));
});

test('審查 2：別台用舊表單存檔，不會洗掉剛合併進來的名稱；自己刪掉的照刪', () => {
    const data = roster(A, B);
    const merged = merge(data, null, { from: 'c0001', into: 'c0002' });
    const stale = R.applyOp(data, merged, { type: 'save', id: 'c0002', shown: B, character: { ...B, aliases: ['Other'] } });
    assert.deepEqual([...find(data, stale, 'c0002').aliases].sort(), ['A', 'Other']);
    const landed = fold(data, stale);
    assert.equal(owner(landed.data, 'A'), 'c0002');
    assert.equal(owner(landed.data, 'Other'), 'c0002');
    // 舊版網頁已經把名稱洗掉的修改檔，寫回時也補得回來
    const washed = { merged: { c0001: 'c0002' }, chars: { c0002: { ...B, aliases: ['Other'], base: B } } };
    const out = fold(data, washed).data;
    assert.equal(owner(out, 'A'), 'c0002');
    assert.deepEqual(R.pruneEdits(out, washed, noPools).chars, {});
    // 表單上看得到、自己刪掉的別名：照使用者的意思，不會又跑回來
    const now = find(data, merged, 'c0002');
    const removed = R.applyOp(data, merged, { type: 'save', id: 'c0002', shown: now, character: { ...now, aliases: [] } });
    assert.equal(find(data, removed, 'c0002').aliases, undefined);
    assert.equal(owner(fold(data, removed).data, 'A'), undefined);
    assert.equal(find(data, undo(data, removed), 'c0001').name, 'A');
});

test('審查 2：別台同時改名，兩個新名稱都查得到', () => {
    const data = roster(B);
    const first = R.applyOp(data, null, { type: 'save', id: 'c0002', shown: B, character: { ...B, name: 'B2' } });
    const second = R.applyOp(data, first, { type: 'save', id: 'c0002', shown: B, character: { ...B, name: 'B3' } });
    for (const n of ['B', 'B2', 'B3']) assert.equal(owner(visible(data, second), n), 'c0002', n);
});

test('審查 3：未編號角色連續合併，還沒寫回就不會清掉復原紀錄；寫回後一定清掉', () => {
    const data = roster(B, C);
    const before = R.applyOp(data, null, { type: 'add', character: { name: 'A', no: 42 } });
    let edits = merge(data, before, { fromName: 'A', into: 'c0002' });
    edits = merge(data, edits, { from: 'c0002', into: 'c0003' });
    const pruned = R.pruneEdits(data, edits, noPools);
    assert.equal(pruned.undos.length, 2);
    assert.deepEqual(visible(data, undo(data, undo(data, pruned))), visible(data, before));
    // 已寫回，但目標還有別的修改沒寫回：紀錄一樣要清掉
    const single = merge(data, before, { fromName: 'A', into: 'c0002' });
    const landed = fold(data, single).data;
    const now = find(landed, single, 'c0002');
    const more = R.applyOp(landed, single, { type: 'save', id: 'c0002', shown: now, character: { ...now, element: '火' } });
    assert.equal('undos' in R.pruneEdits(landed, more, noPools), false);
});

test('審查 4：只差引號的名稱併成同一個形態，舊寫法仍查得到', () => {
    const data = roster({ id: 'c0001', name: '「王」甲' }, { ...B, forms: [{ name: '王甲', form: '獸神化' }] });
    const edits = merge(data, null, { from: 'c0001', into: 'c0002', as: 'form', form: '獸神化' });
    const out = fold(data, edits).data;
    assert.equal(owner(out, '「王」甲'), 'c0002');
    assert.equal(owner(out, '王甲'), 'c0002');
    assert.equal(out.characters[0].forms.length, 1);
});

test('審查 5：合成重複形態，被拿掉的正式名稱和譯名留成別名', () => {
    const c = { ...B, forms: [{ name: 'Old form', form: '進化', no: 2, tr: '譯一' }, { name: 'New form', form: '進化', no: 2, tr: '譯二' }] };
    const data = roster(c);
    const [dup] = R.duplicateForms(c);
    const saved = R.applyOp(data, null, { type: 'save', id: 'c0002', shown: c, character: R.collapseForms(c, dup) });
    const out = fold(data, saved).data;
    assert.equal(out.characters[0].forms.length, 1);
    for (const n of ['Old form', 'New form', '譯二']) assert.equal(owner(out, n), 'c0002', n);
});

test('審查 5：同名、只差圖鑑編號有沒有填的兩筆，合成後存檔真的剩一筆', () => {
    for (const forms of [
        [{ name: 'X', form: '進化' }, { name: 'X', form: '進化', no: 2 }],
        [{ name: 'X', form: '進化', tr: '譯' }, { name: 'X', form: '進化', no: 2 }],
        [{ name: 'X', form: '進化', no: 2 }, { name: 'X', form: '進化', no: 2 }]
    ]) {
        const c = { ...B, forms };
        const data = roster(c);
        const saved = R.applyOp(data, null, { type: 'save', id: 'c0002', shown: c, character: R.collapseForms(c, R.duplicateForms(c)[0]) });
        const out = fold(data, saved);
        assert.equal(out.data.characters[0].forms.length, 1);
        assert.equal(out.data.characters[0].forms[0].no, 2);
        assert.deepEqual(out.conflicts, []);
    }
});

test('審查 6：合併後爬蟲替來源補了正式名稱與編號，寫回時一起帶到目標，重跑也不變', () => {
    const data = roster({ ...A, forms: [{ form: '獸神化' }] }, B);
    const edits = merge(data, null, { from: 'c0001', into: 'c0002' });
    const newer = roster({ ...A, no: 9, forms: [{ form: '獸神化', name: '奏響禁忌 A', no: 10 }] }, B);
    const out = fold(newer, R.pruneEdits(newer, edits, noPools));
    assert.equal(owner(out.data, '奏響禁忌 A'), 'c0002');
    assert.deepEqual(numbers(out.data.characters[0]).sort((a, b) => a - b), [9, 10]);
    assert.deepEqual(out.conflicts, []);
    const left = R.pruneEdits(out.data, edits, noPools);
    assert.deepEqual([left.chars, left.merged, left.undos], [{}, {}, undefined]);
    // 還沒寫回時復原：名稱回到來源，目標不會留著
    const back = undo(newer, edits);
    assert.deepEqual(visible(newer, back).characters, newer.characters);
    // 期間目標另外存過檔 (補來的名稱已經寫進目標的修改)，復原一樣分得開
    const now = find(newer, edits, 'c0002');
    const saved = R.applyOp(newer, edits, { type: 'save', id: 'c0002', shown: now, character: { ...now, element: '光' } });
    const apart = visible(newer, undo(newer, saved));
    assert.equal(owner(apart, '奏響禁忌 A'), 'c0001');
    assert.deepEqual(find(newer, undo(newer, saved), 'c0002'), { ...B, element: '光' });
});

test('審查 6：補進來的名稱被第三隻角色搶走時，保留原角色並列為衝突', () => {
    const data = roster(A, B, C);
    let edits = merge(data, null, { from: 'c0001', into: 'c0002' });
    edits = R.applyOp(data, edits, { type: 'save', id: 'c0003', character: { ...C, aliases: ['新名'] } });
    const newer = roster({ ...A, aliases: ['新名'] }, B, C);
    const out = fold(newer, edits);
    for (const n of ['A', 'B', 'C', '新名']) assert.ok(owner(out.data, n), n);
    assert.ok(out.conflicts.length);
});

test('審查 7：復原紀錄有大小上限，超過丟最舊的；合併照常，最近的仍可復原', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `c${String(i + 1).padStart(4, '0')}`, name: `角色${i}號`, element: '火',
        forms: Array.from({ length: 4 }, (__, k) => ({ name: `很長很長很長的稱號${k} 角色${i}號`, form: ['進化', '神化', '獸神化', '真獸神化'][k], no: i * 10 + k + 1 })) }));
    const data = { characters: many };
    let edits = null;
    let before = null;
    const size = (e) => Buffer.byteLength(JSON.stringify(e.undos || []));
    for (let i = 1; i <= 60; i += 1) {
        before = edits;
        edits = merge(data, edits, { from: many[i].id, into: 'c0001' });
    }
    assert.ok(size(edits) <= 200 * 1024, `${size(edits)}`);
    assert.equal(Object.keys(edits.merged).length, 60);
    assert.deepEqual(visible(data, undo(data, edits)), visible(data, before));
    // 每筆的大小不隨目標變大
    assert.ok(Buffer.byteLength(JSON.stringify(edits.undos.at(-1))) < 1500);
    // 硬塞到超過上限：丟最舊的，不擋合併
    const heavy = { ...edits, undos: edits.undos.map((u) => ({ ...u, source: { ...many[0], aliases: ['長'.repeat(1500)] } })) };
    const next = merge(data, heavy, { from: many[70].id, into: 'c0001' });
    assert.ok(size(next) <= 200 * 1024);
    assert.ok(next.undos.length < 61 && next.undos.length > 10);
    assert.equal(next.undos.at(-1).from, many[70].id);
    assert.equal(next.merged[many[70].id], 'c0001');
});

test('審查 8：先後併進同一隻，復原第一筆不會拿走第二筆也有的屬性、圖鑑編號', () => {
    const data = roster({ ...A, element: '火', kind: 'collab', no: 7 }, B, { ...C, element: '火', kind: 'collab', no: 7 });
    const both = merge(data, merge(data, null, { from: 'c0001', into: 'c0002' }), { from: 'c0003', into: 'c0002' });
    const one = undoOf(data, both, 'c0001');
    const left = find(data, one, 'c0002');
    assert.equal(left.element, '火');
    assert.equal(left.kind, 'collab');
    assert.deepEqual(numbers(left), [7]);
    assert.deepEqual(visible(data, undoOf(data, one, 'c0003')).characters, data.characters);
});

test('審查 9：來源已有同名、沒填編號的形態，圖鑑編號補進那一筆；編號不同就各留一筆', () => {
    const data = roster({ ...A, no: 42, forms: [{ name: 'A', form: '進化前' }] }, B);
    const out = fold(data, merge(data, null, { from: 'c0001', into: 'c0002', as: 'form' })).data;
    assert.deepEqual(out.characters[0].forms, [{ no: 42, name: 'A', form: '進化前' }]);
    // 兩隻各有自己的圖鑑編號，併成別名時也都留著
    const two = roster({ ...A, no: 42 }, { ...B, no: 43 });
    const alias = merge(two, null, { from: 'c0001', into: 'c0002' });
    assert.deepEqual(numbers(find(two, alias, 'c0002')).sort(), [42, 43]);
    assert.deepEqual(visible(two, undo(two, alias)).characters, two.characters);
});

test('審查 10：舊畫面的復原不會撤銷別台重新做的合併', () => {
    const data = roster(A, B);
    const first = merge(data, null, { from: 'c0001', into: 'c0002' });
    const old = R.recentMerges(data, first)[0];
    const again = merge(data, undo(data, first), { from: 'c0001', into: 'c0002', as: 'form', form: '獸神化' });
    assert.throws(() => undo(data, again, old), /找不到這次合併的紀錄/);
    assert.throws(() => R.applyOp(data, again, { type: 'unmerge', from: 'c0001', into: 'c0002' }), /找不到這次合併的紀錄/);
    assert.deepEqual(visible(data, undo(data, again)).characters, data.characters);
});

// ---------- 管理員自己的決定優先：刪掉、改掉、移到別隻的，不會被自動補回 ----------
const save = (data, edits, id, change, shown = find(data, edits, id)) => R.applyOp(data, edits, { type: 'save', id, shown, character: { ...shown, ...change } });
const settled = (data, edits) => {
    const out = fold(data, edits);
    const left = R.pruneEdits(out.data, edits, noPools);
    assert.deepEqual([out.conflicts, left.chars, left.merged], [[], {}, {}]);
    return out.data;
};

test('重審 1：別名先移到別隻，再把原本那隻合併掉，別名留在新的那隻', () => {
    const data = roster({ ...B, aliases: ['Mv'] }, C, { id: 'c0004', name: 'D' });
    let edits = save(data, null, 'c0002', { aliases: [] });
    edits = save(data, edits, 'c0004', { aliases: ['Mv'], element: '光' });
    edits = merge(data, edits, { from: 'c0002', into: 'c0003' });
    assert.equal(owner(visible(data, edits), 'Mv'), 'c0004');
    const out = settled(data, edits);
    assert.equal(owner(out, 'Mv'), 'c0004');
    assert.equal(out.characters.find((c) => c.id === 'c0004').element, '光');
    // 復原後 B 仍是刪掉別名的樣子
    assert.deepEqual(visible(data, undo(data, edits)).characters, [B, C, { id: 'c0004', name: 'D', element: '光', aliases: ['Mv'] }]);
});

test('重審 1：合併之後才把名稱移到別隻，寫回照移的結果；復原會搶回名稱時擋下', () => {
    const data = roster({ ...B, aliases: ['Mv'] }, C, { id: 'c0004', name: 'D' });
    let edits = merge(data, null, { from: 'c0002', into: 'c0003' });
    edits = save(data, edits, 'c0003', { aliases: ['B'] });
    edits = save(data, edits, 'c0004', { aliases: ['Mv'], element: '光' });
    assert.equal(owner(settled(data, edits), 'Mv'), 'c0004');
    assert.throws(() => undo(data, edits), /名稱又改過/);
});

test('重審 2：合併前自己刪掉的別名、圖鑑編號、形態、譯名，合併後不會復活，也沒有清不掉的衝突', () => {
    const b = { ...B, no: 5, aliases: ['Gone'], forms: [{ form: '進化', name: 'Gone form', no: 6 }, { form: '獸神化', tr: '譯 B' }] };
    const c = { ...C, forms: [{ form: '獸神化', tr: '譯 C' }] };
    const data = roster(b, c);
    let edits = save(data, null, 'c0002', { no: undefined, aliases: [], forms: [{ form: '獸神化' }] });
    edits = save(data, edits, 'c0003', { forms: [{ form: '獸神化' }] });
    const before = edits;
    edits = merge(data, edits, { from: 'c0002', into: 'c0003' });
    const out = settled(data, edits);
    assert.deepEqual(out.characters, [{ ...C, aliases: ['B'], forms: [{ form: '獸神化' }] }]);
    assert.deepEqual(undo(data, edits), before);
    // 又併到第三隻、在那裡再刪一個，復原後回到第二隻時的樣子
    const wide = roster(b, c, { id: 'c0004', name: 'D' });
    const second = merge(wide, edits, { from: 'c0003', into: 'c0004' });
    const third = save(wide, second, 'c0004', { aliases: ['C'] });
    assert.equal(owner(settled(wide, third), 'B'), undefined);
    assert.deepEqual(undoOf(wide, third, 'c0003'), edits);
});

test('重審 3：別名被爬蟲給了別隻，打開來改成別的就能存', () => {
    const data = roster(B, C);
    const edits = save(data, null, 'c0002', { aliases: ['X'], element: '光' });
    const newer = roster(B, { ...C, aliases: ['X'] });
    assert.ok(R.applyEdits(newer, edits).conflicts.length);
    const out = settled(newer, save(newer, edits, 'c0002', { aliases: ['Y'] }));
    assert.equal(owner(out, 'X'), 'c0003');
    assert.deepEqual(out.characters[0], { ...B, element: '光', aliases: ['Y'] });
});

test('重審 4：和名冊衝突的編號、形態名稱改成新值，舊值不會變成多出來的形態或別名', () => {
    const no = save(roster({ ...B, no: 4 }), null, 'c0002', { no: 5 });
    const six = roster({ ...B, no: 6 });
    assert.ok(R.applyEdits(six, no).conflicts.length);
    assert.deepEqual(settled(six, save(six, no, 'c0002', { no: 7 })).characters, [{ ...B, no: 7 }]);

    const form = save(roster({ ...B, forms: [{ form: '獸神化' }] }), null, 'c0002', { forms: [{ form: '獸神化', name: '打錯的' }] });
    const official = roster({ ...B, forms: [{ form: '獸神化', name: '官方名' }] });
    assert.ok(R.applyEdits(official, form).conflicts.length);
    const fixed = save(official, form, 'c0002', { forms: [{ form: '獸神化', name: '官方名2' }] });
    assert.deepEqual(settled(official, fixed).characters, [{ ...B, forms: [{ form: '獸神化', name: '官方名2' }] }]);
});

test('重審 5：原有別名和名稱只差全形羅馬數字，合併再復原不會少', () => {
    const data = roster(A, { ...B, name: '海盜 II', aliases: ['海盜Ⅱ'] });
    const back = undo(data, merge(data, null, { from: 'c0001', into: 'c0002' }));
    assert.deepEqual(visible(data, back).characters, data.characters);
});

test('重審：別隻早就決定刪掉的名稱，不會害這隻不能存', () => {
    const data = roster(B, { ...C, aliases: ['Z'] });
    const edits = save(data, null, 'c0003', { aliases: ['X'] });   // C 拿掉 Z、加上 X
    const newer = roster({ ...B, aliases: ['X'] }, { ...C, aliases: ['Z'] });   // 爬蟲把 X 給了 B，C 的修改暫時沒套用
    const out = settled(newer, save(newer, edits, 'c0002', { aliases: [] }));
    assert.equal(owner(out, 'X'), 'c0003');
    assert.equal(owner(out, 'Z'), undefined);
});

// ---------- 隨機組合 (固定種子，失敗訊息附種子可重跑) ----------
function random(seed) {
    let a = seed;
    const next = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const int = (n) => Math.floor(next() * n);
    return { int, chance: (p) => next() < p, pick: (list) => list[int(list.length)] };
}
const { poolKey } = require('../pools.js');
const STAGES = ['獸神化前', '進化', '神化', '獸神化', '獸神化・改', '真獸神化'];
const known = (characters) => new Set(characters.flatMap((c) => [...R.namesOf(c).map(poolKey), ...numbers(c).map((n) => `#${n}`)]));

function randomRoster({ int, chance, pick }) {
    let no = 0;
    return { lastId: 'c0006', ...roster(...Array.from({ length: 6 }, (_, i) => {
        const name = `${pick(['', '「王」', '王', '傾國姬 '])}角${'甲乙丙丁戊己'[i]}`;
        const forms = Array.from({ length: int(4) }, (__, k) => ({
            ...(chance(0.6) ? { no: chance(0.2) && no ? no : (no += 1) } : {}),
            ...(chance(0.8) ? { name: chance(0.2) && k === 0 ? name : `${pick(['「天」', '天', '大'])}${k}號 ${name}` } : { tr: `譯${k} ${name}` }),
            form: pick(STAGES)
        }));
        // 有時同一個形態記了兩次：引號不同、編號不同，或同編號不同名
        if (forms[0]?.name && chance(0.4)) forms.push({ ...forms[0], name: pick([forms[0].name.replace(/[「」]/g, ''), `另譯 ${name}`]), ...(chance(0.3) ? { no: (no += 1) } : {}) });
        return { id: `c000${i + 1}`, name, ...(chance(0.6) ? { no: (no += 1) } : {}), ...(chance(0.5) ? { element: pick(['火', '水']) } : {}),
            ...(chance(0.3) ? { kind: 'collab' } : {}), ...(chance(0.3) ? { aliases: [`別${i}`] } : {}),
            ...(chance(0.3) ? { new: true } : {}), ...(forms.length ? { forms } : {}) };
    })) };
}
const EXPECTED = /找不到|不能|已經是|已經合併|請先復原|同時是|有多筆|會查不到|沒辦法自動復原|資料有衝突|還沒套用的修改/;
// 做得到就回傳新的修改檔；擋下來的要是看得懂的說明，不能是程式錯誤
function attempt(edits, run) {
    try { return run(); } catch (e) { assert.match(e.message, EXPECTED, e.stack); return edits; }
}
function randomMerge({ pick, chance }, data, edits) {
    const list = visible(data, edits).characters;
    const into = pick(list.filter((c) => c.id));
    const from = pick(list.filter((c) => c !== into));
    if (!from) return edits;
    return attempt(edits, () => merge(data, edits, { from: from.id || undefined, fromName: from.name, into: into.id,
        ...(chance(0.5) ? { as: 'form', form: pick(STAGES) } : {}) }));
}
const randomUndo = ({ pick }, data, edits) => {
    const able = R.recentMerges(data, edits).filter((m) => !m.blocked);
    return able.length ? attempt(edits, () => undo(data, edits, pick(able))) : edits;
};

test('隨機：任意順序合併、復原，全部復原後和原狀完全相同', () => {
    let merges = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
        const rand = random(seed);
        const data = randomRoster(rand);
        let start = null;
        for (let i = 0; i < 2; i += 1) {
            const now = rand.pick(visible(data, start).characters);
            if (rand.chance(0.5)) start = R.applyOp(data, start, { type: 'save', id: now.id, shown: now, character: { ...now, debut: '2020-01' } });
        }
        if (rand.chance(0.5)) start = R.applyOp(data, start, { type: 'add', character: { name: '待新增', no: 900, element: '光' } });
        let edits = start;
        for (let i = 0; i < 8; i += 1) edits = rand.chance(0.7) ? randomMerge(rand, data, edits) : randomUndo(rand, data, edits);
        merges += (edits?.undos || []).length;
        for (let i = 0; i < 20 && edits?.undos; i += 1) edits = randomUndo(rand, data, edits);
        assert.equal(edits?.undos, undefined, `種子 ${seed}：還有不能復原的`);
        assert.deepEqual(visible(data, edits).characters, visible(data, start).characters, `種子 ${seed}`);
        assert.deepEqual(R.readEdits(edits).chars, R.readEdits(start).chars, `種子 ${seed}`);
    }
    assert.ok(merges > 200, `只測到 ${merges} 次合併`);
});

test('隨機：合併、合成、復原、寫回、舊表單存檔、爬蟲補資料交錯，名稱和編號都不消失', () => {
    const count = {};
    for (let seed = 1; seed <= 250; seed += 1) {
        const rand = random(seed);
        let data = randomRoster(rand);
        let edits = rand.chance(0.5) ? R.applyOp(data, null, { type: 'add', character: { name: '待新增', no: 900, element: '光' } }) : null;
        const expected = known(visible(data, edits).characters);
        let stale = visible(data, edits).characters;
        const log = [];
        for (let i = 0; i < 14; i += 1) {
            const before = edits;
            // 有衝突、還沒套用的欄位這次又改了：以這次為準，之前沒套用的值不留
            const decide = (old, fields) => {
                const had = known(visible(data, old).characters);
                Object.values(R.readEdits(old).chars).forEach((x) => known([{ name: '', ...Object.fromEntries(['name', 'aliases', 'forms']
                    .filter((k) => fields.includes(k) || (k === 'aliases' && fields.includes('name'))).map((k) => [k, x[k]])) }])
                    .forEach((key) => { if (!had.has(key)) expected.delete(key); }));
            };
            const step = rand.pick(['merge', 'merge', 'merge', 'undo', 'save', 'save', 'stale', 'collapse', 'collapse', 'collapse', 'fold', 'scrape']);
            if (step === 'merge') edits = randomMerge(rand, data, edits);
            else if (step === 'undo') edits = randomUndo(rand, data, edits);
            else if (step === 'stale') stale = visible(data, edits).characters;
            else if (step === 'save') {
                const c = rand.pick(stale.filter((x) => x.id));   // 可能是很久以前開的表單
                const change = rand.pick([{ aliases: [...(c.aliases || []), `新別名${seed}之${i}`] }, { element: '闇' }, { name: `改名${i} ${c.name}` },
                    { forms: [...(c.forms || []), { name: `新形態${i} ${c.name}`, form: rand.pick(STAGES), no: 1000 + i }] }]);
                edits = attempt(edits, () => R.applyOp(data, edits, { type: 'save', id: c.id, shown: c, character: { ...c, ...change } }));
                if (edits !== before) decide(before, Object.keys(change));
            } else if (step === 'collapse') {
                const c = visible(data, edits).characters.find((x) => x.id && R.duplicateForms(x).length);
                if (c) {
                    const [dup] = R.duplicateForms(c);
                    const no = dup.numbers && rand.pick(dup.numbers);
                    const after = R.collapseForms(c, dup, no);
                    edits = attempt(edits, () => R.applyOp(data, edits, { type: 'save', id: c.id, shown: c, character: after }));
                    if (edits !== before) decide(before, ['forms', ...(after.aliases !== c.aliases ? ['aliases'] : [])]);
                    // 圖鑑編號不同時由管理員選，沒選的那個是他自己不要的
                    if (no && edits !== before) dup.numbers.filter((n) => n !== no).forEach((n) => expected.delete(`#${n}`));
                }
            } else if (step === 'fold') {
                data = fold(data, R.pruneEdits(data, edits, noPools)).data;
                if (rand.chance(0.7)) edits = R.pruneEdits(data, edits, noPools);
            } else if (step === 'scrape') {
                const id = rand.pick(data.characters).id;
                data = { ...data, characters: data.characters.map((c) => (c.id === id
                    ? { ...c, forms: [...(c.forms || []), { name: `解禁${i} ${c.name}`, form: rand.pick(STAGES), no: 2000 + i }] } : c)) };
            }
            if (edits !== before) count[step] = (count[step] || 0) + 1;
            log.push(step);
            const now = R.applyEdits(data, edits);
            const have = known(now.data.characters);
            // 有衝突時：還沒套用的值留在修改檔裡，畫面也列為衝突，不算消失
            const kept = now.conflicts.length ? known(Object.values(R.readEdits(edits).chars)) : new Set();
            for (const key of expected) assert.ok(have.has(key) || kept.has(key), `種子 ${seed}：第 ${i + 1} 步 ${step} 後查不到 ${key}（${log.join('、')}）`);
            have.forEach((key) => expected.add(key));
        }
    }
    for (const step of ['merge', 'undo', 'save', 'collapse', 'fold']) assert.ok(count[step] > 30, `${step} 只測到 ${count[step]} 次`);
});

test('隨機：刪掉、移到別隻、衝突後再改，都照管理員最後的決定；沒動過的都還在，沒有清不掉的衝突', () => {
    const count = {};
    for (let seed = 1; seed <= 300; seed += 1) {
        const rand = random(seed);
        const { pick, chance } = rand;
        let data = randomRoster(rand);
        let edits = null;
        let landed = {};
        const root = (id, now = edits) => { const all = { ...landed, ...R.readEdits(now).merged }; let to = id; while (all[to]) to = all[to]; return to; };
        const keysOf = (c) => known([c]);
        const expected = known(data.characters);
        const gone = new Set();      // 管理員拿掉、沒有人有的
        const home = new Map();      // 移到別隻的：名稱 → 角色
        const log = [];
        for (let i = 0; i < 12; i += 1) {
            const before = edits;
            const at = () => `種子 ${seed} 第 ${i + 1} 步（${log.join('、')}）`;
            const step = pick(['drop', 'drop', 'move', 'move', 'number', 'title', 'steal', 'merge', 'merge', 'merge', 'undo', 'fold']);
            log.push(step);
            const free = visible(data, edits).characters.filter((c) => c.id);
            const c = pick(free);
            // 存檔一定要成功，拿掉的要馬上不見
            const change = (id, diff) => {
                const shown = find(data, edits, id);
                const next = { ...shown, ...diff };
                edits = R.applyOp(data, edits, { type: 'save', id, shown, character: next });
                const mine = keysOf(find(data, edits, id));
                const all = known(visible(data, edits).characters);
                keysOf(next).forEach((key) => { assert.ok(mine.has(key), `${at()} 沒存到 ${key}`); expected.add(key); gone.delete(key); });
                keysOf(shown).forEach((key) => {
                    if (keysOf(next).has(key)) return;
                    assert.ok(!mine.has(key), `${at()} ${key} 又跑回來`);
                    expected.delete(key);
                    home.delete(key);
                    if (!all.has(key)) gone.add(key);
                });
            };
            const scrape = (id, diff) => { data = { ...data, characters: data.characters.map((x) => (x.id === id ? { ...x, ...diff(x) } : x)) }; };
            if (step === 'merge') edits = randomMerge(rand, data, edits);
            else if (step === 'undo') {
                edits = randomUndo(rand, data, edits);
                // 合併後才拿掉的，復原後回到原本那隻
                const all = known(visible(data, edits).characters);
                [...gone].filter((key) => all.has(key)).forEach((key) => { gone.delete(key); expected.add(key); });
                // 移給合併對象的，復原後也回到原本那隻
                home.forEach((id, key) => {
                    const now = owner(visible(data, edits), key);
                    if (root(now, before) === root(id, before)) home.set(key, now);
                });
            } else if (step === 'drop') {
                const ways = [...(c.aliases || []).map((n) => ({ aliases: c.aliases.filter((x) => x !== n) })),
                    ...(c.forms || []).flatMap((f, k) => [{ forms: c.forms.filter((_, j) => j !== k) },
                        ...(f.no && f.name ? [{ forms: c.forms.map(({ no, ...x }, j) => (j === k ? x : { ...x, ...(no ? { no } : {}) })) }] : [])]),
                    ...(c.no ? [{ no: undefined }] : [])];
                if (ways.length) change(c.id, pick(ways));
            } else if (step === 'move') {
                const d = pick(free.filter((x) => x !== c));
                if (!d || !c.aliases) continue;
                const n = pick(c.aliases);
                change(c.id, { aliases: c.aliases.filter((x) => x !== n) });
                if (R.findCharacter(visible(data, edits), n)) continue;   // 同時也是形態名稱
                change(d.id, { aliases: [...(find(data, edits, d.id).aliases || []), n] });
                home.set(poolKey(n), d.id);
            } else if (step === 'number' && data.characters.some((x) => x.id === c.id)) {
                change(c.id, { no: 3000 + i });
                scrape(c.id, () => ({ no: 4000 + i }));
                change(c.id, { no: 5000 + i });
                for (const n of [3000 + i, 4000 + i]) { gone.add(`#${n}`); expected.delete(`#${n}`); }
            } else if (step === 'title') {
                const raw = data.characters.find((x) => x.id === c.id);
                const k = (raw?.forms || []).findIndex((f) => f.name && f.no && f.form && poolKey(f.name) !== poolKey(raw.name)
                    && raw.forms.filter((x) => x.form === f.form).length === 1);
                const mine = (c.forms || []).findIndex((f) => k >= 0 && f.name === raw.forms[k].name && f.no === raw.forms[k].no);
                if (mine < 0 || c.forms.filter((f) => f.form === c.forms[mine].form).length > 1) continue;
                const rename = (name) => (f) => ({ ...f, name });
                const edit = (name) => { const now = find(data, edits, c.id).forms; const j = now.findIndex((f) => f.no === c.forms[mine].no && f.form === c.forms[mine].form); change(c.id, { forms: now.map((f, x) => (x === j ? rename(name)(f) : f)) }); };
                const [one, two, three] = ['打錯', '官方', '改正'].map((n) => `${n}${i} ${c.name}`);
                edit(one);
                scrape(c.id, (x) => ({ forms: x.forms.map((f, j) => (j === k ? rename(two)(f) : f)) }));
                edit(three);
                for (const n of [one, two]) { gone.add(poolKey(n)); expected.delete(poolKey(n)); }
            } else if (step === 'steal') {
                const d = pick(data.characters.filter((x) => root(x.id) === x.id && x.id !== c.id && !edits?.chars[x.id]));   // 自己沒有別的修改，免得真的衝突
                if (!d) continue;
                const [x, y] = [`搶${i} ${c.name}`, `換${i} ${c.name}`];
                const own = c.aliases || [];
                change(c.id, { aliases: [...own, x] });
                scrape(d.id, (r) => ({ aliases: [...(r.aliases || []), x] }));
                // c 的修改整筆沒套用，畫面上看到的是名冊的樣子；管理員照自己要的別名重填
                edits = R.applyOp(data, edits, { type: 'save', id: c.id, shown: find(data, edits, c.id), character: { ...find(data, edits, c.id), aliases: [...own, y] } });
                assert.ok(keysOf(find(data, edits, c.id)).has(poolKey(y)), at());
                expected.add(poolKey(x)).add(poolKey(y));
                home.set(poolKey(x), d.id).set(poolKey(y), c.id);
            } else if (step === 'fold') {
                const out = fold(data, edits);
                const ids = new Set(out.data.characters.map((x) => x.id));
                landed = { ...landed, ...Object.fromEntries(Object.entries(R.readEdits(edits).merged).filter(([from]) => !ids.has(from))) };
                data = out.data;
                edits = R.pruneEdits(data, edits, noPools);
                assert.deepEqual([edits.chars, edits.merged], [{}, {}], `${at()} 寫回後還有清不掉的修改`);
            }
            if (edits !== before) count[step] = (count[step] || 0) + 1;
            const now = R.applyEdits(data, edits);
            const have = known(now.data.characters);
            assert.deepEqual(now.conflicts, [], `${at()} 還有衝突`);
            expected.forEach((key) => assert.ok(have.has(key), `${at()} 查不到 ${key}`));
            gone.forEach((key) => assert.ok(!have.has(key), `${at()} ${key} 又跑回來`));
            home.forEach((id, key) => assert.equal(owner(now.data, key), root(id), `${at()} ${key} 不在該在的角色`));
            have.forEach((key) => expected.add(key));
        }
    }
    for (const step of ['drop', 'move', 'number', 'title', 'steal', 'merge', 'undo', 'fold']) assert.ok(count[step] > 30, `${step} 只測到 ${count[step]} 次`);
});
