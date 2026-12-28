// 執行：node --test tests/
// 官網公告的解析與合併 (scraper/parse.js)。範例 HTML 是照官網的結構簡化的。
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../scraper/parse.js');
const { extractPoolData, splitArticleEvents, planPoolChanges } = require('../scraper/pool-parse.js');

const article = (title, bodyLines) => `<!DOCTYPE html><html><head>
<meta property="og:title" content="${title}｜怪物彈珠">
<script>var x = "轉蛋「腳本裡的字」";</script></head><body><main>
<h1>${title}</h1>
${bodyLines.map((l) => `<p>${l}</p>`).join('\n')}
</main></body></html>`;

test('公告列表：網址、標題、去除重複', () => {
    const html = `
      <a href="/news/20261029_bl.html" class="news-item__link" data-tracking="公告,お知らせ一覧,【藍色監獄×怪物彈珠】合作活動將於11月2日起開跑！">x</a>
      <a href="/news/覇者の塔.html" class="news-item__link" data-tracking="公告,お知らせ一覧,「霸者之塔」A,B">y</a>
      <a href="/news/20261029_bl.html" class="news-item__link" data-tracking="公告,お知らせ一覧,重複">z</a>
      <a href="https://evil.example.com/news/a.html" class="news-item__link" data-tracking="公告,お知らせ一覧,外站">w</a>
      <a class="footerRecommendedBanner__link" href="/news/20261101_01.html">banner</a>`;
    const items = P.parseNewsList(html);
    assert.equal(items.length, 2);
    assert.deepEqual(items[0], { url: 'https://www.monster-strike.com.tw/news/20261029_bl.html', title: '【藍色監獄×怪物彈珠】合作活動將於11月2日起開跑！' });
    assert.equal(items[1].title, '「霸者之塔」A,B');
    assert.ok(items[1].url.startsWith('https://www.monster-strike.com.tw/news/%E8%A6%87'));
});

test('HTML 轉文字：行內標籤不拆行、跳脫字元還原、略過 script', () => {
    const lines = P.htmlToLines('<p>轉蛋「<span>藍色監獄</span>」開跑！</p><div>A&amp;B&#12288;C</div><script>x</script>');
    assert.deepEqual(lines, ['轉蛋「藍色監獄」開跑！', 'A&B C']);
});

test('單日要有完整起訖時間，不能把倒序或不完整的時間當成單日', () => {
    assert.deepEqual(P.parsePeriod('2026年12月29日 00:00～23:59'), { date: '2026-12-29', endDate: '2026-12-29' });
    for (const range of ['23:00～01:00', '00:00～25:00', '～23:59', '00:00～23:5']) {
        assert.equal(P.parsePeriod('2026年12月29日 ' + range), null);
    }
    assert.equal(P.parsePeriod('2026年2月29日 00:00～23:59'), null);
    const single = article('「星空」轉蛋', ['「星空」轉蛋活動', '▼活動期間：', '2026年12月29日 00:00～23:59']);
    assert.equal(P.parseArticle(single, 'u').endDate, '2026-12-29');
});

const names = ['今年最後機會！必出未獲得角色轉蛋', '保證1體！α轉蛋', '2026回顧轉蛋', '彩獸神祭',
    '可抽2次！保證★6全明星大集合感謝轉蛋～跨年日限定～', '全明星大集合感謝After Party 瞄準屬性！保證限定10連轉蛋', '激獸神祭～年底倒數特別篇～'];
const seven = names.map((name, i) => {
    const date = '2026-12-' + [29, 29, 30, 30, 31, 31, 31][i];
    return { event: '2026-12月 ' + name, date, endDate: date, tag: 'honke', source: 'u' };
});
const table = (pool, role) => `<table><tr><th>「${pool}」限定角色</th></tr><tr><td>${role}</td></tr></table>`;
const countdown = '<h1>年末七種轉蛋登場</h1>' + seven.map(({ date }, i) => {
    const day = date.slice(-2);
    const extra = ['', '', '<h3>第1次的「上半年10連轉蛋」</h3><h3>第2次的「下半年10連轉蛋」</h3>',
        table('彩獸神祭', '甲'), table('彩獸神祭', '其他角色'), '', table('激獸神祭', '乙')][i];
    return `<h2>${i === 4 || i === 6 ? '' : '12月' + day + '日限定！'}「${names[i]}」</h2>
        <p>▼活動期間：<br>2026年12月${day}日 00:00～23:59</p>${extra}`;
}).join('') + '<h3>遊戲內優惠活動</h3>▼活動期間：<br>2026年12月31日 00:00～23:59'
    + '<h2>「追憶書庫」</h2>▼活動期間：<br>2026年12月31日 00:00～23:59';

test('多日轉蛋依各自小標題與期間拆場，略過子標題和優惠', () => {
    const first = P.parseArticle(countdown, 'u', '年末七種轉蛋登場');
    assert.deepEqual(first, seven[0]);
    assert.deepEqual(splitArticleEvents(first, extractPoolData(countdown)), seven);
});

test('一般公告提及轉蛋與單日活動期間，不能因此收錄', () => {
    for (const title of ['冒險', '商店販售轉蛋券', '獸神化解禁', '寶珠優惠']) {
        assert.equal(P.parseArticle(article(title, ['轉蛋「春季」的角色', '▼活動期間：', '2026年12月29日 00:00～23:59']), 'u'), null);
    }
});

test('同月祭典不同日另增，重讀不重複，舊場沒貼網址也一樣', () => {
    for (const source of ['old', undefined]) {
        const old = [{ event: seven[3].event, date: '2026-12-06', source }, { event: '2026-12月 激獸神祭', date: '2026-12-11', source }];
        const r = P.mergeEvents(old, seven);
        assert.equal(r.added.length, 7);
        assert.deepEqual(r.updated, []);
        assert.equal(P.mergeEvents(r.events, seven).added.length, 0);
        assert.equal(P.mergeEvents(old, [seven[3]]).added.length, 1);
    }
});

test('清單裡不能有兩場同名：撞名的加上開始日，卡池照樣對得到；手動加的差幾天仍是同一場', () => {
    const old = [{ event: seven[3].event, date: '2026-12-06', source: 'old' }];
    const r = P.mergeEvents(old, seven);
    assert.equal(new Set(r.events.map((e) => e.event)).size, 8);
    const added = r.links.find((l) => l.scraped === seven[3]).event;
    assert.equal(added.event, '2026-12月 彩獸神祭 (12/30)');
    assert.equal(P.dailySection(extractPoolData(countdown), added).name, '彩獸神祭');
    const manual = P.mergeEvents([{ event: seven[3].event, date: '2026-12-28' }], [seven[3]]);
    assert.deepEqual([manual.added.length, manual.updated[0].source], [0, 'u']);
});

test('多場各用自己的表，同月不同名單與分不出的表只標記', () => {
    const pools = ['彩獸神祭', '激獸神祭'].map(pool => ({ pool, kind: 'limited', months: ['2026-12'], chars: ['甲'] }));
    const data = extractPoolData(countdown);
    const plan = planPoolChanges({ pools }, seven.map(event => ({ event, data })));
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.flags.map(f => f.event), seven.filter((_, i) => i !== 3).map(e => e.event));
    assert.match(plan.flags.at(-1).message, /乙.*手動處理/);
});

test('同網址各自補日期，回補同名不同日的祭典不共用配對結果', () => {
    const events = seven.map(e => ({ ...e, endDate: '' }));
    assert.deepEqual(P.fillEndDates(events, seven).events, seven);
    const { buildItems } = require('../scraper/backfill.js');
    const old = { ...seven[3], date: '2026-12-06', source: '' };
    const rows = [old, ...seven.map(e => ({ ...e, source: '' }))];
    const result = buildItems(rows, [{ scraped: seven[0], data: extractPoolData(countdown) }], '2026-12-01');
    assert.equal(result.matched, 7);
    assert.deepEqual(result.flags.map(f => f.event), [old.event]);
});

test('不借用下一層優惠的期間，也不把一般公告的轉蛋小標題當活動', () => {
    const period = '▼活動期間：<br>2026年12月29日 00:00～23:59';
    const body = ['<h2>「甲轉蛋」</h2>', period, '<h2>「乙轉蛋」</h2>', '<h3>優惠</h3>', period];
    assert.equal(P.parseArticle(article('兩種轉蛋', body), 'u'), null);
    assert.equal(P.parseArticle(article('轉蛋券商店販售', body.filter(l => !l.includes('優惠'))), 'u'), null);
});

test('期間：各種寫法', () => {
    assert.deepEqual(P.parsePeriod('2026年11月2日（一）12:00～11月14日（六）11:59'), { date: '2026-11-02', endDate: '2026-11-14' });
    assert.deepEqual(P.parsePeriod('2026年10月30日 12:00〜11月05日 11:59'), { date: '2026-10-30', endDate: '2026-11-05' });
    assert.deepEqual(P.parsePeriod('2026年11月03日 18:00～2027年01月02日 11:59'), { date: '2026-11-03', endDate: '2027-01-02' });
    assert.deepEqual(P.parsePeriod('2026年12月28日 12:00～1月4日 11:59'), { date: '2026-12-28', endDate: '2027-01-04' });
    assert.equal(P.parsePeriod('版本更新完成後〜2026年11月15日 03:59'), null);
    assert.equal(P.parsePeriod('2026年11月11日 12:00～'), null);
});

test('期間：優先轉蛋活動期間，販售期間不算', () => {
    const lines = ['▼販售期間：', '2026年10月29日 19:00～11月05日 11:59', '▼活動期間：', '2026年10月30日 12:00〜11月05日 11:59'];
    assert.deepEqual(P.findPeriod(lines), { date: '2026-10-30', endDate: '2026-11-05' });
    const collab = ['▼活動期間：', '2026年11月01日 00:00～11月08日 23:59', '▼轉蛋活動期間：', '2026年11月2日（一）12:00～11月14日（六）11:59'];
    assert.deepEqual(P.findPeriod(collab), { date: '2026-11-02', endDate: '2026-11-14' });
    assert.equal(P.findPeriod(['▼販售期間：', '2026年11月01日 04:00～11月10日 03:59']), null);
});

test('轉蛋名稱：標題角色名不會被選到', () => {
    assert.equal(P.findGachaName('全新限定角色「馬克士威」登場！　「彩獸神祭」11月7日', '舉辦「彩獸神祭」轉蛋活動！'), '彩獸神祭');
    assert.equal(P.findGachaName('全新限定角色「卡古雅」登場！　「超獸神祭」10月30日', '可抽轉蛋「超獸神祭 -特別版-」10連×3次'), '超獸神祭');
    assert.equal(P.findGachaName('【藍色監獄×怪物彈珠】合作活動將於11月2日起開跑！', '轉蛋「藍色監獄」開跑！'), '藍色監獄');
    assert.equal(P.findGachaName('新活動', '全新「銀河冒險 II」轉蛋活動，將於…'), '銀河冒險 II');
    assert.equal(P.findGachaName('「蒲公英」11月11日真獸神化解禁', '蒲公英將解禁'), null);
});

test('標籤判斷', () => {
    assert.equal(P.guessTag('【藍色監獄×怪物彈珠】合作活動', '藍色監獄'), 'collab');
    assert.equal(P.guessTag('【怪物彈珠×黃泉使者】', '黃泉使者'), 'collab');
    assert.equal(P.guessTag('登入就送！免費10連', '免費10連轉蛋'), 'free');
    assert.equal(P.guessTag('「彩獸神祭」11月7日', '彩獸神祭'), 'honke');
    assert.equal(P.guessTag('怪物彈珠網路商店免費贈送10個真獸神玉！　「彩獸神祭」12月6日震撼登場！', '彩獸神祭'), 'honke');
    assert.equal(P.guessTag('每日1次免費轉蛋登場', '新春轉蛋'), 'free');
    assert.equal(P.guessTag('登入就能抽！', '感謝轉蛋'), 'free');
});

test('解析公告：轉蛋活動', () => {
    const html = article('【藍色監獄×怪物彈珠】合作活動將於11月2日起開跑！', [
        '▼活動期間：', '2026年11月01日 00:00～11月08日 23:59',
        '轉蛋「<strong>藍色監獄</strong>」開跑！',
        '▼轉蛋活動期間：', '2026年11月2日（一）12:00～11月14日（六）11:59'
    ]);
    assert.deepEqual(P.parseArticle(html, 'https://www.monster-strike.com.tw/news/20261029_bl.html'), {
        event: '2026-11月 藍色監獄',
        date: '2026-11-02',
        endDate: '2026-11-14',
        tag: 'collab',
        source: 'https://www.monster-strike.com.tw/news/20261029_bl.html'
    });
});

test('解析公告：不是轉蛋活動、排除的活動、沒有期間', () => {
    const quest = article('「霸者之塔」11月7日登場', ['▼活動期間：', '2026年11月07日 12:00～12月01日 11:59']);
    assert.equal(P.parseArticle(quest, 'u'), null);
    const gift = article('11月「禮物轉蛋」活動登場', ['「禮物轉蛋」轉蛋活動', '▼活動期間：', '2026年11月01日 04:00～12月01日 03:59']);
    assert.equal(P.parseArticle(gift, 'u'), null);
    const noPeriod = article('「新轉蛋」登場', ['「新轉蛋」轉蛋活動即將舉辦']);
    assert.equal(P.parseArticle(noPeriod, 'u'), null);
});

test('合併：新增、補結束日、不重複、不改手動設定', () => {
    const existing = [
        { event: '2026-11月 藍色監獄', date: '2026-11-02', tag: 'collab' },
        { event: '2026-11月 彩獸神祭', date: '2026-11-07', endDate: '2026-11-10', tag: 'honke', aliases: ['舊名'] },
        { event: '2026-10月 黃泉使者', date: '2026-10-16', tag: 'collab', source: 'https://x/tk' }
    ];
    const scraped = [
        { event: '2026-11月 藍色監獄', date: '2026-11-02', endDate: '2026-11-14', tag: 'collab', source: 'https://x/bl' },
        { event: '2026-11月 彩・獸神祭', date: '2026-11-07', endDate: '2026-11-09', tag: 'free', source: 'https://x/sai' },
        { event: '2026-10月 黃泉使者', date: '2026-10-16', endDate: '2026-11-05', tag: 'collab', source: 'https://x/tk' },
        { event: '2026-11月 銀河冒險 II', date: '2026-11-02', endDate: '2026-11-15', tag: 'honke', source: 'https://x/ga' },
        null
    ];
    const { events, added, updated } = P.mergeEvents(existing, scraped);
    assert.deepEqual(added.map((e) => e.event), ['2026-11月 銀河冒險 II']);
    assert.deepEqual(updated.map((e) => e.event), ['2026-11月 藍色監獄', '2026-11月 彩獸神祭']);
    const blue = events.find((e) => e.event === '2026-11月 藍色監獄');
    assert.equal(blue.endDate, '2026-11-14');
    assert.equal(blue.source, 'https://x/bl');
    const sai = events.find((e) => e.event === '2026-11月 彩獸神祭');
    assert.equal(sai.endDate, '2026-11-10');     // 已有結束日，不改
    assert.equal(sai.tag, 'honke');              // 手動設定的標籤不改
    assert.deepEqual(sai.aliases, ['舊名']);
    assert.equal(events.find((e) => e.event === '2026-10月 黃泉使者').endDate, undefined);   // 抓過的公告跳過
    assert.equal(events.length, 4);
    assert.equal(events[0].date, '2026-11-07');   // 新的在前
    assert.equal(existing[0].endDate, undefined); // 不改到傳入的陣列
    assert.ok(added.every((e) => Object.values(e).every((v) => v !== undefined)));   // Firestore 不接受 undefined
});

test('比對名稱：同一天、名稱互相包含', () => {
    assert.ok(!P.sameEvent({ event: '2026-11月 銀河冒險 II', date: '2026-11-02' }, { event: '2026-11月 藍色監獄', date: '2026-11-02' }));
    assert.ok(P.sameEvent({ event: '2026-10月 《Re:從零開始的異世界生活》第2彈', date: '2026-10-01' }, { event: '2026-10月 Re：從零開始的異世界生活', date: '2026-10-01' }));
    assert.ok(!P.sameEvent({ event: '2026-11月 藍色監獄', date: '2026-11-02' }, { event: '2026-11月 藍色監獄', date: '2026-11-03' }));
});

test('轉蛋名稱：標題只有祭典名稱的公告、機率說明不是名稱', () => {
    const lines = ['▼活動期間：', '2023年10月30日（一）12:00～11月3日（五）11:59', '「超獸神祭」限定角色登場'];
    const html = lines.map((l) => `<p>${l}</p>`).join('');
    const a = P.parseArticle(html, 'https://www.monster-strike.com.tw/news/x.html', '充填魔力實現純白心願！　10月30日「超獸神祭」全新限定震撼登場');
    assert.equal(a.event, '2023-10月 超獸神祭');
    const b = P.parseArticle(html.replace('「超獸神祭」限定角色登場', '初次單抽・10連轉蛋「★5或以上角色的出現機率」24％！'),
        'https://www.monster-strike.com.tw/news/y.html', '初次單抽・10連轉蛋「★5或以上角色的出現機率」24％！　「MIDNIGHT PARTY」4月21日隆重登場');
    assert.equal(b.event, '2023-10月 MIDNIGHT PARTY');
});

test('比對名稱：第二彈和第2彈視為相同', () => {
    assert.equal(P.matchKey('2026-01月 葬送的芙莉蓮第二彈'), P.matchKey('2026-01月 葬送的芙莉蓮第2彈'));
});

test('貼上的公告：只補空的結束日，其他活動和欄位不動', () => {
    const url = 'https://www.monster-strike.com.tw/news/a.html';
    const events = [
        { event: 'A', date: '2026-11-07', source: url, tag: 'free' },
        { event: 'B', date: '2026-11-07', endDate: '2026-11-09', source: 'https://www.monster-strike.com.tw/news/b.html' },
        { event: 'C', date: '2026-11-07' }
    ];
    const r = P.fillEndDates(events, [{ source: url, endDate: '2026-11-20' }, { source: 'https://www.monster-strike.com.tw/news/b.html', endDate: '2026-11-30' }]);
    assert.deepEqual(r.events[0], { event: 'A', date: '2026-11-07', source: url, tag: 'free', endDate: '2026-11-20' });
    assert.deepEqual(r.events.slice(1), events.slice(1));
    assert.equal(r.filled.length, 1);
    assert.equal(P.fillEndDates(events, [{ source: url, endDate: '2026-11-01' }]).filled.length, 0);   // 比開始日早：不補
});

test('合併：同一篇公告拆成好幾場活動 → 名稱互相包含也各自新增；清單已有其中一場時只補其他場', () => {
    const src = 'https://x/5h';
    const xmas = { event: '2026-12月 怪物彈珠聖誕節×五等分的新娘', date: '2026-12-18', endDate: '2027-01-02', tag: 'collab', source: src };
    const quint = { event: '2026-12月 五等分的新娘', date: '2026-12-18', endDate: '2027-01-02', tag: 'collab', source: src };
    // 第一次讀到：兩場都新增 (短的排前面也一樣)
    const first = P.mergeEvents([], [quint, xmas]);
    assert.deepEqual(first.added.map((e) => e.event).sort(), [quint.event, xmas.event].sort());
    assert.deepEqual(first.links.map((l) => [l.scraped.event, l.event.event]).sort(), [[quint.event, quint.event], [xmas.event, xmas.event]].sort());
    // 清單已經有這篇公告的活動 (之前用保證1體那個名稱新增的)：不改名、不重複，只補「五等分的新娘」
    const existing = [{ event: '2026-12月 保證1體！怪物彈珠聖誕節×五等分的新娘', date: '2026-12-18', endDate: '2027-01-02', tag: 'collab', source: src }];
    const again = P.mergeEvents(existing, [xmas, quint]);
    assert.deepEqual(again.added.map((e) => e.event), [quint.event]);
    assert.deepEqual(again.updated, []);
    assert.equal(again.events.length, 2);
    assert.equal(again.links.find((l) => l.scraped === xmas).event.event, existing[0].event);   // 卡池用清單裡的名稱
    // 兩場都已經在清單：什麼都不做
    assert.deepEqual(P.mergeEvents(again.events, [xmas, quint]).added, []);
    // 單一場活動的公告：清單已有同來源 (管理員改過名) 照舊跳過
    const single = P.mergeEvents([{ event: '改過的名稱', date: '2026-12-18', source: 'https://x/one' }], [{ ...quint, source: 'https://x/one' }]);
    assert.deepEqual(single.added, []);
});

test('合併：同篇拆出的活動先比完全相同的名稱 (清單只有短名稱那場時，不會被長名稱搶走再重複新增)', () => {
    const src = 'https://x/jj';
    const main = { event: '2026-07月 咒術迴戰', date: '2026-07-14', endDate: '2026-08-02', tag: 'collab', source: src };
    const star = { event: '2026-07月 STARLIGHT MIRAGE×劇場版 咒術迴戰 0', date: '2026-07-14', endDate: '2026-08-02', tag: 'collab', source: src };
    const r = P.mergeEvents([{ ...main }], [main, star]);
    assert.deepEqual(r.added.map((e) => e.event), [star.event]);
    assert.equal(r.events.filter((e) => e.event === main.event).length, 1);
    assert.equal(r.links.find((l) => l.scraped === star).event.event, star.event);
    // 管理員手動建、沒貼公告的短名稱活動：補上來源，長名稱那場新增
    const x = { event: '2027-03月 作品X', date: '2027-03-01', endDate: '2027-03-10', tag: 'collab', source: 'https://x/x' };
    const xx = { ...x, event: '2027-03月 超獸神祭×作品X' };
    const r2 = P.mergeEvents([{ event: x.event, date: x.date }], [xx, x]);
    assert.deepEqual(r2.added.map((e) => e.event), [xx.event]);
    assert.equal(r2.events.find((e) => e.event === x.event).source, 'https://x/x');
});

test('同一篇公告兩場活動：依名稱對回自己那場，對不到名稱才只比網址', () => {
    const events = [{ event: 'A×B', source: 'u' }, { event: 'B', source: 'u' }, { event: 'C', source: 'v' }];
    assert.equal(P.findEvent(events, { event: 'B', source: 'u' }), events[1]);
    assert.equal(P.findEvent(events, { event: '改名後', source: 'u' }), events[0]);
    assert.equal(P.findEvent(events, { event: 'B', source: 'x' }), undefined);
});

test('最近一篇轉蛋公告距今幾天', () => {
    const url = (d) => `https://www.monster-strike.com.tw/news/${d}_01.html`;
    assert.equal(P.daysSinceLatest([url('20261201'), url('20261220'), 'https://x/tips'], '2026-12-31'), 11);
    assert.equal(P.daysSinceLatest([], '2026-12-31'), null);
});

test('「寶珠大增量祭」是賣寶珠的活動，不算轉蛋', () => {
    assert.equal(P.parseArticle(article('「寶珠大增量祭」登場', ['▼活動期間：', '2026年11月01日 04:00～12月01日 03:59']), 'u'), null);
});
