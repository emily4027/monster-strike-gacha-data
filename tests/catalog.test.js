// 執行：node --test tests/
// 解析規則要和果實分配 (parseGachaCharacters、CHARACTER_TAG_RE) 一致
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCharacterIndex, readNameFixes, resolveName } = require('../pools.js');
const {
    parseGachaCharacters, stripTag, baseNameOf, buildAliasMap, listAccounts,
    buildCatalog, sortCatalog, filterByQuery, differsByOneCjk, findSimilarNames,
    poolOf, charactersInNotes, findNameFixTarget
} = require('../js/catalog.js');

test('名稱修正對象：名冊優先且採正式名稱，屬性表優先於待寫回的常駐名稱', () => {
    const roster = { characters: [
        { id: 'c0001', name: '瑪娜', aliases: ['瑪・娜別名'], forms: [{ name: '慈愛天使 瑪娜' }] },
        { pending: true, name: '還沒編號', aliases: ['待編號'] }
    ] };
    const table = { '瑪娜別名': '', '鄭・和': '' };
    const regulars = ['鄭和', '伊能忠敬'];
    const find = (name) => findNameFixTarget(name, roster, table, regulars);
    assert.equal(find('瑪娜別名'), '瑪娜');
    assert.equal(find('慈愛天使　瑪娜'), '瑪娜');
    assert.equal(find('待編號'), '還沒編號');
    assert.equal(find('鄭 和'), '鄭・和');
    assert.equal(find('伊能 忠敬'), '伊能忠敬');
    assert.equal(find('鄭和X'), '');
    assert.equal(find('　'), '');
});

const rec = (over) => ({ id: 'r' + Math.random(), date: '2026-01-01', event: '活動A', account: '羽入', pulls: 10, notes: '', tag: 'collab', ...over });

test('解析：角色*數量、頓號分隔', () => {
    assert.deepEqual(parseGachaCharacters('亞森*2、尼奧'), [{ name: '亞森', count: 2 }, { name: '尼奧', count: 1 }]);
});

test('解析：全形逗號、半形逗號、空白、加號分隔', () => {
    const expected = [{ name: '亞森', count: 1 }, { name: '尼奧', count: 1 }, { name: '杏子', count: 1 }];
    for (const s of ['亞森，尼奧，杏子', '亞森,尼奧 杏子', '亞森+尼奧  杏子', '亞森、 尼奧、杏子']) {
        assert.deepEqual(parseGachaCharacters(s), expected, s);
    }
});

test('解析：數量寫法、單獨的 *2、不是角色的項目', () => {
    assert.deepEqual(parseGachaCharacters('亞森 x2'), [{ name: '亞森', count: 2 }]);
    assert.deepEqual(parseGachaCharacters('2新春'), [{ name: '新春', count: 2 }]);
    assert.deepEqual(parseGachaCharacters('杏子α、*2'), [{ name: '杏子α', count: 2 }]);
    assert.deepEqual(parseGachaCharacters('3抽、無、11顆、5'), []);
    for (const s of ['30抽亞森', '30抽 亞森', '30抽：亞森', '??抽中 亞森']) assert.deepEqual(parseGachaCharacters(s), [{ name: '亞森', count: 1 }], s);
    assert.deepEqual(parseGachaCharacters('0.2秒的領域展開五條悟'), [{ name: '0.2秒的領域展開五條悟', count: 1 }]);
    assert.deepEqual(parseGachaCharacters('2B'), [{ name: '2B', count: 1 }]);
    assert.deepEqual(parseGachaCharacters(''), []);
    assert.deepEqual(parseGachaCharacters(undefined), []);
});

test('註記：半形、全形括號都拿掉', () => {
    assert.equal(stripTag('虹夏(同族)'), '虹夏');
    assert.equal(stripTag('虹夏（同族）'), '虹夏');
    assert.equal(stripTag('虹夏 (戰型)'), '虹夏');
    assert.equal(stripTag('虹夏(雙削)'), '虹夏');
    assert.equal(stripTag('虹夏(其他)'), '虹夏(其他)');
});

test('編號：虹夏-2、虹夏-3(擊種) 都算虹夏', () => {
    assert.equal(baseNameOf('虹夏-2'), '虹夏');
    assert.equal(baseNameOf('虹夏-3(擊種)'), '虹夏');
    assert.equal(baseNameOf('虹夏'), '虹夏');
});

test('圖鑑：寶珠紀錄被略過', () => {
    const list = buildCatalog([rec({ tag: 'orb', notes: '114顆' }), rec({ tag: 'orb', notes: '虹夏' }), rec({ notes: '尼奧' })]);
    assert.deepEqual(list.map((e) => e.name), ['尼奧']);
    assert.deepEqual(listAccounts([rec({ tag: 'orb', account: '梨花', notes: '1' })]), []);
});

test('圖鑑：同名角色跨帳號、跨活動合併', () => {
    const list = buildCatalog([
        rec({ account: '羽入', event: '活動A', date: '2026-01-01', notes: '虹夏*3、尼奧' }),
        rec({ account: '梨花', event: '活動B', date: '2026-03-01', notes: '虹夏' }),
        rec({ account: '羽入', event: '活動B', date: '2026-03-01', notes: '虹夏(同族)' })
    ]);
    const hong = list.find((e) => e.name === '虹夏');
    assert.equal(hong.total, 5);
    assert.equal(hong.lastDate, '2026-03-01');
    assert.deepEqual(hong.accounts.map((a) => [a.account, a.count]), [['羽入', 4], ['梨花', 1]]);
    assert.deepEqual(hong.accounts[0].entries.map((e) => e.event), ['活動B', '活動A']);
});

const formIndex = buildCharacterIndex({ characters: [
    { id: 'c0001', name: '惠比壽', forms: [{ name: '福運之神 惠比壽' }] }
] });

test('圖鑑：本名與形態合成一張卡，合計帳號隻數及最後抽到日期', () => {
    const list = buildCatalog([
        rec({ notes: '福運之神惠比壽-2(同族)*2、惠比壽、一休' }),
        rec({ account: '梨花', date: '2026-03-01', notes: '惠比壽*2、聖德太子' })
    ], { index: formIndex });
    assert.deepEqual(list.map(({ name, total }) => [name, total]), [['惠比壽', 5], ['一休', 1], ['聖德太子', 1]]);
    assert.equal(list[0].lastDate, '2026-03-01');
    assert.deepEqual(list[0].accounts.map(({ account, count }) => [account, count]), [['羽入', 3], ['梨花', 2]]);
    assert.deepEqual(list[0].oldNames, []);
});

test('圖鑑：形態與修正舊名合併到名冊角色，查無目標的本名修正沿用名冊', () => {
    const fixes = readNameFixes({ renames: [
        { from: '惠比', to: '福運之神惠比壽' },
        { from: '惠比壽', to: '新惠比壽' },
        { from: '一休舊稱', to: '一休' }
    ] });
    const index = buildCharacterIndex({ characters: [
        { id: 'c0001', name: '惠比壽', forms: [{ name: '福運之神 惠比壽' }] }
    ] }, { fixes });
    const list = buildCatalog([
        rec({ notes: '惠比*2、福運之神惠比壽、一休舊稱' }),
        rec({ notes: '惠比壽、一休', account: '梨花' })
    ], { index, rename: (name) => resolveName(fixes, name) });
    assert.deepEqual(list.map(({ name, total }) => [name, total]), [['惠比壽', 4], ['一休', 2]]);
    assert.deepEqual(new Set(list[0].oldNames), new Set(['惠比', '惠比壽']));
    assert.deepEqual(list[0].accounts.map(({ account, count }) => [account, count]), [['羽入', 3], ['梨花', 1]]);
    assert.deepEqual(list[1].oldNames, ['一休舊稱']);
});

test('圖鑑：只看某個帳號、篩選活動類型', () => {
    const records = [
        rec({ account: '羽入', tag: 'honke', notes: '亞森' }),
        rec({ account: '梨花', tag: 'collab', notes: '虹夏' })
    ];
    assert.deepEqual(buildCatalog(records, { account: '梨花' }).map((e) => e.name), ['虹夏']);
    assert.deepEqual(buildCatalog(records, { tags: ['honke'] }).map((e) => e.name), ['亞森']);
    assert.deepEqual(buildCatalog(records, { tags: [] }).length, 2);
});

test('活動別名：舊名稱顯示為新名稱', () => {
    const aliasMap = buildAliasMap([{ event: '2025-03月 新名稱', aliases: ['2024-03月 舊名稱'] }]);
    const [entry] = buildCatalog([rec({ event: '2024-03月 舊名稱', notes: '魯路修' })], { aliasMap });
    assert.equal(entry.accounts[0].entries[0].event, '2025-03月 新名稱');
    // 別名和現存活動同名時不對應
    assert.equal(buildAliasMap([{ event: 'A', aliases: ['B'] }, { event: 'B' }]).size, 0);
});

test('格式不正確的紀錄被略過', () => {
    assert.deepEqual(buildCatalog([null, {}, { notes: 3 }, rec({ notes: '尼奧' })]).map((e) => e.name), ['尼奧']);
});

test('排序與搜尋', () => {
    const list = buildCatalog([
        rec({ date: '2026-01-01', notes: '亞森*5' }),
        rec({ date: '2026-05-01', notes: '尼奧' }),
        rec({ date: '2026-03-01', notes: '杏子*2' })
    ]);
    assert.deepEqual(sortCatalog(list, 'recent').map((e) => e.name), ['尼奧', '杏子', '亞森']);
    assert.deepEqual(sortCatalog(list, 'count').map((e) => e.name), ['亞森', '杏子', '尼奧']);
    assert.deepEqual(filterByQuery(list, ' 杏 ').map((e) => e.name), ['杏子']);
});

test('疑似相同：只差一個中文字', () => {
    assert.equal(differsByOneCjk('羌廆', '羌瘣'), true);
    assert.equal(differsByOneCjk('杏子α', '杏子β'), false);
    assert.equal(differsByOneCjk('杏子', '杏子α'), false);
    assert.equal(differsByOneCjk('虹', '紅'), false);
    assert.equal(differsByOneCjk('羌廆', '羌廆'), false);
    const map = findSimilarNames(['羌廆', '羌瘣', '尼奧']);
    assert.deepEqual(map.get('羌廆'), ['羌瘣']);
    assert.equal(map.has('尼奧'), false);
});

test('卡池標記：限定角色標卡池、合作活動抽到的標活動名稱、常駐角色不標', () => {
    const limitedOf = (name) => (name === '亞森' ? '精選角色 DX' : '');
    const list = buildCatalog([
        rec({ notes: '虹夏*2', event: '孤獨搖滾', tag: 'collab' }),
        rec({ notes: '虹夏', event: '孤獨搖滾', tag: 'collab', account: '小號' }),
        rec({ notes: '虹夏', event: '孤獨搖滾 第二彈', tag: 'collab' }),
        rec({ notes: '哥布林、亞森', event: '激獸神祭', tag: 'honke' })
    ]);
    const of = (name) => poolOf(list.find((e) => e.name === name), limitedOf);
    assert.equal(of('虹夏').kind, 'collab');
    assert.deepEqual([...of('虹夏').pools].sort(), ['孤獨搖滾', '孤獨搖滾 第二彈']);
    assert.equal(of('哥布林'), null);
    assert.deepEqual(of('亞森'), { kind: 'limited', pools: ['精選角色 DX'] });
    assert.equal(poolOf(list.find((e) => e.name === '亞森'), null), null);
    // 期間限定的卡池、名冊裡管理員指定的類別 (沒有卡池資料時才用)
    const entry = (name) => ({ name, accounts: [] });
    const options = { isPeriodPool: (p) => p === '聖誕節', kindOf: (n) => ({ '伏姬α': 'period', '舊限定': 'limited', '合作角': 'collab', '一休': 'regular' }[n] || '') };
    const lookup = (n) => ({ '聖誕角': '聖誕節', '祭典角': '激獸神祭', '伏姬α': '' }[n] || '');
    assert.deepEqual(poolOf(entry('聖誕角'), lookup, options), { kind: 'limited', pools: ['聖誕節'], period: true });
    assert.deepEqual(poolOf(entry('祭典角'), lookup, options), { kind: 'limited', pools: ['激獸神祭'] });
    // 祭典裡的特別造型：名冊標了期間限定
    const special = { ...options, kindOf: (n) => (n === '祭典角' ? 'period' : '') };
    assert.deepEqual(poolOf(entry('祭典角'), lookup, special), { kind: 'limited', pools: ['激獸神祭'], period: true });
    assert.deepEqual(poolOf(entry('伏姬α'), lookup, options), { kind: 'limited', pools: [], period: true });
    assert.deepEqual(poolOf(entry('舊限定'), lookup, options), { kind: 'limited', pools: [] });
    assert.deepEqual(poolOf(entry('合作角'), lookup, options), { kind: 'collab', pools: [] });
    assert.equal(poolOf(entry('一休'), lookup, options), null);
});

test('名稱修正：寫錯的名稱合併到正確名稱，記下原名稱', () => {
    const fixes = { 羌廆: '羌瘣' };
    const list = buildCatalog([
        rec({ notes: '羌瘣', date: '2026-01-02' }),
        rec({ notes: '羌廆*2', account: '梨花', date: '2026-01-05' })
    ], { rename: (n) => fixes[n] || n });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '羌瘣');
    assert.equal(list[0].total, 3);
    assert.equal(list[0].lastDate, '2026-01-05');
    assert.deepEqual(list[0].oldNames, ['羌廆']);
    assert.equal(list[0].accounts.find((a) => a.account === '梨花').entries[0].rawName, '羌廆');
    assert.deepEqual(buildCatalog([rec({ notes: '亞森' })])[0].oldNames, []);
});

test('charactersInNotes：多筆獲得角色合計，拿掉註記與編號並套用名稱修正', () => {
    const fixes = new Map([['棉津見', '綿津見']]);
    const counts = charactersInNotes(['九十九*2、虹夏-2(同族)', '棉津見、50抽', '九十九'], (n) => fixes.get(n) || n);
    assert.deepEqual([...counts], [['九十九', 3], ['虹夏', 1], ['綿津見', 1]]);
    assert.deepEqual([...charactersInNotes([])], []);
});

test('第一次推出從新到舊，同年只有年份排在 12 月前，日期相同或未知時依名稱', () => {
    const list = [
        { name: 'Z' }, { name: 'D', debut: '2024-05' }, { name: 'C', debut: '2024-05' },
        { name: 'B', debut: '2024' }, { name: 'Y', debut: '' }, { name: 'A', debut: '2025-01' },
        { name: 'M', debut: '2024-12' }
    ];
    assert.deepEqual(sortCatalog(list, 'debut').map((e) => e.name), ['A', 'B', 'M', 'C', 'D', 'Y', 'Z']);
    assert.equal(list[0].name, 'Z');
});

test('當前卡池分組依類型、常設順序和最新日期排序，合作只移除複刻後綴', () => {
    const { groupByPool } = require('../js/catalog.js');
    const { readPools } = require('../pools.js');
    const limited = (pool, months = []) => ({ kind: 'limited', pool, months, chars: [] });
    const collab = (pool, chars, source) => ({ kind: 'collab', pool, chars, source: 'https://example.test/news/' + source });
    const pools = readPools({ pools: [
        limited('水系'), limited('火系'), limited('世代 2019'),
        limited('世代 2019', ['2024-11']), limited('夏季', ['2024-08', '2025-08']), limited('水系', ['2026-03']),
        collab('作品', ['E', 'K'], '20230402_ch.html'), collab('作品 第2彈', ['G'], '20250307_ch.html'),
        collab('作品 第2彈・複刻 1', ['K', 'F'], '20250307_ch.html'),
        // 獨立轉蛋的復刻 (「（年-月 複刻）」)：較新也不搶原彈的組
        collab('作品（2026-12 複刻）', ['E'], '20261217_ch.html'),
        // 獨立復刻轉蛋底下同一轉蛋的舊彈 (「（年-月 複刻）・複刻 N」)：也歸原彈
        collab('作品（2026-12 複刻）・複刻 1', ['J'], '20261217_ch.html')
    ] });
    const entry = (name, kind, pool = '', period = false) => ({ name, pool: kind ? { kind, pools: pool ? [pool] : [], period } : null });
    const entries = [
        entry('Z'), entry('K-2', 'collab'), entry('E', 'collab'), entry('F', 'collab'),
        entry('G', 'collab'), entry('H', 'collab', '2026-02月 臨時活動'), entry('I', 'collab'), entry('J', 'collab'),
        entry('D', 'limited', '世代 2019'), entry('C', 'limited', '夏季'),
        entry('B', 'limited', '火系'), entry('W', 'limited', '水系'), entry('A', 'limited', '水系'),
        entry('L', 'limited'), entry('P', 'limited', '', true)
    ];
    const groups = groupByPool(entries, pools);
    assert.deepEqual(groups.map(({ name, entries }) => [name, entries.map((e) => e.name)]), [
        ['水系', ['A', 'W']], ['火系', ['B']], ['夏季', ['C']], ['世代 2019', ['D']],
        // 「作品」最近一次復刻在 2026-12，排最前；組名仍是原彈「作品」
        ['作品', ['E', 'J', 'K-2']], ['2026-02月 臨時活動', ['H']], ['作品 第2彈', ['F', 'G']],
        ['限定', ['L']], ['期間限定', ['P']], ['合作', ['I']], ['常駐與其他', ['Z']]
    ]);
    assert.deepEqual(sortCatalog(entries, 'pool', pools), groups.flatMap((g) => g.entries));
    assert.deepEqual(groupByPool(filterByQuery(entries, 'w'), pools), [{ name: '水系', entries: [entries[11]] }]);
});

test('搜尋：圖鑑編號比對開頭、可帶 No. 前綴，額外搜尋字串 (形態名稱、譯名) 也找得到', () => {
    const list = [
        { name: '瑪娜', searchTexts: ['慈愛天使 瑪娜', '譯：Mana'], dexNos: [1234, 5678] },
        { name: '尼奧', dexNos: [12] },
        { name: 'No7777' }
    ];
    const names = (q) => filterByQuery(list, q).map((e) => e.name);
    assert.deepEqual(names('12'), ['瑪娜', '尼奧']);
    assert.deepEqual(names('No.12'), ['瑪娜', '尼奧']);
    assert.deepEqual(names('no 5678'), ['瑪娜']);
    assert.deepEqual(names('234'), []);          // 只比對開頭
    assert.deepEqual(names('No.7777'), []);      // 有 No. 前綴只看編號，不看名稱
    assert.deepEqual(names('7777'), ['No7777']);   // 純數字沒帶前綴時仍照舊比對名稱
    assert.deepEqual(names('慈愛天使瑪娜'), ['瑪娜']);
    assert.deepEqual(names('mana'), ['瑪娜']);
    assert.deepEqual(names(''), ['瑪娜', '尼奧', 'No7777']);
});

test('抽卡紀錄的數量不截斷 (和抽卡統計一致)', () => {
    const total = (notes) => Object.fromEntries(buildCatalog([{ date: '2026-11-30', event: 'E', account: 'A', pulls: 1, notes }]).map((e) => [e.name, e.total]));
    assert.deepEqual(total('甲角色*100、乙角色*2 *150'), { 甲角色: 100, 乙角色: 151 });
    assert.deepEqual(total('甲角色*99999999'), { 甲角色: 99999999 });
});

test('名字以 X 結尾的角色：X 不是乘號', () => {
    assert.deepEqual(parseGachaCharacters('赫拉X*2'), [{ name: '赫拉X', count: 2 }]);
    assert.deepEqual(parseGachaCharacters('赫拉x2'), [{ name: '赫拉', count: 2 }]);
});

test('全名冊：每個名稱寫成「名稱*2」都讀得回原本的名稱', () => {
    const { characters } = require('../characters.json');
    const wrong = characters.map((c) => c.name).filter((n) => !/[\s,，、+]/.test(n))
        .filter((n) => { const [r] = parseGachaCharacters(n + '*2'); return !r || r.name !== n || r.count !== 2; });
    assert.deepEqual(wrong, []);
});

test('「保底」「10連」「？？」不是角色，帶數量也不算', () => {
    assert.deepEqual(parseGachaCharacters('保底、10連、？？、保底*2、赫拉X*2'), [{ name: '赫拉X', count: 2 }]);
});
