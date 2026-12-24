(function (root) {
    'use strict';

    const DRAW_RECORDS_KEY = 'gachaRecords';
    const DRAW_UNSYNCED_KEY = 'ms.gacha.unsynced';   // 和抽卡統計 (gacha/storage.js) 同一個鍵
    const ownedErrorLabels = new Map([
        ['名冊編號無效', '角色資料庫編號無效'],
        ['本機清單格式錯誤', '這台裝置上的角色資料格式錯誤'],
        ['雲端持有清單格式錯誤', '雲端角色資料格式錯誤']
    ]);

    const isOffline = (cause) => cause?.code === 'unavailable' || /client is offline|network/i.test(cause?.message || '');

    function errorDetail(cause) {
        const message = cause?.message;
        if (!message) return '';
        if (isOffline(cause)) return ' 目前連不上雲端，請確認網路。';
        const label = ownedErrorLabels.get(message) ?? message;
        // Firebase 的訊息是英文，只留錯誤代碼
        return /[\u4e00-\u9fff]/.test(label) ? ' ' + label : `（錯誤代碼：${cause.code || cause.name || '未知'}）`;
    }

    function createCharacterPicker(pools, roster, fixes) {
        const entries = (roster?.characters || []).filter((row) => row.id && row.name).map((row) => {
            const index = pools.buildCharacterIndex({ characters: [row] });
            const keys = [row.id, row.name, ...(row.aliases || []), ...pools.displayForms(row).map(({ name }) => name)]
                .map(pools.poolKey).filter(Boolean);
            return { row, index, keys };
        });
        const byId = new Map(entries.map((entry) => [entry.row.id, entry]));
        // 合併掉的編號也找得到現在那隻 (清單裡存的可能是合併前的編號)
        Object.entries(roster?.replaced || {}).forEach(([from, to]) => {
            if (!byId.has(from) && byId.has(to)) byId.set(from, byId.get(to));
        });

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
                throw new Error('角色資料庫暫時無法讀取，只能維持原有的對應狀態。');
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

        function character(unit) {
            return byId.get(unit.cid)?.row;
        }

        function names(unit) {
            const entry = byId.get(unit.cid);
            return entry ? pools.characterNames(entry.index, entry.row.name) : [];
        }

        return { choices, exactMatches, unitInput, display, character, names };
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
        if (latest.cid !== null || !picked.cid) throw new Error('無法對應這隻角色。');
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

    // 帳號改名時，抽卡紀錄裡對應的是哪個帳號名：同名的優先，沒有同名就看是不是只對應一個；對應好幾個就不猜
    function accountDrawRename(data, account, name, records) {
        const from = account.gachaNames.includes(account.name) ? account.name
            : account.gachaNames.length === 1 ? account.gachaNames[0] : null;
        if (from === null || from === name) return null;
        const count = records.filter((row) => row?.account === from).length;
        if (!count) return null;
        // 不能一起改的原因：混在一起就分不回來，或會改到別的帳號
        const others = data.accounts.filter((other) => other.id !== account.id);
        const blocked = records.some((row) => row?.account === name)
            ? '抽卡紀錄裡已經有「' + name + '」，一起改會和「' + from + '」的 ' + count + ' 筆混在一起、分不回來，所以只能改我的角色。'
            : others.some((other) => other.gachaNames.includes(name))
                ? '「' + name + '」已經是另一個帳號在抽卡紀錄裡的名字（可能在帳號垃圾桶），所以只能改我的角色。'
                : others.some((other) => other.state === 'owned' && other.gachaNames.includes(from))
                    ? '抽卡紀錄的「' + from + '」也對應到另一個帳號，一起改會影響它，所以只能改我的角色。' : '';
        return { from, count, blocked };
    }

    function renameDrawAccount(records, from, name) {
        if (!Array.isArray(records)) throw new Error('抽卡紀錄格式錯誤。');
        if (records.some((row) => row?.account === name)) throw new Error('抽卡紀錄裡已經有「' + name + '」，沒有修改。');
        if (!records.some((row) => row?.account === from)) return records;
        return records.map((row) => row?.account === from ? { ...row, account: name } : row);
    }

    // 帳號名稱和抽卡帳號的對應一起換 (對應不換的話，抽卡統計會認不得新名字)
    function renameAccountAndDraws(O, data, accountId, name, from, now) {
        const account = data.accounts.find((row) => row.id === accountId && row.state === 'owned');
        if (!account || !account.gachaNames.includes(from)) throw new Error('帳號資料已變更，請重新操作。');
        if (data.accounts.some((row) => row.id !== accountId && row.gachaNames.includes(name))) {
            throw new Error('「' + name + '」已經是另一個帳號在抽卡紀錄裡的名字，沒有修改。');
        }
        if (data.accounts.some((row) => row.id !== accountId && row.state === 'owned' && row.gachaNames.includes(from))) {
            throw new Error('抽卡紀錄的「' + from + '」也對應到另一個帳號，沒有修改。');
        }
        const next = O.renameAccount(data, accountId, name, now);
        return { ...next, accounts: next.accounts.map((row) => row.gachaNames.includes(from)
            ? { ...row, gachaNames: [...new Set(row.gachaNames.map((value) => value === from ? name : value))], updatedAt: now } : row) };
    }

    function localStorageWithDrawRename(storage, rewriteDraw) {
        // 未登入時只改沒有主人的本機抽卡紀錄；按下改名前後都可能已在別頁登入，寫入前才看
        const hasOwner = () => !!(storage.getItem('ms.gacha.last_uid') || storage.getItem('ms.gacha.signed_edit')
            || (!storage.getItem('ms.gacha.migrated') && storage.getItem('gacha_last_uid_v1')));
        return {
            getItem: (key) => storage.getItem(key),
            setItem(key, value) {
                if (hasOwner()) throw new Error('這台裝置的抽卡紀錄是登入帳號的，沒有修改。請登入後再改。');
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
                        throw new Error('我的角色儲存失敗，也無法完整還原本機抽卡紀錄：' + rollbackError.message, { cause: error });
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
            localStorageWithDrawRename, prepareCloudDrawRename, accountDrawRename, renameDrawAccount, renameAccountAndDraws
        };
        return;
    }

    document.addEventListener('DOMContentLoaded', () => {
        const O = root.MSOwned;
        const S = root.Shared;
        const P = root.CharacterPools;
        const V = root.OwnedView;
        const $ = (id) => document.getElementById(id);
        const editor = $('owned-editor');
        const error = $('owned-error');
        const retry = $('owned-retry');
        const localNotice = $('owned-local-notice');
        const resetLocal = $('owned-reset-local');
        const success = $('owned-success');
        const accountSelect = $('account-select');
        const accountName = $('account-name');
        const search = $('unit-name');
        const choice = $('unit-choice');
        const addForm = $('unit-add');
        const addToggle = $('unit-add-toggle');
        const unitSearch = $('unit-search');
        const unitSort = $('unit-sort');
        const filterDialog = $('filter-dialog');
        const filterButton = $('unit-filter');
        const filterStatus = $('filter-status');
        const unitDialog = $('unit-dialog');
        const unitDetail = $('unit-detail');
        const unitTags = $('unit-tags');
        const unitDialogError = $('unit-dialog-error');
        const editSearch = $('unit-edit-name');
        const editChoice = $('unit-edit-choice');
        const editForm = $('unit-edit');
        const drawChoices = $('unit-draw-choices');
        const useRosterName = $('unit-roster-name');
        const accountDraws = $('account-draws-dialog');

        function showError(message) {
            error.textContent = message;
            error.hidden = !message;
        }

        function showLocalNotice(message = '', damaged = false) {
            localNotice.textContent = message;
            localNotice.hidden = !message;
            resetLocal.hidden = !damaged;
        }

        const showDamagedLocal = () => showLocalNotice('這台裝置上的角色資料格式錯誤，未併入雲端。', true);

        if (!O || !S || !P || !V) {
            showError('無法載入我的角色，請重新整理頁面。');
            return;
        }
        const filterElements = V.elements.map((element) => $(`filter-${element}`));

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
        let noticeTimer;
        let filters = { elements: [], status: '' };
        let lastOwnedCount;

        function showSuccess(message = '') {
            clearTimeout(noticeTimer);
            success.textContent = message;
            if (message) noticeTimer = setTimeout(() => { success.textContent = ''; }, 3000);
        }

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

        function renderChoices(searchInput = search, select = choice, allowCustom = true, selectedId, currentCid) {
            const name = searchInput.value.trim();
            if (rosterLoading && select === choice) {
                select.replaceChildren(option('', '正在讀取角色資料庫…'));
                return;
            }
            const matches = picker.choices(name, selectedId);
            const before = selectedId ?? select.value;
            const options = [option('', name ? '請選擇版本' : '先輸入角色名稱')];
            if (currentCid) options.push(option('keep', '維持目前對應'));
            const labels = V.choiceLabels(matches, P.displayForms);
            matches.forEach((row, index) => options.push(option(row.id, labels[index])));
            const showCustom = name && allowCustom && (rosterReady || !currentCid);
            if (showCustom) options.push(option('custom', '「' + name + '」（自訂名稱，未對應）'));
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
            showUnitDialogError(busy ? '正在儲存或讀取我的角色，請稍後再試。'
                : !ready ? '目前無法儲存我的角色。' : '');
            return !busy && ready;
        }

        function showUnitEdit(linking) {
            if (busy || !ready || rosterLoading || (linking && !rosterReady)) return;
            const { unit } = unitEdit;
            unitEdit.linking = linking;
            $('unit-dialog-title').textContent = linking ? '對應角色資料庫' : '改名';
            $('unit-edit-name-label').textContent = linking ? '搜尋角色資料庫' : '新名字';
            $('unit-edit-submit').textContent = linking ? '確認對應' : '確認改名';
            $('unit-roster-name-label').hidden = !linking;
            useRosterName.checked = false;
            unitDetail.hidden = true;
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
            editSearch.focus();
        }

        function finishUnitEdit(message) {
            unitDialog.close();
            showSuccess(message);
        }

        function saveLink(candidate) {
            if (!canSaveUnitDialog()) return;
            const { unit, selectedId } = unitEdit;
            const picked = picker.unitInput(unit.name, candidate.id);
            save((base, now) => linkOwnedUnit(O, base, selectedId, unit, picked, false, now),
                () => finishUnitEdit('已對應 ' + unit.name), { update: true, dialog: true });
        }

        function renameUnit(syncDraw) {
            if (!canSaveUnitDialog()) return;
            const { unit, selectedId, picked, renameName } = unitEdit;
            const rewriteDraw = syncDraw
                ? (records) => renameDrawRecord(records, unit.from, picked.name, renameName, root.GachaNotes)
                : undefined;
            save((base, now) => editOwnedUnit(O, base, selectedId, unit, { ...picked, syncDraw, renameName, now }),
                () => finishUnitEdit('已儲存 ' + picked.name), { update: true, rewriteDraw, dialog: true });
        }

        function renderUnitDetailActions(unit) {
            $('unit-rename').disabled = rosterLoading;
            $('unit-link').hidden = !rosterReady || unit.cid !== null;
            const candidates = linkCandidates(picker, unit, rosterReady);
            const notice = $('unit-link-notice');
            notice.hidden = unit.cid !== null;
            notice.textContent = rosterReady && !candidates.length
                ? '⚠ 尚未對應角色資料庫。角色資料庫可能尚未收錄這個角色，可先保留自訂名稱。'
                : '⚠ 尚未對應角色資料庫';
            const hints = $('unit-link-hints');
            hints.hidden = !candidates.length;
            const labels = V.choiceLabels(candidates, P.displayForms);
            hints.replaceChildren(...candidates.map((candidate, index) => {
                const hint = S.el('div', 'owned-actions');
                hint.append(S.el('span', '', '角色資料庫裡有同名角色：' + labels[index]),
                    button('對應', () => saveLink(candidate), 'ms-btn ms-btn-primary'));
                return hint;
            }));
        }

        function openUnitDetail({ unit, name, character }, selectedId) {
            if (busy || !ready) return;
            unitEdit = { unit, selectedId };
            $('unit-dialog-title').textContent = '角色詳情';
            $('unit-dialog-current').textContent = name === unit.name ? name : name + '（' + unit.name + '）';
            $('unit-detail-element').textContent = character?.element || (unit.cid === null ? '未對應' : '未知');
            $('unit-detail-source').textContent = unit.from ? '抽卡取得' : '無抽卡來源';
            unitTags.value = draftTags.get(unit.id) ?? unit.tags.join('、');
            renderUnitDetailActions(unit);
            showUnitDialogError();
            unitDetail.hidden = false;
            editForm.hidden = true;
            drawChoices.hidden = true;
            unitDialog.showModal();
        }

        function renderTrashedUnit(unit, selectedId, mode) {
            const row = S.el('li', 'owned-actions');
            const name = picker.display(unit, mode);
            row.append(S.el('strong', '', name));
            if (unit.tags.length) row.append(S.el('span', 'owned-result-count', '註記　' + unit.tags.join('、')));
            row.append(button('還原', () => save((base, now) => O.restoreUnit(base, selectedId, unit.id, now),
                () => showSuccess('已還原 ' + name))));
            return row;
        }

        function viewRows(units, mode) {
            return units.filter((unit) => unit.state === 'owned').map((unit) => ({
                unit, name: picker.display(unit, mode), character: picker.character(unit), names: picker.names(unit)
            }));
        }

        function visibleRows(rows) {
            return V.filterUnits(rows, { ...filters, query: unitSearch.value }, P.poolKey);
        }

        function setAddOpen(open) {
            addForm.hidden = !open;
            addToggle.textContent = open ? '收合新增' : '＋ 新增角色';
            addToggle.classList.toggle('ms-btn-primary', !open);
            addToggle.setAttribute('aria-expanded', String(open));
        }

        function updateAllElements() {
            $('filter-all').setAttribute('aria-pressed', String(filterElements.every((input) => !input.checked)));
        }

        function setFilterDraft({ elements, status }) {
            filterElements.forEach((input, index) => { input.checked = elements.includes(V.elements[index]); });
            filterStatus.value = status;
            updateAllElements();
        }

        function updateFilterButton() {
            const active = !!(filters.elements.length || filters.status);
            filterButton.textContent = active ? '篩選●' : '篩選';
            filterButton.setAttribute('aria-label', active ? '篩選（啟用中）' : '篩選');
            filterButton.classList.toggle('is-active', active);
            const text = [filters.elements.join('、'), filters.status === 'tagged' ? '有註記' : ''].filter(Boolean).join('・');
            $('unit-filter-text').textContent = text;
            $('unit-active-filters').hidden = !text;
        }

        const unlinked = $('unit-unlinked');
        function showUnits(status, clearSearch) {
            if (clearSearch) unitSearch.value = '';
            filters = { elements: [], status };
            updateFilterButton();
            renderGrid();
        }

        function renderGrid() {
            const mode = P.readNameMode(storage.getItem);
            const rows = viewRows(data.units[accountId] || [], mode);
            const shown = V.sortUnits(visibleRows(rows), unitSort.value || 'recent');
            const subtitles = V.tileSubtitles(rows);
            const selectedId = accountId;
            $('account-count').textContent = rows.length + ' 隻';
            $('unit-count').textContent = '顯示 ' + shown.length + '／總 ' + rows.length + ' 隻';
            const unlinkedCount = rows.filter(({ unit }) => unit.cid === null).length;
            const onlyUnlinked = filters.status === 'unlinked';
            unlinked.hidden = !unlinkedCount && !onlyUnlinked;
            unlinked.setAttribute('aria-pressed', String(onlyUnlinked));
            unlinked.textContent = onlyUnlinked ? '⚠ 只看未對應角色　顯示全部'
                : `⚠ ${unlinkedCount} 隻角色尚未對應資料庫　查看 ›`;
            const empty = $('units-empty');
            const noneLeft = onlyUnlinked && !unlinkedCount;
            empty.textContent = noneLeft ? '目前沒有未對應角色。'
                : rows.length ? '沒有符合搜尋或篩選條件的角色。' : '這個帳號還沒有角色。';
            $('unit-show-all').hidden = shown.length > 0 || (!rows.length && !onlyUnlinked);
            $('unit-show-all').textContent = noneLeft ? '顯示全部角色' : '清除搜尋與篩選';
            empty.hidden = shown.length > 0;
            const grid = $('active-units');
            const focusedId = document.activeElement?.dataset?.ownedUnit;
            const tiles = shown.map((entry) => {
                const row = S.el('li');
                const tile = button('', () => openUnitDetail(entry, selectedId), 'owned-tile');
                tile.id = 'owned-tile-' + entry.unit.id;
                tile.dataset.ownedUnit = entry.unit.id;
                tile.dataset.element = entry.character?.element || '';
                tile.append(S.el('span', 'owned-tile-name', entry.name));
                const subtitle = subtitles.get(entry.unit.id);
                const missing = entry.unit.cid === null;
                const caption = missing && subtitle === '⚠ 未對應' ? '' : subtitle;
                if (caption) tile.append(S.el('span', 'owned-tile-subtitle', caption));
                if (missing) tile.append(S.el('span', 'owned-tile-warning', '⚠ 未對應'));
                const element = tile.dataset.element;
                tile.setAttribute('aria-label', [entry.name, caption, element && element + '屬性',
                    missing && '未對應角色資料庫', '查看角色詳情'].filter(Boolean).join('，'));
                row.append(tile);
                return row;
            });
            grid.replaceChildren(...tiles);
            if (focusedId) {
                const replacement = tiles.find((tile) => tile.firstElementChild.dataset.ownedUnit === focusedId);
                (replacement?.firstElementChild || unitSearch).focus();
            }
        }

        function render() {
            const accounts = O.ordered(data.accounts);
            const active = accounts.filter((account) => account.state === 'owned');
            const trash = accounts.filter((account) => account.state === 'trashed');
            const selected = active.find((account) => account.id === accountId) || active[0];
            if (!selected) $('account-management').open = true;
            accountId = selected?.id || '';
            const oldName = accountName.defaultValue;
            const accountChanged = renderedAccountId !== accountId;
            if (accountChanged || accountName.value === oldName) accountName.value = selected?.name || '';
            accountName.defaultValue = selected?.name || '';
            renderedAccountId = accountId;
            $('account-tools').hidden = !selected;
            $('owned-units').hidden = !selected;
            const accountOptions = active.map((account) => option(account.id, account.name));
            accountSelect.replaceChildren(...(active.length ? accountOptions : [option('', '選擇帳號')]));
            accountSelect.value = accountId;
            accountSelect.disabled = !selected;
            addToggle.disabled = !selected;
            $('accounts-empty').hidden = !!selected || !ready;
            $('account-up').disabled = selected === active[0];
            $('account-down').disabled = selected === active[active.length - 1];
            $('account-bin').hidden = !trash.length;
            $('trashed-accounts').replaceChildren(...trash.map((account) => {
                const row = S.el('li', 'owned-actions');
                row.append(S.el('span', '', account.name), button('還原帳號', () =>
                    save((base, now) => O.restoreAccount(base, account.id, now), () => {
                        accountId = account.id;
                        showSuccess('已還原帳號 ' + account.name);
                    })));
                return row;
            }));

            const mode = P.readNameMode(storage.getItem);
            const units = data.units[accountId] || [];
            const owned = units.filter((unit) => unit.state === 'owned');
            const trashed = units.filter((unit) => unit.state === 'trashed');
            if (accountChanged || (owned.length === 0 && lastOwnedCount !== 0)) setAddOpen(!!selected && !owned.length);
            lastOwnedCount = owned.length;
            if (accountChanged) $('unit-bin').open = false;
            $('unit-bin').hidden = !selected;
            $('unit-bin-empty').hidden = trashed.length > 0;
            $('unit-bin-label').textContent = '角色垃圾桶（' + trashed.length + '）';
            renderGrid();
            $('trashed-units').replaceChildren(...trashed.map((unit) => renderTrashedUnit(unit, accountId, mode)));
            if (unitDialog.open && !unitDetail.hidden) {
                const { unit } = unitEdit;
                $('unit-detail-element').textContent = picker.character(unit)?.element || (unit.cid === null ? '未對應' : '未知');
                renderUnitDetailActions(unit);
            }
        }

        function setBusy(value) {
            busy = value;
            editor.disabled = busy || !ready;
            retry.disabled = busy;
            resetLocal.disabled = busy;
        }

        function save(edit, onSaved, options) {
            if (busy || !ready) return;
            const saving = saveChanges(edit, onSaved, options).finally(() => { if (pendingSave === saving) pendingSave = undefined; });
            pendingSave = saving;
            return saving;
        }

        // 有存成就回傳 true
        async function saveChanges(edit, onSaved, { update, rewriteDraw, dialog } = {}) {
            const activeRevision = revision;
            setBusy(true);
            showError('');
            try {
                const now = Date.now();
                const target = rewriteDraw ? storeWithDrawRename(activeRevision, rewriteDraw) : store;
                const next = update ? await target.update((latest) => edit(latest, now))
                    : await target.save(data, edit(data, now));
                if (activeRevision !== revision) return true;
                data = next;
                if (user) S.setStatus('online', '已同步雲端');
                onSaved?.();
                render();
                if (user) channel?.postMessage(authKey(user.uid));
                return true;
            } catch (cause) {
                if (activeRevision === revision) {
                    if (cause instanceof O.LocalRosterFormatError) showLocalReadFailure();
                    const message = isOffline(cause) ? '沒有存到雲端：目前連不上網路。剛才填的內容還在，連線後再按一次就好。'
                        : '儲存失敗，請再試一次。' + errorDetail(cause);
                    if (user) S.setStatus('error', '剛才的修改沒有存到雲端');
                    if (dialog && unitDialog.open) showUnitDialogError(message);
                    else if (!(cause instanceof O.LocalRosterFormatError)) showError(message);
                }
            } finally {
                if (activeRevision === revision) {
                    setBusy(false);
                    if (dialog && !unitDialog.open && ready) {
                        const tile = document.getElementById('owned-tile-' + unitEdit.unit.id);
                        (tile || unitSearch).focus();
                    }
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
            const checkAuth = () => {
                if (activeRevision !== revision || root.firebaseAuth.currentUser?.uid !== uid) {
                    throw new Error('登入狀態已變更');
                }
            };
            const transact = O.firestoreTransact({
                db: root.db, doc, runTransaction, appId: root.envAppId || 'default-app-id', uid,
                check: checkAuth, before: beforeTransaction
            });
            return O.createCloudStore({
                localStore, storage, key: authKey(uid), uid, locks, transact,
                async confirmImport() {
                    checkAuth();
                    return root.confirm('這台裝置上的角色資料已併入另一個登入帳號。也要併入目前登入的帳號嗎？');
                },
                onInvalidLocal() {
                    checkAuth();
                    showDamagedLocal();
                },
                onImportFailed() {
                    checkAuth();
                    showLocalNotice('這台裝置上的角色資料太大或內容不正確，雲端沒有收下。這台的資料還留著，雲端的資料照常使用。');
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
            S.setStatus('error', '無法讀取這台裝置上的角色資料');
            showDamagedLocal();
        }

        function showSignedOutNotice() {
            showLocalNotice(localStore.hasImported()
                ? '這裡顯示登入前留在這台裝置的角色資料。登入後的變更存在雲端。' : '');
        }

        // 登入、登出、換帳號時清掉畫面上前一份資料，關掉的視窗裡也不留
        function clearView() {
            data = O.emptyRoster();
            accountId = '';
            draftTags.clear();
            $('account-new-name').value = '';
            search.value = '';
            unitSearch.value = '';
            editSearch.value = '';
            unitTags.value = '';
            editChoice.replaceChildren();
            $('unit-dialog-current').textContent = '';
            $('account-draws-message').textContent = '';
            filters = { elements: [], status: '' };
            updateFilterButton();
            renderChoices();
            render();
        }

        // 初次開頁先顯示本機資料，等登入服務回報後才標示未登入。
        let localStatus = '確認登入中…';
        async function openFor(nextUser) {
            if (unitDialog.open) unitDialog.close();
            if (accountDraws.open) accountDraws.close();
            if (filterDialog.open) filterDialog.close();
            const sequence = ++openSequence;
            if (user && pendingSave) {
                // 在別的頁面登出或換人時還在存：不等它，前一個帳號的資料馬上收掉；沒存成就說一聲
                pendingSave.then((saved) => {
                    if (!saved) showError((error.hidden ? '' : error.textContent + ' ') + '登入狀態變更時，有一筆修改還沒存到雲端，沒有存成。請用原本的帳號登入後再改一次。');
                });
                pendingSave = undefined;
            }
            let localLost = false;
            if (pendingSave) {
                ready = false;
                localLost = !(await pendingSave);
                if (sequence !== openSequence) return;
            }
            const activeRevision = ++revision;
            const wasCloud = !!user;
            user = nextUser;
            ready = false;
            needsRefresh = false;
            retry.hidden = true;
            setBusy(true);
            showError(localLost ? '登入時有一筆修改沒有存到這台裝置，請再改一次。' : '');
            showSuccess();
            showLocalNotice();
            if (wasCloud || user) clearView();
            S.setStatus(user ? 'saving' : 'local', user ? '正在讀取雲端…' : localStatus);
            try {
                const nextStore = user ? cloudStore(user.uid, activeRevision) : localStore;
                const loaded = user ? await nextStore.importLocal() : nextStore.read();
                if (activeRevision !== revision) return;
                if (!user) showSignedOutNotice();
                store = nextStore;
                data = loaded;
                ready = true;
                S.setStatus(user ? 'online' : 'local', user ? '已同步雲端' : localStatus);
                if (user) channel?.postMessage(authKey(user.uid));
            } catch (cause) {
                if (activeRevision !== revision) return;
                if (cause instanceof O.LocalRosterFormatError) {
                    showLocalReadFailure();
                } else {
                    retry.hidden = false;
                    S.setStatus('error', user ? '讀不到雲端' : '無法讀取這台裝置上的角色資料');
                    showError('讀取或同步我的角色失敗。' + errorDetail(cause));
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
                    showError('重新讀取我的角色失敗。' + errorDetail(cause));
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
                showSuccess('已新增帳號 ' + name.trim());
            });
        });
        let accountRename;   // 等使用者選要不要連抽卡紀錄一起改：{ id, name }

        // 讀抽卡紀錄看有幾筆要跟著改。讀不到就丟出錯誤：不能當成沒有紀錄而只改一半
        async function readDraws() {
            const activeRevision = revision;
            setBusy(true);
            showError('');
            try {
                const records = user ? await S.readCloudRecords(user.uid) : S.readSignedOutRecords();
                return activeRevision === revision ? records : null;
            } catch (cause) {
                if (activeRevision !== revision) return null;
                showError(isOffline(cause) ? '還沒改名：目前連不上網路，連線後再按一次就好。'
                    : '還沒改名：讀不到抽卡紀錄，請再試一次。' + errorDetail(cause));
                return null;
            } finally {
                if (activeRevision === revision) {
                    setBusy(false);
                    if (needsRefresh) refresh();
                }
            }
        }

        function hasUnsyncedDraws() {
            try {
                // 登出時收起來、還沒補存的也算
                const { unsyncedTools } = root.MSShared || {};
                if (user && unsyncedTools) return unsyncedTools(storage, user.uid).includes('抽卡統計');
                return !!user && storage.getItem(DRAW_UNSYNCED_KEY) === '1' && storage.getItem('ms.gacha.last_uid') === user.uid;
            } catch { return false; }
        }

        function renameAccountOnly(id, name) {
            save((base, now) => O.renameAccount(base, id, name, now), () => {
                accountName.defaultValue = name;
                showSuccess('已儲存帳號名稱');
            });
        }

        submit('account-rename', async () => {
            if (busy || !ready) return;
            const id = accountId;
            const name = accountName.value.trim();
            const account = data.accounts.find((row) => row.id === id);
            if (!name || !account?.gachaNames.length) return renameAccountOnly(id, accountName.value);
            const records = await readDraws();
            if (!records) return;
            const found = accountDrawRename(data, account, name, records);
            const unsynced = hasUnsyncedDraws();
            if (!found && !unsynced) return renameAccountOnly(id, name);
            const { from, count } = found || {};
            // 這台有還沒上傳的抽卡修改：雲端改完名，那幾筆傳上去還是舊名字
            const blocked = found?.blocked || (unsynced
                ? '這台的抽卡統計還有沒上傳的修改，現在一起改會漏掉。請先開抽卡統計，等它同步完再回來改名。' : '');
            accountRename = { id, name };
            $('account-draws-message').textContent = blocked
                || '抽卡紀錄有 ' + count + ' 筆的帳號是「' + from + '」，要一起改成「' + name + '」嗎？改之前會先下載一份備份。';
            $('account-draws-sync').hidden = !!blocked;
            accountDraws.showModal();
        });
        $('account-draws-sync').addEventListener('click', async () => {
            accountDraws.close();
            const { id, name } = accountRename;
            // 重讀一次：視窗開著時別台可能又記了，備份要包含那些
            const records = await readDraws();
            if (!records || !ready) return;
            const account = data.accounts.find((row) => row.id === id);
            const found = account && accountDrawRename(data, account, name, records);
            if (!found || found.blocked || hasUnsyncedDraws()) {
                showError('還沒改名：' + (found?.blocked || '資料剛剛有變動，請再按一次「改名」。'));
                return;
            }
            const { from, count } = found;
            downloadJson(JSON.stringify(records, null, 2), 'gacha_改帳號名前_');
            const activeRevision = revision;
            let saved = false;
            await save((base, now) => renameAccountAndDraws(O, base, id, name, from, now), () => {
                saved = true;
                accountName.defaultValue = name;
                showSuccess('已改名，抽卡紀錄 ' + count + ' 筆也一起改了');
            }, { update: true, rewriteDraw: (rows) => renameDrawAccount(rows, from, name) });
            // 沒存成多半是別處剛改過：換成最新的，再按一次才會照新的情況判斷
            if (!saved && activeRevision === revision) refresh();
        });
        $('account-draws-owned').addEventListener('click', () => {
            accountDraws.close();
            renameAccountOnly(accountRename.id, accountRename.name);
        });
        $('account-draws-cancel').addEventListener('click', () => accountDraws.close());
        accountSelect.addEventListener('change', () => {
            accountId = accountSelect.value;
            render();
        });
        $('account-up').addEventListener('click', () => save((base, now) => O.moveAccount(base, accountId, -1, now), undefined, { update: true }));
        $('account-down').addEventListener('click', () => save((base, now) => O.moveAccount(base, accountId, 1, now), undefined, { update: true }));
        $('account-trash').addEventListener('click', () => {
            if (confirm('將目前的帳號移到垃圾桶？還原帳號後可再查看這個帳號的角色。')) {
                save((base, now) => O.trashAccount(base, accountId, now),
                    () => showSuccess('已將帳號移到垃圾桶，可在「管理帳號」還原'));
            }
        });
        addToggle.addEventListener('click', () => {
            setAddOpen(addForm.hidden);
            if (!addForm.hidden) search.focus();
        });
        unlinked.addEventListener('click', () => {
            showUnits(filters.status === 'unlinked' ? '' : 'unlinked', true);
            if (unlinked.hidden) unitSearch.focus();
        });
        $('unit-show-all').addEventListener('click', () => {
            showUnits('', true);
            unitSearch.focus();
        });
        $('unit-filter-clear').addEventListener('click', () => {
            showUnits('', false);
            filterButton.focus();
        });
        filterDialog.addEventListener('close', () => filterButton.focus());
        unitSearch.addEventListener('input', renderGrid);
        unitSort.addEventListener('change', renderGrid);
        filterButton.addEventListener('click', () => {
            setFilterDraft(filters);
            filterDialog.showModal();
        });
        for (const input of filterElements) input.addEventListener('change', updateAllElements);
        $('filter-all').addEventListener('click', () => setFilterDraft({ elements: [], status: filterStatus.value }));
        $('filter-reset').addEventListener('click', () => setFilterDraft({ elements: [], status: '' }));
        $('filter-cancel').addEventListener('click', () => filterDialog.close());
        submit('filter-form', () => {
            filters = { elements: V.elements.filter((_, index) => filterElements[index].checked), status: filterStatus.value };
            updateFilterButton();
            filterDialog.close();
            renderGrid();
        });
        search.addEventListener('input', () => {
            choice.value = '';
            renderChoices();
        });
        $('unit-dialog-close').addEventListener('click', () => unitDialog.close());
        $('unit-rename').addEventListener('click', () => showUnitEdit(false));
        $('unit-link').addEventListener('click', () => showUnitEdit(true));
        unitTags.addEventListener('input', () => draftTags.set(unitEdit.unit.id, unitTags.value));
        submit('unit-tags-form', () => {
            if (!canSaveUnitDialog()) return;
            const { unit, selectedId } = unitEdit;
            const tags = unitTags.value.split(/[,，、]/);
            save((base, now) => {
                const latest = currentOwnedUnit(base, selectedId, unit);
                if (JSON.stringify(latest.tags) !== JSON.stringify(unit.tags)) {
                    throw new Error('註記已在其他工具變更，請重新開啟角色詳情。');
                }
                return O.setUnitTags(base, selectedId, unit.id, tags, now);
            }, () => {
                draftTags.delete(unit.id);
                finishUnitEdit('已儲存 ' + unit.name + '的註記');
            }, { update: true, dialog: true });
        });
        $('unit-trash').addEventListener('click', () => {
            if (!canSaveUnitDialog()) return;
            const { unit, selectedId } = unitEdit;
            save((base, now) => {
                currentOwnedUnit(base, selectedId, unit);
                return O.trashUnit(base, selectedId, unit.id, now);
            }, () => {
                draftTags.delete(unit.id);
                finishUnitEdit('已移到垃圾桶：' + unit.name + '，可在下方還原');
            }, { update: true, dialog: true });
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
                if (linking && !picked.cid) throw new Error('請選擇要對應的角色版本。');
            } catch (cause) {
                showUnitDialogError(cause.message);
                editChoice.focus();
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
        submit('unit-add', async () => {
            const id = newId('u');
            const selectedId = accountId;
            let saved = false;
            await save((base, now) => O.addUnit(base, selectedId, {
                ...picker.unitInput(search.value, choice.value), id, now
            }), () => {
                const rows = viewRows(data.units[selectedId] || [], P.readNameMode(storage.getItem));
                const added = visibleRows(rows).find(({ unit }) => unit.id === id);
                showSuccess(added ? '已新增 ' + added.name : '已新增，目前篩選沒有顯示');
                search.value = '';
                renderChoices();
                setAddOpen(true);
                saved = true;
            });
            if (saved && selectedId === accountId && !addForm.hidden) search.focus();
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
                showError('無法重置這台裝置上的角色資料，請再試一次。' + errorDetail(cause));
            }
        });
        if (channel) channel.onmessage = (event) => { if (user && event.data === authKey(user.uid)) refresh(); };
        // 切回視窗：登入時 60 秒內不重讀整份雲端清單 (同一台的其他分頁改了會另外通知，存檔時也會再比對雲端)
        let lastFocusRead = 0;
        root.addEventListener('focus', () => {
            if (user && Date.now() - lastFocusRead < 60 * 1000) return;
            lastFocusRead = Date.now();
            refresh();
        });
        root.addEventListener('storage', (event) => {
            if (event.key === O.LOCAL_KEY && !user) refresh();
            if (event.key === P.NAME_MODE_KEY) render();
        });

        S.loadToolboxMenu();
        renderChoices();
        openFor(null);
        // 登入確認前先鎖住編輯區：登入後會換成雲端資料，打到一半的內容會不見。
        // 收到登入結果或登入服務逾時就解鎖；服務載入了卻一直沒回報，最多再等 10 秒
        const unlock = () => { $('owned-editor').inert = false; };
        $('owned-editor').inert = true;
        let givenUp;   // 等太久、已經說明過的那筆：再按一次登出就不等了
        S.initAuth((nextUser) => {
            localStatus = '未登入・僅存本機';
            unlock();
            return openFor(nextUser);
        }, async () => {
            const waiting = pendingSave;
            if (!waiting || waiting === givenUp) return '';
            // 還在存就等它存完再登出，最多 10 秒；沒存成就先不登出，填的內容還在
            const saved = await Promise.race([waiting, new Promise((resolve) => root.setTimeout(resolve, 10000))]);
            if (!saved) givenUp = waiting;
            return saved ? '' : '還沒登出：剛才的修改還沒存到雲端。請等它存好，或確認不要了再按一次「登出」。';
        }).then((available) => {
            if (available) root.setTimeout?.(unlock, 10000);
            else unlock();
            if (!available && ready) S.setStatus('error', '登入服務沒有回應・僅存本機');
        });
        Promise.allSettled([S.loadRoster(), S.loadNameFixes()]).then(([roster, fixes]) => {
            nameFixes = fixes.value;
            if (roster.status === 'rejected') throw roster.reason;
            picker = createCharacterPicker(P, roster.value.data, nameFixes);
            rosterReady = true;
        }).catch(() => {
            const notice = $('roster-notice');
            notice.textContent = '角色資料庫暫時無法讀取，仍可用自訂名稱新增。';
            notice.hidden = false;
        }).finally(() => {
            rosterLoading = false;
            renderChoices();
            render();
        });
    });
})(this);
