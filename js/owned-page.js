(function (root) {
    'use strict';

    const DRAW_RECORDS_KEY = 'gachaRecords';
    const DRAW_UNSYNCED_KEY = 'unsynced';

    function createCharacterPicker(pools, roster, fixes) {
        const entries = (roster?.characters || []).filter((row) => row.id && row.name).map((row) => {
            const index = pools.buildCharacterIndex({ characters: [row] });
            const keys = [row.id, row.name, ...(row.aliases || []), ...pools.displayForms(row).map(({ name }) => name)]
                .map(pools.poolKey).filter(Boolean);
            return { row, index, keys };
        });
        const byId = new Map(entries.map((entry) => [entry.row.id, entry]));

        function exactMatches(name) {
            const base = pools.baseCharacterName(name);
            if (!base) return [];
            const keys = [base, pools.resolveName(fixes, base)].map(pools.poolKey);
            return entries.filter((entry) => keys.some((key) => entry.keys.includes(key))).map(({ row }) => row);
        }

        function choices(name, selectedId) {
            const key = pools.poolKey(pools.baseCharacterName(name));
            const exact = exactMatches(name);
            const selected = byId.get(selectedId)?.row;
            if (selected && !exact.includes(selected)) exact.unshift(selected);
            if (!key) return exact;
            const exactIds = new Set(exact.map(({ id }) => id));
            const partial = entries.filter(({ row, keys }) => !exactIds.has(row.id)
                && keys.some((value) => value.includes(key)));
            return exact.concat(partial.slice(0, Math.max(0, 30 - exact.length)).map(({ row }) => row));
        }

        function unitInput(name, choice, unit, rosterReady = true) {
            if (choice === 'keep' && unit?.cid) return { name, cid: unit.cid };
            if (!rosterReady && (choice !== 'custom' || unit?.cid)) {
                throw new Error('名冊暫時無法讀取，只能維持原有的連結狀態。');
            }
            if (choice === 'custom') return { name, cid: null };
            const entry = byId.get(choice);
            if (!entry) throw new Error('請選擇角色版本');
            return { name: entry.row.name, cid: entry.row.id };
        }

        function display(unit, mode) {
            const entry = byId.get(unit.cid);
            if (!entry || mode === 'base') return unit.name;
            const shown = pools.displayCharacterName(entry.index, entry.row.name, mode).name;
            return shown === entry.row.name ? unit.name : shown;
        }

        return { choices, exactMatches, unitInput, display };
    }

    function linkCandidates(picker, unit, rosterReady) {
        return rosterReady && unit.state === 'owned' && unit.cid === null ? picker.exactMatches(unit.name) : [];
    }

    function currentOwnedUnit(data, accountId, unit) {
        const account = data.accounts.find(({ id }) => id === accountId);
        const latest = data.units[accountId]?.find(({ id }) => id === unit.id);
        if (account?.state !== 'owned' || latest?.state !== 'owned' || latest.name !== unit.name
            || latest.cid !== unit.cid || latest.from?.rid !== unit.from?.rid
            || latest.from?.name !== unit.from?.name || latest.from?.k !== unit.from?.k) {
            throw new Error('角色或帳號已在其他工具變更，請重新操作。');
        }
        return latest;
    }

    function linkOwnedUnit(O, data, accountId, unit, picked, useRosterName, now) {
        const latest = currentOwnedUnit(data, accountId, unit);
        if (latest.cid !== null || !picked.cid) throw new Error('無法連結這隻角色。');
        return O.renameUnit(data, accountId, unit.id, { name: useRosterName ? picked.name : latest.name, cid: picked.cid, now });
    }

    // 抽卡備註以空白分隔角色，抽卡來源也使用去除空白的名稱。
    const drawCharacterName = (name) => name.replace(/\s+/g, '');

    function needsDrawRename(unit, name, renameName) {
        return !!unit.from && name !== unit.name
            && renameName(unit.from.name) !== renameName(drawCharacterName(name));
    }

    function editOwnedUnit(O, data, accountId, unit, { name, cid, syncDraw, renameName, now }) {
        const latest = currentOwnedUnit(data, accountId, unit);
        if (name === latest.name && cid === latest.cid) return data;
        const source = {};
        if (syncDraw && needsDrawRename(latest, name, renameName)) {
            const fromName = drawCharacterName(name);
            const target = renameName(fromName);
            let maxK = 0;
            for (const list of Object.values(data.units)) {
                for (const other of list) {
                    if (other !== latest && other.from?.rid === latest.from.rid && renameName(other.from.name) === target) {
                        maxK = Math.max(maxK, other.from.k);
                    }
                }
            }
            source.fromName = fromName;
            source.fromK = maxK + 1;
        }
        return O.renameUnit(data, accountId, unit.id, { name, cid, now, ...source });
    }

    function renameDrawRecord(records, from, name, renameName, notesApi) {
        if (!Array.isArray(records)) throw new Error('抽卡紀錄格式錯誤。');
        const index = records.findIndex((row) => row && String(row.id) === from.rid);
        if (index < 0) throw new Error('找不到這隻角色的抽卡紀錄。');
        if (!notesApi?.renameOneCharacter) throw new Error('無法載入抽卡紀錄功能，請重新整理頁面。');
        const record = records[index];
        if (typeof record.notes !== 'string') throw new Error('抽卡紀錄備註格式錯誤。');
        const notes = notesApi.renameOneCharacter(record.notes, record.tag, from.name, drawCharacterName(name), renameName);
        if (notes === record.notes) return records;
        const next = records.slice();
        next[index] = { ...record, notes };
        return next;
    }

    function localStorageWithDrawRename(storage, rewriteDraw) {
        return {
            getItem: (key) => storage.getItem(key),
            setItem(key, value) {
                const raw = storage.getItem(DRAW_RECORDS_KEY);
                if (raw === null) throw new Error('找不到本機抽卡紀錄。');
                let records;
                try { records = JSON.parse(raw); }
                catch { throw new Error('本機抽卡紀錄格式錯誤。'); }
                const updated = rewriteDraw(records);
                const written = updated === records ? raw : JSON.stringify(updated);
                const unsynced = storage.getItem(DRAW_UNSYNCED_KEY);
                if (storage.getItem(DRAW_RECORDS_KEY) !== raw) {
                    throw new Error('本機抽卡紀錄已在其他分頁變更，請重新操作。');
                }
                if (updated === records) return storage.setItem(key, value);
                storage.setItem(DRAW_RECORDS_KEY, written);
                try {
                    // 保留同步基準，讓抽卡統計下次登入時能辨識本機改名。
                    storage.setItem(DRAW_UNSYNCED_KEY, '1');
                    storage.setItem(key, value);
                } catch (error) {
                    try {
                        if (storage.getItem(DRAW_RECORDS_KEY) !== written) {
                            throw new Error('本機抽卡紀錄已在其他分頁變更');
                        }
                        storage.setItem(DRAW_RECORDS_KEY, raw);
                        if (storage.getItem(DRAW_UNSYNCED_KEY) !== unsynced) {
                            if (unsynced === null) storage.removeItem(DRAW_UNSYNCED_KEY);
                            else storage.setItem(DRAW_UNSYNCED_KEY, unsynced);
                        }
                    } catch (rollbackError) {
                        throw new Error('持有清單寫入失敗，也無法完整還原本機抽卡紀錄：' + rollbackError.message, { cause: error });
                    }
                    throw error;
                }
            }
        };
    }

    async function prepareCloudDrawRename(tx, ref, rewriteDraw) {
        const snapshot = await tx.get(ref);
        if (!snapshot.exists()) throw new Error('找不到雲端抽卡紀錄。');
        const { records, version } = snapshot.data();
        const updated = rewriteDraw(records);
        if (updated === records) return;
        return () => tx.set(ref, {
            records: updated, version: (Number.isInteger(version) ? version : 0) + 1, lastUpdated: new Date()
        }, { merge: true });
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            createCharacterPicker, linkCandidates, linkOwnedUnit, needsDrawRename, editOwnedUnit, renameDrawRecord,
            localStorageWithDrawRename, prepareCloudDrawRename
        };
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
        const unitDialog = $('unit-dialog');
        const unitDialogError = $('unit-dialog-error');
        const editSearch = $('unit-edit-name');
        const editChoice = $('unit-edit-choice');
        const editForm = $('unit-edit');
        const drawChoices = $('unit-draw-choices');
        const useRosterName = $('unit-roster-name');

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
        let nameFixes;
        let rosterReady = false;
        let rosterLoading = true;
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
        let unitEdit;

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

        function choiceLabel(row) {
            const details = [row.id, row.kind, row.element].filter(Boolean).join('・');
            return row.name + '（' + details + '）';
        }

        function renderChoices(searchInput = search, select = choice, allowCustom = true, selectedId, currentCid) {
            const name = searchInput.value.trim();
            if (rosterLoading && select === choice) {
                select.replaceChildren(option('', '正在讀取角色名冊…'));
                return;
            }
            const matches = picker.choices(name, selectedId);
            const before = selectedId ?? select.value;
            const options = [option('', name ? '請選擇版本' : '先輸入角色名稱')];
            if (currentCid) options.push(option('keep', '維持目前連結（' + currentCid + '）'));
            for (const row of matches) options.push(option(row.id, choiceLabel(row)));
            const showCustom = name && allowCustom && (rosterReady || !currentCid);
            if (showCustom) options.push(option('custom', '「' + name + '」（自訂名稱，無名冊編號）'));
            select.replaceChildren(...options);
            if (options.some((entry) => before && entry.value === before)) select.value = before;
            else if (currentCid) select.value = 'keep';
            else if (showCustom && !matches.length) select.value = 'custom';
        }

        function showUnitDialogError(message = '') {
            unitDialogError.textContent = message;
            unitDialogError.hidden = !message;
        }

        function canSaveUnitDialog() {
            showUnitDialogError(busy ? '正在儲存或讀取清單，請稍後再試。'
                : !ready ? '持有清單目前無法儲存。' : '');
            return !busy && ready;
        }

        function openUnitDialog(unit, selectedId, linking) {
            if (busy || !ready || rosterLoading || (linking && !rosterReady)) return;
            unitEdit = { unit, selectedId, linking };
            $('unit-dialog-title').textContent = linking ? '連到名冊' : '改名';
            $('unit-dialog-current').textContent = '目前名稱　' + unit.name;
            $('unit-edit-name-label').textContent = linking ? '搜尋名冊角色' : '新名字';
            $('unit-edit-submit').textContent = linking ? '確認連結' : '確認改名';
            $('unit-roster-name-label').hidden = !linking;
            useRosterName.checked = false;
            editForm.hidden = false;
            drawChoices.hidden = true;
            showUnitDialogError();
            editSearch.setCustomValidity('');
            editSearch.value = unit.name;
            editChoice.value = '';
            if (linking) {
                renderChoices(editSearch, editChoice, false);
            } else {
                const exact = picker.exactMatches(unit.name);
                const selected = unit.cid ? 'keep' : exact.length === 1 ? exact[0].id : 'custom';
                renderChoices(editSearch, editChoice, true, selected, unit.cid);
            }
            unitDialog.showModal();
        }

        function linkUnit(unit, selectedId, picked) {
            save((base, now) => linkOwnedUnit(O, base, selectedId, unit, picked, false, now), undefined, { update: true });
        }

        function renameUnit(syncDraw) {
            if (!canSaveUnitDialog()) return;
            const { unit, selectedId, picked, renameName } = unitEdit;
            const rewriteDraw = syncDraw
                ? (records) => renameDrawRecord(records, unit.from, picked.name, renameName, root.GachaNotes)
                : undefined;
            unitDialog.close();
            save((base, now) => editOwnedUnit(O, base, selectedId, unit, { ...picked, syncDraw, renameName, now }),
                undefined, { update: true, rewriteDraw });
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
            const actions = S.el('div', 'owned-actions');
            const rename = button('改名', () => openUnitDialog(unit, selectedId, false));
            rename.disabled = rosterLoading;
            actions.append(button('移到垃圾桶', () =>
                save((base, now) => O.trashUnit(base, selectedId, unit.id, now), () => draftTags.delete(unit.id))),
                rename);
            if (rosterReady && unit.cid === null) {
                actions.append(button('連到名冊', () => openUnitDialog(unit, selectedId, true)));
            }
            row.append(form, actions);
            const candidates = linkCandidates(picker, unit, rosterReady);
            if (candidates.length) {
                const hint = S.el('div', 'owned-actions owned-hint');
                const single = candidates.length === 1;
                hint.append(S.el('span', '', single ? '可連到 ' + choiceLabel(candidates[0]) : '可能是：'));
                for (const candidate of candidates) {
                    const link = button(single ? '連結' : choiceLabel(candidate), () =>
                        linkUnit(unit, selectedId, picker.unitInput(unit.name, candidate.id)));
                    hint.append(link);
                }
                row.append(hint);
            }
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

        function save(edit, onSaved, options) {
            if (busy || !ready) return;
            pendingSave = saveChanges(edit, onSaved, options).finally(() => { pendingSave = undefined; });
        }

        async function saveChanges(edit, onSaved, { update, rewriteDraw } = {}) {
            const activeRevision = revision;
            setBusy(true);
            showError('');
            try {
                const now = Date.now();
                const target = rewriteDraw ? storeWithDrawRename(activeRevision, rewriteDraw) : store;
                const next = update ? await target.update((latest) => edit(latest, now))
                    : await target.save(data, edit(data, now));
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

        function storeWithDrawRename(activeRevision, rewriteDraw) {
            if (!user) {
                return O.createLocalStore({ locks, storage: localStorageWithDrawRename(storage, rewriteDraw) });
            }
            const path = root.MSShared.PATHS.gachaRecords(root.envAppId || 'default-app-id', user.uid);
            const ref = root.firebaseFns.doc(root.db, ...path);
            return cloudStore(user.uid, activeRevision, (tx) => prepareCloudDrawRename(tx, ref, rewriteDraw));
        }

        function cloudStore(uid, activeRevision, beforeTransaction) {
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
                const finish = await beforeTransaction?.(transaction);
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
                finish?.();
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
            if (unitDialog.open) unitDialog.close();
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
        editSearch.addEventListener('input', () => {
            editSearch.setCustomValidity('');
            editChoice.value = '';
            const { unit, linking } = unitEdit;
            renderChoices(editSearch, editChoice, !linking, undefined, linking ? undefined : unit.cid);
        });
        submit('unit-edit', () => {
            if (!canSaveUnitDialog()) return;
            const name = editSearch.value.trim();
            if (!name) {
                editSearch.setCustomValidity('請輸入角色名稱。');
                editSearch.reportValidity();
                return;
            }
            const { unit, linking } = unitEdit;
            let picked;
            try {
                picked = picker.unitInput(name, editChoice.value, linking ? undefined : unit, rosterReady);
                if (linking && !picked.cid) throw new Error('請選擇要連結的名冊版本。');
            } catch (cause) {
                showUnitDialogError(cause.message);
                return;
            }
            if (linking && !useRosterName.checked) picked.name = unit.name;
            const fixes = nameFixes;
            const renameName = (value) => P.fixCharacterName(fixes, value);
            Object.assign(unitEdit, { picked, renameName });
            if (needsDrawRename(unit, picked.name, renameName)) {
                editForm.hidden = true;
                drawChoices.hidden = false;
                $('unit-draw-sync').focus();
            } else {
                renameUnit(false);
            }
        });
        $('unit-draw-sync').addEventListener('click', () => renameUnit(true));
        $('unit-draw-owned').addEventListener('click', () => renameUnit(false));
        $('unit-edit-cancel').addEventListener('click', () => unitDialog.close());
        $('unit-draw-cancel').addEventListener('click', () => unitDialog.close());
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
        Promise.allSettled([S.loadRoster(), S.loadNameFixes()]).then(([roster, fixes]) => {
            nameFixes = fixes.value;
            if (roster.status === 'rejected') throw roster.reason;
            picker = createCharacterPicker(P, roster.value.data, nameFixes);
            rosterReady = true;
        }).catch(() => {
            const notice = $('roster-notice');
            notice.textContent = '角色名冊暫時無法讀取，仍可用自訂名稱加入。';
            notice.hidden = false;
        }).finally(() => {
            rosterLoading = false;
            renderChoices();
            render();
        });
    });
})(this);
