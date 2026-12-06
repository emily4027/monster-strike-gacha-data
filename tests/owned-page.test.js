const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const P = require('../pools.js');
const { createCharacterPicker } = require('../js/owned-page.js');

const roster = {
    characters: [
        { id: 'c0001', name: '紫苑', kind: '本家', element: '水', aliases: ['別名'],
            forms: [{ form: '獸神化', name: '第一種形態' }] },
        { id: 'c0002', name: '紫苑', kind: '合作', element: '闇',
            forms: [{ form: '獸神化', tr: '第二種形態' }] }
    ]
};

test('挑選角色：同名版本都可選，選定後依名冊編號顯示正確形態', () => {
    const picker = createCharacterPicker(P, roster);
    assert.deepEqual(picker.choices('紫苑').map(({ id }) => id), ['c0001', 'c0002']);
    const unit = picker.unitInput('紫苑', 'c0002');
    assert.deepEqual(unit, { name: '紫苑', cid: 'c0002' });
    assert.equal(picker.display(unit, 'final'), '第二種形態');
    assert.equal(picker.display(unit, 'base'), '紫苑');
    assert.deepEqual(unit, { name: '紫苑', cid: 'c0002' });
    assert.throws(() => picker.unitInput('紫苑', ''), /選擇/);
});

test('挑選角色：可用別名、形態、名冊編號或名稱修正搜尋', () => {
    const fixes = P.readNameFixes({ renames: [{ from: '舊名', to: '別名' }] });
    const picker = createCharacterPicker(P, roster, fixes);
    assert.deepEqual(picker.choices('別名').map(({ id }) => id), ['c0001']);
    assert.deepEqual(picker.choices('舊名').map(({ id }) => id), ['c0001']);
    assert.deepEqual(picker.choices('第一種形態').map(({ id }) => id), ['c0001']);
    assert.deepEqual(picker.choices('c0002').map(({ id }) => id), ['c0002']);
});

test('挑選角色：允許名冊外名稱與未收錄的同名版本，原名照顯示', () => {
    const picker = createCharacterPicker(P, roster);
    assert.deepEqual(picker.choices('名冊外角色'), []);
    assert.deepEqual(picker.unitInput('名冊外角色', 'custom'), { name: '名冊外角色', cid: null });
    const custom = picker.unitInput('紫苑', 'custom');
    assert.deepEqual(custom, { name: '紫苑', cid: null });
    assert.equal(picker.display(custom, 'final'), '紫苑');
});


const pageScript = readFileSync(require.resolve('../js/owned-page.js'), 'utf8');
const pageHtml = readFileSync(require.resolve('../owned.html'), 'utf8');
const flush = () => new Promise(setImmediate);
const rosterData = () => ({ accounts: [], units: {} });

async function openPage({ read = rosterData, save, importLocal = rosterData, hasImported = () => false } = {}) {
    const downloads = [];
    const events = [];
    const nodes = new Map();
    class LocalRosterFormatError extends Error {}
    class Element {
        constructor(hidden = false) {
            this.listeners = new Map();
            this.value = '';
            this.hidden = hidden;
        }
        addEventListener(name, listener) { this.listeners.set(name, listener); }
        replaceChildren() {}
        append() {}
        remove() {}
        click() {
            downloads.push(this.download);
            events.push('下載');
        }
        dispatch(name) { return this.listeners.get(name)({ preventDefault() {} }); }
    }
    for (const [, id, attributes] of pageHtml.matchAll(/ id="([^"]+)"([^>]*)>/g)) {
        nodes.set(id, new Element(/\bhidden\b/.test(attributes)));
    }
    let onAuth;
    let start;
    const auth = { currentUser: null };
    const raw = '{ 損毀的原字串';
    let stored = raw;
    const context = {
        MSShared: {},
        MSOwned: {
            LOCAL_KEY: 'owned',
            LocalRosterFormatError,
            emptyRoster: rosterData,
            ordered: (accounts) => accounts,
            makeId: (prefix, token) => prefix + '_' + token,
            addAccount: (data) => data,
            createLocalStore: () => ({
                read: () => read(stored, LocalRosterFormatError),
                save,
                async resetCorrupt(backup) {
                    backup(stored);
                    events.push('重置');
                    stored = null;
                },
                hasImported
            }),
            createCloudStore: (options) => ({ importLocal: () => importLocal(options) })
        },
        CharacterPools: P,
        Shared: {
            el: () => new Element(),
            initAuth(callback) { onAuth = callback; return Promise.resolve(true); },
            loadToolboxMenu() {},
            setStatus(status, label) { events.push(label); },
            loadRoster: async () => ({ data: roster }),
            loadNameFixes: async () => null
        },
        navigator: {},
        firebaseFns: {},
        firebaseAuth: auth,
        addEventListener() {},
        document: {
            getElementById: (id) => nodes.get(id),
            addEventListener(name, callback) { start = callback; },
            createElement: () => new Element(),
            body: new Element()
        },
        localStorage: { getItem: () => null },
        crypto: { getRandomValues: (bytes) => bytes },
        Blob,
        URL: {
            createObjectURL(blob) { downloads.push(blob); return 'blob:owned'; },
            revokeObjectURL() {}
        },
        setTimeout() {},
        confirm(message) {
            events.push(message);
            return false;
        }
    };
    vm.runInNewContext(pageScript, context);
    start();
    await flush();
    return {
        downloads, events, nodes, raw,
        auth(user) {
            auth.currentUser = user;
            return onAuth(user);
        }
    };
}

test('登入等正在進行的本機儲存完成後才匯入', async () => {
    let finishSave;
    let saved = false;
    const page = await openPage({
        save: () => new Promise((resolve) => {
            finishSave = () => {
                saved = true;
                resolve(rosterData());
            };
        }),
        importLocal: ({ uid }) => {
            assert.equal(saved, true);
            assert.equal(uid, 'first');
            return rosterData();
        }
    });
    page.nodes.get('account-add').dispatch('submit');
    const signIn = page.auth({ uid: 'first' });
    await flush();
    assert.equal(page.events.includes('正在讀取雲端清單…'), false);
    finishSave();
    await signIn;
    assert.equal(page.events.at(-1), '雲端清單');
});

test('跨帳號的確認傳到頁面，登出後提示登入前的本機清單', async () => {
    const page = await openPage({
        hasImported: () => true,
        async importLocal({ confirmImport }) {
            assert.equal(await confirmImport({ uid: 'second', importedUids: ['first'] }), false);
            return rosterData();
        }
    });
    const notice = page.nodes.get('owned-local-notice');
    const signedOutMessage = '這是登入前留在這台裝置的本機清單；登入後的變更存在雲端，不在這裡';
    assert.equal(notice.textContent, signedOutMessage);
    await page.auth({ uid: 'second' });
    assert.ok(page.events.includes('這台裝置的本機清單已併入另一個帳號，要也併入目前登入的帳號嗎？'));
    assert.equal(notice.hidden, true);
    await page.auth(null);
    assert.equal(notice.hidden, false);
    assert.equal(notice.textContent, signedOutMessage);
});

test('未登入本機清單損毀時可重試，下載原字串後重置並恢復編輯', async () => {
    const page = await openPage({
        read(raw, FormatError) {
            if (raw !== null) throw new FormatError();
            return rosterData();
        }
    });
    const retry = page.nodes.get('owned-retry');
    const reset = page.nodes.get('owned-reset-local');
    const notice = page.nodes.get('owned-local-notice');
    assert.equal(retry.hidden, false);
    assert.equal(reset.hidden, false);
    assert.equal(notice.textContent, '本機清單格式錯誤，未併入');
    assert.equal(page.nodes.get('owned-editor').disabled, true);
    await retry.dispatch('click');
    assert.equal(reset.hidden, false);

    await reset.dispatch('click');
    assert.equal(await page.downloads[0].text(), page.raw);
    assert.match(page.downloads[1], /^owned_local_raw_.*\.json$/);
    assert.deepEqual(page.events.filter((event) => ['下載', '重置'].includes(event)), ['下載', '重置']);
    assert.equal(reset.hidden, true);
    assert.equal(retry.hidden, true);
    assert.equal(notice.hidden, true);
    assert.equal(page.nodes.get('owned-editor').disabled, false);
});

test('登入時本機損毀的提示與重置仍可見，雲端清單可編輯', async () => {
    const page = await openPage({
        importLocal({ onInvalidLocal }) {
            onInvalidLocal();
            return rosterData();
        }
    });
    assert.equal(page.nodes.get('owned-reset-local').hidden, true);
    await page.auth({ uid: 'first' });
    assert.equal(page.events.at(-1), '雲端清單');
    assert.equal(page.nodes.get('owned-local-notice').textContent, '本機清單格式錯誤，未併入');
    assert.equal(page.nodes.get('owned-reset-local').hidden, false);
    assert.equal(page.nodes.get('owned-editor').disabled, false);
});
