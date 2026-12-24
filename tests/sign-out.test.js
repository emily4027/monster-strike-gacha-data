// 登出、換帳號：不留前一個帳號的資料，也不漏掉還沒上傳的修改
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { openPage, flush, records } = require('./page-dom.js');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

async function common({ values = {}, note = '', answer = true, signOutOfGoogle = async () => null, beforeSignOut } = {}) {
    const nodes = {}, calls = [];
    const node = (id) => (nodes[id] ||= { addEventListener(_, fn) { this.click = fn; }, removeAttribute() {} });
    const ctx = {
        console: { warn() {}, error() {} }, CharacterPools: {}, Roster: {},
        localStorage: { getItem: (key) => values[key] ?? null, setItem(key, value) { values[key] = value; } },
        confirm: (text) => { calls.push(['confirm', text]); return answer; },
        document: { getElementById: node, querySelector: () => null },
        firebaseAuth: { currentUser: { uid: 'a' } }, db: {},
        firebaseFns: { signOut() {}, onAuthStateChanged: (_, fn) => { ctx.report = fn; } },
        MSShared: {
            PATHS: {}, waitFor: async () => true, unsyncedNote: (uid) => { calls.push(['note', uid]); return note; },
            clearSignedOutData: (own) => calls.push(['clear', own]),
            signOutOfGoogle: (options) => { calls.push(['signOut', options.asked]); return signOutOfGoogle(); }
        }
    };
    vm.runInNewContext(read('js/common.js'), ctx);
    await ctx.Shared.initAuth((user) => calls.push(['user', user && user.uid]), beforeSignOut);
    return { ctx, node, calls, S: ctx.Shared };
}

test('收到沒有人登入時，先清這台電腦的帳號資料再換畫面；登入時不清', async () => {
    const { ctx, calls } = await common();
    ctx.report({ uid: 'a' });
    ctx.report(null);
    assert.deepEqual(calls, [['user', 'a'], ['clear', undefined], ['user', null]]);
});

test('登出只問一次：有沒上傳的修改就合在同一個視窗，取消就不登出', async () => {
    const { node, calls } = await common({ note: '「抽卡統計」還有修改沒存到雲端。', answer: false });
    await node('logout-btn').click();
    assert.equal(calls.length, 2);
    assert.match(calls[1][1], /抽卡統計」還有修改[^]*也會一起登出/);
});

test('登出等待中按鈕停用，沒成功就顯示原因並能再按', async () => {
    let finish;
    const { node, calls } = await common({ signOutOfGoogle: () => new Promise((resolve) => { finish = resolve; }) });
    const clicked = node('logout-btn').click();
    assert.equal(node('logout-btn').disabled, true);
    assert.equal(node('cloudStatusText').textContent, '登出中…');
    await flush();
    finish('還沒登出：登入服務沒有回應');
    await clicked;
    assert.deepEqual(calls.at(-1), ['signOut', true]);
    assert.equal(node('logout-btn').disabled, false);
    assert.equal(node('cloudStatusText').textContent, '還沒登出：登入服務沒有回應');
});

test('登出前先把還在存的存完：沒存成不登出並說明；等的時候換了人也不登出', async () => {
    const page = await common({ beforeSignOut: async () => '還沒登出：沒存到雲端' });
    await page.node('logout-btn').click();
    assert.equal(page.calls.some(([type]) => type === 'signOut'), false);
    assert.equal(page.node('cloudStatusText').textContent, '還沒登出：沒存到雲端');
    assert.equal(page.node('logout-btn').disabled, false);
    const again = await common({ beforeSignOut: async () => { again.ctx.report(null); again.ctx.report({ uid: 'a' }); return ''; } });
    await again.node('logout-btn').click();
    assert.equal(again.calls.some(([type]) => type === 'signOut'), false, '等的時候重新登入同一個帳號');
    const switched = await common({ beforeSignOut: async () => { switched.ctx.firebaseAuth.currentUser = { uid: 'b' }; return ''; } });
    await switched.node('logout-btn').click();
    assert.equal(switched.calls.some(([type]) => type === 'signOut'), false);
});

test('登出等不到回應、期間換了人：舊的說明不蓋到新的人', async () => {
    let finish;
    const { ctx, node } = await common({ signOutOfGoogle: () => new Promise((resolve) => { finish = resolve; }) });
    const clicked = node('logout-btn').click();
    await flush();
    ctx.report({ uid: 'b' });
    ctx.Shared.setStatus('online', '已同步雲端');
    finish('還沒登出');
    await clicked;
    assert.equal(node('cloudStatusText').textContent, '已同步雲端');
});

test('本機紀錄認主人：別的帳號留下的，登出後和讀不到雲端時都不顯示', async () => {
    const rows = [{ id: 1 }];
    const count = async (values, uid) => {
        const { S } = await common({ values: { gachaRecords: JSON.stringify(rows), ...values } });
        return [S.readSignedOutRecords().length, S.readRecordsOnDevice(uid).length];
    };
    assert.deepEqual(await count({}, 'a'), [1, 1]);
    assert.deepEqual(await count({ 'ms.gacha.last_uid': 'a' }, 'a'), [0, 1]);
    assert.deepEqual(await count({ 'ms.gacha.last_uid': 'a' }, 'b'), [0, 0]);
    assert.deepEqual(await count({ gacha_last_uid_v1: 'a' }, 'b'), [0, 0], '還沒搬移的舊鍵名');
    assert.deepEqual(await count({ gacha_last_uid_v1: 'a', 'ms.gacha.migrated': '1' }, 'b'), [1, 1], '搬移後舊鍵名不算');
    assert.deepEqual(await count({ 'ms.gacha.signed_edit': '{"uid":"a"}' }, 'b'), [0, 0]);
});

test('抽到的角色：換帳號時，讀到新帳號之前先清空', async () => {
    let auth, finish;
    const { get } = await openPage('characters', { shared: {
        initAuth: async (fn) => { auth = fn; return true; }, readRecordsOnDevice: (uid) => (uid === 'a' ? records : []),
        readCloudRecords: () => new Promise((resolve) => { finish = resolve; })
    } });
    auth({ uid: 'a' });
    assert.match(get('summary').textContent, /5 種角色/, '本機那份就是自己的，讀取中照樣顯示');
    finish([{ id: 1, date: '2026-12-01', event: 'x', account: '甲', notes: '亞森' }]);
    await flush();
    assert.match(get('summary').textContent, /1 種角色/);
    auth({ uid: 'b' });
    assert.match(get('summary').textContent, /0 種角色/);
    assert.doesNotMatch(get('account-filter').textContent, /甲/);
});

test('抽到的角色：開頁先顯示的是別人的本機紀錄時，登入後馬上清空', async () => {
    let auth;
    const { get } = await openPage('characters', { shared: {
        initAuth: async (fn) => { auth = fn; return true; }, readRecordsOnDevice: () => [],
        readCloudRecords: async () => { throw Error('離線'); }
    } });
    auth({ uid: 'b' });
    assert.match(get('summary').textContent, /0 種角色/);
    await flush();
    assert.match(get('summary').textContent, /0 種角色/);
    assert.doesNotMatch(get('source-notice').textContent, /目前顯示/);
});

test('行事曆：登出、換帳號後不留前一個帳號選過的帳號名', async () => {
    let auth;
    const storage = new Map([['calendar_account_filter_v1', '帳號A']]);
    const { get } = await openPage('calendar', { local: [], shared: {
        storage, initAuth: async (fn) => { auth = fn; return true; }
    } });
    auth({ uid: 'a' });
    await flush();
    assert.equal(get('account-filter').value, '帳號A');
    auth({ uid: 'b' });
    assert.equal(storage.get('calendar_account_filter_v1'), '');
    assert.doesNotMatch(get('account-filter').textContent, /帳號A/);
    storage.set('calendar_account_filter_v1', '別頁登出留下的');
    auth(null);
    assert.equal(storage.get('calendar_account_filter_v1'), '');
});

test('開頁先顯示的紀錄換了主人、筆數又一樣：登入後只顯示自己的', async () => {
    const row = (account) => [{ id: 1, date: '2026-12-11', event: '2026-12月 激獸神祭', tag: 'honke', pulls: 10, account, notes: '亞森' }];
    for (const page of ['characters', 'calendar']) {
        let auth;
        const { get } = await openPage(page, { local: row('甲帳'), shared: {
            initAuth: async (fn) => { auth = fn; return true; }, readRecordsOnDevice: () => row('乙帳'), readCloudRecords: () => new Promise(() => {})
        } });
        assert.match(get('account-filter').textContent, /甲帳/);
        auth({ uid: 'b' });
        assert.match(get('account-filter').textContent, /乙帳/, page);
        assert.doesNotMatch(get('account-filter').textContent, /甲帳/, page);
    }
});

test('行事曆：關掉的活動視窗不留抽卡紀錄', async () => {
    const { get } = await openPage('calendar');
    get('month-list').querySelector('.month-list-item').dispatch('click');
    assert.match(get('event-modal-body').textContent, /帳號A/);
    get('eventModal').dispatch('hidden.bs.modal');
    assert.equal(get('event-modal-body').textContent, '');
});
