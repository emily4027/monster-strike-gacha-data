const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const R = require('../roster.js');
const S = require('../scraper/snapshot.js');
const { conflictWarning } = require('../scraper/fold-roster.js');

const roster = (...characters) => ({ characters });
const pools = { pools: [] };
const alpha = { id: 'c0001', name: '甲' };
const beta = { id: 'c0002', name: '乙' };
const gamma = { id: 'c0003', name: '丙' };
const editsOf = (...characters) => ({ chars: Object.fromEntries(characters.map((c) => [c.id, c])) });
const save = (data, edits, character, shown) => R.applyOp(data, edits, { type: 'save', id: character.id, character, shown });
const fold = (data, edits) => R.foldEdits(data, pools, edits);

// 04ec084 的角色都還沒有形態與圖鑑編號。以下是 68519e3 寫回前的形態，以及管理員儲存的資料。
const trueForms = [
    ['c0001', '糸師 凜', '水', 9548, 9549, '“藍色監獄”11傑 糸師 凜', '“藍色監獄”11傑 系師凜'],
    ['c0002', '潔 世一', '木', 9550, 9551, '“藍色監獄”11傑 潔 世一'],
    ['c0003', '凪 誠士郎', '闇', 9554, 9555, '“藍色監獄”11傑 凪 誠士郎'],
    ['c0019', '高坂穗乃果＆南琴梨＆園田海未', '火', 9419, 9420,
        '音乃木坂二年級 高坂穗乃果＆南琴梨＆園田海未', null, '滿懷感謝 高坂穗乃果＆南琴梨＆園田海未'],
    ['c0020', '小泉花陽＆西木野真姬＆星空凜', '水', 9422, 9423,
        '音乃木坂一年級 小泉花陽＆西木野真姬＆星空凜', null, '滿懷心意 小泉花陽＆西木野真姬＆星空凜'],
    ['c0021', '矢澤日香＆絢瀨繪里＆東條希', '闇', 9429, 9430,
        '音乃木坂三年級 矢澤日香＆絢瀨繪里＆東條希', '音乃木坂三年級 矢澤日香&絢瀨繪里&東條希',
        '滿懷願望 矢澤日香＆絢瀨繪里＆東條希'],
    ['c0919', '畫眉丸', '火']
];
for (const withBase of [true, false]) {
    test(`七隻真實角色寫回：${withBase ? '有底稿' : '舊快取沒有底稿'}，保留新形態並補圖鑑編號`, () => {
        const current = [];
        const changes = [];
        for (const [id, name, element, no, formNo, official, entered, variant] of trueForms) {
            const base = { id, name, element };
            const forms = id === 'c0003' ? [] : [{ form: '獸神化前' }];
            forms.push(official ? { name: official, form: '獸神化' } : { form: '獸神化', tr: '石隱眾最強的忍者 空洞的畫眉丸' });
            if (variant) forms.push({ name: variant, form: '獸神化' });
            current.push({ ...base, forms });
            changes.push({ ...base, ...(no ? { no, forms: [{ no: formNo, name: entered || official,
                ...(id === 'c0003' ? {} : { form: '獸神化' }) }] } : {}), ...(withBase ? { base } : {}) });
        }
        const edits = editsOf(...changes);
        const out = fold(roster(...current), edits);
        for (let i = 0; i < current.length; i += 1) {
            const expected = structuredClone(current[i]);
            if (changes[i].no) {
                expected.no = changes[i].no;
                expected.forms.find((f) => f.name).no = changes[i].forms[0].no;
            }
            assert.deepEqual(out.data.characters[i], expected);
        }
        assert.deepEqual(fold(out.data, edits).data, out.data);
        assert.ok(out.conflicts.some((c) => c.id === 'c0001' && c.field.endsWith('.name')));
        if (!withBase) assert.ok(out.conflicts.some((c) => c.id === 'c0919' && c.wanted === undefined));
    });
}

test('刪除欄位與形態、保留舊名，同時留下名冊單方面新增的資料', () => {
    const base = { ...alpha, new: true, element: '火', forms: [{ name: '甲進化', form: '進化' }, { name: '甲神化', form: '神化' }] };
    const current = { ...base, debut: '2026', forms: [...base.forms, { form: '獸神化前' }] };
    const changes = save(roster(base), null, { ...alpha, name: '新甲', forms: [base.forms[1]] });
    const result = fold(roster(current), changes);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(result.data.characters[0], { ...alpha, name: '新甲', debut: '2026', aliases: ['甲'],
        forms: [{ form: '獸神化前' }, base.forms[1]] });
    assert.deepEqual(R.pruneEdits(result.data, changes).chars, {});
});

test('兩邊新增不同形態都留下，同階段有分支時依名稱合併，名稱優先於階段', () => {
    const base = { ...alpha, forms: [{ form: '進化', name: '甲形態', no: 6 }] };
    const variant = { form: '獸神化', name: '名冊分支' };
    const addition = { form: '獸神化', name: '管理員分支' };
    const current = { ...base, forms: [{ ...base.forms[0], form: '神化' }, variant, { form: '獸神化', name: '另一分支' }] };
    const changes = editsOf({ ...base, base, forms: [{ ...base.forms[0], tr: '譯名' }, addition] });
    const out = fold(roster(current), changes);
    assert.deepEqual(out.conflicts, []);
    assert.deepEqual(out.data.characters[0].forms, [{ ...current.forms[0], tr: '譯名' }, ...current.forms.slice(1), addition]);
    assert.deepEqual(fold(out.data, changes).data, out.data);
});

test('名稱和階段同時改動造成配對歧義時，保留形態與底稿，其他欄位仍能寫回', () => {
    const base = { ...alpha, forms: [{ name: '甲進化', form: '進化', no: 1 }, { name: '甲獸神化', form: '獸神化', no: 2 }] };
    const current = { ...alpha, forms: [{ name: '甲新獸神化', form: '獸神化', no: 5 }, { name: '甲神化', form: '神化' }] };
    const changes = editsOf({ ...alpha, base, forms: [{ ...base.forms[0], tr: '甲譯' }, { ...base.forms[1], form: '進化' }] });
    const data = roster(current);
    const first = fold(data, changes);
    assert.deepEqual(first.data.characters, [current]);
    assert.ok(first.conflicts.some((c) => c.field === 'forms' && c.reason.includes('歧義')));
    const next = save(data, changes, { ...current, no: 7 });
    assert.deepEqual(next.chars.c0001.forms, changes.chars.c0001.forms);
    assert.deepEqual(next.chars.c0001.base.forms, base.forms);
    const out = fold(data, next);
    assert.deepEqual(out.data.characters, [{ ...current, no: 7 }]);
    assert.deepEqual(fold(out.data, next).data, out.data);
});

test('刪除形態或欄位與另一邊修改衝突時保留名冊值並警告，其他變更可寫回', () => {
    const base = { ...alpha, element: '火', forms: [{ form: '進化', no: 1 }] };
    const current = { ...alpha, element: '木', forms: [{ form: '進化', no: 2 }] };
    const changes = editsOf({ ...alpha, debut: '2026', base });
    const out = fold(roster(current), changes);
    assert.deepEqual(out.data.characters[0], { ...current, debut: '2026' });
    assert.deepEqual(out.conflicts.map(({ field, wanted }) => [field, wanted]), [['element', undefined], ['forms[進化]', undefined]]);
    assert.match(conflictWarning(out.conflicts[0]), /^::warning::c0001「甲」element.*名冊值 "木"，使用者值 （未填）$/);
    // 衝突的值和底稿原樣留下；已寫回的 debut 底稿改成名冊現值
    assert.deepEqual(R.pruneEdits(out.data, changes).chars, { c0001: { ...changes.chars.c0001, base: { ...base, debut: '2026' } } });
    assert.deepEqual(fold(out.data, changes).data, out.data);
});

test('表單沒動到的衝突欄位保留原值和原底稿，改了才更新，包括同一形態不同欄位', () => {
    const base = { ...alpha, element: '火', kind: 'limited', forms: [{ form: '進化', name: '甲形態', no: 1, tr: '舊譯' }] };
    const current = { ...base, element: '木', kind: 'collab', forms: [{ ...base.forms[0], no: 3, tr: '新譯' }] };
    const data = roster(current);
    const changes = editsOf({ ...base, element: '水', forms: [{ ...base.forms[0], no: 2 }], base });
    const shown = R.applyEdits(data, changes).data.characters[0];
    const next = save(data, changes, { ...shown, debut: '2026', forms: [{ ...shown.forms[0], tr: '改譯' }] }, shown);
    assert.deepEqual(next.chars.c0001, { ...current, debut: '2026', element: '水',
        forms: [{ ...current.forms[0], no: 2, tr: '改譯' }], base: { ...current, element: '火', forms: [{ ...current.forms[0], no: 1 }] } });
    const partial = fold(data, next);
    assert.deepEqual(partial.data.characters[0], { ...current, debut: '2026', forms: [{ ...current.forms[0], tr: '改譯' }] });
    assert.deepEqual(partial.conflicts.map((c) => c.field), ['element', 'forms[甲形態].no']);
    const visible = partial.data.characters[0];
    const resolved = save(partial.data, next, { ...visible, element: '光', forms: [{ ...visible.forms[0], no: 4 }] }, visible);
    assert.deepEqual(resolved.chars.c0001.base, visible);
    const out = fold(partial.data, resolved);
    assert.deepEqual(out.conflicts, []);
    assert.equal(out.data.characters[0].forms[0].no, 4);
    assert.deepEqual(R.pruneEdits(out.data, resolved).chars, {});
});

test('較晚的交易儲存保留表單開啟後別人改好的欄位', () => {
    const data = roster(alpha);
    const first = save(data, null, { ...alpha, element: '火', forms: [{ form: '神化', no: 4 }] });
    const second = save(data, first, { ...alpha, debut: '2026' }, alpha);
    assert.deepEqual(fold(data, second).data.characters[0], { ...alpha, element: '火', debut: '2026', forms: [{ form: '神化', no: 4 }] });
});

test('表單開啟後快取重讀，儲存仍用原底稿，畫面和後續讀取用新版名冊', async () => {
    const old = roster({ ...alpha, element: '火' }, beta);
    const newer = roster({ ...alpha, element: '木' }, beta);
    let fetches = 0;
    let stored;
    const snapshot = () => ({ exists: () => !!stored, data: () => stored });
    const context = {
        Roster: R,
        db: {},
        firebaseAuth: {},
        console: { warn() {} },
        fetch: async () => ({ ok: true, json: () => ++fetches === 1 ? old : newer }),
        firebaseFns: {
            doc: () => ({}),
            getDoc: snapshot,
            runTransaction: (_, fn) => fn({ get: snapshot, set: (_, value) => { stored = value; } }),
            serverTimestamp: () => '時間'
        }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../js/common.js'), 'utf8'), context);
    const { loadRoster, saveRosterOp } = context.Shared;
    const opened = await loadRoster();
    await loadRoster(true);
    const shown = opened.data.characters[0];
    const result = await saveRosterOp({ type: 'save', id: alpha.id, shown, character: { ...shown, element: '光', no: 1 } }, opened.base);
    assert.equal(fetches, 2);
    assert.deepEqual(stored.chars.c0001.base, old.characters[0]);
    assert.equal(stored.chars.c0001.element, '光');
    assert.equal(result.base, newer);
    assert.deepEqual(result.data.characters[0], { ...newer.characters[0], no: 1 });
    assert.equal(await loadRoster(), result);
});

test('再儲存保留彼此衝突的整筆形態刪除和編輯，直到管理員改動該形態', () => {
    const first = { form: '進化', name: '甲進化', no: 1 };
    const second = { form: '神化', name: '甲神化', no: 2 };
    const base = { ...alpha, forms: [first, second] };
    const current = { ...alpha, forms: [{ ...first, no: 4 }] };
    const data = roster(current);
    const changes = editsOf({ ...alpha, base, forms: [{ ...second, no: 3 }] });
    const next = save(data, changes, { ...current, element: '光' });
    assert.deepEqual(next.chars.c0001.base.forms, base.forms);
    assert.deepEqual(next.chars.c0001.forms, [{ ...second, no: 3 }]);
    const result = fold(data, next);
    assert.deepEqual(result.data.characters, [{ ...current, element: '光' }]);
    assert.equal(result.conflicts.length, 2);
    const chosen = save(result.data, next, { ...result.data.characters[0], forms: [{ ...first, no: 5 }] });
    const out = fold(result.data, chosen);
    assert.deepEqual(out.data.characters[0].forms, [{ ...first, no: 5 }]);
    assert.deepEqual(out.conflicts.map((c) => c.field), ['forms[甲神化]']);
});

test('舊快取洗掉底稿後仍保留名冊資料；重新儲存其他欄位時不會把缺值變成刪除', () => {
    const base = { ...alpha, aliases: ['甲舊名'], forms: [{ form: '進化', name: '甲形態' }] };
    const current = { ...base, no: 9 };
    const { base: lost, ...legacy } = save(roster(base), null, { ...alpha, element: '光' }).chars.c0001;
    const data = roster(current);
    const first = fold(data, editsOf(legacy));
    assert.deepEqual(first.data.characters[0], { ...current, element: '光' });
    assert.deepEqual(first.conflicts.map((c) => c.field), ['aliases', 'forms[甲形態]', 'no']);
    const next = save(data, editsOf(legacy), { ...first.data.characters[0], debut: '2026' });
    assert.deepEqual(fold(data, next).data.characters[0], { ...current, element: '光', debut: '2026' });
    assert.ok(R.pruneEdits(first.data, editsOf(legacy)).chars.c0001);
    assert.deepEqual(R.pruneEdits(roster({ ...alpha, element: '火' }), editsOf(alpha)).chars, {});
});

test('撞名只退回引入撞名的角色，重新檢查還原的名稱；名冊原有問題仍丟錯', () => {
    const base = roster(alpha, beta, gamma, { id: 'c0004', name: '丁' });
    const edits = editsOf({ ...alpha, base: alpha, name: '乙' }, { ...beta, base: beta, name: '丙' },
        { ...base.characters[3], base: base.characters[3], no: 4 });
    const out = fold(base, edits);
    assert.deepEqual(out.data.characters, [...base.characters.slice(0, 3), { ...base.characters[3], no: 4 }]);
    assert.deepEqual(out.conflicts.map((c) => c.id), ['c0002', 'c0001']);
    assert.deepEqual(Object.keys(R.pruneEdits(out.data, edits).chars), ['c0001', 'c0002']);
    assert.throws(() => save(base, edits, { ...alpha, aliases: ['丁'] }), /同時是/);
    assert.throws(() => fold(roster(alpha, { ...beta, name: '甲' }), edits), /同時是/);
});

test('重新試套因另一筆修改而暫時撞名的角色', () => {
    const first = { id: 'c0000', name: '最早' };
    const data = roster(first, alpha, beta);
    const edits = editsOf({ ...first, base: first, aliases: ['Y'] }, { ...alpha, base: alpha, aliases: ['X', 'Y'] },
        { ...beta, base: beta, aliases: ['X'] });
    const out = fold(data, edits);
    assert.deepEqual(out.data.characters, [{ ...first, aliases: ['Y'] }, alpha, { ...beta, aliases: ['X'] }]);
    assert.deepEqual(out.conflicts.map((c) => c.id), [alpha.id]);
    assert.deepEqual(fold(out.data, edits).data, out.data);
});

test('合併鏈有衝突時保留原角色與卡池編號，解除後才沿合併鏈換編號', () => {
    const base = roster(alpha, beta, gamma);
    let edits = R.applyOp(base, null, { type: 'merge', from: alpha.id, into: beta.id });
    edits = R.applyOp(base, edits, { type: 'merge', from: beta.id, into: gamma.id });
    const pool = { pools: [{ pool: '祭典', chars: [alpha.id, beta.id] }] };
    const newer = roster(alpha, beta, { ...gamma, aliases: ['丙新別名'] });
    const out = R.foldEdits(newer, pool, edits);
    assert.deepEqual(out.data.characters, newer.characters);
    assert.deepEqual(R.applyEdits(newer, edits).data.characters, newer.characters);
    assert.deepEqual(out.pools.pools[0].chars, [alpha.id, beta.id]);
    assert.deepEqual(R.pruneEdits(newer, edits).merged, edits.merged);
    assert.deepEqual(out.conflicts.map((c) => c.field), ['aliases', 'merged', 'merged']);
    const clear = R.foldEdits(base, pool, edits);
    assert.deepEqual(clear.pools.pools[0].chars, [gamma.id]);
    assert.deepEqual(clear.data.characters.map((c) => R.namesOf(c)), [['丙', '乙', '甲']]);
});

test('目標角色因撞名退回時不套用角色合併，其他修改照常寫回', () => {
    const base = roster(alpha, beta, gamma);
    const edits = { ...editsOf({ ...beta, base: beta, aliases: ['甲', '丙'] }, { ...gamma, base: gamma, no: 7 }),
        merged: { c0001: 'c0002' } };
    const out = fold(base, edits);
    assert.deepEqual(out.data.characters, [alpha, beta, { ...gamma, no: 7 }]);
    assert.deepEqual(out.conflicts.map((c) => c.field), ['character', 'merged']);
    assert.deepEqual(R.pruneEdits(out.data, edits).merged, edits.merged);
});

test('底稿可經備份與還原往返，寫入資料沒有 undefined，套用和輸出都沒有底稿', () => {
    const raw = { ...alpha, poolAliases: { '卡池': ['另一個寫法'] }, forms: [{ form: '進化', no: undefined }] };
    const edits = save(roster(raw), null, raw);
    assert.deepEqual(edits, JSON.parse(JSON.stringify(edits)));
    const backup = S.encode(edits);
    assert.deepEqual(S.decode(backup), edits);
    assert.deepEqual(R.readEdits(S.decode(backup)).chars, edits.chars);
    const data = fold(roster(raw), edits).data;
    assert.ok(!Object.hasOwn(data.characters[0], 'base'));
    assert.equal(R.formatRoster(data), R.formatRoster(roster({ ...data.characters[0], base: edits.chars.c0001.base })));
});

test('固定種子抽樣：重跑結果相同，只接受使用者異動或保留衝突，沒有衝突就清除', () => {
    let seed = 63827;
    const draw = (n) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 2 ** 32 * n);
    };
    for (let i = 0; i < 200; i += 1) {
        const base = { ...alpha, element: '火', no: 1, forms: [{ form: '進化', no: 10, name: '甲進化' }] };
        const vary = () => {
            const c = structuredClone(base);
            for (const [k, values] of Object.entries({ element: ['火', '水', '光', undefined], no: [1, 2, 3, undefined] })) {
                const value = values[draw(values.length)];
                if (value === undefined) delete c[k];
                else c[k] = value;
            }
            if (draw(2)) c.forms[0].no += draw(3);
            if (draw(2)) c.forms[0].tr = ['甲譯', '乙譯'][draw(2)];
            return c;
        };
        const wanted = vary();
        const current = vary();
        const edits = editsOf({ ...wanted, base });
        const out = fold(roster(current), edits);
        const pruned = R.pruneEdits(out.data, edits);
        assert.deepEqual(fold(out.data, edits).data, out.data);
        assert.deepEqual(fold(out.data, pruned).data, out.data);
        if (!out.conflicts.length) assert.deepEqual(pruned.chars, {});
        const merged = out.data.characters[0];
        for (const [b, w, c, m] of [[base, wanted, current, merged], [base.forms[0], wanted.forms[0], current.forms[0], merged.forms[0]]]) {
            for (const field of Object.keys({ ...b, ...w, ...c }).filter((k) => k !== 'forms')) {
                if (w[field] === b[field]) assert.equal(m[field], c[field]);
                else if (c[field] === b[field] || w[field] === c[field]) assert.equal(m[field], w[field]);
                else {
                    assert.equal(m[field], c[field]);
                    // 使用者的值一字不差留著；衝突欄位的底稿不動
                    const { base: kept, ...values } = pruned.chars.c0001;
                    assert.deepEqual({ ...values }, wanted);
                    const before = b === base ? base : base.forms;
                    const after = b === base ? kept : kept.forms;
                    assert.deepEqual(b === base ? after[field] : after, b === base ? before[field] : before);
                }
            }
        }
    }
});

test('部分衝突留在修改檔：已寫回的欄位之後被名冊改回，不會再蓋一次', () => {
    const edits = { chars: { c0001: { id: 'c0001', name: '甲', element: '光', debut: '2021',
        base: { id: 'c0001', name: '甲', element: '火', debut: '2020' } } } };
    const first = R.foldEdits({ characters: [{ id: 'c0001', name: '甲', element: '火' }] }, { pools: [] }, edits);
    assert.equal(first.data.characters[0].element, '光');
    const left = R.pruneEdits(first.data, edits);
    assert.equal(left.chars.c0001.debut, '2021');
    assert.equal(left.chars.c0001.base.debut, '2020');
    const back = { characters: [{ id: 'c0001', name: '甲', element: '火' }] };
    assert.equal(R.foldEdits(back, { pools: [] }, left).data.characters[0].element, '火');
});

test('改名時別名衝突：舊名稱補進名冊別名，名冊新增的別名也在，重跑不變', () => {
    const base = { characters: [{ id: 'c0001', name: '乙' }] };
    const edits = R.applyOp(base, null, { type: 'save', id: 'c0001', character: { name: '乙新' } });
    const now = { characters: [{ id: 'c0001', name: '乙', aliases: ['丙'] }] };
    const out = R.foldEdits(now, { pools: [] }, edits);
    assert.deepEqual(out.data.characters[0], { id: 'c0001', name: '乙新', aliases: ['丙', '乙'] });
    assert.equal(R.findCharacter(out.data, '乙').id, 'c0001');
    const left = R.pruneEdits(out.data, edits);
    assert.deepEqual(left.chars.c0001.aliases, ['乙']);
    assert.deepEqual(R.foldEdits(out.data, { pools: [] }, left).data, out.data);
});

test('衝突在編輯模式的狀況清單排最前面，說明欄位和兩邊的值', () => {
    const now = { characters: [{ id: 'c0001', name: '甲', element: '火' }, { id: 'c0002', name: '乙', element: '水' }] };
    const edits = { chars: { c0002: { id: 'c0002', name: '乙', element: '木', base: { id: 'c0002', name: '乙', element: '光' } } } };
    const { data, conflicts } = R.applyEdits(now, edits);
    const rows = R.rosterIssues(data, { conflicts });
    assert.equal(rows[0].character.id, 'c0002');
    assert.deepEqual(rows[0].issues, [{ type: 'conflict', text: '屬性和名冊不同，還沒套用（名冊：水；你的：木）' }]);
    assert.equal(R.conflictText({ field: 'forms[乙進化].name', current: '糸師 凜', wanted: '系師凜' }), '形態「乙進化」的名稱和名冊不同，還沒套用（名冊：糸師 凜；你的：系師凜）');
    assert.equal(R.conflictText({ field: 'forms[神化]', current: { form: '神化' } }), '形態「神化」和名冊不同，還沒套用（名冊：神化；你的：（沒有））');
});

test('合併被擋住時不能再改被合併的角色，免得合併生效後那些修改不見', () => {
    const base = { characters: [{ id: 'c0001', name: '甲' }, { id: 'c0002', name: '乙' }] };
    const edits = R.applyOp(base, null, { type: 'merge', from: 'c0002', into: 'c0001', as: 'alias' });
    const now = { characters: [{ id: 'c0001', name: '甲', aliases: ['丙'] }, { id: 'c0002', name: '乙' }] };
    assert.deepEqual(R.foldEdits(now, { pools: [] }, edits).data.characters.map((c) => c.id), ['c0001', 'c0002']);
    assert.throws(() => R.applyOp(now, edits, { type: 'save', id: 'c0002', character: { name: '乙改' } }), /已經合併到「甲」/);
    const solved = R.applyOp(now, edits, { type: 'save', id: 'c0001', character: { name: '甲', aliases: ['丙', '乙'] } });
    const again = R.applyOp(now, edits, { type: 'merge', from: 'c0002', into: 'c0001', as: 'alias' });
    for (const next of [solved, again]) {
        assert.deepEqual(R.foldEdits(now, { pools: [] }, next).data.characters, [{ id: 'c0001', name: '甲', aliases: ['丙', '乙'] }]);
    }
});

test('合併過的編號留下對照：寫回後、又併到別隻、還沒寫回時都指到現在那隻', () => {
    const data = { characters: [{ id: 'c0001', name: '甲' }, { id: 'c0002', name: '乙' }, { id: 'c0003', name: '丙' }] };
    const first = R.applyOp(data, null, { type: 'merge', from: 'c0003', into: 'c0002', as: 'alias' });
    assert.deepEqual(R.applyEdits(data, first).data.replaced, { c0003: 'c0002' });
    const folded = R.foldEdits(data, { pools: [] }, first).data;
    assert.deepEqual(folded.replaced, { c0003: 'c0002' });
    const saved = JSON.parse(R.formatRoster(folded));
    assert.deepEqual(saved.replaced, { c0003: 'c0002' });
    const second = R.applyOp(saved, null, { type: 'merge', from: 'c0002', into: 'c0001', as: 'alias' });
    assert.deepEqual(R.foldEdits(saved, { pools: [] }, second).data.replaced, { c0002: 'c0001', c0003: 'c0001' });
    assert.equal(R.foldEdits(data, { pools: [] }, null).data.replaced, undefined);
});
