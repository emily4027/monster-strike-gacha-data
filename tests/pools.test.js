// 執行：node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { poolKey, readPools, eventMonth, matchingPools, poolsForEvent, buildLimitedLookup, readNameFixes, resolveName, isDistinct, applyNameFix } = require('../pools.js');

const POOLS = readPools(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'pools.json'), 'utf8')));
// 活動名稱對到哪些卡池 (不管有沒有那個月的版本)
const namesFor = (event) => [...new Set(matchingPools(POOLS, event).filter((p) => !p.rerun).map((p) => p.pool))];

test('比對鍵：忽略空白、間隔號、全形半形、大小寫、結尾標點', () => {
    assert.equal(poolKey('彩・獸神祭'), poolKey('彩獸神祭'));
    assert.equal(poolKey('Midnight Party'), poolKey('MIDNIGHT PARTY'));
    assert.equal(poolKey('伊波妮＆艾波莉'), poolKey('伊波妮&艾波莉'));
    assert.equal(poolKey('惠比天少女組。'), poolKey('惠比天少女組'));
    assert.equal(poolKey('超狂的女高中生們，'), poolKey('超狂的女高中生們'));
});

test('pools.json：格式正確，每個卡池都有角色', () => {
    assert.ok(POOLS.length >= 16);
    POOLS.forEach((p) => {
        assert.ok(p.chars.length > 0, p.pool);
        assert.ok(p.match.length > 0, p.pool);
    });
});

test('活動 → 卡池：抽卡統計實際的活動名稱', () => {
    assert.deepEqual(namesFor('2025-10月 激獸神祭'), ['激獸神祭']);
    assert.deepEqual(namesFor('2025-09月 激獸神祭 (厄莉絲)'), ['激獸神祭']);
    assert.deepEqual(namesFor('2026-01月 激獸神祭24%'), ['激獸神祭']);
    assert.deepEqual(namesFor('2026-01月 新年特別版「超獸神祭」 (凜寧)'), ['超獸神祭']);
    assert.deepEqual(namesFor('2026-08月 彩・獸神祭'), ['彩獸神祭']);
    assert.deepEqual(namesFor('2023-11月 火祭 火焰之星'), ['火焰之星']);
    assert.deepEqual(namesFor('2025-05月 木季 綠色幻想 (艾特華爾)'), ['綠色幻想']);
    assert.deepEqual(namesFor('2026-07月 怪物彈珠精選角色DX～亞森篇〜'), ['怪物彈珠精選角色 DX']);
    assert.deepEqual(namesFor('2026-07月 怪物彈珠世代2019〜所羅門篇〜'), ['怪物彈珠世代 2019']);
    assert.deepEqual(namesFor('2023-10月 週年2016世代池'), ['怪物彈珠世代 2016']);
    assert.deepEqual(namesFor('2024-09月 怪物彈珠世代 2013＆2014＆2017 (烏列爾、諾斯特拉達姆斯)'),
        ['怪物彈珠世代 2013＆2014', '怪物彈珠世代 2017', '怪物彈珠世代 2013＆2014＆2017']);
    assert.deepEqual(namesFor('2025-06月 綠色幻想×MIDNIGHT PARTY×藥師少女的獨語'), ['藥師少女的獨語', '綠色幻想', 'Midnight Party']);
    assert.deepEqual(namesFor('2026-11月 藍色監獄'), ['藍色監獄']);
    assert.deepEqual(namesFor('2026-03月 可用特玉抽！全明星大集合感謝轉蛋'), []);
    assert.deepEqual(namesFor(''), []);
});

test('合作卡池：同一作品的不同彈用年月區分，合作祭典同時列出限定卡池', () => {
    assert.deepEqual(namesFor('2026-07月 咒術迴戰'), ['咒術迴戰 第3彈']);
    assert.deepEqual(namesFor('2024-01月 咒術迴戰 & STARLIGHT MIRAGE×劇場版 咒術迴戰 0'), ['咒術迴戰 第2彈', 'Starlight Mirage']);
    assert.deepEqual(namesFor('2024-07月 【我推的孩子】'), ['【我推的孩子】']);
    assert.deepEqual(namesFor('2026-02月 【我推的孩子】第二彈'), ['【我推的孩子】第2彈']);
    assert.deepEqual(namesFor('2024-04月 激獸神祭×葬送的芙莉蓮'), ['葬送的芙莉蓮', '激獸神祭']);
    assert.deepEqual(namesFor('2026-01月 葬送的芙莉蓮第二彈'), ['葬送的芙莉蓮 第2彈']);
    assert.deepEqual(namesFor('2025-10月 超獸神祭×鬼滅之刃'), ['鬼滅之刃 第4彈', '超獸神祭']);
    assert.deepEqual(namesFor('2024-06月 怪獸８號'), ['怪獸８號']);
    assert.deepEqual(namesFor('2026-08月 香格里拉・開拓異境'), ['香格里拉・開拓異境']);
});

test('活動 → 卡池：合作卡池排在限定卡池前面；match 用 + 表示全部都要有', () => {
    const pools = readPools({ pools: [
        { pool: '超獸神祭', kind: 'limited', months: ['2025-10'], chars: ['正宗'] },
        { pool: '鬼滅之刃', kind: 'collab', chars: ['竈門炭治郎'] },
        { pool: '世代 2015', kind: 'limited', match: ['世代+2015'], chars: ['卑彌呼'] }
    ] });
    assert.deepEqual(poolsForEvent(pools, '2025-10月 超獸神祭×鬼滅之刃').map((p) => p.pool), ['鬼滅之刃', '超獸神祭']);
    assert.deepEqual(poolsForEvent(pools, '2015 年回顧').map((p) => p.pool), []);
});

test('readPools：格式不正確的卡池與角色被略過', () => {
    const pools = readPools({ pools: [
        { pool: 'A', kind: 'limited', chars: ['x', '', 3, ' y '] },
        { pool: 'B', kind: 'other', chars: ['z'] },
        { pool: 'C', chars: 'z' },
        null
    ] });
    assert.deepEqual(pools.map((p) => [p.pool, p.chars]), [['A', ['x', 'y']]]);
    assert.deepEqual(readPools(null), []);
});

test('限定角色查詢：官網名稱和抽卡紀錄寫法差在符號也認得', () => {
    const limitedOf = buildLimitedLookup(POOLS);
    assert.equal(limitedOf('阿露卡'), '激獸神祭');
    assert.equal(limitedOf('惠比天少女組'), '綠色幻想');
    assert.equal(limitedOf('傑奇＆海德'), '怪物彈珠世代 2015');
    assert.equal(limitedOf('妮奧'), '怪物彈珠精選角色 DX');
    assert.equal(limitedOf('尼奧'), '');
    assert.equal(limitedOf('新春・亞森'), '');
});

test('水祭：舊的水屬性祭典名稱也對到水之遊宴', () => {
    assert.deepEqual(namesFor('2024-07月 水祭 Zero Gravity LIVE!! (告別重力)'), ['水之遊宴']);
});

const charsFor = (event, pool) => (poolsForEvent(POOLS, event).find((p) => p.pool === pool) || {}).chars || [];

test('活動年月：從活動名稱開頭取出', () => {
    assert.equal(eventMonth('2026-11月 彩獸神祭'), '2026-11');
    assert.equal(eventMonth('2024-1月 激獸神祭'), '2024-01');
    assert.equal(eventMonth('彩獸神祭'), '');
});

test('卡池版本：每期活動用那期公告的角色；沒有那個月的版本時不顯示', () => {
    assert.deepEqual(charsFor('2026-11月 彩獸神祭', '彩獸神祭'), ['卡蜜菈', '九十九', '馬克士威']);
    assert.deepEqual(charsFor('2026-08月 彩・獸神祭', '彩獸神祭'), ['卡蜜菈', '九十九']);
    assert.ok(charsFor('2026-10月 超獸神祭', '超獸神祭').includes('卡古雅'));
    assert.deepEqual(charsFor('2026-12月 超獸神祭', '超獸神祭'), []);   // 不沿用 2026-10 的名單
    assert.ok(charsFor('2026-11月 綠色幻想', '綠色幻想').includes('CALEzMA'));
    assert.ok(charsFor('2026-07月 怪物彈珠精選角色DX～亞森篇〜', '怪物彈珠精選角色 DX').includes('新年怪盜亞森：羽根突模式'));
    // 同一個卡池只會出現一次
    assert.deepEqual(namesFor('2026-11月 彩獸神祭'), ['彩獸神祭']);
});

test('卡池版本：只用 months 含有活動年月的版本，不沿用別期；預設版本不用在活動上', () => {
    const pools = readPools({ pools: [
        { pool: 'A祭', kind: 'limited', chars: ['基本'] },
        { pool: 'A祭', kind: 'limited', months: ['2026-03', '2026-05'], chars: ['三月'] },
        { pool: 'A祭', kind: 'limited', months: ['2026-08'], chars: ['八月'] },
        { pool: 'B祭', kind: 'limited', since: '2026-05', chars: ['舊格式'] },
        { pool: 'C祭', kind: 'limited', months: ['20260'], chars: ['格式錯誤'] }
    ] });
    const of = (event) => poolsForEvent(pools, event).map((p) => p.chars[0]);
    assert.deepEqual(of('2026-03月 A祭'), ['三月']);
    assert.deepEqual(of('2026-05月 A祭'), ['三月']);
    assert.deepEqual(of('2026-08月 A祭'), ['八月']);
    assert.deepEqual(of('2026-04月 A祭'), []);
    assert.deepEqual(of('2026-12月 A祭'), []);
    assert.deepEqual(of('A祭'), []);
    assert.deepEqual(of('2026-05月 B祭'), ['舊格式']);
    assert.deepEqual(of('2026-06月 B祭'), []);
    assert.deepEqual(of('2026-06月 C祭'), []);
});

test('限定角色查詢：新版本才加入的角色也認得', () => {
    const limitedOf = buildLimitedLookup(POOLS);
    assert.equal(limitedOf('馬克士威'), '彩獸神祭');
    assert.equal(limitedOf('卡古雅'), '超獸神祭');
    assert.equal(limitedOf('CALEzMA'), '綠色幻想');
});

// ---- 名稱修正 (shared/characters) ----
test('名稱修正：讀取、連續修正、繞回自己時停在原名', () => {
    const fixes = readNameFixes({
        renames: [{ from: '羌廆', to: '羌瘣' }, { from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'X', to: 'Y' }, { from: 'Y', to: 'X' },
            { from: '', to: 'Z' }, { from: 'Q', to: 'Q' }, null],
        distinct: [{ a: '杏子', b: '杏仁' }, { a: '同', b: '同' }]
    });
    assert.equal(resolveName(fixes, '羌廆'), '羌瘣');
    assert.equal(resolveName(fixes, '羌瘣'), '羌瘣');
    assert.equal(resolveName(fixes, 'A'), 'C');
    assert.equal(resolveName(fixes, 'X'), 'X');
    assert.equal(fixes.renames.has('Q'), false);
    assert.equal(isDistinct(fixes, '杏仁', '杏子'), true);
    assert.equal(isDistinct(fixes, '同', '同'), false);
    assert.equal(resolveName(readNameFixes(null), '亞森'), '亞森');
});

test('名稱修正：新增、覆蓋、取消', () => {
    let data = applyNameFix({}, { type: 'rename', from: ' 羌廆 ', to: '羌瘣' });
    assert.deepEqual(data.renames, [{ from: '羌廆', to: '羌瘣' }]);
    data = applyNameFix(data, { type: 'rename', from: '羌廆', to: '羌瘣２' });
    assert.deepEqual(data.renames, [{ from: '羌廆', to: '羌瘣２' }]);
    data = applyNameFix(data, { type: 'unrename', from: '羌廆' });
    assert.deepEqual(data.renames, []);
});

test('名稱修正：空白、改成自己、形成循環會被擋下', () => {
    assert.throws(() => applyNameFix({}, { type: 'rename', from: 'A', to: ' ' }), /空白/);
    assert.throws(() => applyNameFix({}, { type: 'rename', from: 'A', to: 'A' }), /一樣/);
    const data = applyNameFix({}, { type: 'rename', from: 'A', to: 'B' });
    assert.throws(() => applyNameFix(data, { type: 'rename', from: 'B', to: 'A' }), /繞回/);
    assert.throws(() => applyNameFix({}, { type: 'distinct', a: 'A', b: 'A' }), /不同的名稱/);
    assert.throws(() => applyNameFix({}, { type: 'oops' }));
});

test('名稱修正：不同角色的標記可以新增、取消；合併兩個名稱時拿掉標記', () => {
    let data = applyNameFix({}, { type: 'distinct', a: '杏子', b: '杏仁' });
    data = applyNameFix(data, { type: 'distinct', a: '杏仁', b: '杏子' });
    assert.deepEqual(data.distinct, [{ a: '杏仁', b: '杏子' }]);
    assert.equal(isDistinct(readNameFixes(data), '杏子', '杏仁'), true);
    const merged = applyNameFix(data, { type: 'rename', from: '杏仁', to: '杏子' });
    assert.deepEqual(merged.distinct, []);
    assert.deepEqual(applyNameFix(data, { type: 'undistinct', a: '杏子', b: '杏仁' }).distinct, []);
});

test('限定角色查詢：預設版本 (官網名單) 優先，since 版本裡別的祭典的角色不會被標錯', () => {
    const pools = readPools({ pools: [
        { pool: '激獸神祭', kind: 'limited', months: ['2023-09'], chars: ['惠比壽', '新角色乙'] },
        { pool: '激獸神祭', kind: 'limited', chars: ['阿露卡'] },
        { pool: '火焰之星', kind: 'limited', chars: ['惠比壽'] },
        { pool: '世代', kind: 'limited', months: ['2023-01'], chars: ['新角色甲', '一', '二', '三'] },
        { pool: '彩獸神祭', kind: 'limited', months: ['2023-01'], chars: ['新角色甲'] }
    ] });
    const limitedOf = buildLimitedLookup(pools);
    assert.equal(limitedOf('惠比壽'), '火焰之星');
    assert.equal(limitedOf('新角色乙'), '激獸神祭');
    assert.equal(limitedOf('新角色甲'), '彩獸神祭');   // 同時出現時名單短的優先
});

test('複刻卡池的 label：讀進來，沒有時是空字串', () => {
    const { readPools } = require('../pools.js');
    const P = readPools({ pools: [
        { pool: 'A・複刻 1', kind: 'collab', rerun: true, label: ' 第1彈 ', chars: ['x'] },
        { pool: 'A', kind: 'collab', chars: ['y'] }
    ] });
    assert.deepEqual(P.map((p) => p.label), ['第1彈', '']);
});

// ---- 角色名稱的同名編號與註記 (抽卡統計、果實分配共用) ----
const { CHARACTER_NOTE_TAGS, splitCharacterName, baseCharacterName, fixCharacterName } = require('../pools.js');

test('註記只有果實分配的四種', () => {
    assert.deepEqual(CHARACTER_NOTE_TAGS, ['同族', '戰型', '擊種', '雙削']);
});

test('拆出同名編號與註記：-2、(擊種)、（同族）、-2(雙削)、前面有空白', () => {
    assert.deepEqual(splitCharacterName('虹夏-2'), { base: '虹夏', suffix: '-2' });
    assert.deepEqual(splitCharacterName('虹夏(擊種)'), { base: '虹夏', suffix: '(擊種)' });
    assert.deepEqual(splitCharacterName('虹夏（同族）'), { base: '虹夏', suffix: '（同族）' });
    assert.deepEqual(splitCharacterName('虹夏-2(雙削)'), { base: '虹夏', suffix: '-2(雙削)' });
    assert.deepEqual(splitCharacterName('虹夏 (戰型)'), { base: '虹夏', suffix: '(戰型)' });
    assert.deepEqual(splitCharacterName('  虹夏  '), { base: '虹夏', suffix: '' });
    // 不是那四種的括號、名稱中間的「-」(後面不是數字)、非字串都不動
    assert.deepEqual(splitCharacterName('虹夏(其他)'), { base: '虹夏(其他)', suffix: '' });
    // 已知：名稱本身以「-數字」結尾 (c0910「P-47」) 也會被當成同名編號，和三份舊副本的規則相同
    assert.deepEqual(splitCharacterName('P-47'), { base: 'P', suffix: '-47' });
    assert.deepEqual(splitCharacterName('X-Y'), { base: 'X-Y', suffix: '' });
    assert.deepEqual(splitCharacterName(null), { base: '', suffix: '' });
    assert.equal(baseCharacterName('虹夏-2(擊種)'), '虹夏');
    assert.equal(baseCharacterName('Two for all α'), 'Two for all α');
});

test('套用名稱修正：保留編號與註記、新名稱的空白拿掉、連續修正、繞回自己、沒有修正', () => {
    const fixes = readNameFixes({ renames: [
        { from: '砲姐', to: '御坂美琴' },
        { from: 'TFA', to: 'Two for all α' },
        { from: 'A', to: 'B' }, { from: 'B', to: 'C' },
        { from: '甲', to: '乙' }, { from: '乙', to: '甲' }
    ] });
    assert.equal(fixCharacterName(fixes, '砲姐'), '御坂美琴');
    assert.equal(fixCharacterName(fixes, '砲姐-2'), '御坂美琴-2');
    assert.equal(fixCharacterName(fixes, '砲姐(擊種)'), '御坂美琴(擊種)');
    assert.equal(fixCharacterName(fixes, '砲姐（同族）'), '御坂美琴（同族）');
    assert.equal(fixCharacterName(fixes, '砲姐-2(雙削)'), '御坂美琴-2(雙削)');
    assert.equal(fixCharacterName(fixes, 'TFA-3'), 'Twoforallα-3');          // 新名稱裡有空白
    assert.equal(fixCharacterName(fixes, 'A-2'), 'C-2');                      // 連續修正
    assert.equal(fixCharacterName(fixes, '甲(戰型)'), '甲(戰型)');            // 繞回自己：原樣
    assert.equal(fixCharacterName(fixes, '御坂 美琴-2'), '御坂 美琴-2');      // 沒有修正：原樣 (空白也不動)
    assert.equal(fixCharacterName(fixes, '-2'), '-2');
    assert.equal(fixCharacterName(null, '砲姐-2'), '砲姐-2');
});

// ---- 共用的角色查詢 (buildCharacterIndex / lookupCharacter) ----
test('角色查詢：名稱、別名、形態查得到；名冊以外的查不到；名稱修正後才查得到；同名只有一隻', () => {
    const P = require('../pools.js');
    const roster = { lastId: 'c0010', characters: [
        { id: 'c0001', name: '約翰・皮耶爾・波魯那雷夫', element: '光', kind: 'collab', aliases: ['皮耶爾・波魯那雷夫'] },
        { id: 'c0002', name: '惠比壽', forms: [{ name: '福運之神 惠比壽', form: '獸神化' }] },
        { id: 'c0003', name: '紫苑', element: '闇', kind: 'collab' },
        { id: '', name: '還沒編號' },
        null
    ] };
    const index = P.buildCharacterIndex(roster);
    const want = (id, name, element, kind, forms = []) => ({ id, name, element, kind, forms });
    assert.deepEqual(P.lookupCharacter(index, '約翰・皮耶爾・波魯那雷夫'), want('c0001', '約翰・皮耶爾・波魯那雷夫', '光', 'collab'));
    assert.deepEqual(P.lookupCharacter(index, ' 皮耶爾 波魯那雷夫 '), want('c0001', '約翰・皮耶爾・波魯那雷夫', '光', 'collab'));
    assert.deepEqual(P.lookupCharacter(index, '福運之神 惠比壽'), want('c0002', '惠比壽', '', '', [{ name: '福運之神 惠比壽', form: '獸神化' }]));
    // 同名編號與註記拿掉再查
    assert.equal(P.lookupCharacter(index, '惠比壽-2').id, 'c0002');
    assert.equal(P.lookupCharacter(index, '惠比壽(同族)').id, 'c0002');
    // 名冊以外 (常駐等)、沒有編號、空的：null
    assert.equal(P.lookupCharacter(index, '一休'), null);
    assert.equal(P.lookupCharacter(index, '還沒編號'), null);
    assert.equal(P.lookupCharacter(index, ''), null);
    assert.equal(P.lookupCharacter(null, '惠比壽'), null);
    // 名稱修正：打錯的名稱修正後才查得到
    assert.equal(P.lookupCharacter(index, '惠比受'), null);
    const fixed = P.buildCharacterIndex(roster, { fixes: P.readNameFixes({ renames: [{ from: '惠比受', to: '惠比壽' }] }) });
    assert.equal(P.lookupCharacter(fixed, '惠比受').id, 'c0002');
    // 同名不同版本 (本家「紫苑」和合作「紫苑」)：名冊只有合作那隻，兩種都回傳它 (已知限制)
    assert.equal(P.lookupCharacter(index, '紫苑').id, 'c0003');
});

test('角色比對鍵與搜尋名稱涵蓋本名、形態和別名，名冊外沿用原名稱', () => {
    const { buildCharacterIndex, characterKey, characterNames, readNameFixes } = require('../pools.js');
    const index = buildCharacterIndex({ characters: [
        { id: 'c0001', name: '惠比壽', forms: [{ name: '福運之神 惠比壽' }, { tr: '譯名' }], aliases: ['阿福', '惠比壽'] }
    ] }, { fixes: readNameFixes({ renames: [{ from: '惠比受', to: '惠比壽' }] }) });
    for (const name of ['惠比壽', '福運之神惠比壽-2（擊種）', '阿福', '惠比受(同族)']) {
        assert.equal(characterKey(index, name), 'cid:c0001');
        assert.deepEqual(characterNames(index, name), ['惠比壽', '福運之神 惠比壽', '阿福']);
    }
    assert.equal(characterKey(index, '一休-2(擊種)'), '一休');
    assert.equal(characterKey(index, '聖德太子'), '聖德太子');
    assert.equal(characterKey(index, '一休-2(擊種)', '一休-2(擊種)'), '一休-2(擊種)');
    assert.deepEqual(characterNames(index, '一休-2(擊種)'), ['一休-2(擊種)']);
    assert.deepEqual(characterNames(null, '惠比壽'), ['惠比壽']);
});

test('名稱顯示：換成形態名、保留同名編號與註記；base、不認得、查不到、沒有那個形態都原樣回傳', () => {
    const P = require('../pools.js');
    const index = P.buildCharacterIndex({ characters: [
        { id: 'c0001', name: '惠比壽', aliases: ['阿福'], forms: [{ form: '神化', tr: '譯神化' }, { name: '福運之神 惠比壽', form: '獸神化' }] },
        { id: 'c0002', name: '沒形態' }
    ] }, { fixes: P.readNameFixes({ renames: [{ from: '惠比受', to: '惠比壽' }] }) });
    const show = (name, mode) => P.displayCharacterName(index, name, mode);
    assert.deepEqual(show('惠比壽', 'final'), { name: '福運之神 惠比壽', translated: false });
    assert.deepEqual(show('惠比壽-2(同族)', '獸神化'), { name: '福運之神 惠比壽-2(同族)', translated: false });
    assert.deepEqual(show('阿福-2', '神化'), { name: '譯神化-2', translated: true });
    assert.deepEqual(show('惠比受', 'final'), { name: '福運之神 惠比壽', translated: false });
    // 原樣回傳 (連空白、別名、打錯的寫法都不動)
    [['阿福', 'base'], ['阿福', undefined], ['阿福', '亂寫'], ['阿福', '真獸神化'], [' 一休 ', 'final'], ['沒形態(擊種)', 'final'], ['', 'final']]
        .forEach(([n, m]) => assert.deepEqual(show(n, m), { name: n, translated: false }, `${n} ${m}`));
    assert.deepEqual(P.displayCharacterName(null, '惠比壽', 'final'), { name: '惠比壽', translated: false });
});

test('名稱顯示：roster.js 轉呼叫 pools.js；實際名冊的結果和搬移前的規則相同', () => {
    const P = require('../pools.js');
    const R = require('../roster.js');
    assert.equal(R.displayForms, P.displayForms);
    assert.equal(R.displayName, P.displayName);
    // 搬移前 (1.9.0) roster.js 的寫法
    const clean = (s) => (typeof s === 'string' ? s.trim() : '');
    const oldName = (c, mode) => {
        const base = { name: clean(c && c.name), translated: false };
        if (!mode || mode === 'base') return base;
        const forms = (c && Array.isArray(c.forms) ? c.forms : []).filter((f) => f && (clean(f.name) || clean(f.tr))
            && (mode === 'final' || clean(f.form) === mode));
        const last = forms[forms.length - 1];
        if (!last) return base;
        return clean(last.name) ? { name: clean(last.name), translated: false } : { name: clean(last.tr), translated: true };
    };
    const roster = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'characters.json'), 'utf8'));
    roster.characters.forEach((c) => P.NAME_MODES.forEach((m) =>
        assert.deepEqual(R.displayName(c, m.value), oldName(c, m.value), `${c.id} ${m.value}`)));
});

test('名稱顯示設定：新鍵優先 (含 base)，沒有才看舊鍵，不認得就 base；選單和 NAME_MODES 一致', () => {
    const P = require('../pools.js');
    const read = (o) => P.readNameMode((k) => (k in o ? o[k] : null));
    const OLD = 'characters_name_mode_v1';
    assert.equal(P.NAME_MODE_KEY, 'ms.shared.nameMode');
    assert.equal(read({}), 'base');
    assert.equal(read({ [OLD]: 'final' }), 'final');
    assert.equal(read({ [OLD]: 'final', 'ms.shared.nameMode': 'base' }), 'base');
    assert.equal(read({ [OLD]: 'final', 'ms.shared.nameMode': '亂寫' }), 'base');
    assert.equal(read({ 'ms.shared.nameMode': '獸神化・改' }), '獸神化・改');
    assert.equal(P.readNameMode(() => { throw new Error('SecurityError'); }), 'base');
    const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'characters.html'), 'utf8');
    const select = html.match(/<select id="name-mode-select"[\s\S]*?<\/select>/)[0];
    assert.deepEqual([...select.matchAll(/<option value="([^"]*)">([^<]*)</g)].map((m) => ({ value: m[1], label: m[2] })), P.NAME_MODES);
});

test('角色查詢：實際的 characters.json 每個名稱都查得回自己', () => {
    const P = require('../pools.js');
    const roster = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'characters.json'), 'utf8'));
    const index = P.buildCharacterIndex(roster);
    roster.characters.forEach((c) => assert.equal(P.lookupCharacter(index, c.name).id, c.id, c.name));
});

test('當前卡池依官網名單之後的最新一期修正，並依首次出現月份決定同月候選', () => {
    const source = 'https://example.test/tips/20260609_ch.html';
    const p = (pool, chars, months = [], url = source) => ({ kind: 'limited', pool, chars, months, source: url });
    const lookup = buildLimitedLookup(readPools({ pools: [
        p('甲祭', ['轉池', '留池', '過期', '同月覆蓋']),
        p('乙祭', []), p('丙祭', []),
        p('無版本', ['無版本角']), p('無來源', ['無來源角'], [], ''), p('同基準月', ['同基準月角']),
        p('世代 2018', ['世代角']),
        p('甲祭', ['新登場'], ['2026-07']),
        p('甲祭', ['轉池', '同月覆蓋'], ['2026-08']),
        p('甲祭', ['留池'], ['2026-08']),
        p('乙祭', ['轉池', '新登場'], ['2026-08', '2026-10']),
        p('丙祭', ['轉池', '新登場', '留池', '同月覆蓋', '無版本角', '無來源角', '同基準月角', '世代角'], ['2026-09', '2026-10']),
        p('同基準月', ['過期'], ['2026-06']), p('無來源', [], ['2026-09']),
        p('世代 2018', [], ['2026-09']),
        p('精選角色', []), p('精選角色', ['轉池', '過期'], ['2026-11']),
        p('聖誕節', ['轉池', '過期'], ['2026-12'])
    ] }));
    for (const [name, pool] of Object.entries({
        轉池: '丙祭', 同月覆蓋: '丙祭', 留池: '甲祭', 新登場: '丙祭', 過期: '甲祭',
        無版本角: '無版本', 無來源角: '無來源', 同基準月角: '同基準月', 世代角: '世代 2018'
    })) assert.equal(lookup(name), pool, name);
});

test('第一次推出依名冊、最早的卡池紀錄、單一年份世代判定', () => {
    const { buildDebutLookup } = require('../pools.js');
    const limited = (pool, chars, months = []) => ({ pool, kind: 'limited', chars, months });
    const collab = (pool, chars, day) => ({ pool, kind: 'collab', chars, source: 'https://example.test/news/' + day + '_ch.html' });
    const pools = readPools({ pools: [
        limited('常設祭', ['已存在', '手填', '官網限定']),
        limited('常設祭', ['已存在', '用世代'], ['2023-02', '2023-04']),
        limited('常設祭', ['太早'], ['2023-03']),
        limited('常設祭', ['新限定'], ['2023-05', '2023-04']),
        limited('聖誕節', ['期間限定', '已存在'], ['2024-12']),
        limited('新系列・複刻 1', ['期間複刻'], ['2022-12']),
        limited('怪物彈珠世代 2018', ['用世代', '只有世代', '合作先複刻']),
        limited('怪物彈珠世代 2013＆2014', ['合併世代']),
        limited('怪物彈珠世代 2019', ['有月份的世代'], ['2024-01']),
        limited('精選角色 DX', ['只有精選'], ['2024-02']),
        collab('作品・複刻 1', ['合作先複刻'], '20230430'),
        collab('作品 第2彈', ['合作新角', '合作先複刻', '手填'], '20230702'),
        { ...collab('跨月作品', ['跨月合作'], '20260827'), match: ['2027-01月+跨月作品', '2026-09月+跨月作品'] }
    ] });
    const lookup = buildDebutLookup(pools, { characters: [
        { id: 'c0001', name: '手填', aliases: ['手填別名'], debut: '2020' }
    ] });
    for (const [name, date, source] of [
        ['手填別名-2(同族)', '2020', 'roster'], ['合作新角-2', '2023-07', 'pool'], ['跨月合作', '2026-09', 'pool'],
        ['新限定', '2023-04', 'pool'], ['期間限定', '2024-12', 'pool'],
        ['用世代', '2018', 'generation'], ['只有世代', '2018', 'generation'],
        ['合作先複刻', '2018', 'generation'], ['已存在', '', ''], ['太早', '', ''],
        ['期間複刻', '', ''], ['合併世代', '', ''], ['有月份的世代', '', ''],
        ['官網限定', '', ''], ['只有精選', '', '']
    ]) assert.deepEqual(lookup(name), { date, source }, name);
    assert.deepEqual(buildDebutLookup(pools)('手填'), { date: '2023-07', source: 'pool' });
});

test('pools.json：2026-12 聖誕節×五等分的新娘 和 五等分的新娘 分開兩池 (20261217_5h)', () => {
    const of = (name) => poolsForEvent(POOLS, name).map((p) => [p.pool, p.chars]);
    const xmas = [['怪物彈珠聖誕節×五等分的新娘', ['中野一花α', '中野二乃α', '中野三玖α', '中野四葉α', '中野五月α']]];
    // 使用者紀錄所在的活動 (清單裡叫「保證1體！…」) 仍然對到聖誕節那池，只有 5 個聖誕角色
    assert.deepEqual(of('2026-12月 保證1體！怪物彈珠聖誕節×五等分的新娘'), xmas);
    assert.deepEqual(of('2026-12月 怪物彈珠聖誕節×五等分的新娘'), xmas);
    assert.deepEqual(of('2026-12月 五等分的新娘'), [['五等分的新娘（2026-12 複刻）', ['中野一花', '中野二乃', '中野三玖', '中野四葉', '中野五月']]]);
    assert.deepEqual(of('2024-10月 超獸神祭×五等分的新娘').filter(([p]) => /五等分/.test(p)).map(([p]) => p), ['五等分的新娘']);
});

test('pools.json：2026 年的獨立復刻轉蛋各自一場活動、一池，主活動不再列出 (2026-12-18 使用者要求)', () => {
    const of = (name) => poolsForEvent(POOLS, name).filter((p) => p.kind === 'collab').map((p) => p.pool);
    const cases = [
        ['2026-10月 《Re:從零開始的異世界生活》第2彈', ['Re:從零開始的異世界生活 第2彈', 'Re:從零開始的異世界生活 第2彈・複刻 1'],
            '2026-10月 怪物彈珠聖誕節 × Re:從零開始的異世界生活', '怪物彈珠聖誕節 × Re:從零開始的異世界生活（2026-10 複刻）'],
        ['2026-09月 Love Live! 系列', ['Love Live! 系列 第2彈'], '2026-09月 Love Live! 系列第1彈', 'Love Live! 系列 第1彈（2026-09 複刻）'],
        ['2026-07月 咒術迴戰', ['咒術迴戰 第3彈', '咒術迴戰 第3彈・複刻 1', '咒術迴戰 第3彈・複刻 2'],
            '2026-07月 STARLIGHT MIRAGE×劇場版 咒術迴戰 0', 'STARLIGHT MIRAGE×劇場版 咒術迴戰 0（2026-07 複刻）'],
        ['2026-04月 激獸神祭×鏈鋸人', ['鏈鋸人 第2彈'], '2026-04月 鏈鋸人 第1彈', '鏈鋸人（2026-04 複刻）'],
        ['2026-01月 葬送的芙莉蓮第二彈', ['葬送的芙莉蓮 第2彈'], '2026-01月 葬送的芙莉蓮第1彈', '葬送的芙莉蓮（2026-01 複刻）']
    ];
    cases.forEach(([main, mainPools, rerun, rerunPool]) => {
        assert.deepEqual(of(main), mainPools, main);
        assert.deepEqual(of(rerun), [rerunPool], rerun);
    });
    // STARLIGHT 那個轉蛋也轉出祭典限定角色
    assert.ok(poolsForEvent(POOLS, '2026-07月 STARLIGHT MIRAGE×劇場版 咒術迴戰 0').some((p) => p.kind === 'limited' && p.pool === 'Starlight Mirage'));
});

test('match "年-月月=名稱"：同年月同名才算；別的年月、名稱只是包含的不算；舊的 "=名稱" 和 "年-月月+關鍵字" 結果不變', () => {
    const pools = readPools({ pools: [
        { pool: '新', kind: 'collab', match: ['2026-12月=五等分的新娘'], chars: ['甲'] },
        { pool: '舊等號', kind: 'collab', match: ['=五等分的新娘'], chars: ['乙'] },
        { pool: '關鍵字', kind: 'collab', match: ['2026-12月+五等分的新娘'], chars: ['丙'] }
    ] });
    const of = (name) => matchingPools(pools, name).map((p) => p.pool);
    assert.deepEqual(of('2026-12月 五等分的新娘'), ['新', '舊等號', '關鍵字']);
    assert.deepEqual(of('2027-12月 五等分的新娘'), ['舊等號']);          // 跨年同名：新寫法不中，舊 "=名稱" 照舊中
    assert.deepEqual(of('2026-11月 五等分的新娘'), ['舊等號']);
    assert.deepEqual(of('2026-12月 保證1體！怪物彈珠聖誕節×五等分的新娘'), ['關鍵字']);   // 只是包含：等號都不中，關鍵字照舊中
    assert.deepEqual(of('五等分的新娘'), ['舊等號']);                     // 活動名稱沒有年月：新寫法不中
    // 合作卡池的月份取得到 (第一次推出用)
    assert.deepEqual(pools[0].match, [['=五等分的新娘', '2026-12月']]);
});

test('合作 ★5（2026-12-18 起收）：9 隻在名冊、屬性和原本屬性表一樣、各期卡池列得出；★4 仍不收', () => {
    const roster = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'characters.json'), 'utf8')).characters;
    const table = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'elements.json'), 'utf8')).elements;
    // 名稱 → [移進名冊前 elements.json 的屬性, 活動名稱]
    const star5 = {
        '城之內＆真紅眼黑龍': ['火', '2025-11月 遊戲王SERIES'], '海馬＆青眼白龍': ['水', '2025-11月 遊戲王SERIES'],
        '遊戲＆沉默的魔術師 LV4': ['闇', '2025-11月 遊戲王SERIES'],
        '羅伊・馬斯坦古': ['火', '2023-02月 鋼之鍊金術師 BROTHERHOOD'], '愛力克兄弟': ['木', '2023-02月 鋼之鍊金術師 BROTHERHOOD'],
        '姚麟': ['闇', '2023-02月 鋼之鍊金術師 BROTHERHOOD'],
        '亞絲娜': ['水', '2023-09月 刀劍神域'], '詩音': ['光', '2023-09月 刀劍神域'], '桐人': ['闇', '2023-09月 刀劍神域']
    };
    Object.entries(star5).forEach(([name, [element, event]]) => {
        const c = roster.find((x) => x.name === name);
        assert.ok(c, `${name} 在名冊`);
        assert.equal(c.element, element, `${name} 屬性不變`);
        assert.ok(!(name in table), `${name} 不在屬性表`);
        assert.ok(poolsForEvent(POOLS, event).some((p) => p.chars.includes(name)), `${event} 列得出 ${name}`);
    });
    // 同一張表的 ★4 仍在屬性表、不在名冊與卡池
    ['孔雀舞＆神鷹女郎三姊妹', '杏子＆黑魔導女孩', '蘭芳', '西莉卡＆莉茲貝特', '莉法'].forEach((name) => {
        assert.ok(!roster.some((x) => x.name === name), `${name} (★4) 不在名冊`);
        assert.ok(name in table, `${name} (★4) 仍在屬性表`);
        assert.ok(!POOLS.some((p) => p.chars.includes(name)), `${name} (★4) 不在卡池`);
    });
});

test('pools.json：2026 年以前的獨立復刻轉蛋各自一場活動，主活動不再列出 (2026-12-18 使用者要求)', () => {
    const of = (name) => poolsForEvent(POOLS, name).filter((p) => p.kind === 'collab').map((p) => p.pool);
    const cases = [
        ['2025-10月 超獸神祭×鬼滅之刃', ['鬼滅之刃 第4彈']],
        ['2025-10月 鬼滅之刃', ['鬼滅之刃（2025-10 複刻）', '鬼滅之刃（2025-10 複刻）・複刻 1', '鬼滅之刃（2025-10 複刻）・複刻 2']],
        ['2025-07月 機動戰士Gundam GQuuuuuuX', ['機動戰士Gundam GQuuuuuuX']],
        ['2025-07月 GUNDAM SERIES', ['GUNDAM SERIES（2025-07 複刻）', 'GUNDAM SERIES（2025-07 複刻）・複刻 1']],
        ['2025-07月 機動戰士GUNDAM SEED FREEDOM', ['機動戰士GUNDAM SEED FREEDOM（2025-07 複刻）']],
        ['2024-10月 GUNDAM SERIES 第二彈', ['GUNDAM SERIES 第2彈', 'GUNDAM SERIES 第2彈・複刻 1']],
        ['2024-10月 機動戰士GUNDAM SEED FREEDOM', ['機動戰士GUNDAM SEED FREEDOM（2024-10 複刻）']],
        ['2024-08月 怪物彈珠暑假 × 魔法少女☆小圓-α-', ['魔法少女☆小圓 夏季造型']],
        ['2024-08月 劇場版 魔法少女☆小圓', ['劇場版 魔法少女☆小圓（2024-08 複刻）']],
        ['2024-02月 機動戰士GUNDAM SEED FREEDOM', ['機動戰士GUNDAM SEED FREEDOM']],
        ['2024-02月 GUNDAM SERIES', ['GUNDAM SERIES（2024-02 複刻）']],
        // 舊活動不改名 (使用者選)，只列咒術第1、2彈；乙骨另成一場
        ['2024-01月 咒術迴戰 & STARLIGHT MIRAGE×劇場版 咒術迴戰 0', ['咒術迴戰 第2彈', '咒術迴戰 第2彈・複刻 1']],
        ['2024-01月 STARLIGHT MIRAGE×劇場版 咒術迴戰 0', ['STARLIGHT MIRAGE×劇場版 咒術迴戰 0']],
        ['2023-09月 怪物彈珠暑假×刀劍神域-α-', ['刀劍神域 夏季造型']],
        ['2023-09月 刀劍神域', ['刀劍神域（2023-09 複刻）', '刀劍神域（2023-09 複刻）・複刻 1']]
    ];
    cases.forEach(([event, pools]) => assert.deepEqual(of(event), pools, event));
    // 兩隻乙骨分開：咒術第3彈是水屬性的 c1004，STARLIGHT 是光屬性的 c0028
    assert.ok(poolsForEvent(POOLS, '2026-07月 咒術迴戰').some((p) => p.chars.includes('現代異能 乙骨憂太')));
    assert.ok(!poolsForEvent(POOLS, '2026-07月 咒術迴戰').some((p) => p.chars.includes('乙骨憂太')));
    assert.ok(poolsForEvent(POOLS, '2024-01月 STARLIGHT MIRAGE×劇場版 咒術迴戰 0').some((p) => p.chars.includes('乙骨憂太')));
});
