const test = require('node:test');
const assert = require('node:assert/strict');
const { parseUnlock, isUnlock, applyUnlocks, collect } = require('../scraper/unlock.js');
const { formatRoster } = require('../roster.js');

const trueForm = '真獸神化';
const kai = '獸神化・改';
const period = '<p>此外，過去推出的期間限定版本角色，這次也會一同換上新姿！</p>';
// 官網公告節錄，略去圖片和顏色樣式。
const samples = [
    ['20260815', '「莫內」8月19日獸神化・改解禁',
        '<h4><span><span>★6 描繪耀眼庭園之覺醒的巨匠 莫內</span><br></span></h4>',
        ['描繪耀眼庭園之覺醒的巨匠 莫內'], kai],
    ['20260829_01', '「阿拉丁」9月2日真獸神化解禁',
        '<h4><span>★6 千夜的宇宙英雄 阿拉丁</span><br></h4><p>▼形態解放所需素材：<br>真獸神玉 x500（「真光神玉」1個能作為「真獸神玉」5個來使用。）</p>',
        ['千夜的宇宙英雄 阿拉丁'], trueForm, '光'],
    ['20261010', '「阿多斯」10月14日真獸神化解禁',
        '<h5><span>★6 眩目的真三鎗士 阿多斯<span></span></span></h5><p>真獸神玉 x500（「真紅神玉」1個能作為「真獸神玉」5個來使用。）</p>',
        ['眩目的真三鎗士 阿多斯'], trueForm, '火'],
    ['20261107', '「蒲公英」11月11日真獸神化解禁',
        '<h4><span>★6 花之國大精靈 蒲公英</span></h4>' + period + '<h4>★6 花之國甘精靈 蒲公英</h4><p>真獸神玉 x500（「真碧神玉」1個能作為「真獸神玉」5個來使用。）</p>',
        ['花之國大精靈 蒲公英', '花之國甘精靈 蒲公英'], trueForm, '木'],
    ['20261128', '「奧丁」12月2日真獸神化解禁',
        '<h5><span>★6 <span>威光主神 奧丁</span></span></h5><p>真獸神玉 x500（「真蒼神玉」1個能作為「真獸神玉」5個來使用。）</p>',
        ['威光主神 奧丁'], trueForm, '水'],
    ['20261205', '「曹操」12月9日獸神化・改解禁',
        '<h4><span>★6 野心熊熊燃燒的超世奸雄 曹操</span><br></h4><p>有關角色的形態變化素材，詳情請參閱遊戲內的說明。</p>',
        ['野心熊熊燃燒的超世奸雄 曹操'], kai],
    ['20261212', '「宮本武藏」12月16日獸神化・改解禁',
        '<h4>★6 開悟的二天一流劍聖 宮本武藏</h4>' + period + '<h4><span>★6 開悟之祝福聖夜的耶誕劍聖 宮本武藏</span></h4>',
        ['開悟的二天一流劍聖 宮本武藏', '開悟之祝福聖夜的耶誕劍聖 宮本武藏'], kai],
    ['20261219', '「茱麗葉」12月23日真獸神化解禁',
        '<h4>★6 死靈羅曼史・茱麗葉</h4>' + period + '<h4>★6 死靈禮物・茱麗葉</h4><p>真獸神玉 x500（「真光神玉」1個能作為「真獸神玉」5個來使用。）</p>',
        ['死靈羅曼史・茱麗葉', '死靈禮物・茱麗葉'], trueForm, '光'],
    ['20261224', '「妲己」12月24日真獸神化解禁',
        '<h5><span>★6 <span>九尾妖狐姬 妲己</span></span></h5><p>而她過去推出的期間限定版本角色，這次也會一同換上新姿！</p>' +
        '<h5><span>★6 <span>九尾聖誕姬 妲己</span></span></h5><p>真獸神玉 x500（「真闇神玉」1個能作為「真獸神玉」5個來使用。）</p><h2>舉行SNS投稿任務！</h2>',
        ['九尾妖狐姬 妲己', '九尾聖誕姬 妲己'], trueForm, '闇']
];

function sample(date) {
    const [, title, html] = samples.find(([id]) => id === date);
    return parseUnlock(html, title);
}

for (const [date, , , names, form, element] of samples) {
    test('解禁公告 ' + date, () => {
        assert.deepEqual(sample(date).map((r) => [r.name, r.form, r.period, r.elements]),
            names.map((n, i) => [n, form, i === 1, element ? [element] : []]));
    });
}

const mixed = parseUnlock(`
<h1>多位角色「獸神化・改」「真獸神化」連環解禁</h1>
<h2>就在今晚！09月27日・「天下五劍」獸神化改解禁！</h2>
<h5>★6 勇武的炎之天下五劍 鬼丸國綱</h5><h5>★6 流麗的水之天下五劍 童子切安綱</h5>
<h5>★6 澄明的風之天下五劍 三日月宗近</h5><h5>★6 友愛的光之天下五劍 大典太光世</h5>
<h5>★6 靜謐的闇之天下五劍 數珠丸恆次</h5>
<h2>2026年09月28日 12:00〜新形態解放角色！</h2><h3>比娜</h3>
<h5>★6 被羈絆環抱的希望器皿 比娜</h5><p>此外，過去推出期間限定版本，這次也會一同換上新姿！</p>
<h5>★6 被新年曙光環抱的希望器皿 比娜</h5>
<h3>奧賽羅</h3><h5>★6 人魔雙界的霸王 奧賽羅<br></h5>
<h2>2026年09月29日 12:00〜新形態解放角色！</h2><h3>達太喵</h3>
<p>▼「達太喵」形態解放所需素材：<br>真獸神玉 x500（「真蒼神玉」1個能作為「真獸神玉」5個來使用。）</p>
<h5>★6 高貴的真法國之王 達太喵</h5><p>此外，過去推出期間限定版本，這次也會一同換上新姿！</p>
<h5>★6 美夢中的真聖誕之王 達太喵</h5>
<h2>2026年09月30日 12:00〜新形態解放角色！</h2><h3>犬塚信乃α　科珈給α　風神雷神α</h3>
<h5>★6 重情重義的婚禮八犬士 犬塚信乃α</h5><h5>★6 與花共舞的大勝禮服新娘戰姬 科珈給α</h5>
<h5>★6 共誓永遠的雙胞胎新娘神 風神雷神α</h5>`);

test('20260927 形態、期間限定和素材不跨段沿用', () => {
    assert.deepEqual(mixed.map((r) => r.form), [kai, kai, kai, kai, kai, '', '', '', trueForm, trueForm, '', '', '']);
    assert.deepEqual(mixed.filter((r) => r.period).map((r) => r.name),
        ['被新年曙光環抱的希望器皿 比娜', '美夢中的真聖誕之王 達太喵']);
    assert.deepEqual(mixed.flatMap((r) => r.elements), ['水', '水']);
    const { results } = applyUnlocks(require('./fixtures/unlock-roster.json'), mixed);
    assert.equal(results[7].review, undefined);   // 奧賽羅不在名冊，看不出形態也不用提醒
    assert.match(results[7].skip, /名冊沒有此版本/);
    assert.deepEqual(results.map((r) => r.id), ['c0257', 'c0270', 'c0285', 'c0300', 'c0311', 'c0376',
        'c0379', undefined, 'c0347', 'c0942', 'c0460', 'c0507', 'c0655']);
});

test('素材說明和任務內的小標不可當成角色，前後形態矛盾不採用', () => {
    const rows = parseUnlock(`<h4>★6 新姿 妲己</h4>
        <p>▼形態解放所需素材：<br>真獸神玉 x500</p>
        <h4>★6 其他角色</h4><h2>投稿任務</h2><h4>★6 獎品</h4>`, '獸神化改解禁');
    assert.deepEqual(rows.map((r) => [r.name, r.form]), [['新姿 妲己', '']]);
});

test('只有疑似的期間限定版，缺少區分版本的段落，交由人工確認', () => {
    const rows = parseUnlock('<h4>★6 死靈禮物・茱麗葉</h4>', '「茱麗葉」真獸神化解禁');
    const roster = { characters: [{ id: 'c0951', kind: 'period', name: '傳遞愛情的聖誕公主 茱麗葉' }] };
    const { data, results } = applyUnlocks(roster, rows);
    assert.deepEqual(data, roster);
    assert.match(results[0].review, /c0951/);
});

test('排除冒險和登場公告，認得無間隔號、一般獸神化與跨行標籤', () => {
    assert.equal(isUnlock('超究極冒險！過關即可解放獸神化'), false);
    assert.equal(isUnlock('可獸神化的角色登場'), false);
    assert.equal(isUnlock('新角色解禁'), false);
    assert.equal(isUnlock('獸神化改解禁'), true);
    const rows = parseUnlock('<h4>★<span>6</span><br>勇者 <span>愛・麗絲</span></h4><p>★6 素材</p><h2>任務</h2><h5>★6 其他角色</h5>', '獸神化解禁');
    assert.deepEqual(rows.map((r) => [r.name, r.form]), [['勇者 愛・麗絲', '獸神化']]);
});

test('從名冊副本移除形態後補回，只有對應角色那幾行變動，重跑不變', () => {
    const roster = structuredClone(require('./fixtures/unlock-roster.json'));
    const ids = ['c0350', 'c0352', 'c0944', 'c0951'];
    for (const c of roster.characters.filter((c) => ids.includes(c.id))) c.forms.pop();
    const rows = ['20261224', '20261212', '20261219'].flatMap(sample);
    const before = formatRoster(roster);
    const { data, results } = applyUnlocks(roster, rows);
    assert.deepEqual(results.map((r) => r.id), ['c0350', 'c0352', undefined, 'c0944', undefined, 'c0951']);
    assert.equal(results.filter((r) => r.skip).length, 2);
    assert.ok(results.every((r) => !r.review));
    const after = formatRoster(data).split('\n');
    assert.equal(before.split('\n').filter((s, i) => s !== after[i]).length, 4);
    assert.equal(formatRoster(roster), before);
    assert.deepEqual(applyUnlocks(data, rows).data, data);
});

test('本名含空白、間隔號或 α，保留編號並取代譯名', () => {
    for (const name of ['阿 明', '阿・明', '阿明α']) {
        const c = { id: 'c9001', name, forms: [{ no: 42, tr: '譯名', form: kai }] };
        if (name.endsWith('α')) c.kind = 'period';
        const rows = parseUnlock('<h5>★6 新稱號 ' + name + '</h5>', '獸神化改解禁');
        const { data } = applyUnlocks({ characters: [c] }, rows);
        assert.deepEqual(data.characters[0], { ...c, forms: [{ no: 42, name: '新稱號 ' + name, form: kai }] });
    }
});

const normal = { id: 'c9001', name: '妲己', element: '闇' };
const [fox, santa] = sample('20261224');
for (const [reason, characters, rows] of [
    ['期間限定段落只有疑似角色', [{ id: 'c9002', kind: 'period', name: '妲己（聖誕版）' }], [santa]],
    ['期間限定不可套用一般版', [normal], [santa]],
    ['多個可能的角色', [normal, { id: 'c9002', name: '別人', aliases: ['妲己'] }], [fox]],
    ['多個期間限定版本', ['新年', '聖誕'].map((n) => ({ id: n, kind: 'period', name: n + ' 妲己' })), [santa]],
    ['混合公告沒有形態依據', [{ id: 'c9002', name: '比娜' }], [mixed[5]]],
    ['屬性矛盾', [{ ...normal, element: '光' }], [fox]],
    ['同形態已有正式名稱', [{ ...normal, forms: [{ form: trueForm, name: '原名' }] }], [fox]],
    ['同批形態衝突', [normal], [fox, { ...fox, name: '另一個 妲己' }]]
]) {
    test('需要確認且不寫入：' + reason, () => {
        const original = structuredClone({ characters });
        const { data, results } = applyUnlocks({ characters }, rows);
        assert.deepEqual(data, original);
        assert.ok(results.every((r) => r.review));
    });
}

test('其他形態已有相同名稱時略過', () => {
    const roster = { characters: [{ ...normal, forms: [{ form: kai, name: fox.name }] }] };
    const { data, results } = applyUnlocks(roster, [fox]);
    assert.deepEqual(data, roster);
    assert.ok(results[0].skip);
});

test('分頁、已讀、間隔、抓取或解析失敗重試', async () => {
    const news = 'https://www.monster-strike.com.tw/news/';
    const link = (id) => '<a class="news-item__link" href="' + id + '.html" data-tracking="公告,一覧,獸神化解禁">';
    const calls = [];
    const waits = [];
    const read = async (url) => {
        calls.push(url.slice(news.length));
        if (url === news) return link(1) + link(2);
        if (url.endsWith('index_2.html')) return link(2) + link(3) + link(4);
        if (url.endsWith('/2.html')) throw new Error('HTTP 503');
        if (url.endsWith('/4.html')) return '';
        return '<h4>★6 稱號 角色</h4>';
    };
    const result = await collect([news + '1.html'], 2, read, (ms) => waits.push(ms));
    assert.deepEqual(calls, ['', '2.html', 'index_2.html', '3.html', '4.html']);
    assert.deepEqual(waits, [1000, 1000, 1000]);
    assert.deepEqual(result.seen, [news + '1.html', news + '3.html']);
    assert.match(result.errors[0], /HTTP 503/);
    assert.match(result.errors[1], /找不到/);
    await assert.rejects(collect([], 1, async () => ''), /列表/);
});

test('公告講一般版、名冊只有 α 版：不同角色，略過不提醒', () => {
    const rows = parseUnlock('<h4>★6 萬物所歸的卡爾克薩塊從者 烏波・薩斯拉</h4>', '「烏波・薩斯拉」11月18日獸神化・改解禁');
    const roster = { characters: [{ id: 'c0689', kind: 'period', name: '烏波・薩斯拉α', forms: [{ name: '社員 烏波・薩斯拉α', form: '獸神化' }] }] };
    const { data, results } = applyUnlocks(roster, rows);
    assert.deepEqual(data, roster);
    assert.equal(results[0].review, undefined);
    assert.match(results[0].skip, /名冊沒有此版本/);
});


// 以下節錄保留公告原本的標題層級和名稱，省略圖片、樣式與部分內文。
const roster = require('./fixtures/unlock-roster.json');
const multiple = '多位角色「獸神化・改」「真獸神化」連環解禁';

test('20250211_jk 拉不會因為潘朵拉含有同一個字就列為疑似角色', () => {
    const rows = parseUnlock('<p>▼「拉」新形態解放日期：</p><p>▼形態解放所需素材：<br>真獸神玉 x500（「真光神玉」1個能作為「真獸神玉」5個來使用。）</p><h5>★6 守護靈魂的太陽神 拉</h5>', multiple);
    const [result] = applyUnlocks(roster, rows).results;
    assert.equal(result.form, trueForm);
    assert.equal(result.skip, '名冊沒有此版本');
    assert.equal(result.review, undefined);
});

test('20250531_jk 紫苑排除合作專屬編號、明標合作和合作別名，跨池仍可比對', () => {
    const rows = parseUnlock('<h5>★6 百花盛開追憶的花之國精靈 紫苑</h5>', '「紫苑」獸神化・改解禁');
    const { data, results } = applyUnlocks(roster, rows);
    assert.deepEqual(data, roster);
    assert.equal(results[0].skip, '名冊沒有此版本');
    assert.equal(results[0].id, undefined);
    const characters = [
        { id: 'a', name: '紫苑', kind: 'collab' },
        { id: 'b', name: '紫苑' },
        { id: 'c', name: '紫苑', aliases: [rows[0].name] }
    ];
    const pools = [{ kind: 'collab', chars: ['a', 'b', 'c'] }, { kind: 'limited', chars: ['a', 'b'] }];
    const mixed = applyUnlocks({ characters }, rows, pools);
    assert.equal(mixed.results[0].id, 'b');
    assert.equal(mixed.data.characters[1].forms[0].name, rows[0].name);
});

const noah = parseUnlock(`
<h4>4月26日・「諾亞」獸神化・改深夜解禁！</h4>
<h5>★6 守護世間生命的救世神 諾亞</h5>
<p>此外，他過去推出的期間限定版本角色，這次也會一同換上新姿！</p>
<h5>★6 守護世間生命的救世神 諾亞 MV</h5>
<h4>4月27日・4月28日！其他角色新形態連環解禁</h4>
<p>▼「乙姬」新形態解放日期：</p><h5>★6 守護蒼海的果敢龍宮凜姬 乙姬</h5>
<p>▼「小紅帽 諾諾」新形態解放日期：</p><h5>★6 魔狼之森的魔法少女 小紅帽 諾諾</h5>
` + period + `<h5>★6 魔狼之森的甜點少女 小紅帽 諾諾</h5>
<p>▼形態解放所需素材：<br>真獸神玉 x500（「真紅神玉」1個能作為「真獸神玉」5個來使用。）</p>`, multiple);

test('20260425_jk 小紅帽素材只在具名日期內共用，乙姬形態不明', () => {
    assert.deepEqual(noah.map((r) => [r.form, r.period, r.elements]), [
        [kai, false, []], [kai, true, []], ['', false, []],
        [trueForm, false, ['火']], [trueForm, true, ['火']]
    ]);
});

test('20260425_jk 諾亞 MV 只補 c0361，無 MV 與有 MV 不能互配', () => {
    const { data, results } = applyUnlocks(roster, noah);
    assert.deepEqual(results.slice(0, 2).map((r) => r.id), ['c0353', 'c0361']);
    const mv = data.characters.find((c) => c.id === 'c0361');
    assert.deepEqual(mv.forms.find((f) => f.form === kai), { form: kai, name: '守護世間生命的救世神 諾亞 MV' });
    assert.deepEqual(data.characters.filter((c, i) => c !== roster.characters[i]), [mv]);
    for (const [row, name] of [[noah[0], '諾亞 MV'], [noah[1], '諾亞'], [noah[1], '所羅門 MV']]) {
        const result = applyUnlocks({ characters: [{ name, id: 'a' }] }, [row]).results[0];
        assert.equal(result.skip, '名冊沒有此版本');
    }
});

test('20240929_jk 烏列爾保留雙形態提醒，真暗神玉只屬於哈梅爾', () => {
    const rows = parseUnlock(`
    <h4>就在今晚！09月29日・「烏列爾」真獸神化解禁！</h4>
    <p>▼「烏列爾」形態解放所需素材：<br>真獸神玉 x500（「真光神玉」1個能作為「真獸神玉」5個來使用。）</p>
    <h5>★6 變革的神之光 烏列爾</h5><h5>★6 變革的神之炎 烏列爾</h5>
    ` + period + `<h5>★6 變革的神之光 烏列爾 MV</h5>
    <h4>09月30日・多位角色新形態連環解禁</h4>
    <h5>★6 冥境之忍 猿飛佐助</h5><h5>★6 狩獵魔劍的孤高劍王 阿拉維</h5>
    <h5>★6 一掃邪惡的豪爽首領 卡拉米蒂・珍</h5><h5>★6 死之魔笛奏者 哈梅爾</h5>
    <p>▼「哈梅爾」形態解放所需素材：<br>真獸神玉 x500（「真暗神玉」1個能作為「真獸神玉」5個來使用。）</p>`, multiple);
    assert.deepEqual(rows.map((r) => r.period), [false, false, true, false, false, false, false]);
    assert.deepEqual(rows.slice(3).map((r) => [r.form, r.elements]), [['', []], ['', []], ['', []], [trueForm, ['闇']]]);
    const { results, data } = applyUnlocks(roster, rows);
    assert.equal(results[0].skip, '名稱已收錄');
    assert.equal(results[1].id, 'c0335');
    assert.match(results[1].review, /同種形態/);
    assert.deepEqual(data, roster);
});

test('20250928_jk 素材在兩個名稱之前也只算給宙斯，拿掉本名則不推定', () => {
    const html = `<p>▼「宙斯」形態解放所需素材：<br>真獸神玉 x500（「真光神玉」1個能作為「真獸神玉」5個來使用。）</p>
    <h5>★6 天空之最高神 宙斯</h5><h5>★6 超越次元的森之英雄 羅賓漢</h5>`;
    assert.deepEqual(parseUnlock(html, multiple).map((r) => [r.form, r.elements]), [[trueForm, ['光']], ['', []]]);
    assert.deepEqual(parseUnlock(html.replace('「宙斯」', ''), multiple).map((r) => r.form), ['', '']);
});

test('20260211_jk MCG 保留完整本名、排除註腳，換人後不繼承版本', () => {
    const rows = parseUnlock(`
    <h4>就在今晚！2月11日・「奇思琪爾・麗菈」真獸神化解禁！</h4>
    <h5>★6 生命的海之少女 奇思琪爾・麗菈</h5>` + period + `
    <h5>★6 生命的海之少女 奇思琪爾・麗菈 MCG<br>＊「生命的海之少女 奇思琪爾・麗菈 MCG」能力跟「生命的海之少女 奇思琪爾・麗菈」一樣。</h5>
    <h4>2月15日開始！多位角色新形態連環解禁</h4>
    <p>▼「奧菲莉婭」新形態解放日期：</p><h5>★6 賜予沉靜之死的惡魔獵人 奧菲莉婭</h5>
    <p>▼「馬爾杜克」新形態解放日期：</p><h5>★6 修復世界的詛咒創造神 馬爾杜克</h5>
    <p>▼「櫻」新形態解放日期：</p><h5>★6 百花盛開高貴的花之國精靈 櫻</h5>`, multiple);
    assert.deepEqual(rows.map((r) => r.period), [false, true, false, false, false]);
    const characters = [{ id: 'a', name: '治癒靈魂的海之少女 奇思琪爾・麗菈 MCG' },
        { id: 'b', name: '敏銳的殺意 傑奇＆海德 MCG' }];
    assert.equal(applyUnlocks({ characters }, rows).results[1].id, 'a');
});

test('20240427_jk 南丁格爾復活節版無候選只略過，有疑似版才提醒', () => {
    const rows = parseUnlock(`<p>▼「南丁格爾」新形態解放日期：</p>
    <h5>★6 療癒世界的提燈聖天使 南丁格爾</h5>` + period + `
    <h5>★6 療癒生命的復活節聖天使 南丁格爾</h5>
    <p>▼「捷芬」新形態解放日期：</p><h5>★6 領受真意的烈火墮天使 捷芬</h5>
    <p>▼「梵谷」新形態解放日期：</p><h5>★6 新時代的激情大畫聖 梵谷</h5>`, '多位角色「獸神化改」連環解禁！');
    assert.deepEqual(rows.map((r) => r.period), [false, true, false, false]);
    const skipped = applyUnlocks(roster, rows).results[1];
    assert.equal(skipped.skip, '名冊沒有此版本');
    assert.equal(skipped.review, undefined);
    const characters = [{ id: 'a', kind: 'period', name: '南丁格爾（復活節版）' }];
    assert.match(applyUnlocks({ characters }, rows).results[1].review, /無法確認期間限定版 a/);
});

test('20250816_jk 同段換成雷德爾即結束林布蘭的期間限定標記', () => {
    const rows = parseUnlock(`<h5>★6 描繪光的大魔法少女 林布蘭</h5>
    <p>此外，過去推出的期間限定版本角色「海灘之魔法少女 林布蘭」「海灘之夜警隊長 林布蘭」，這次也能一同解禁！</p>
    <h5>★6 享受祭典的大魔法少女 林布蘭</h5><h5>★6 身纏思念的決戰聖雷勇者 雷德爾</h5>`,
    '「林布蘭」「雷德爾」8月20日獸神化・改解禁');
    assert.deepEqual(rows.map((r) => r.period), [false, true, false]);
});

test('20250510_jj 兩個包青天都不能指向泰佩絲特', () => {
    const rows = parseUnlock(`<p>「包青天」「泰佩絲特」的「獸神化・改」形態將會在今晚極速解禁，能夠轉換成「淨化靈魂之絕對公正的判官 包青天」及「守護祖國的閃嵐支配者 泰佩絲特」！</p>
    <h5>★6 淨化靈魂之絕對公正的判官 包青天</h5><h5>★6 慰勞心靈之絕對公正的判官 包青天</h5>
    <h5>★6 守護祖國的閃嵐支配者 泰佩絲特</h5>`, '「包青天」「泰佩絲特」5月11日獸神化・改極速解禁');
    const { results, data } = applyUnlocks(roster, rows);
    assert.deepEqual(results.map((r) => r.id), ['c0244', 'c0244', 'c0254']);
    assert.match(results[1].review, /同種形態/);
    assert.deepEqual(data, roster);
});

test('20260712_jk 段落中的所羅門含轉蛋 MV，技能、素材和獎品不收', () => {
    const rows = parseUnlock(`<h3>「所羅門」獸神化・改</h3>
    <p><span>★6 改變命運的睿智魔術王 所羅門</span><br></p>` + period + `
    <p>★6 沉浸於回憶的迎春魔術王 所羅門</p>
    <p>而於2026年07月13日開始的「怪物彈珠世代2019 〜所羅門篇〜」轉蛋活動中，為慶祝「獸神化・改」解禁她的MV版本也會首次登場！</p>
    <p>★6 與自由奪還者的共鬥 所羅門 MV</p>
    <p>★6 素材 所羅門</p><p>★6 獎品 所羅門</p>
    <p>▼致命殺手：<br>對剩餘HP低於50%的敵人，攻擊力提升至1.5倍</p>
    <p>★6 技能 所羅門</p><h2>獎品</h2><p>★6 其他角色</p>`, multiple);
    assert.deepEqual(rows.map((r) => r.name), ['改變命運的睿智魔術王 所羅門', '沉浸於回憶的迎春魔術王 所羅門', '與自由奪還者的共鬥 所羅門 MV']);
    assert.deepEqual(rows.map((r) => r.form), [kai, kai, kai]);
});

test('20260711_jk 骸的段落及 20240914_jk 常★6 小標', () => {
    const rows = parseUnlock('<p>★6 奏響禁忌的哥德恐怖樂團 骸</p>', '「骸」獸神化・改極速閃電解禁');
    const { data } = applyUnlocks(roster, rows);
    assert.deepEqual(data.characters.find((c) => c.id === 'c0260').forms.find((f) => f.form === kai),
        { name: '奏響禁忌的哥德恐怖樂團 骸', form: kai });
    const common = parseUnlock('<h5>常★6 燦爛閃耀的南方之島大女王 卡美哈梅哈</h5>', '「卡美哈梅哈」9月18日獸神化・改解禁');
    assert.deepEqual(common.map((r) => r.name), ['燦爛閃耀的南方之島大女王 卡美哈梅哈']);
});

test('標題提到解禁的轉蛋公告不是解禁公告', () => {
    assert.equal(isUnlock('解禁真獸神化的拉法葉也是轉出對象！　復刻期間限定聖誕節轉蛋再現！'), false);
});
