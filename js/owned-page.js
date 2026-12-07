(function (root) {
    'use strict';

    function createCharacterPicker(pools, roster, fixes) {
        const index = pools.buildCharacterIndex(roster, { fixes });
        const entries = (roster?.characters || []).filter((row) => row.id && row.name).map((row) => ({
            row,
            index: pools.buildCharacterIndex({ characters: [row] }),
            keys: [row.id, row.name, ...(row.aliases || []), ...(row.forms || []).map((form) => form?.name)]
                .map(pools.poolKey).filter(Boolean)
        }));
        const byId = new Map(entries.map((entry) => [entry.row.id, entry]));

        function choices(name) {
            const key = pools.poolKey(pools.baseCharacterName(name));
            if (!key) return [];
            const exact = pools.lookupCharacter(index, name);
            const isExact = (entry) => entry.keys.includes(key) || entry.row.id === exact?.id;
            const matches = entries.filter((entry) => isExact(entry) || entry.keys.some((value) => value.includes(key)));
            matches.sort((a, b) => Number(isExact(b)) - Number(isExact(a)));
            return matches.filter((entry, position) => position < 30 || isExact(entry)).map(({ row }) => row);
        }

        function unitInput(name, choice) {
            if (choice === 'custom') return { name, cid: null };
            const entry = byId.get(choice);
            if (!entry) throw new Error('請選擇角色版本');
            return { name: entry.row.name, cid: pools.lookupCharacter(entry.index, entry.row.name)?.id || null };
        }

        function display(unit, mode) {
            const entry = byId.get(unit.cid);
            if (!entry || mode === 'base') return unit.name;
            const shown = pools.displayCharacterName(entry.index, entry.row.name, mode).name;
            return shown === entry.row.name ? unit.name : shown;
        }

        return { choices, unitInput, display };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { createCharacterPicker };
        return;
    }

    document.addEventListener('DOMContentLoaded', () => {
        const O = root.MSOwned;
        const S = root.Shared;
        const P = root.CharacterPools;
        const $ = (id) => document.getElementById(id);
        const editor = $('owned-editor');
        const error = $('owned-error');
        const retry = $('owned-retry');
        const localNotice = $('owned-local-notice');
        const resetLocal = $('owned-reset-local');
        const accountSelect = $('account-select');
        const accountName = $('account-name');
        const search = $('unit-name');
        const choice = $('unit-choice');

        function showError(message) {
            error.textContent = message;
            error.hidden = !message;
        }

        function showLocalNotice(message = '', damaged = false) {
            localNotice.textContent = message;
            localNotice.hidden = !message;
            resetLocal.hidden = !damaged;
        }

        const showDamagedLocal = () => showLocalNotice('本機清單格式錯誤，未併入', true);

        if (!O || !S || !P) {
            showError('無法載入持有角色清單，請重新整理頁面。');
            return;
        }

        // 延後存取 localStorage，讓瀏覽器封鎖儲存時仍能在畫面上顯示原因。
        const storage = {
            getItem: (key) => root.localStorage.getItem(key),
            setItem: (key, value) => root.localStorage.setItem(key, value),
            removeItem: (key) => root.localStorage.removeItem(key),
            get length() { return root.localStorage.length; },
            key: (index) => root.localStorage.key(index)
        };
        const locks = root.navigator.locks;
        const localStore = O.createLocalStore({ storage, locks });
        const channel = typeof root.BroadcastChannel === 'function' ? new root.BroadcastChannel(O.LOCAL_KEY) : null;
        const authKey = (uid) => JSON.stringify([root.envAppId || 'default-app-id', uid]);
        const draftTags = new Map();
        let data = O.emptyRoster();
        let picker = createCharacterPicker(P);
        let rosterReady = false;
        let refreshSequence = 0;
        let accountId = '';
        let renderedAccountId = '';
        let user = null;
        let store = localStore;
        let revision = 0;
        let openSequence = 0;
        let pendingSave;
        let busy = false;
        let ready = false;
        let needsRefresh = false;

        function button(text, action, className = 'ms-btn ms-btn-ghost') {
            const node = S.el('button', className, text);
            node.type = 'button';
            node.addEventListener('click', action);
            return node;
        }

        function option(value, text) {
            const node = S.el('option', '', text);
            node.value = value;
            return node;
        }

        function renderChoices() {
            const name = search.value.trim();
            if (!rosterReady) {
                choice.replaceChildren(option('', '正在讀取角色名冊…'));
                return;
            }
            const matches = picker.choices(name);
            const before = choice.value;
            const options = [option('', name ? '請選擇版本' : '先輸入角色名稱')];
            for (const row of matches) {
                const details = [row.id, row.kind, row.element].filter(Boolean).join('・');
                options.push(option(row.id, row.name + '（' + details + '）'));
            }
            if (name) options.push(option('custom', '「' + name + '」（自訂名稱，無名冊編號）'));
            choice.replaceChildren(...options);
            if (name && !matches.length) choice.value = 'custom';
            else if (before !== 'custom' && options.some((entry) => entry.value === before)) choice.value = before;
        }

        function renderUnit(unit, selectedId, mode) {
            const row = S.el('li');
            row.append(S.el('strong', '', picker.display(unit, mode)));
            if (unit.state === 'trashed') {
                if (unit.tags.length) row.append(S.el('p', '', '註記　' + unit.tags.join('、')));
                row.append(button('還原', () => save((base, now) => O.restoreUnit(base, selectedId, unit.id, now))));
                return row;
            }

            const form = S.el('form', 'owned-row');
            const label = S.el('label', '', '註記（用逗號分隔）');
            const input = S.el('input', 'form-control');
            input.value = draftTags.get(unit.id) ?? unit.tags.join('、');
            input.addEventListener('input', () => draftTags.set(unit.id, input.value));
            label.append(input);
            const submit = S.el('button', 'ms-btn ms-btn-ghost', '儲存註記');
            submit.type = 'submit';
            form.append(label, submit);
            form.addEventListener('submit', (event) => {
                event.preventDefault();
                const tags = input.value.split(/[,，、]/);
                save((base, now) => O.setUnitTags(base, selectedId, unit.id, tags, now),
                    () => draftTags.delete(unit.id));
            });
            row.append(form, button('移到垃圾桶', () =>
                save((base, now) => O.trashUnit(base, selectedId, unit.id, now), () => draftTags.delete(unit.id))));
            return row;
        }

        function render() {
            const accounts = O.ordered(data.accounts);
            const active = accounts.filter((account) => account.state === 'owned');
            const trash = accounts.filter((account) => account.state === 'trashed');
            const selected = active.find((account) => account.id === accountId) || active[0];
            accountId = selected?.id || '';
            const oldName = accountName.defaultValue;
            if (renderedAccountId !== accountId || accountName.value === oldName) accountName.value = selected?.name || '';
            accountName.defaultValue = selected?.name || '';
            renderedAccountId = accountId;
            $('account-tools').hidden = !selected;
            $('owned-units').hidden = !selected;
            accountSelect.replaceChildren(...active.map((account) => option(account.id, account.name)));
            accountSelect.value = accountId;
            $('account-up').disabled = selected === active[0];
            $('account-down').disabled = selected === active[active.length - 1];
            $('account-bin').hidden = !trash.length;
            $('trashed-accounts').replaceChildren(...trash.map((account) => {
                const row = S.el('li', 'owned-actions');
                row.append(S.el('span', '', account.name), button('還原帳號', () =>
                    save((base, now) => O.restoreAccount(base, account.id, now), () => { accountId = account.id; })));
                return row;
            }));

            const mode = P.readNameMode(storage.getItem);
            const units = data.units[accountId] || [];
            const owned = units.filter((unit) => unit.state === 'owned');
            const trashed = units.filter((unit) => unit.state === 'trashed');
            $('units-title').textContent = '持有角色（' + owned.length + '）';
            $('units-empty').hidden = owned.length > 0;
            $('unit-bin').hidden = !trashed.length;
            $('unit-bin-label').textContent = '角色垃圾桶（' + trashed.length + '）';
            $('active-units').replaceChildren(...owned.map((unit) => renderUnit(unit, accountId, mode)));
            $('trashed-units').replaceChildren(...trashed.map((unit) => renderUnit(unit, accountId, mode)));
        }

        function setBusy(value) {
            busy = value;
            editor.disabled = busy || !ready;
            retry.disabled = busy;
            resetLocal.disabled = busy;
        }

        function save(edit, onSaved) {
            if (busy || !ready) return;
            pendingSave = saveChanges(edit, onSaved).finally(() => { pendingSave = undefined; });
        }

        async function saveChanges(edit, onSaved) {
            const activeRevision = revision;
            setBusy(true);
            showError('');
            try {
                const next = await store.save(data, edit(data, Date.now()));
                if (activeRevision !== revision) return;
                data = next;
                onSaved?.();
                render();
                if (user) channel?.postMessage(authKey(user.uid));
            } catch (cause) {
                if (activeRevision === revision) {
                    if (cause instanceof O.LocalRosterFormatError) showLocalReadFailure();
                    else showError('儲存失敗，請再試一次。' + (cause.message ? ' ' + cause.message : ''));
                }
            } finally {
                if (activeRevision === revision) {
                    setBusy(false);
                    if (needsRefresh) refresh();
                }
            }
        }

        function downloadJson(raw, prefix) {
            const blob = new Blob([raw], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = prefix + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
            document.body.append(link);
            try {
                link.click();
            } finally {
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        }

        function cloudStore(uid, activeRevision) {
            const { doc, runTransaction } = root.firebaseFns;
            const appId = root.envAppId || 'default-app-id';
            const paths = root.MSShared?.PATHS;
            const ref = (key) => {
                const path = key === 'accounts' ? paths?.ownedAccounts?.(appId, uid) : paths?.ownedUnits?.(appId, uid, key);
                return doc(root.db, ...(path || ['artifacts', appId, 'users', uid, 'owned_data',
                    key === 'accounts' ? 'owned_accounts' : 'owned_units_' + key]));
            };
            const checkAuth = () => {
                if (activeRevision !== revision || root.firebaseAuth.currentUser?.uid !== uid) {
                    throw new Error('登入狀態已變更');
                }
            };
            const transact = (work) => runTransaction(root.db, async (transaction) => {
                checkAuth();
                const result = await work({
                    async get(key) {
                        const snapshot = await transaction.get(ref(key));
                        checkAuth();
                        return snapshot.exists() ? snapshot.data() : null;
                    },
                    set(key, value) {
                        checkAuth();
                        transaction.set(ref(key), value);
                    }
                });
                checkAuth();
                return result;
            });
            return O.createCloudStore({
                localStore, storage, key: authKey(uid), uid, locks, transact,
                async confirmImport() {
                    checkAuth();
                    return root.confirm('這台裝置的本機清單已併入另一個帳號，要也併入目前登入的帳號嗎？');
                },
                onInvalidLocal() {
                    checkAuth();
                    showDamagedLocal();
                },
                backup(cloud) {
                    checkAuth();
                    downloadJson(JSON.stringify(cloud, null, 2), 'owned_cloud_backup_');
                }
            });
        }

        function showLocalReadFailure() {
            ready = false;
            retry.hidden = false;
            S.setStatus('offline', '本機清單無法使用');
            showDamagedLocal();
        }

        function showSignedOutNotice() {
            showLocalNotice(localStore.hasImported()
                ? '這是登入前留在這台裝置的本機清單；登入後的變更存在雲端，不在這裡' : '');
        }

        async function openFor(nextUser) {
            const sequence = ++openSequence;
            if (pendingSave) {
                ready = false;
                await pendingSave;
                if (sequence !== openSequence) return;
            }
            const activeRevision = ++revision;
            const wasCloud = !!user;
            user = nextUser;
            ready = false;
            needsRefresh = false;
            retry.hidden = true;
            setBusy(true);
            showError('');
            showLocalNotice();
            if (wasCloud || user) {
                data = O.emptyRoster();
                accountId = '';
                draftTags.clear();
                $('account-new-name').value = '';
                search.value = '';
                renderChoices();
                render();
            }
            S.setStatus(user ? 'offline' : 'local', user ? '正在讀取雲端清單…' : '本機清單');
            try {
                const nextStore = user ? cloudStore(user.uid, activeRevision) : localStore;
                const loaded = user ? await nextStore.importLocal() : nextStore.read();
                if (activeRevision !== revision) return;
                if (!user) showSignedOutNotice();
                store = nextStore;
                data = loaded;
                ready = true;
                S.setStatus(user ? 'online' : 'local', user ? '雲端清單' : '本機清單');
                if (user) channel?.postMessage(authKey(user.uid));
            } catch (cause) {
                if (activeRevision !== revision) return;
                if (cause instanceof O.LocalRosterFormatError) {
                    showLocalReadFailure();
                } else {
                    retry.hidden = false;
                    S.setStatus('offline', user ? '雲端清單無法使用' : '本機清單無法使用');
                    showError('讀取或同步清單失敗。' + (cause.message ? ' ' + cause.message : ''));
                }
            } finally {
                if (activeRevision === revision) {
                    setBusy(false);
                    render();
                    if (ready && needsRefresh) refresh();
                }
            }
        }

        async function refresh() {
            if (busy) {
                needsRefresh = true;
                return;
            }
            if (!ready) return;
            needsRefresh = false;
            const activeRevision = revision;
            const sequence = ++refreshSequence;
            const previous = data;
            try {
                const next = await store.read();
                if (activeRevision === revision && sequence === refreshSequence && !busy && data === previous) {
                    if (!user) showSignedOutNotice();
                    if (JSON.stringify(previous) !== JSON.stringify(next)) {
                        data = next;
                        render();
                    }
                }
            } catch (cause) {
                if (activeRevision !== revision || sequence !== refreshSequence || busy || data !== previous) return;
                if (cause instanceof O.LocalRosterFormatError) {
                    showLocalReadFailure();
                    setBusy(false);
                } else {
                    showError('重新讀取清單失敗。' + (cause.message ? ' ' + cause.message : ''));
                }
            }
        }

        const submit = (id, handler) => $(id).addEventListener('submit', (event) => {
            event.preventDefault();
            handler();
        });
        const newId = (prefix) => {
            const random = root.crypto.getRandomValues(new Uint8Array(16));
            const token = Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');
            return O.makeId(prefix, token);
        };
        submit('account-add', () => {
            const input = $('account-new-name');
            const name = input.value;
            const id = newId('a');
            save((base, now) => O.addAccount(base, { id, name, now }), () => {
                accountId = id;
                input.value = '';
            });
        });
        submit('account-rename', () => {
            const name = accountName.value;
            save((base, now) => O.renameAccount(base, accountId, name, now), () => { accountName.defaultValue = name; });
        });
        accountSelect.addEventListener('change', () => {
            accountId = accountSelect.value;
            render();
        });
        $('account-up').addEventListener('click', () => save((base, now) => O.moveAccount(base, accountId, -1, now)));
        $('account-down').addEventListener('click', () => save((base, now) => O.moveAccount(base, accountId, 1, now)));
        $('account-trash').addEventListener('click', () => {
            if (confirm('將目前的帳號移到垃圾桶？還原帳號後可再查看這個帳號的角色。')) {
                save((base, now) => O.trashAccount(base, accountId, now));
            }
        });
        search.addEventListener('input', () => {
            choice.value = '';
            renderChoices();
        });
        submit('unit-add', () => {
            save((base, now) => O.addUnit(base, accountId, {
                ...picker.unitInput(search.value, choice.value), id: newId('u'), now
            }), () => {
                search.value = '';
                renderChoices();
            });
        });
        retry.addEventListener('click', () => openFor(user));
        resetLocal.addEventListener('click', async () => {
            if (busy || resetLocal.hidden) return;
            const activeRevision = revision;
            setBusy(true);
            showError('');
            try {
                await localStore.resetCorrupt((raw) => downloadJson(raw, 'owned_local_raw_'));
                if (activeRevision === revision) await openFor(user);
            } catch (cause) {
                if (activeRevision !== revision) return;
                setBusy(false);
                showError('無法重置本機清單，請再試一次。' + (cause.message ? ' ' + cause.message : ''));
            }
        });
        if (channel) channel.onmessage = (event) => { if (user && event.data === authKey(user.uid)) refresh(); };
        root.addEventListener('focus', refresh);
        root.addEventListener('storage', (event) => {
            if (event.key === O.LOCAL_KEY && !user) refresh();
            if (event.key === P.NAME_MODE_KEY) render();
        });

        if (!root.MSShared) {
            const toggle = document.querySelector('.toolbox-main-btn');
            toggle.addEventListener('click', () => {
                const open = toggle.parentElement.classList.toggle('is-open');
                toggle.setAttribute('aria-expanded', String(open));
            });
        }
        S.loadToolboxMenu();
        renderChoices();
        openFor(null);
        S.initAuth(openFor).then((available) => {
            if (!available && ready) S.setStatus('local', '本機清單（登入暫時無法使用）');
        });
        Promise.all([S.loadRoster(), S.loadNameFixes()]).then(([{ data: roster }, fixes]) => {
            picker = createCharacterPicker(P, roster, fixes);
        }).catch(() => {
            const notice = $('roster-notice');
            notice.textContent = '角色名冊暫時無法讀取，仍可用自訂名稱加入。';
            notice.hidden = false;
        }).finally(() => {
            rosterReady = true;
            renderChoices();
            render();
        });
    });
})(this);
