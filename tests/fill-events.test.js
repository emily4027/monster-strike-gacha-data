// 執行：node --test tests/
// 一次性補上舊活動的結束日與公告連結 (scraper/fill-events.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyFill } = require('../scraper/fill-events.js');

const URL_A = 'https://www.monster-strike.com.tw/news/a.html';

test('只補空的欄位：名稱、開始日、已有的值都不改', () => {
    const events = [
        { event: '2024-09月 激獸神祭', date: '2024-09-11', tag: 'honke' },
        { event: '2024-09月 超獸神祭', date: '2024-09-21', endDate: '2024-09-30', source: 'https://www.monster-strike.com.tw/news/old.html' }
    ];
    const r = applyFill(events, [
        { event: '2024-09月 激獸神祭', date: '2024-09-11', endDate: '2024-09-14', source: URL_A },
        { event: '2024-09月 超獸神祭', date: '2024-09-21', endDate: '2024-10-02', source: URL_A }
    ]);
    assert.deepEqual(r.events[0], { event: '2024-09月 激獸神祭', date: '2024-09-11', tag: 'honke', endDate: '2024-09-14', source: URL_A });
    assert.deepEqual(r.events[1], events[1]);
    assert.equal(r.filled.length, 1);
    assert.equal(events[0].endDate, undefined);   // 不改動傳入的清單
});

test('名稱或開始日對不上、結束日比開始日早、不是官網網址 → 不補', () => {
    const events = [{ event: 'A', date: '2024-01-10' }, { event: 'B', date: '2024-01-10' }];
    const r = applyFill(events, [
        { event: '改過名的活動', date: '2024-01-10', endDate: '2024-01-12', source: URL_A },
        { event: 'A', date: '2024-01-11', endDate: '2024-01-12', source: URL_A },
        { event: 'B', date: '2024-01-10', endDate: '2024-01-09', source: 'https://example.com/x' }
    ]);
    assert.equal(r.skipped.length, 2);
    assert.equal(r.filled.length, 0);
    assert.deepEqual(r.events, events);
});

test('"add": true 的活動：清單沒有同名才新增，已經有或欄位不對就跳過；新的排前面', () => {
    const events = [{ event: '2026-07月 咒術迴戰', date: '2026-07-14', tag: 'collab', source: URL_A }, { event: '2026-01月 舊', date: '2026-01-01' }];
    const add = { event: '2026-07月 STARLIGHT MIRAGE×劇場版 咒術迴戰 0', date: '2026-07-14', endDate: '2026-08-02', tag: 'collab', source: URL_A, add: true };
    const r = applyFill(events, [add, { ...add, event: '2026-07月 咒術迴戰' }, { ...add, event: '2026-07月 缺日期', endDate: '' }]);
    assert.deepEqual(r.added, [{ event: add.event, date: '2026-07-14', endDate: '2026-08-02', tag: 'collab', source: URL_A }]);
    assert.deepEqual(r.skipped.map((s) => s.event), ['2026-07月 咒術迴戰', '2026-07月 缺日期']);
    assert.deepEqual(r.events.map((e) => e.event), ['2026-07月 咒術迴戰', add.event, '2026-01月 舊']);
    assert.equal(r.events[0], r.events.find((e) => e.event === '2026-07月 咒術迴戰'));
    assert.equal(events.length, 2);   // 不改動傳入的清單
    // 再跑一次不會重複
    assert.deepEqual(applyFill(r.events, [add]).added, []);
});
