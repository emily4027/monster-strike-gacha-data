const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const P = require('../pools.js');
const {
    createCharacterPicker, linkCandidates, linkOwnedUnit, needsDrawRename, editOwnedUnit, renameDrawRecord,
    localStorageWithDrawRename, prepareCloudDrawRename, accountDrawRename, renameDrawAccount, renameAccountAndDraws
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

test('挑選角色：存的是合併前的編號，也找得到現在那隻', () => {
    const picker = createCharacterPicker(P, { ...roster, replaced: { c0009: 'c0002', c0008: 'c0777' } });
    const old = { name: '舊紫苑', cid: 'c0009' };
    assert.equal(picker.character(old).element, '闇');
    assert.equal(picker.display(old, 'final'), '第二種形態');
    assert.deepEqual(picker.unitInput('舊紫苑', 'keep', old), old);
    assert.equal(picker.character({ name: '不見的', cid: 'c0008' }), undefined);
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
    // 和工具箱 shared/owned.js 相同 (另一個 repo，這裡不直接引用)
    renameAccount: (data, id, name, now) => ({ ...data, accounts: data.accounts.map((row) =>
        row.id === id ? { ...row, name: name.trim(), updatedAt: now } : row) }),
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
    assert.throws(() => linkOwnedUnit(ownedApi, data, 'a_1', withSource, { cid: null }, false, 2), /無法對應/);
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
    assert.deepEqual(order, ['gachaRecords', 'ms.gacha.unsynced', 'owned']);
    assert.deepEqual(JSON.parse(values.gachaRecords), rewriteDraw(records));
    assert.equal(values['ms.gacha.unsynced'], '1');
    assert.equal(values['sync_base.uid'], 'base');
    assert.equal(values['sync_stamp.uid'], 'stamp');
});

test('本機同步失敗會還原抽卡紀錄與未同步標記，也會擋下損毀紀錄', () => {
    const values = { gachaRecords: JSON.stringify(records), 'ms.gacha.unsynced': '0', owned: 'old' };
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
    const values = { gachaRecords: JSON.stringify(records), 'ms.gacha.unsynced': '0', owned: 'old' };
    const concurrent = JSON.stringify([...records, { id: 89, notes: '另一分頁新增' }]);
    const store = localStorageWithDrawRename(drawStorage(values), (rows) => {
        values.gachaRecords = concurrent;
        return rewriteDraw(rows);
    });
    assert.throws(() => store.setItem('owned', 'new'), /其他分頁變更/);
    assert.deepEqual(values, { gachaRecords: concurrent, 'ms.gacha.unsynced': '0', owned: 'old' });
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
const viewScript = readFileSync(require.resolve('../js/owned-view.js'), 'utf8');
const pageHtml = readFileSync(require.resolve('../owned.html'), 'utf8');
const flush = () => new Promise(setImmediate);
const rosterData = () => ({ accounts: [], units: {} });

async function openPage({
    read = rosterData, save, update, importLocal = rosterData, hasImported = () => false,
    loadRoster = async () => ({ data: roster }), notes, localStorage = drawStorage({}), mutations, draws = () => [], shared = {}, cloud = {}
} = {}) {
    const downloads = [];
    const events = [];
    const nodes = new Map();
    class EventTarget {
        listeners = {};
        addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
        dispatch(name) {
            return Promise.all((this.listeners[name] || []).map(fn => fn({ preventDefault() {} })));
        }
    }
    const windowEvents = new EventTarget();
    const documentEvents = new EventTarget();
    const timers = new Map();
    let timerId = 0;
    class LocalRosterFormatError extends Error {}
    class Element extends EventTarget {
        constructor(hidden = false) {
            super();
            this.value = '';
            this.hidden = hidden;
            this.children = [];
            this.dataset = {};
            this.attributes = {};
            this.classList = { toggle() {} };
        }
        setAttribute(name, value) { this.attributes[name] = value; }
        replaceChildren(...nodes) { this.children = nodes; this.value = nodes[0]?.value ?? ''; }
        append(...nodes) { this.children.push(...nodes); }
        remove() {}
        showModal() { this.open = true; }
        close() { this.open = false; this.dispatch('close'); }
        setCustomValidity() {}
        get firstElementChild() { return this.children[0]; }
        focus() { context.document.activeElement = this; this.focused = true; }
        click() {
            downloads.push(this.download);
            events.push('下載');
        }
    }
    for (const [, id, attributes] of pageHtml.matchAll(/ id="([^"]+)"([^>]*)>/g)) {
        nodes.set(id, new Element(/\bhidden\b/.test(attributes)));
    }
    let onAuth, beforeSignOut;
    const auth = { currentUser: null };
    const raw = '{ 損毀的原字串';
    let stored = raw;
    const context = {
        MSShared: shared,
        MSOwned: {
            ...ownedApi,
            LOCAL_KEY: 'owned',
            LocalRosterFormatError,
            emptyRoster: rosterData,
            ordered: (accounts) => accounts,
            makeId: (prefix, token) => prefix + '_' + token,
            addAccount: (data) => data,
            ...mutations,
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
            firestoreTransact: () => () => {},
            createCloudStore: (options) => ({ importLocal: () => importLocal(options), ...cloud })
        },
        CharacterPools: P,
        GachaNotes: notes,
        Shared: {
            el(tag, className, text) {
                return Object.assign(new Element(), { tag, className, textContent: text });
            },
            initAuth(callback, before) { onAuth = callback; beforeSignOut = before; return Promise.resolve(true); },
            loadToolboxMenu() {},
            setStatus(status, label) { events.push(label); },
            loadRoster,
            loadNameFixes: async () => null,
            readSignedOutRecords: () => draws(),
            readCloudRecords: async () => draws()
        },
        navigator: {},
        firebaseFns: {},
        firebaseAuth: auth,
        addEventListener: windowEvents.addEventListener.bind(windowEvents),
        document: {
            getElementById: (id) => nodes.get(id),
            addEventListener: documentEvents.addEventListener.bind(documentEvents),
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
        setTimeout(callback, delay) {
            timers.set(++timerId, { callback, delay });
            return timerId;
        },
        clearTimeout(id) { timers.delete(id); },
        confirm(message) {
            events.push(message);
            return false;
        }
    };
    vm.createContext(context);
    vm.runInContext(viewScript, context);
    vm.runInContext(pageScript, context);
    documentEvents.dispatch('DOMContentLoaded');
    await flush();
    return {
        downloads, events, nodes, raw, timers,
        focus: () => windowEvents.dispatch('focus'),
        beforeSignOut: () => beforeSignOut(),
        auth(user) {
            auth.currentUser = user;
            return onAuth(user);
        }
    };
}

test('我的角色先顯示本機資料，收到未登入回報才標示未登入', async () => {
    const page = await openPage();
    assert.ok(page.events.includes('確認登入中…'));
    assert.ok(!page.events.includes('未登入・僅存本機'));
    await page.auth(null);
    assert.ok(page.events.includes('未登入・僅存本機'));
});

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
    assert.equal(page.events.includes('正在讀取雲端…'), false);
    finishSave();
    await signIn;
    assert.equal(page.events.at(-1), '已同步雲端');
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
    const signedOutMessage = '這裡顯示登入前留在這台裝置的角色資料。登入後的變更存在雲端。';
    assert.equal(notice.textContent, signedOutMessage);
    await page.auth({ uid: 'second' });
    assert.ok(page.events.includes('這台裝置上的角色資料已併入另一個登入帳號。也要併入目前登入的帳號嗎？'));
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
    assert.equal(notice.textContent, '這台裝置上的角色資料格式錯誤，未併入雲端。');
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
    assert.equal(page.events.at(-1), '已同步雲端');
    assert.equal(page.nodes.get('owned-local-notice').textContent, '這台裝置上的角色資料格式錯誤，未併入雲端。');
    assert.equal(page.nodes.get('owned-reset-local').hidden, false);
    assert.equal(page.nodes.get('owned-editor').disabled, false);
});

test('雲端角色資料損毀時用頁面用語提示，並保留重試', async () => {
    const page = await openPage({
        importLocal() { throw new Error('雲端持有清單格式錯誤'); }
    });
    await page.auth({ uid: 'first' });
    assert.equal(page.nodes.get('owned-error').textContent, '讀取或同步我的角色失敗。 雲端角色資料格式錯誤');
    assert.equal(page.nodes.get('owned-retry').hidden, false);
});

function openDetail(page, action, index = 0) {
    page.nodes.get('active-units').children[index].children[0].dispatch('click');
    if (action) page.nodes.get(action).dispatch('click');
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
    const node = (id) => page.nodes.get(id);
    openDetail(page);
    assert.equal(node('unit-link').hidden, true);
    assert.equal(node('unit-link-hints').hidden, true);
    assert.equal(node('unit-rename').disabled, true);
    assert.equal(node('unit-dialog-title').textContent, '角色詳情');
    assert.equal(node('unit-detail-source').textContent, '無抽卡來源');
    load({ data: roster });
    await flush();
    assert.equal(node('unit-link').hidden, false);
    assert.equal(saves, 0);
    const [hint, link] = node('unit-link-hints').children[0].children;
    assert.equal(hint.textContent, '角色資料庫裡有同名角色：紫苑（水・獸神化）');
    assert.equal(link.textContent, '對應');
    link.dispatch('click');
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
    openDetail(page, 'unit-link');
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
        openDetail(page, 'unit-rename');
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
        openDetail(page, 'unit-rename');
        const select = node('unit-edit-choice');
        assert.equal(select.value, 'keep');
        assert.equal(select.children.find(({ value }) => value === 'keep').textContent, '維持目前對應');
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
    const select = page.nodes.get('unit-edit-choice');
    openDetail(page, 'unit-rename');
    assert.equal(select.value, 'c0001');
    page.nodes.get('unit-edit-cancel').dispatch('click');
    openDetail(page, 'unit-rename', 1);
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
            openDetail(page, linking ? 'unit-link' : 'unit-rename');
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
        assert.equal(values['ms.gacha.unsynced'], '1');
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
    openDetail(page, 'unit-link');
    node('unit-edit-choice').value = 'c0001';
    node('account-add').dispatch('submit');
    node('unit-edit').dispatch('submit');
    assert.equal(node('unit-dialog').open, true);
    assert.match(node('unit-dialog-error').textContent, /正在儲存/);
    assert.equal(saved, undefined);
    finishSave();
    await flush();
    node('unit-edit-cancel').dispatch('click');

    openDetail(page, 'unit-rename');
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
    openDetail(page, 'unit-rename');
    node('unit-edit-name').value = '新名稱';
    node('unit-edit-name').dispatch('input');
    damaged = true;
    await page.focus();
    node('unit-edit').dispatch('submit');
    assert.equal(node('unit-dialog').open, true);
    assert.equal(node('unit-edit-name').value, '新名稱');
    assert.match(node('unit-dialog-error').textContent, /目前無法儲存/);
});

test('沒有可用帳號時展開管理帳號', async () => {
    const page = await openPage();
    assert.equal(page.nodes.get('account-management').open, true);
});

test('空帳號展開新增表單，篩選時新增仍計數，並清空表單以繼續新增', async () => {
    const data = { accounts: [{ id: 'a_1', state: 'owned' }], units: { a_1: [] } };
    const page = await openPage({
        read: () => data,
        save: (_, next) => next,
        mutations: {
            addUnit(base, accountId, added) {
                return { ...base, units: { [accountId]: [{ ...unit, ...added, tags: [], createdAt: added.now }] } };
            }
        }
    });
    const node = (id) => page.nodes.get(id);
    assert.equal(node('unit-add').hidden, false);
    assert.equal(node('account-management').open, undefined);

    node('unit-filter').dispatch('click');
    node('filter-火').checked = true;
    node('filter-form').dispatch('submit');
    assert.equal(node('unit-filter').textContent, '篩選●');
    assert.equal(node('unit-filter').attributes['aria-label'], '篩選（啟用中）');
    node('unit-name').value = '自訂角色';
    node('unit-name').dispatch('input');
    assert.equal(node('unit-choice').value, 'custom');
    node('unit-add').dispatch('submit');
    await flush();
    assert.equal(node('unit-add').hidden, false);
    assert.equal(node('unit-add-toggle').attributes['aria-expanded'], 'true');
    assert.equal(node('unit-name').value, '');
    assert.equal(node('unit-choice').value, '');
    assert.equal(node('unit-name').focused, true);
    assert.equal(node('owned-success').textContent, '已新增，目前篩選沒有顯示');
    assert.equal(node('unit-count').textContent, '顯示 0／總 1 隻');
    const notice = [...page.timers.values()].find(({ delay }) => delay !== 10000);   // 10000 是登入解鎖的保險計時
    assert.equal(notice.delay, 3000);
    notice.callback();
    assert.equal(node('owned-success').textContent, '');

    node('unit-filter').dispatch('click');
    node('filter-reset').dispatch('click');
    node('filter-cancel').dispatch('click');
    assert.equal(node('unit-count').textContent, '顯示 0／總 1 隻');
    node('unit-filter').dispatch('click');
    node('filter-reset').dispatch('click');
    node('filter-form').dispatch('submit');
    assert.equal(node('unit-filter').textContent, '篩選');
    assert.equal(node('unit-filter').attributes['aria-label'], '篩選');
    assert.equal(node('unit-count').textContent, '顯示 1／總 1 隻');
    assert.equal(node('active-units').children[0].children[0].children[1].textContent, '⚠ 未對應');
});

test('詳情可儲存註記、移到角色垃圾桶並還原，每次成功回到格子並提示', async () => {
    const change = (base, accountId, id, fields) => ({
        ...base, units: { [accountId]: base.units[accountId].map((row) => row.id === id ? { ...row, ...fields } : row) }
    });
    let held = ownedData(sourced);
    const page = await openPage({
        read: () => held,
        save: (_, next) => (held = next),
        update: (edit) => (held = edit(held)),
        mutations: {
            setUnitTags: (data, account, id, tags) => change(data, account, id, { tags }),
            trashUnit: (data, account, id) => change(data, account, id, { state: 'trashed' }),
            restoreUnit: (data, account, id) => change(data, account, id, { state: 'owned' })
        }
    });
    const node = (id) => page.nodes.get(id);
    openDetail(page);
    assert.equal(node('unit-detail-element').textContent, '水');
    assert.equal(node('unit-detail-source').textContent, '抽卡取得');
    assert.equal(node('unit-link').hidden, true);
    node('unit-tags').value = '戰型、同族';
    node('unit-tags').dispatch('input');
    node('unit-tags-form').dispatch('submit');
    await flush();
    assert.equal(node('unit-dialog').open, false);
    assert.match(node('owned-success').textContent, /已儲存/);
    assert.equal(node('active-units').children[0].children[0].children[1].textContent, '戰型');

    openDetail(page, 'unit-trash');
    await flush();
    assert.equal(node('active-units').children.length, 0);
    assert.equal(node('unit-bin-label').textContent, '角色垃圾桶（1）');
    assert.match(node('owned-success').textContent, /已移到垃圾桶/);
    node('trashed-units').children[0].children.find(({ tag }) => tag === 'button').dispatch('click');
    await flush();
    assert.equal(node('active-units').children.length, 1);
    assert.equal(node('unit-bin-label').textContent, '角色垃圾桶（0）');
    assert.equal(node('owned-success').textContent, '已還原 來源');
});

test('匿名帳號八隻中僅一隻未對應，最近加入同時保留原順序及註記', async () => {
    const names = ['基度山', '盧涅桑絲', '三途', '亞森', '莉莉涅薇α', '諾斯特拉達姆士', '路西法', '加百列'];
    const data = ownedData(unit);
    data.units.a_1 = names.map((name, i) => ({
        ...unit, name, id: 'u_' + i, cid: i === 5 ? null : 'c010' + i,
        tags: i < 3 ? [['戰型', '同族', '雙削'][i]] : []
    }));
    const { nodes } = await openPage({ read: () => data });
    const node = id => nodes.get(id);
    const tiles = () => node('active-units').children.map(row => row.firstElementChild);
    assert.match(node('unit-unlinked').textContent, /1 隻角色尚未對應資料庫/);
    assert.equal(node('unit-count').textContent, '顯示 8／總 8 隻');
    node('unit-sort').value = 'name';
    node('unit-sort').dispatch('change');
    node('unit-sort').value = 'recent';
    node('unit-sort').dispatch('change');
    assert.deepEqual(tiles().map(tile => tile.children[0].textContent), names);
    assert.deepEqual(tiles().slice(0, 3).map(tile => tile.children[1].textContent), ['戰型', '同族', '雙削']);
    assert.deepEqual(tiles()[5].children.map(c => c.textContent), ['諾斯特拉達姆士', '⚠ 未對應']);
    assert.match(tiles()[5].attributes['aria-label'], /未對應角色資料庫，查看角色詳情/);
});

test('未對應保留註記與同名序號，不重複警告，垃圾桶不計數', async () => {
    const data = ownedData(unit);
    data.units.a_1.push({ ...unit, id: 'u_2', name: '重名' }, { ...unit, id: 'u_3', name: '重名' },
        { ...unit, id: 'u_4', state: 'trashed' });
    const { nodes } = await openPage({ read: () => data });
    assert.match(nodes.get('unit-unlinked').textContent, /3 隻角色尚未對應資料庫/);
    const tiles = nodes.get('active-units').children.map(row => row.firstElementChild);
    assert.deepEqual(tiles.map(tile => tile.children[1].textContent), ['註記', '第 1 隻', '第 2 隻']);
    for (const tile of tiles) {
        assert.equal(tile.children[2].className, 'owned-tile-warning');
        assert.equal(tile.children[2].textContent, '⚠ 未對應');
    }
});

test('名冊尚未載入時有編號的不列為未對應，切換帳號後更新數量', async () => {
    const data = ownedData(sourced);
    data.accounts.push({ id: 'a_2', state: 'owned' });
    data.units.a_2 = [unit];
    const { nodes } = await openPage({ read: () => data, loadRoster: () => new Promise(() => {}) });
    assert.equal(nodes.get('unit-unlinked').hidden, true);
    const account = nodes.get('account-select');
    account.value = 'a_2';
    account.dispatch('change');
    assert.equal(nodes.get('unit-unlinked').hidden, false);
    assert.match(nodes.get('unit-unlinked').textContent, /1 隻角色尚未對應資料庫/);
});

test('警告清除搜尋與火屬性，再按顯示全部，保留排序且不寫入', async () => {
    const data = ownedData(unit);
    data.units.a_1.push({ ...sourced, id: 'u_2', createdAt: 2 });
    let writes = 0;
    const { nodes } = await openPage({ read: () => data, save() { writes++; }, update() { writes++; } });
    const node = id => nodes.get(id);
    const click = id => node(id).dispatch('click');
    node('unit-search').value = '來源';
    node('unit-search').dispatch('input');
    node('unit-sort').value = 'element';
    click('unit-filter');
    node('filter-火').checked = true;
    node('filter-status').value = 'tagged';
    node('filter-form').dispatch('submit');
    assert.equal(node('unit-filter-text').textContent, '火・有註記');
    assert.equal(node('unit-count').textContent, '顯示 0／總 2 隻');
    click('unit-filter');
    click('filter-reset');
    click('filter-cancel');
    assert.equal(node('unit-filter').focused, true);
    assert.equal(node('unit-filter-text').textContent, '火・有註記');
    click('unit-unlinked');
    assert.equal(node('unit-search').value, '');
    assert.equal(node('unit-active-filters').hidden, true);
    assert.equal(node('unit-unlinked').attributes['aria-pressed'], 'true');
    assert.equal(node('unit-count').textContent, '顯示 1／總 2 隻');
    assert.equal(node('active-units').firstElementChild.firstElementChild.dataset.ownedUnit, unit.id);
    click('unit-unlinked');
    assert.equal(node('unit-count').textContent, '顯示 2／總 2 隻');
    assert.equal(node('unit-filter').textContent, '篩選');
    assert.equal(node('unit-sort').value, 'element');
    assert.equal(writes, 0);
});

test('最後一隻完成對應仍有返回全部入口與可用焦點', async () => {
    const data = ownedData(unit);
    const page = await openPage({ read: () => data, update: edit => edit(data) });
    const node = id => page.nodes.get(id);
    node('unit-unlinked').dispatch('click');
    openDetail(page);
    node('unit-link-hints').firstElementChild.children[1].dispatch('click');
    await flush();
    assert.equal(node('units-empty').textContent, '目前沒有未對應角色。');
    assert.equal(node('units-empty').hidden, false);
    assert.equal(node('unit-show-all').hidden, false);
    assert.equal(node('unit-search').focused, true);
    node('unit-show-all').dispatch('click');
    assert.equal(node('unit-unlinked').hidden, true);
    assert.equal(node('unit-count').textContent, '顯示 1／總 1 隻');
});

test('依最近加入重排後焦點跟著原個體', async () => {
    const data = ownedData(unit);
    data.units.a_1.push({ ...sourced, id: 'u_2', createdAt: 2 });
    const { nodes } = await openPage({ read: () => data });
    const grid = nodes.get('active-units');
    grid.children[1].firstElementChild.focus();
    nodes.get('unit-sort').value = 'recent';
    nodes.get('unit-sort').dispatch('change');
    assert.equal(grid.firstElementChild.firstElementChild.dataset.ownedUnit, 'u_2');
    assert.equal(grid.children[1].firstElementChild.focused, true);
});

// ---------------- 帳號改名連動抽卡紀錄 ----------------
const drawsOf = () => [{ id: 1, account: '大號', pulls: 10 }, { id: 2, account: '小號', pulls: 20 }, { id: 3, account: '大號', pulls: 30 }];
const accountRow = (id, name, gachaNames, state = 'owned') => ({ id, name, gachaNames, order: 0, state, updatedAt: 1 });
const accountsData = (...accounts) => ({ accounts, units: Object.fromEntries(accounts.map(({ id }) => [id, []])) });

test('帳號改名：找出抽卡紀錄對應的帳號名，新名字有人用就不能一起改', () => {
    const big = accountRow('a_1', '大號', ['大號']);
    const find = (account, name, records = drawsOf(), ...others) => accountDrawRename(accountsData(account, ...others), account, name, records);
    assert.deepEqual(find(big, '主帳'), { from: '大號', count: 2, blocked: '' });
    assert.deepEqual(find(accountRow('a_1', '本尊', ['大號']), '本尊'), { from: '大號', count: 2, blocked: '' }, '以前只改過這邊的，再按一次改名可以補');
    assert.deepEqual(find(accountRow('a_1', '大號', ['舊名', '大號']), '主帳').from, '大號');
    assert.equal(find(big, '大號'), null, '沒改');
    assert.equal(find(accountRow('a_1', '本尊', ['大號', '小號']), '主帳'), null, '對應好幾個就不猜');
    assert.equal(find(accountRow('a_1', '大號', []), '主帳'), null);
    assert.equal(find(big, '主帳', [null, { id: 9 }]), null, '沒有紀錄要改');
    assert.match(find(big, '小號').blocked, /紀錄裡已經有「小號」/);
    assert.match(find(big, '主帳', drawsOf(), accountRow('a_2', '別的', ['主帳'], 'trashed')).blocked, /「主帳」已經是另一個帳號/);
    assert.match(find(big, '主帳', drawsOf(), accountRow('a_2', '大號', ['大號'])).blocked, /「大號」也對應到另一個帳號/);
    assert.equal(find(big, '主帳', drawsOf(), accountRow('a_2', '大號', ['大號'], 'trashed')).blocked, '');
});

test('帳號改名：只換帳號欄，對應一起換；中途有變就整個不改', () => {
    const rows = drawsOf();
    const next = renameDrawAccount(rows, '大號', '主帳');
    assert.deepEqual(next.map((row) => row.account), ['主帳', '小號', '主帳']);
    assert.deepEqual(next.map(({ account, ...rest }) => rest), rows.map(({ account, ...rest }) => rest));
    assert.deepEqual(rows, drawsOf(), '不動原本的');
    assert.throws(() => renameDrawAccount(rows, '大號', '小號'), /已經有「小號」/);
    assert.throws(() => renameDrawAccount(null, '大號', '主帳'), /格式錯誤/);
    assert.equal(renameDrawAccount(rows, '沒有', '主帳'), rows);

    const data = accountsData(accountRow('a_1', '大號', ['大號', '舊名']), accountRow('a_2', '小號', ['小號']));
    const saved = renameAccountAndDraws(ownedApi, data, 'a_1', '主帳', '大號', 5);
    assert.deepEqual(saved.accounts.map(({ name, gachaNames }) => [name, gachaNames]), [['主帳', ['主帳', '舊名']], ['小號', ['小號']]]);
    assert.equal(saved.accounts[0].updatedAt, 5);
    assert.equal(saved.accounts[1], data.accounts[1]);
    assert.throws(() => renameAccountAndDraws(ownedApi, data, 'a_1', '小號', '大號', 5), /另一個帳號/);
    assert.throws(() => renameAccountAndDraws(ownedApi, data, 'a_1', '主帳', '已變更', 5), /重新操作/);
    const shared = accountsData(accountRow('a_1', '大號', ['大號']), accountRow('a_2', '大號', ['大號']));
    assert.throws(() => renameAccountAndDraws(ownedApi, shared, 'a_1', '主帳', '大號', 5), /也對應到另一個帳號/);
    assert.throws(() => renameAccountAndDraws(ownedApi, data, 'a_9', '主帳', '大號', 5), /重新操作/);
});

test('帳號改名視窗：可取消、只改這邊、或先備份再一起改；讀不到紀錄就不改', async () => {
    let data = accountsData(accountRow('a_1', '大號', ['大號']));
    const values = { gachaRecords: JSON.stringify(drawsOf()) };
    let draws = drawsOf;
    const page = await openPage({
        read: () => data, draws: () => draws(), localStorage: drawStorage(values), 
        save(base, next) { data = next; return next; },
        update(edit, storage) { const next = edit(data); storage.setItem('owned', 'new'); data = next; return next; }
    });
    const node = (id) => page.nodes.get(id);
    const submit = async (name) => { node('account-name').value = name; node('account-rename').dispatch('submit'); await flush(); };
    const names = () => JSON.parse(values.gachaRecords).map((row) => row.account).join();

    await submit('主帳');
    assert.equal(node('account-draws-dialog').open, true);
    assert.match(node('account-draws-message').textContent, /有 2 筆的帳號是「大號」，要一起改成「主帳」/);
    node('account-draws-cancel').dispatch('click');
    assert.equal(data.accounts[0].name, '大號');

    draws = () => { throw new Error('讀不到'); };
    await submit('主帳');
    assert.equal(node('account-draws-dialog').open, false);
    assert.match(node('owned-error').textContent, /還沒改名/);
    assert.equal(data.accounts[0].name, '大號');
    draws = drawsOf;

    await submit('小號');
    assert.equal(node('account-draws-sync').hidden, true, '混在一起就不給選');
    node('account-draws-owned').dispatch('click');
    await flush();
    assert.deepEqual([data.accounts[0].name, data.accounts[0].gachaNames.join(), names()], ['小號', '大號', '大號,小號,大號']);

    await submit(' 主帳 ');
    assert.equal(node('account-draws-sync').hidden, false);
    assert.equal(page.downloads.length, 0);
    node('account-draws-sync').dispatch('click');
    await flush();
    assert.deepEqual([data.accounts[0].name, data.accounts[0].gachaNames.join(), names()], ['主帳', '主帳', '主帳,小號,主帳']);
    assert.deepEqual(JSON.parse(await page.downloads[0].text()), drawsOf(), '備份是改之前的');
    assert.match(page.downloads[1], /^gacha_改帳號名前_/);
    assert.match(node('owned-success').textContent, /2 筆也一起改了/);
});

test('登出時還有修改在存：不等它，畫面和視窗文字馬上清掉，存完也不再出現', async () => {
    const mine = accountsData(accountRow('a_1', '甲的帳號', []));
    let finish;
    const page = await openPage({
        importLocal: async () => mine,
        cloud: { save: () => new Promise((resolve) => { finish = resolve; }) }
    });
    const node = (id) => page.nodes.get(id);
    await page.auth({ uid: 'a' });
    assert.equal(node('account-name').value, '甲的帳號');
    node('account-draws-message').textContent = '帳號是「甲的帳號」';
    node('account-add').dispatch('submit');
    const signedOut = page.auth(null);
    assert.equal(node('account-name').value, '');
    assert.equal(node('account-draws-message').textContent, '');
    finish(mine);
    await signedOut;
    assert.equal(node('account-name').value, '');
    assert.equal(node('owned-editor').disabled, false);
    assert.equal(page.events.at(-1), '未登入・僅存本機');
});

test('改帳號名：登出時收起來、還沒補存的抽卡修改也會擋下一起改', async () => {
    const asked = [];
    const page = await openPage({
        importLocal: async () => accountsData(accountRow('a_1', '大號', ['大號'])), draws: drawsOf,
        shared: { unsyncedTools: (_, uid) => { asked.push(uid); return ['抽卡統計']; } }
    });
    const node = (id) => page.nodes.get(id);
    await page.auth({ uid: 'a' });
    node('account-name').value = '主帳';
    node('account-rename').dispatch('submit');
    await flush();
    assert.deepEqual(asked, ['a']);
    assert.equal(node('account-draws-sync').hidden, true);
    assert.match(node('account-draws-message').textContent, /還有沒上傳的修改/);
});

test('雲端不收本機清單時說明，雲端資料照常使用', async () => {
    const page = await openPage({ async importLocal({ onImportFailed }) { onImportFailed(); return rosterData(); } });
    await page.auth({ uid: 'a' });
    assert.match(page.nodes.get('owned-local-notice').textContent, /雲端沒有收下/);
    assert.equal(page.nodes.get('owned-editor').disabled, false);
});

test('按登出時還在存：等它存完；沒存成或等太久就不登出，填的內容還在', async () => {
    let settle;
    const page = await openPage({
        importLocal: async () => accountsData(accountRow('a_1', '甲的帳號', [])),
        cloud: { save: () => new Promise((resolve, reject) => { settle = { resolve, reject }; }) }
    });
    const node = (id) => page.nodes.get(id);
    await page.auth({ uid: 'a' });
    assert.equal(await page.beforeSignOut(), '');
    const start = () => { node('account-new-name').value = '新帳'; node('account-add').dispatch('submit'); return page.beforeSignOut(); };
    let waiting = start();
    settle.resolve(rosterData());
    assert.equal(await waiting, '');
    waiting = start();
    settle.reject(new Error('失敗'));
    assert.match(await waiting, /還沒登出/);
    assert.equal(node('account-new-name').value, '新帳');
    waiting = start();
    [...page.timers.values()].filter(({ delay }) => delay === 10000).forEach(({ callback }) => callback());
    assert.match(await waiting, /還沒登出/);
    assert.equal(await page.beforeSignOut(), '', '說明過還是要登出就不再等');
});

test('登入時本機那筆沒存成：說明，不無聲清掉', async () => {
    let reject;
    const page = await openPage({ save: () => new Promise((_, fail) => { reject = fail; }) });
    page.nodes.get('account-add').dispatch('submit');
    const signIn = page.auth({ uid: 'a' });
    reject(new Error('空間不足'));
    await signIn;
    assert.match(page.nodes.get('owned-error').textContent, /沒有存到這台裝置/);
    assert.equal(page.events.at(-1), '已同步雲端');
});

test('在別頁換人時還在存的那筆沒存成：新帳號照常開啟，並提示', async () => {
    let reject;
    const page = await openPage({ cloud: { save: () => new Promise((_, fail) => { reject = fail; }) } });
    await page.auth({ uid: 'a' });
    page.nodes.get('account-add').dispatch('submit');
    await page.auth({ uid: 'b' });
    assert.equal(page.events.at(-1), '已同步雲端');
    assert.equal(page.nodes.get('owned-editor').disabled, false);
    reject(new Error('登入狀態已變更'));
    await flush();
    assert.match(page.nodes.get('owned-error').textContent, /沒有存成/);
    assert.equal(page.nodes.get('owned-editor').disabled, false);
});

test('本機改名等著存時換人登入：不改到另一個帳號的抽卡紀錄', () => {
    for (const [key, value] of [['ms.gacha.last_uid', 'b'], ['ms.gacha.signed_edit', '{"uid":"b"}'], ['gacha_last_uid_v1', 'b']]) {
        const values = { gachaRecords: JSON.stringify(records), owned: 'old' };
        const early = localStorageWithDrawRename(drawStorage(values), rewriteDraw);
        values[key] = value;
        const before = { ...values };
        for (const store of [early, localStorageWithDrawRename(drawStorage(values), rewriteDraw)]) {
            assert.throws(() => store.setItem('owned', 'new'), /是登入帳號的/);
            assert.deepEqual(values, before);
        }
    }
});

test('改帳號名：雲端沒有相符的紀錄，但有還沒補存的修改時也先提醒', async () => {
    const page = await openPage({
        importLocal: async () => accountsData(accountRow('a_1', '大號', ['大號'])), draws: () => [],
        shared: { unsyncedTools: () => ['抽卡統計'] }
    });
    await page.auth({ uid: 'a' });
    page.nodes.get('account-name').value = '主帳';
    page.nodes.get('account-rename').dispatch('submit');
    await flush();
    assert.equal(page.nodes.get('account-draws-dialog').open, true);
    assert.match(page.nodes.get('account-draws-message').textContent, /還有沒上傳的修改/);
});
