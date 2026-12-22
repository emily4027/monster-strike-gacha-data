const test = require('node:test');
const assert = require('node:assert/strict');
const { openPage, events, flush } = require('./page-dom');
const calendar = options => openPage('calendar', options);
const user = { uid: 'demo' };

test('公開雲端活動與本機紀錄分開標示，匿名範例合計與帳號抽數正確', async () => {
    const { get } = await calendar();
    assert.equal(get('events-source').textContent, '活動清單　雲端・8 場');
    assert.equal(get('records-source').textContent, '抽卡紀錄　本機・全部帳號');
    const account = get('account-filter');
    for (const [name, total] of [['all', 280], ['帳號A', 120], ['帳號B', 160]]) {
        account.value = name;
        account.dispatch('change');
        const count = () => get('month-list').querySelectorAll('.month-list-pulls')
            .reduce((sum, n) => sum + parseInt(n.textContent, 10), 0);
        const december = count();
        get('prev-month').dispatch('click');
        assert.equal(december + count(), total);
        get('next-month').dispatch('click');
    }
});

test('備援活動、本機無紀錄時強制顯示全部', async () => {
    const { get } = await calendar({ local: [], shared: { loadEvents: async () => ({ events, source: 'fallback' }) } });
    assert.equal(get('events-source').textContent, '活動清單　備援資料・8 場');
    assert.equal(get('records-source').textContent, '抽卡紀錄　本機・尚無紀錄');
    assert.equal(get('show-all-events').checked, true);
    assert.equal(get('show-all-events').disabled, true);
    assert.equal(get('month-list').children.length, 6);
});

test('免費、進行中、未來和有抽數的活動保留，跨週色條與今天標記正確', async () => {
    const list = [events[0], events[2], { event: '已結束', date: '2026-12-01' },
        { event: '跨週', date: '2026-12-17', endDate: '2026-12-22' },
        { event: '未來', date: '2026-12-25' }];
    const { get } = await calendar({ shared: { loadEvents: async () => ({ events: list, source: 'cloud' }) } });
    assert.equal(get('show-all-events').checked, false);
    assert.deepEqual(get('month-list').querySelectorAll('.month-list-name').map(n => n.textContent).sort(),
        ['激獸神祭', '彩獸神祭', '跨週', '未來'].sort());
    const weeks = get('calendar-weeks');
    assert.equal(weeks.querySelector('.continues-after').style.gridColumn, '5 / span 3');
    assert.equal(weeks.querySelector('.continues-before').style.gridColumn, '1 / span 3');
    const today = weeks.querySelectorAll('.day-number').filter(n => n.attributes['aria-current'] === 'date');
    assert.deepEqual(today.map(n => n.attributes['aria-label']), ['2026-12-19']);
});

function assertNoPullLabels(document) {
    for (const selector of ['.event-bar', '.month-list-item']) {
        const buttons = document.querySelectorAll(selector);
        assert.ok(buttons.length);
        for (const button of buttons) assert.doesNotMatch(button.attributes['aria-label'], /\d+ 抽/);
    }
}

test('活動視窗關閉時焦點跟著版面切換回同一活動', async () => {
    const { get, document, media } = await calendar();
    const item = document.querySelectorAll('.month-list-item').at(-1);
    const bar = document.querySelectorAll('.event-bar').find(b => b.dataset.event === item.dataset.event);
    item.dispatch('click');
    media.matches = false;
    get('eventModal').dispatch('hidden.bs.modal');
    assert.equal(document.activeElement, bar);
    bar.dispatch('click');
    media.matches = true;
    get('eventModal').dispatch('hidden.bs.modal');
    assert.equal(document.activeElement, item);
});

test('個人雲端失敗時不誤報同步或空紀錄，卡池空結果結束載入', async () => {
    const { get, document } = await calendar({ user, shared: { readCloudRecords: async () => { throw Error(); } } });
    assert.equal(get('cloudStatusText').textContent, '雲端紀錄讀取失敗');
    assert.equal(get('records-source').textContent, '抽卡紀錄　讀取失敗・僅顯示活動');
    assertNoPullLabels(document);
    const trigger = get('month-list').querySelector('.month-list-item');
    trigger.dispatch('click');
    const body = get('event-modal-body').textContent;
    assert.match(body, /目前沒有這期的卡池資料。/);
    assert.match(body, /暫時無法顯示抽數/);
    assert.doesNotMatch(body, /雲端沒有|已同步|正在讀取/);
    get('eventModal').dispatch('hidden.bs.modal');
    assert.equal(document.activeElement, trigger);
});

test('網址活動與別名均可跨月開窗，找不到時依有效日期切月並提示', async () => {
    const shared = { loadEvents: async () => ({ source: 'cloud', events: [
        { event: '新版', aliases: ['舊版'], date: '2026-11-01' }
    ] }) };
    for (const name of ['新版', '舊版']) {
        const { get, document } = await calendar({ shared, search: '?event=' + encodeURIComponent(name) });
        assert.match(get('month-title').textContent, /11 月/);
        assert.equal(get('event-modal-title').textContent, '新版');
        get('eventModal').dispatch('hidden.bs.modal');
        assert.equal(document.activeElement, get('month-title'));
    }
    const { get } = await calendar({ search: '?event=missing&date=2025-03-01' });
    assert.match(get('month-title').textContent, /2025 年 3 月/);
    assert.match(get('toast-message').textContent, /missing/);
    assert.equal(get('calendar-empty').textContent, '這個月沒有活動。');
});

test('卡池非同步完成不覆蓋管理員正在輸入的表單', async () => {
    let finish;
    const { get } = await calendar({ admin: true, shared: { loadPools: () => new Promise(resolve => { finish = resolve; }) } });
    get('month-list').querySelector('.month-list-item').dispatch('click');
    const body = get('event-modal-body');
    assert.match(body.textContent, /正在讀取卡池/);
    body.querySelector('.admin-bar').firstChild.dispatch('click');
    const form = body.querySelector('.event-edit-form');
    form.querySelector('input').value = '編輯中';
    finish([]);
    await flush();
    assert.equal(body.firstChild, form);
    assert.equal(form.querySelector('input').value, '編輯中');
});

test('編輯活動到一半關閉視窗會先問，沒改過或不在編輯就直接關', async () => {
    const asked = [];
    let answer = false;
    const { get } = await calendar({ admin: true, globals: { confirm: (text) => { asked.push(text); return answer; } } });
    get('month-list').querySelector('.month-list-item').dispatch('click');
    const hide = () => { let stopped = false; get('eventModal').dispatch('hide.bs.modal', { preventDefault() { stopped = true; } }); return stopped; };
    assert.equal(hide(), false);
    const body = get('event-modal-body');
    body.querySelector('.admin-bar').firstChild.dispatch('click');
    assert.equal(hide(), false);
    assert.equal(asked.length, 0);
    body.querySelector('.event-edit-form').querySelector('input').value = '改到一半';
    assert.equal(hide(), true);
    answer = true;
    assert.equal(hide(), false);
    assert.equal(asked.length, 2);
});

test('月份選單保留年份與月份焦點，Esc 復原，開窗時不套用方向鍵', async () => {
    const { get, document } = await calendar();
    const title = get('month-title');
    const key = key => document.dispatch('keydown', { key });
    title.dispatch('click');
    assert.equal(document.activeElement, get('month-picker').querySelector('.selected'));
    key('ArrowRight');
    assert.match(title.textContent, /12 月/);
    get('month-picker').querySelector('.month-picker-head').firstChild.dispatch('click');
    assert.equal(document.activeElement.attributes['aria-label'], '上一年');
    key('Escape');
    assert.equal(document.activeElement, title);
    assert.equal(get('month-picker').hidden, true);
    key('ArrowLeft');
    assert.match(title.textContent, /11 月/);
    key('ArrowRight');
    assert.match(title.textContent, /12 月/);
    title.dispatch('click');
    get('month-picker').querySelector('.selected').dispatch('click');
    assert.equal(document.activeElement, title);
    get('month-list').querySelector('.month-list-item').dispatch('click');
    key('ArrowRight');
    assert.match(title.textContent, /12 月/);
});

test('活動清單失敗時桌機與手機顯示錯誤，雲端空紀錄與登入失效分開呈現', async () => {
    const { get } = await calendar({ user, shared: {
        readCloudRecords: async () => [], loadEvents: async () => ({ events: [], source: '' })
    } });
    assert.match(get('calendar-empty').textContent, /無法讀取/);
    assert.equal(get('month-list').textContent, get('calendar-empty').textContent);
    assert.equal(get('records-source').textContent, '抽卡紀錄　雲端・尚無紀錄');
    const offline = await calendar({ shared: { initAuth: async () => false } });
    assert.equal(offline.get('cloudStatusText').textContent, '登入暫時無法使用');
});

test('登入讀取中不顯示前一份抽數，登出後遲到的結果不取代本機狀態', async () => {
    let auth, finish;
    const { get, document } = await calendar({ shared: {
        initAuth: async fn => { auth = fn; return true; },
        readCloudRecords: () => new Promise(resolve => { finish = resolve; })
    } });
    get('month-list').querySelector('.month-list-item').dispatch('click');
    auth(user);
    assert.equal(get('show-all-hint').textContent, '正在讀取抽卡紀錄…');
    assert.equal(get('month-list').querySelectorAll('.month-list-pulls').length, 0);
    assertNoPullLabels(document);
    auth(null);
    finish([]);
    await flush();
    assert.equal(get('cloudStatusText').textContent, '未登入・僅存本機');
    assert.equal(get('records-source').textContent, '抽卡紀錄　本機・全部帳號');
    get('eventModal').dispatch('hidden.bs.modal');
    assert.equal(document.activeElement, get('month-list').querySelector('.month-list-item'));
});
