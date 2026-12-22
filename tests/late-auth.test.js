// 登入服務逾時：整頁共用同一次結果，晚到交給 MSShared.recoverLateLogin
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('逾時後才載入：後面的讀取也當作沒登入，登入鈕維持停用', async () => {
    const login = { disabled: false, addEventListener() {} };
    let waits = 0, late = 0;
    const ctx = {
        console: { warn() {}, error() {} }, CharacterPools: {}, Roster: {},
        MSShared: { PATHS: {}, waitFor: async () => { waits += 1; return false; }, recoverLateLogin() { late += 1; } },
        document: { getElementById: () => login, querySelector: () => null },
    };
    vm.runInNewContext(read('js/common.js'), ctx);
    assert.equal(await ctx.Shared.waitForFirebase(), false);
    Object.assign(ctx, { firebaseAuth: {}, db: {}, firebaseFns: {} });
    assert.equal(await ctx.Shared.initAuth(() => {}), false);
    assert.deepEqual([waits, late, login.disabled], [1, 1, true]);
});

test('登入服務還在載入時按登入：先說明，好了自動繼續；本來就登入的不再跳視窗', async () => {
    for (const [currentUser, expected] of [[null, 1], [{ uid: 'u' }, 0]]) {
        let click, ready, opened = 0;
        const label = {}, login = { addEventListener: (_, fn) => { click = fn; } };
        const ctx = {
            console: { warn() {}, error() {} }, CharacterPools: {}, Roster: {},
            MSShared: { PATHS: {}, waitFor: () => new Promise((resolve) => { ready = resolve; }), signInWithGoogle: async () => { opened++; return '被瀏覽器擋住了'; } },
            document: { getElementById: (id) => (id === 'google-login-btn' ? login : id === 'cloudStatusText' ? label : { addEventListener() {}, removeAttribute() {} }), querySelector: () => null },
        };
        vm.runInNewContext(read('js/common.js'), ctx);
        const auth = ctx.Shared.initAuth(() => {});
        const clicked = click();
        assert.match(label.textContent, /登入服務載入中/);
        Object.assign(ctx, { firebaseAuth: { currentUser }, db: {}, firebaseFns: { onAuthStateChanged: (_, fn) => fn(null) } });
        ready(true);
        await Promise.all([auth, clicked]);
        assert.equal(opened, expected);
        if (expected) assert.equal(label.textContent, '被瀏覽器擋住了');
    }
});

test('大頭照：沒有網址或載不到時都收起來，不留破圖', async () => {
    const nodes = {}, node = (id) => (nodes[id] ||= { addEventListener() {}, removeAttribute(name) { delete this[name]; } });
    let report;
    const ctx = {
        console: { warn() {}, error() {} }, CharacterPools: {}, Roster: {}, MSShared: { PATHS: {}, waitFor: async () => true },
        document: { getElementById: node, querySelector: () => null },
        firebaseAuth: {}, db: {}, firebaseFns: { onAuthStateChanged: (_, fn) => { report = fn; } },
    };
    vm.runInNewContext(read('js/common.js'), ctx);
    await ctx.Shared.initAuth(() => {});
    const avatar = node('user-avatar');
    report({ uid: 'u', photoURL: null });
    assert.deepEqual([avatar.hidden, avatar.src], [true, undefined]);
    report({ uid: 'u', photoURL: 'https://example.com/a.png' });
    assert.equal(avatar.hidden, false);
    avatar.onerror();
    assert.equal(avatar.hidden, true);
});

test('三頁的登入服務 module 都有 async', () => {
    for (const file of ['index.html', 'characters.html', 'owned.html']) {
        assert.match(read(file), /<script type="module" src="js\/firebase\.js(?:\?v=[\d.]+)?" async><\/script>/, file);
    }
});

test('我的角色：收到登入結果或逾時才解鎖編輯區，沒回報時 10 秒後解鎖', async () => {
    const source = read('js/owned-page.js').replace(/\r\n/g, '\n');
    const start = source.indexOf('        const unlock =');
    const code = source.slice(start, source.indexOf('        Promise.allSettled([S.loadRoster()', start));
    const run = async (available) => {
        const editor = {}, ctx = { $: () => editor, ready: true, opened: [], openFor: (user) => ctx.opened.push(user), root: { setTimeout: (fn, ms) => { ctx.timer = [fn, ms]; } } };
        ctx.S = { setStatus() {}, initAuth: async (fn) => { ctx.report = fn; return available; } };
        vm.runInNewContext(code, ctx);
        assert.equal(editor.inert, true);
        await new Promise(setImmediate);
        return { editor, ctx };
    };
    assert.equal((await run(false)).editor.inert, false);
    const waiting = await run(true);
    assert.equal(waiting.editor.inert, true);
    waiting.ctx.report({ uid: 'u' });
    assert.equal(waiting.editor.inert, false);
    assert.equal(waiting.ctx.opened.length, 1);
    const stalled = await run(true);
    assert.equal(stalled.ctx.timer[1], 10000);
    stalled.ctx.timer[0]();
    assert.equal(stalled.editor.inert, false);
});
