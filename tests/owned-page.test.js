const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const P = require('../pools.js');
const {
    createCharacterPicker, linkCandidates, linkOwnedUnit, needsDrawRename, editOwnedUnit, renameDrawRecord,
    localStorageWithDrawRename, prepareCloudDrawRename
} = require('../js/owned-page.js');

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

const unit = { id: 'u_1', name: '別名', cid: null, tags: ['註記'], from: null, state: 'owned', createdAt: 1 };
const source = { rid: '77', name: '來源', k: 2 };
const sourced = { ...unit, name: '來源', from: source, cid: 'c0001' };
const ownedData = (row) => ({ accounts: [{ id: 'a_1', state: 'owned' }], units: { a_1: [row] } });
// 模擬 MSOwned.renameUnit 的公開介面，讓本專案可獨立跑測試。
const ownedApi = {
    renameUnit(data, accountId, id, { name, cid, now, fromName, fromK }) {
        const units = data.units[accountId].map((row) => row.id === id ? {
            ...row, name, cid, updatedAt: now,
            from: fromName === undefined ? row.from : { ...row.from, name: fromName, k: fromK }
        } : row);
        return { ...data, units: { ...data.units, [accountId]: units } };
    }
};

test('連結提示只列完全相符的候選，名稱修正後仍保留所有同名版本', () => {
    const fixes = P.readNameFixes({ renames: [{ from: '舊譯', to: '紫苑' }] });
    const picker = createCharacterPicker(P, roster, fixes);
    const ids = (fields, ready = true) => linkCandidates(picker, { ...unit, ...fields }, ready).map(({ id }) => id);
    assert.deepEqual(ids({ name: '舊譯' }), ['c0001', 'c0002']);
    assert.deepEqual(ids({ name: '第二種形態' }), ['c0002']);
    assert.deepEqual(ids({}), ['c0001']);
    assert.deepEqual(ids({ name: '紫' }), []);
    assert.deepEqual(ids({ cid: 'c0001' }), []);
    assert.deepEqual(ids({ state: 'trashed' }), []);
    assert.deepEqual(ids({}, false), []);
    assert.equal(picker.choices('紫').length, 2);
});

test('連結預設只寫名冊編號，可選擇同時改成名冊名稱', () => {
    const withSource = { ...unit, from: source };
    const data = ownedData(withSource);
    const picked = { name: '紫苑', cid: 'c0002' };
    const linked = linkOwnedUnit(ownedApi, data, 'a_1', withSource, picked, false, 2);
    assert.deepEqual(linked.units.a_1[0], { ...withSource, cid: 'c0002', updatedAt: 2 });
    assert.deepEqual(linkOwnedUnit(ownedApi, data, 'a_1', withSource, picked, true, 2).units.a_1[0],
        { ...withSource, name: '紫苑', cid: 'c0002', updatedAt: 2 });
    assert.throws(() => linkOwnedUnit(ownedApi, linked, 'a_1', withSource, picked, false, 2), /已在其他工具變更/);
    assert.throws(() => linkOwnedUnit(ownedApi, data, 'a_1', withSource, { cid: null }, false, 2), /無法連結/);
});

test('同名、同來源修正名、無抽卡來源的改名都不詢問同步', () => {
    const renameName = (name) => name === '來源' ? '修正名' : name;
    assert.equal(needsDrawRename(sourced, '修正名', renameName), false);
    assert.equal(needsDrawRename({ ...sourced, name: '已改名' }, '已改名', renameName), false);
    assert.equal(needsDrawRename(unit, '新名稱', renameName), false);
    assert.equal(needsDrawRename(sourced, '新名稱', renameName), true);
    const result = editOwnedUnit(ownedApi, ownedData(sourced), 'a_1', sourced,
        { name: '修正名', cid: 'c0002', syncDraw: false, renameName, now: 2 });
    assert.deepEqual(result.units.a_1[0], { ...sourced, name: '修正名', cid: 'c0002', updatedAt: 2 });
});

test('改自訂名稱可解除名冊連結，只改持有角色時保留抽卡來源和最新註記', () => {
    const latest = { ...sourced, tags: ['另一分頁新增'] };
    const result = editOwnedUnit(ownedApi, ownedData(latest), 'a_1', sourced,
        { name: '新名稱', cid: null, syncDraw: false, renameName: (name) => name, now: 2 });
    assert.deepEqual(result.units.a_1[0], { ...latest, name: '新名稱', cid: null, updatedAt: 2 });
    assert.throws(() => editOwnedUnit(ownedApi, ownedData({ ...latest, state: 'trashed' }), 'a_1', sourced,
        { name: '新名稱', cid: null, now: 2 }), /已在其他工具變更/);
});

test('同步改名使用同一抽卡紀錄的下一個可用序號，包含其他帳號和垃圾桶角色', () => {
    const data = ownedData(sourced);
    data.units.a_2 = [
        { ...unit, id: 'u_2', state: 'trashed', from: { rid: '77', name: '別名', k: 4 } },
        { ...unit, id: 'u_3', from: { rid: '88', name: '新名稱', k: 20 } }
    ];
    const result = editOwnedUnit(ownedApi, data, 'a_1', sourced, {
        name: '新　名稱', cid: 'c0002', syncDraw: true, renameName: (name) => name === '別名' ? '新名稱' : name, now: 2
    });
    assert.deepEqual(result.units.a_1[0], {
        ...sourced, name: '新　名稱', cid: 'c0002', from: { rid: '77', name: '新名稱', k: 5 }, updatedAt: 2
    });
    assert.equal(result.units.a_2, data.units.a_2);
});

const records = [{ id: 77, tag: 'gacha', notes: '來源*2', other: '保留' }, { id: 88, notes: '別筆' }];
const renameName = (name) => name;
function rewriteDraw(rows) {
    return renameDrawRecord(rows, source, '新名稱', renameName, {
        renameOneCharacter(...args) {
            assert.deepEqual(args, ['來源*2', 'gacha', '來源', '新名稱', renameName]);
            return '來源、新名稱';
        }
    });
}

test('同步只改指定抽卡紀錄的備註，找不到抽卡紀錄或共用模組時會擋下', () => {
    assert.deepEqual(rewriteDraw(records), [{ ...records[0], notes: '來源、新名稱' }, records[1]]);
    assert.throws(() => rewriteDraw([]), /找不到/);
    assert.throws(() => rewriteDraw({ records }), /格式錯誤/);
    assert.throws(() => renameDrawRecord(records, source, '新名稱', renameName), /無法載入/);
});

function drawStorage(values, onSet = () => {}) {
    return {
        getItem: (key) => values[key] ?? null,
        setItem(key, value) { onSet(key); values[key] = value; },
        removeItem(key) { delete values[key]; }
    };
}

test('本機同步先寫抽卡紀錄，標記未同步並保留同步基準', () => {
    const values = { gachaRecords: JSON.stringify(records), 'sync_base.uid': 'base', 'sync_stamp.uid': 'stamp' };
    const order = [];
    localStorageWithDrawRename(drawStorage(values, (key) => order.push(key)), rewriteDraw).setItem('owned', 'new');
    assert.deepEqual(order, ['gachaRecords', 'unsynced', 'owned']);
    assert.deepEqual(JSON.parse(values.gachaRecords), rewriteDraw(records));
    assert.equal(values.unsynced, '1');
    assert.equal(values['sync_base.uid'], 'base');
    assert.equal(values['sync_stamp.uid'], 'stamp');
});

test('本機同步失敗會還原抽卡紀錄與未同步標記，也會擋下損毀紀錄', () => {
    const values = { gachaRecords: JSON.stringify(records), unsynced: '0', owned: 'old' };
    const before = { ...values };
    const store = localStorageWithDrawRename(drawStorage(values, (key) => {
        if (key === 'owned') throw new Error('空間不足');
    }), rewriteDraw);
    assert.throws(() => store.setItem('owned', 'new'), /空間不足/);
    assert.deepEqual(values, before);
    values.gachaRecords = '{';
    assert.throws(() => store.setItem('owned', 'new'), /格式錯誤/);
    assert.equal(values.owned, 'old');
});

test('本機同步發現其他分頁已改寫抽卡紀錄時，保留兩邊原有資料', () => {
    const values = { gachaRecords: JSON.stringify(records), unsynced: '0', owned: 'old' };
    const concurrent = JSON.stringify([...records, { id: 89, notes: '另一分頁新增' }]);
    const store = localStorageWithDrawRename(drawStorage(values), (rows) => {
        values.gachaRecords = concurrent;
        return rewriteDraw(rows);
    });
    assert.throws(() => store.setItem('owned', 'new'), /其他分頁變更/);
    assert.deepEqual(values, { gachaRecords: concurrent, unsynced: '0', owned: 'old' });
});

test('雲端在交易讀取階段準備改名，提交時遞增版本並合併文件欄位', async () => {
    const calls = [];
    const tx = {
        async get(ref) {
            calls.push(['get', ref]);
            return { exists: () => true, data: () => ({ records, version: 3 }) };
        },
        set(...args) { calls.push(['set', ...args]); }
    };
    const finish = await prepareCloudDrawRename(tx, 'draw-ref', rewriteDraw);
    assert.deepEqual(calls, [['get', 'draw-ref']]);
    finish();
    const [, ref, doc, options] = calls[1];
    assert.equal(ref, 'draw-ref');
    assert.equal(doc.version, 4);
    assert.ok(doc.lastUpdated instanceof Date);
    assert.deepEqual(doc.records, rewriteDraw(records));
    assert.deepEqual(options, { merge: true });
});

const pageScript = readFileSync(require.resolve('../js/owned-page.js'), 'utf8');
const pageHtml = readFileSync(require.resolve('../owned.html'), 'utf8');
const flush = () => new Promise(setImmediate);
const rosterData = () => ({ accounts: [], units: {} });

async function openPage({
    read = rosterData, save, update, importLocal = rosterData, hasImported = () => false,
    loadRoster = async () => ({ data: roster }), notes, localStorage = drawStorage({})
} = {}) {
    const downloads = [];
    const events = [];
    const nodes = new Map();
    const windowListeners = new Map();
    class LocalRosterFormatError extends Error {}
    class Element {
        constructor(hidden = false) {
            this.listeners = new Map();
            this.value = '';
            this.hidden = hidden;
            this.children = [];
        }
        addEventListener(name, listener) { this.listeners.set(name, listener); }
        replaceChildren(...nodes) { this.children = nodes; this.value = nodes[0]?.value ?? ''; }
        append(...nodes) { this.children.push(...nodes); }
        remove() {}
        showModal() { this.open = true; }
        close() { this.open = false; }
        setCustomValidity() {}
        focus() {}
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
            ...ownedApi,
            LOCAL_KEY: 'owned',
            LocalRosterFormatError,
            emptyRoster: rosterData,
            ordered: (accounts) => accounts,
            makeId: (prefix, token) => prefix + '_' + token,
            addAccount: (data) => data,
            createLocalStore: ({ storage }) => ({
                read: () => read(stored, LocalRosterFormatError),
                save,
                update: update && ((edit) => update(edit, storage)),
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
        GachaNotes: notes,
        Shared: {
            el(tag, className, text) {
                return Object.assign(new Element(), { tag, className, textContent: text });
            },
            initAuth(callback) { onAuth = callback; return Promise.resolve(true); },
            loadToolboxMenu() {},
            setStatus(status, label) { events.push(label); },
            loadRoster,
            loadNameFixes: async () => null
        },
        navigator: {},
        firebaseFns: {},
        firebaseAuth: auth,
        addEventListener(name, callback) { windowListeners.set(name, callback); },
        document: {
            getElementById: (id) => nodes.get(id),
            addEventListener(name, callback) { start = callback; },
            createElement: () => new Element(),
            body: new Element()
        },
        localStorage,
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
        focus: () => windowListeners.get('focus')(),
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

function rowButton(row, label) {
    for (const group of row.children) {
        const match = group.children.find((node) => node.tag === 'button' && node.textContent === label);
        if (match) return match;
    }
}

test('名冊載入前沒有連結按鈕，載入後提示仍要點擊才儲存，垃圾桶只有還原', async () => {
    const data = ownedData(unit);
    data.units.a_1.push({ ...unit, id: 'u_2', state: 'trashed' });
    let load;
    let saves = 0;
    let saved;
    const page = await openPage({
        read: () => data,
        update(edit) { saves++; saved = edit(data); return saved; },
        loadRoster: () => new Promise((resolve) => { load = resolve; })
    });
    const row = () => page.nodes.get('active-units').children[0];
    assert.equal(rowButton(row(), '連到名冊'), undefined);
    assert.equal(rowButton(row(), '連結'), undefined);
    assert.ok(rowButton(row(), '改名'));
    load({ data: roster });
    await flush();
    assert.ok(rowButton(row(), '連到名冊'));
    assert.equal(saves, 0);
    rowButton(row(), '連結').dispatch('click');
    await flush();
    assert.equal(saves, 1);
    assert.equal(saved.units.a_1[0].cid, 'c0001');
    assert.equal(saved.units.a_1[0].name, '別名');
    const trashed = page.nodes.get('trashed-units').children[0];
    assert.deepEqual(trashed.children.filter((node) => node.tag === 'button').map((node) => node.textContent), ['還原']);
});

test('手動連結對話框預設保留名字，勾選後可套用名冊本名', async () => {
    const data = ownedData(unit);
    let saved;
    const page = await openPage({ read: () => data, update(edit) { saved = edit(data); return saved; } });
    const node = (id) => page.nodes.get(id);
    rowButton(node('active-units').children[0], '連到名冊').dispatch('click');
    assert.equal(node('unit-dialog').open, true);
    assert.equal(node('unit-roster-name').checked, false);
    assert.equal(saved, undefined);
    node('unit-roster-name').checked = true;
    node('unit-edit-choice').value = 'c0001';
    node('unit-edit').dispatch('submit');
    await flush();
    assert.equal(saved.units.a_1[0].name, '紫苑');
    assert.equal(saved.units.a_1[0].cid, 'c0001');
});

test('改名對話框可取消，也可只改持有角色並保留抽卡來源', async () => {
    const data = ownedData(sourced);
    let saved;
    const page = await openPage({ read: () => data, update(edit) { saved = edit(data); return saved; } });
    const node = (id) => page.nodes.get(id);
    function editName() {
        rowButton(node('active-units').children[0], '改名').dispatch('click');
        assert.equal(node('unit-edit-choice').value, 'keep');
        node('unit-edit-name').value = '新名稱';
        node('unit-edit-name').dispatch('input');
        assert.equal(node('unit-edit-choice').value, 'keep');
        node('unit-edit-choice').value = 'custom';
        node('unit-edit').dispatch('submit');
        assert.equal(node('unit-draw-choices').hidden, false);
    }
    editName();
    node('unit-draw-cancel').dispatch('click');
    assert.equal(node('unit-dialog').open, false);
    assert.equal(saved, undefined);
    editName();
    node('unit-draw-owned').dispatch('click');
    await flush();
    assert.equal(saved.units.a_1[0].name, '新名稱');
    assert.equal(saved.units.a_1[0].cid, null);
    assert.equal(saved.units.a_1[0].from, source);
});

for (const rosterReady of [true, false]) {
    test(rosterReady ? '名冊缺少原版本時，改名預設維持目前連結' : '名冊讀取失敗時，只能維持目前連結', async () => {
        const linked = { ...unit, cid: 'c9999' };
        const data = ownedData(linked);
        let saved;
        const page = await openPage({
            read: () => data,
            async loadRoster() {
                if (!rosterReady) throw new Error('讀取失敗');
                return { data: roster };
            },
            update(edit) { saved = edit(data); return saved; }
        });
        const node = (id) => page.nodes.get(id);
        rowButton(node('active-units').children[0], '改名').dispatch('click');
        const select = node('unit-edit-choice');
        assert.equal(select.value, 'keep');
        assert.equal(select.children.find(({ value }) => value === 'keep').textContent, '維持目前連結（c9999）');
        assert.equal(select.children.some(({ value }) => value === 'custom'), rosterReady);
        assert.equal(select.children.some(({ value }) => value === 'c0001'), rosterReady);
        if (!rosterReady) {
            assert.throws(() => createCharacterPicker(P).unitInput('新名稱', 'custom', linked, false), /維持原有/);
        }
        node('unit-edit-name').value = '新名稱';
        node('unit-edit-name').dispatch('input');
        assert.equal(select.value, 'keep');
        node('unit-edit').dispatch('submit');
        await flush();
        assert.equal(saved.units.a_1[0].cid, linked.cid);
        assert.equal(saved.units.a_1[0].name, '新名稱');
    });
}

test('未連結角色改名時，只有一個完全相符的版本才預選名冊', async () => {
    const data = ownedData(unit);
    data.units.a_1.push({ ...unit, id: 'u_2', name: '紫苑' });
    const page = await openPage({ read: () => data });
    const [single, multiple] = page.nodes.get('active-units').children;
    const select = page.nodes.get('unit-edit-choice');
    rowButton(single, '改名').dispatch('click');
    assert.equal(select.value, 'c0001');
    page.nodes.get('unit-edit-cancel').dispatch('click');
    rowButton(multiple, '改名').dispatch('click');
    assert.equal(select.value, 'custom');
});

for (const linking of [false, true]) {
    test(linking ? '連結並套用名冊本名時，可取消、只改持有或同步抽卡紀錄'
        : '改選含空白的名冊本名時，以去空白的名稱同步抽卡紀錄及來源', async () => {
        const original = '“藍色監獄”11傑系師凜';
        const correct = '“藍色監獄”11傑糸師凜';
        const data = ownedData({ ...unit, name: original, from: { rid: '2', name: original, k: 1 } });
        const draw = [{ id: 2, notes: correct + '、' + original }];
        const values = { gachaRecords: JSON.stringify(draw) };
        let saved;
        const options = {
            read: () => data,
            loadRoster: async () => ({ data: { characters: [{ id: 'c0001', name: '糸師 凜', aliases: [original] }] } }),
            localStorage: drawStorage(values),
            notes: {
                renameOneCharacter(notes, tag, oldName, newName) {
                    if (/\s/.test(newName)) throw new Error('新名稱無法存成單一抽卡角色。');
                    assert.deepEqual([notes, tag, oldName, newName], [draw[0].notes, undefined, original, '糸師凜']);
                    return notes.replace(oldName, newName);
                }
            },
            update(edit, storage) {
                const next = edit(data);
                storage.setItem('owned', JSON.stringify(next));
                saved = next;
                return next;
            }
        };
        function submitName(page) {
            const node = (id) => page.nodes.get(id);
            rowButton(node('active-units').children[0], linking ? '連到名冊' : '改名').dispatch('click');
            node('unit-edit-choice').value = 'c0001';
            node('unit-roster-name').checked = linking;
            node('unit-edit').dispatch('submit');
            assert.equal(node('unit-draw-choices').hidden, false);
            return node;
        }
        let page = await openPage(options);
        if (linking) {
            const node = submitName(page);
            node('unit-draw-cancel').dispatch('click');
            assert.equal(node('unit-dialog').open, false);
            assert.equal(saved, undefined);
            submitName(page);
            node('unit-draw-owned').dispatch('click');
            await flush();
            assert.equal(saved.units.a_1[0].name, '糸師 凜');
            assert.equal(saved.units.a_1[0].cid, 'c0001');
            assert.equal(saved.units.a_1[0].from, data.units.a_1[0].from);
            assert.equal(values.gachaRecords, JSON.stringify(draw));
            page = await openPage(options);
        }
        const node = submitName(page);
        node('unit-draw-sync').dispatch('click');
        await flush();
        assert.equal(node('owned-error').textContent, '');
        assert.equal(saved.units.a_1[0].name, '糸師 凜');
        assert.equal(saved.units.a_1[0].cid, 'c0001');
        assert.equal(saved.units.a_1[0].from.name, '糸師凜');
        assert.deepEqual(JSON.parse(values.gachaRecords), [{ id: 2, notes: correct + '、糸師凜' }]);
        assert.equal(values.unsynced, '1');
    });
}

test('送出改名或連結遇到其他儲存時，對話框保留並顯示錯誤', async () => {
    const data = ownedData({ ...sourced, cid: null });
    let finishSave;
    let saved;
    const page = await openPage({
        read: () => data,
        save: () => new Promise((resolve) => { finishSave = () => resolve(data); }),
        update(edit) { saved = edit(data); return saved; }
    });
    const node = (id) => page.nodes.get(id);
    rowButton(node('active-units').children[0], '連到名冊').dispatch('click');
    node('unit-edit-choice').value = 'c0001';
    node('account-add').dispatch('submit');
    node('unit-edit').dispatch('submit');
    assert.equal(node('unit-dialog').open, true);
    assert.match(node('unit-dialog-error').textContent, /正在儲存/);
    assert.equal(saved, undefined);
    finishSave();
    await flush();
    node('unit-edit-cancel').dispatch('click');

    rowButton(node('active-units').children[0], '改名').dispatch('click');
    node('unit-edit-name').value = '新名稱';
    node('unit-edit-name').dispatch('input');
    node('unit-edit').dispatch('submit');
    node('account-add').dispatch('submit');
    node('unit-draw-owned').dispatch('click');
    assert.equal(node('unit-dialog').open, true);
    assert.match(node('unit-dialog-error').textContent, /正在儲存/);
    assert.equal(saved, undefined);
    finishSave();
    await flush();
    node('unit-draw-owned').dispatch('click');
    await flush();
    assert.equal(saved.units.a_1[0].name, '新名稱');
    assert.equal(node('unit-dialog').open, false);
});

test('對話框開啟後持有清單變得無法讀取時，保留改名輸入並顯示錯誤', async () => {
    let damaged = false;
    const page = await openPage({
        read(raw, FormatError) {
            if (damaged) throw new FormatError();
            return ownedData(unit);
        },
        update() { assert.fail('持有清單未就緒時不得寫入'); }
    });
    const node = (id) => page.nodes.get(id);
    rowButton(node('active-units').children[0], '改名').dispatch('click');
    node('unit-edit-name').value = '新名稱';
    node('unit-edit-name').dispatch('input');
    damaged = true;
    await page.focus();
    node('unit-edit').dispatch('submit');
    assert.equal(node('unit-dialog').open, true);
    assert.equal(node('unit-edit-name').value, '新名稱');
    assert.match(node('unit-dialog-error').textContent, /目前無法儲存/);
});
