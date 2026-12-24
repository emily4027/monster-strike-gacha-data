// 編輯模式改版：疑似重複、同角色重複形態、合併後復原、一次確認多隻
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../roster.js');
const Catalog = require('../js/catalog.js');
const { openPage, flush } = require('./page-dom');
const real = require('../characters.json');

const noPools = { pools: [] };
const roster = (...characters) => ({ characters });
const apply = (data, edits) => R.applyEdits(data, edits).data.characters;
const find = (data, edits, id) => apply(data, edits).find((c) => c.id === id);
const merge = (data, edits, op) => R.applyOp(data, edits, { type: 'merge', as: 'alias', ...op });
// 復原最近一次「from (或 fromName) 併進 into」
const unmerge = (data, edits, from, into, fromName) => R.applyOp(data, edits, { type: 'unmerge',
    key: R.readEdits(edits).undos?.findLast((u) => u.into === into && (from ? u.from === from : u.fromName === fromName))?.key });
// 修改檔內容 (存檔時間不算)
const plain = (edits) => JSON.parse(JSON.stringify({ ...R.applyOp({ characters: [{ id: 'c9998', name: '甲甲' }, { id: 'c9999', name: '乙乙' }] },
    edits, { type: 'distinct', a: 'c9998', b: 'c9999' }) }));

// ---------- 疑似重複 ----------
const pairs = (data, options) => Catalog.findDuplicates(data, options).map(({ a, b }) => [a.id || a.name, b.id || b.name].sort().join('/'));

test('疑似重複：該列的都列出來，並附上原因', () => {
    const cases = [
        [{ name: '羅伊・馬斯坦古' }, { name: '羅伊・馬斯坦谷' }, /只差一個字/],
        [{ name: '甲乙丙丁', no: 5 }, { name: '完全不同的人', forms: [{ name: '某某', no: 5 }] }, /圖鑑編號都是 No\.5/],
        [{ name: '九尾姬' }, { name: '玉藻前', forms: [{ form: '獸神化', tr: '九尾姬' }] }, /形態的名稱都是「九尾姬」/],
        [{ name: '傾國姬 妲己', new: true }, { name: '妲己', forms: [{ name: '魅惑的傾國姬 妲己', form: '獸神化' }] }, /只差前面的稱號/],
        [{ name: '渡邊曜＆高海千歌', new: true }, { name: '高海千歌＆渡邊曜' }, /同一組人/]
    ];
    for (const [a, b, reason] of cases) {
        const found = Catalog.findDuplicates(roster({ id: 'c0001', ...a }, { id: 'c0002', ...b }));
        assert.equal(found.length, 1, a.name);
        assert.match(found[0].reason, reason);
    }
});

test('疑似重複：名字尾段相同、節日造型、α、X 都是不同角色，不列', () => {
    const cases = [
        ['聖誕妲己', '妲己'], ['聖誕姬 妲己', '妲己'], ['盧涅桑絲α', '盧涅桑絲'], ['蘭斯洛特X', '蘭斯洛特'],
        ['夏日海灘的傾國姬 妲己', '傾國姬 妲己'], ['新年的慈愛天使 瑪娜', '慈愛天使 瑪娜'], ['高海千歌＆渡邊曜', '高海千歌']
    ];
    for (const [a, b] of cases) {
        assert.deepEqual(pairs(roster({ id: 'c0001', name: a, new: true }, { id: 'c0002', name: b })), [], a);
    }
});

test('疑似重複：標過是不同角色的不再出現；抽卡紀錄缺的名稱也會比', () => {
    const data = roster({ id: 'c0001', name: '花音' }, { id: 'c0002', name: '詩音', new: true });
    assert.deepEqual(pairs(data), ['c0001/c0002']);
    assert.deepEqual(pairs(R.applyEdits(data, R.applyOp(data, null, { type: 'distinct', a: 'c0002', b: 'c0001' })).data), []);
    assert.deepEqual(pairs(roster({ id: 'c0001', name: '盧涅桑絲' }), { missing: [{ name: '盧涅桑斯', missing: true }] }), ['c0001/盧涅桑斯']);
});

test('真名冊：兩隻妲己不列為疑似，也沒有任何一隻被當成形態重複', () => {
    const ids = pairs(real).join(' ');
    assert.doesNotMatch(ids, /c0350|c0352/);
    assert.ok(Catalog.findDuplicates(real).length <= 5);
    assert.deepEqual(real.characters.filter((c) => R.duplicateForms(c).length).map((c) => c.name), []);
});

// ---------- 同一隻裡重複的形態 ----------
test('重複形態：同階段同名、譯名對上官方名稱、只有階段的空白筆會合成一筆', () => {
    const official = { name: '九尾聖誕姬 妲己', form: '真獸神化', no: 20 };
    for (const other of [{ name: '九尾聖誕姬　妲己', form: '真獸神化' }, { form: '真獸神化', tr: '九尾的聖誕姬 妲己' }, { form: '真獸神化' }]) {
        const c = { id: 'c0001', name: '妲己', forms: [{ name: '傾國姬 妲己', form: '獸神化' }, other, official] };
        const [dup, ...rest] = R.duplicateForms(c);
        assert.equal(rest.length, 0);
        const { forms } = R.collapseForms(c, dup);
        assert.equal(forms.length, 2);
        assert.equal(forms[1].no, 20);
        assert.equal(R.duplicateForms({ ...c, forms }).length, 0);
    }
});

test('重複形態：兩條進化分支不算；圖鑑編號不同要選一個', () => {
    const branches = [
        [{ name: '慈愛天使 瑪娜', form: '獸神化' }, { name: '制裁天使 瑪娜', form: '獸神化' }],
        [{ form: '獸神化', tr: '深淵的調音者 歐娘庫彭' }, { name: '深淵的先導者 歐娘庫彭', form: '獸神化' }],
        [{ name: '同名', form: '獸神化' }, { name: '同名', form: '真獸神化' }],
        [{ form: '獸神化' }, { name: '甲 瑪娜', form: '獸神化' }, { name: '乙 瑪娜', form: '獸神化' }]
    ];
    for (const forms of branches) assert.deepEqual(R.duplicateForms({ id: 'c0001', name: '瑪娜', forms }), []);
    const forms = [{ name: '甲 瑪娜', form: '獸神化', no: 1 }, { name: '甲 瑪娜', form: '獸神化', no: 2 }];
    const [dup] = R.duplicateForms({ id: 'c0001', name: '瑪娜', forms });
    assert.deepEqual(dup.numbers, [1, 2]);
    assert.deepEqual(R.collapseForms({ forms }, dup, 2).forms, [{ name: '甲 瑪娜', form: '獸神化', no: 2 }]);
});

test('合成一筆後存檔：被合掉的那筆不會又跑回來 (沒有名稱、同階段有兩筆)', () => {
    const c = { id: 'c0001', name: '妲己', forms: [{ name: '九尾聖誕姬 妲己', form: '真獸神化' }, { form: '真獸神化', tr: '九尾的聖誕姬 妲己' }] };
    const data = roster(c);
    const touched = R.applyOp(data, null, { type: 'save', id: 'c0001', character: { ...c, debut: '2020-01' } });
    for (const edits of [null, touched]) {
        const now = find(data, edits, 'c0001');
        const saved = R.applyOp(data, edits, { type: 'save', id: 'c0001', shown: now, character: R.collapseForms(now, R.duplicateForms(now)[0]) });
        const want = [{ name: '九尾聖誕姬 妲己', form: '真獸神化', tr: '九尾的聖誕姬 妲己' }];
        assert.deepEqual(find(data, saved, 'c0001').forms, want);
        assert.deepEqual(R.foldEdits(data, noPools, saved).data.characters[0].forms, want);
    }
});

// ---------- 合併與復原 ----------
const old = { id: 'c0001', name: '妲己', element: '闇', kind: 'limited', aliases: ['妲妃'], forms: [{ name: '傾國姬 妲己', form: '獸神化' }] };
const fresh = { id: 'c0002', name: '九尾姬 妲己', element: '闇', no: 77, new: true, debut: '2026-12' };
const third = { id: 'c0003', name: '路西法', element: '光' };
const data = roster(old, fresh, third);

test('合併：形態可以指定哪一種，依進化順序排；不認得的形態擋下', () => {
    const edits = merge(data, null, { from: 'c0002', into: 'c0001', as: 'form', form: '獸神化前' });
    assert.deepEqual(find(data, edits, 'c0001').forms, [{ name: '九尾姬 妲己', form: '獸神化前', no: 77 }, { name: '傾國姬 妲己', form: '獸神化' }]);
    assert.equal(find(data, edits, 'c0001').debut, '2026-12');
    assert.throws(() => merge(data, null, { from: 'c0002', into: 'c0001', as: 'form', form: '亂填' }), /形態種類不正確/);
});

test('復原：修改檔和名冊都和合併前完全相同 (沒改過、兩隻都改過)', () => {
    const edited = ['c0001', 'c0002'].reduce((e, id) => R.applyOp(data, e, { type: 'save', id, character: { ...find(data, e, id), debut: '2019-05' } }), null);
    for (const before of [null, edited]) for (const as of ['alias', 'form']) {
        const merged = merge(data, before, { from: 'c0002', into: 'c0001', as });
        assert.equal(apply(data, merged).length, 2);
        assert.equal(R.recentMerges(data, merged)[0].blocked, '');
        const after = unmerge(data, merged, 'c0002', 'c0001');
        assert.deepEqual(plain(after), plain(before));
        assert.deepEqual(apply(data, after), apply(data, before));
        assert.equal('undos' in after, false);
    }
});

test('復原：合併之後另外改的內容照留，只拿掉合併帶進來的', () => {
    let edits = merge(data, null, { from: 'c0002', into: 'c0001', as: 'form', form: '真獸神化' });
    const now = find(data, edits, 'c0001');
    edits = R.applyOp(data, edits, { type: 'save', id: 'c0001', shown: now, character: { ...now, element: '火', aliases: [...now.aliases, '新別名'] } });
    edits = R.applyOp(data, edits, { type: 'save', id: 'c0003', character: { ...third, debut: '2015-01' } });
    edits = unmerge(data, edits, 'c0002', 'c0001');
    const back = find(data, edits, 'c0001');
    assert.equal(back.element, '火');
    assert.deepEqual(back.aliases, ['妲妃', '新別名']);
    assert.deepEqual(back.forms, old.forms);
    assert.equal(find(data, edits, 'c0003').debut, '2015-01');
    assert.deepEqual(find(data, edits, 'c0002'), fresh);
});

test('復原：兩隻先後併進同一隻，先復原哪一次都行', () => {
    const both = merge(data, merge(data, null, { from: 'c0002', into: 'c0001' }), { from: 'c0003', into: 'c0001' });
    for (const [first, second] of [['c0002', 'c0003'], ['c0003', 'c0002']]) {
        const one = unmerge(data, both, first, 'c0001');
        assert.deepEqual(find(data, one, first), data.characters.find((c) => c.id === first));
        assert.ok(!find(data, one, second));
        assert.ok(find(data, one, 'c0001').aliases.includes(data.characters.find((c) => c.id === second).name));
        const none = unmerge(data, one, second, 'c0001');
        assert.deepEqual(apply(data, none), apply(data, null));
        assert.deepEqual(plain(none), plain(null));
    }
});

test('復原：連續合併要從最後一次開始', () => {
    const chain = merge(data, merge(data, null, { from: 'c0002', into: 'c0001' }), { from: 'c0001', into: 'c0003' });
    assert.throws(() => unmerge(data, chain, 'c0002', 'c0001'), /請先復原那一次/);
    const back = unmerge(data, unmerge(data, chain, 'c0001', 'c0003'), 'c0002', 'c0001');
    assert.deepEqual(plain(back), plain(null));
});

test('復原：還沒編號的待新增、標成常駐的名稱都會回來', () => {
    const added = R.applyOp(data, null, { type: 'add', character: { name: '九尾姬', element: '水' } });
    assert.deepEqual(plain(unmerge(data, merge(data, added, { fromName: '九尾姬', into: 'c0001' }), undefined, 'c0001', '九尾姬')), plain(added));
    const regular = R.applyOp(data, null, { type: 'regular', name: '小怪' });
    assert.deepEqual(plain(unmerge(data, merge(data, regular, { fromName: '小怪', into: 'c0001' }), undefined, 'c0001', '小怪')), plain(regular));
});

test('寫回後：不能復原並說明原因，紀錄會清掉，資料不變', () => {
    const merged = merge(data, null, { from: 'c0002', into: 'c0001' });
    const landed = R.foldEdits(data, noPools, merged).data;
    assert.deepEqual(landed.characters.map((c) => c.id), ['c0001', 'c0003']);
    assert.match(R.recentMerges(landed, merged)[0].blocked, /已經把這次合併寫回/);
    assert.throws(() => unmerge(landed, merged, 'c0002', 'c0001'), /已經把這次合併寫回/);
    assert.equal('undos' in R.pruneEdits(landed, merged, noPools), false);
    // 名冊網頁還沒更新的幾分鐘內按了復原：合併已經進名冊，之後再讀不會出錯，也不會多出或少掉角色
    const late = unmerge(data, merged, 'c0002', 'c0001');
    assert.deepEqual(R.foldEdits(landed, noPools, late).data.characters, landed.characters);
});

test('舊版網頁存檔會丟掉復原紀錄：合併照常，只是不能復原', () => {
    const { undos, ...lost } = merge(data, null, { from: 'c0002', into: 'c0001' });
    assert.equal(undos.length, 1);
    assert.equal(apply(data, lost).length, 2);
    assert.deepEqual(R.recentMerges(data, lost), []);
    assert.throws(() => unmerge(data, lost, 'c0002', 'c0001'), /找不到這次合併的紀錄/);
    const withUndos = merge(data, null, { from: 'c0002', into: 'c0001' });
    assert.deepEqual(R.foldEdits(data, noPools, withUndos).data, R.foldEdits(data, noPools, lost).data);
});

// ---------- 一次確認多隻 ----------
test('批次確認：一次全部存；有一隻已被合併就全部不存並說是哪一隻', () => {
    const many = roster(old, fresh, { ...third, new: true });
    const saved = R.applyOp(many, null, { type: 'confirm', ids: ['c0002', 'c0003'], distinct: [['c0002', 'c0001']] });
    assert.ok(!apply(many, saved).some((c) => c.new));
    assert.deepEqual(saved.distinct, ['c0001|c0002']);
    assert.equal(find(many, saved, 'c0002').debut, '2026-12');
    const merged = merge(many, null, { from: 'c0002', into: 'c0001' });
    assert.throws(() => R.applyOp(many, merged, { type: 'confirm', ids: ['c0002', 'c0003'] }), /「九尾姬 妲己」已經被合併或找不到，所以這次 2 隻都沒有存/);
    assert.throws(() => R.applyOp(many, null, { type: 'confirm', ids: [] }), /沒有勾選/);
});

// ---------- 畫面 ----------
const names = (get) => get('catalog-list').querySelectorAll('.catalog-name').map((n) => n.textContent);
async function editor(characters, saveRosterOp = async () => { throw new Error('不該存檔'); }) {
    const page = await openPage('characters', { search: '?previewAdmin', local: [], shared: {
        loadRoster: async () => ({ data: { characters }, base: { characters }, edits: null, conflicts: [] }), saveRosterOp
    } });
    page.get('edit-mode-btn').dispatch('click');
    await flush();
    return page;
}
const pick = (get, id) => {
    const box = get('catalog-list').querySelectorAll('.roster-pick').find((b) => b.value === id);
    box.checked = !box.checked;
    box.dispatch('change');
};

test('畫面：分頁各列各的，換分頁勾選還在；勾兩隻才能合併', async () => {
    const { get } = await editor([old, fresh, { ...third, kind: 'limited' }, { id: 'c0004', name: '路西發', element: '光', kind: 'limited' }]);
    assert.ok(names(get).includes('九尾姬 妲己'));
    assert.ok(!names(get).includes('妲己'));
    pick(get, 'c0002');
    const bar = () => get('roster-selection');
    assert.match(bar().textContent, /已勾 1 隻/);
    get('roster-view-dupes').dispatch('click');
    assert.deepEqual(names(get), ['路西法', '路西發']);
    get('roster-view-all').dispatch('click');
    assert.equal(names(get).length, 4);
    pick(get, 'c0001');
    const button = () => bar().querySelectorAll('button').find((b) => b.textContent === '合併這兩隻');
    assert.equal(button().disabled, false);
    pick(get, 'c0003');
    assert.ok(!button() || button().disabled);
    assert.match(bar().textContent, /合併一次兩隻/);
});

test('畫面：一般瀏覽模式沒有勾選框與操作列，離開編輯模式後也收掉', async () => {
    const { get } = await openPage('characters');
    const hidden = () => ['roster-tools', 'roster-undo', 'roster-bar'].every((id) => get(id).hidden || !get(id).textContent);
    assert.equal(get('catalog-list').querySelectorAll('.roster-pick').length, 0);
    assert.ok(hidden());
    const page = await editor([old, fresh]);
    pick(page.get, 'c0002');
    page.get('edit-mode-btn').dispatch('click');
    assert.equal(page.get('catalog-list').querySelectorAll('.roster-pick').length, 0);
    assert.ok(page.get('roster-bar').hidden);
});
