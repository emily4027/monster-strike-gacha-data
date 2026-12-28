// =====================================================
// 三個頁面 (行事曆、抽到的角色、我的角色) 共用的程式：window.Shared
//   - 建立元素、localStorage
//   - 讀取資料：活動清單、抽卡紀錄、卡池、屬性、名稱修正
//   - 管理員的寫入：名稱修正 (saveNameFix)、編輯活動 (saveEventEdit)；抽卡紀錄只有「我的角色」改角色名、改帳號名時會一起改
//   - 登入 / 登出、管理員判斷、雲端狀態
//   - 頂列工具箱選單
// 需要先載入 firebase.js (module) 和 pools.js。
// =====================================================
(function (root) {
    'use strict';

    // 資料位置 (抽卡統計改了路徑或欄位時，這裡也要一起改)
    // Firestore 路徑用工具箱共用檔的 PATHS (shared.js)；共用檔沒載入時退回自己拼 (結果相同)
    const MS = root.MSShared;
    const PATHS = MS && MS.PATHS ? MS.PATHS : {
        sharedEvents: ['shared', 'events'],
        sharedRoster: ['shared', 'roster'],
        sharedCharacters: ['shared', 'characters'],
        admin: (uid) => ['admins', uid],
        gachaRecords: (appId, uid) => ['artifacts', appId || 'default-app-id', 'users', uid, 'data', 'gacha_records']
    };
    if (!MS) console.warn('[SHARED] 共用檔 shared.js 沒載入，使用內建的路徑與連結');
    const EVENTS_DOC = PATHS.sharedEvents;                  // 活動清單 (所有人可讀)
    // 讀不到雲端時的備援：先用每天爬蟲存的備份，再退到抽卡統計附的舊清單 (同網域)
    const EVENTS_FALLBACK_URLS = ['backup/firestore/events.json', '/monster-strike-toolbox/gacha/events.json'];
    const ROSTER_EDITS_DOC = PATHS.sharedRoster;            // 管理員對角色名冊的修改 (所有人可讀、管理員可寫；爬蟲每天寫回 characters.json)
    const NAME_FIXES_DOC = PATHS.sharedCharacters;          // 名稱修正 (所有人可讀、管理員可寫)
    const GACHA_LOCAL_KEY = 'gachaRecords';                 // 抽卡統計的本機紀錄 (同網域共用)
    const POOLS_URL = 'pools.json';
    const ELEMENTS_URL = 'elements.json';                   // 名冊以外的角色 (常駐、本家 ★5、★4、合作禮包…) 的屬性：名稱上色、認得抽卡紀錄的名稱
    const ROSTER_URL = 'characters.json';                   // 角色名冊 (名稱、別名、各形態 → 屬性，名稱上色用)
    const ELEMENT_CLASS = { '火': 'el-fire', '水': 'el-water', '木': 'el-wood', '光': 'el-light', '闇': 'el-dark' };

    const THIS_TOOL = {
        id: 'gacha-data',
        name: '轉蛋資料庫',
        url: 'https://emily4027.github.io/monster-strike-gacha-data/',
        icon: 'bi-archive', emoji: '🗂️'
    };

    const FIREBASE_WAIT_RETRIES = 50;   // 每次間隔 100ms

    // 建立元素：文字一律用 textContent，不拼 HTML 字串
    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    const storage = {
        get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* 無痕模式等情況可忽略 */ } }
    };

    // 等 firebase.js (module) 掛好全域：最多 5 秒、每 100ms 一次；共用檔沒載入時退回簡單輪詢。
    // 整頁共用同一次結果：不會一半資料用備援、另一半卻登入成功 (管理員會看著舊的名稱修正存檔)
    const firebaseLoaded = () => !!(root.firebaseFns && root.db && root.firebaseAuth);
    let firebaseWait = null;
    const waitForFirebase = () => (firebaseWait = firebaseWait || pollFirebase());
    async function pollFirebase() {
        const ready = firebaseLoaded;
        if (MS && MS.waitFor) return MS.waitFor(ready, { interval: 100, timeout: FIREBASE_WAIT_RETRIES * 100 });
        for (let i = 0; i < FIREBASE_WAIT_RETRIES; i++) {
            if (ready()) return true;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return ready();
    }

    const fns = () => root.firebaseFns;
    const docRef = (...path) => fns().doc(root.db, ...path);

    // no-cache：每次都向伺服器確認有沒有新版 (GitHub Pages 預設快取 10 分鐘)
    async function fetchJson(url) {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    // =====================================================
    // 讀取資料 (只讀)
    // =====================================================

    // 公用資料：一般人讀每天發布的檔案 (live/)，管理員直接讀雲端，見工具箱 shared.js 的 loadSharedDoc
    async function readShared(name, path) {
        const readCloud = async () => {
            if (!(await waitForFirebase())) throw new Error('Firebase SDK 沒有載入');
            const snap = await fns().getDoc(docRef(...path));
            return snap.exists() ? snap.data() : null;
        };
        return MS && MS.loadSharedDoc ? MS.loadSharedDoc(name, readCloud) : readCloud();
    }

    // 活動清單：發布的檔案或雲端，都讀不到時用每天的備份檔
    //   → { events: [...原始資料], source: 'cloud' | 'fallback' | '' }
    async function loadEvents() {
        try {
            const list = (await readShared('events', EVENTS_DOC))?.events;
            if (Array.isArray(list) && list.length > 0) return { events: list, source: 'cloud' };
            throw new Error('雲端還沒有活動清單');
        } catch (e) {
            console.warn('[EVENTS] 讀不到雲端活動清單，改用備援清單', e);
        }
        for (const url of EVENTS_FALLBACK_URLS) {
            try {
                const data = await fetchJson(url);
                const list = Array.isArray(data) ? data : data.events;
                if (Array.isArray(list) && list.length > 0) return { events: list, source: 'fallback' };
            } catch (e) {
                console.error('[EVENTS] 讀不到備援活動清單', url, e);
            }
        }
        return { events: [], source: '' };
    }

    function readLocalRecords() {
        try {
            const list = JSON.parse(storage.get(GACHA_LOCAL_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch (e) {
            console.warn('[RECORDS] 本機抽卡紀錄格式不正確', e);
            return [];
        }
    }

    // 本機紀錄是哪個帳號的；'' = 未登入時自己記的
    function localRecordsOwner() {
        try {
            return storage.get('ms.gacha.last_uid')
                || (!storage.get('ms.gacha.migrated') && storage.get('gacha_last_uid_v1'))   // 抽卡統計還沒搬移的舊鍵名
                || JSON.parse(storage.get('ms.gacha.signed_edit'))?.uid || '';
        } catch (e) { return ''; }
    }
    // 確定沒登入時用的本機紀錄：屬於某個帳號的 (在別的頁面登出後還留著) 不顯示
    const readSignedOutRecords = () => (localRecordsOwner() ? [] : readLocalRecords());
    // 登入著、但讀不到雲端時用的本機紀錄：別的帳號留下的不顯示
    const readRecordsOnDevice = (uid) => (['', uid].includes(localRecordsOwner()) ? readLocalRecords() : []);

    // 只讀取，不寫入 (抽卡統計和果實分配有版本檢查規則，這裡不碰)
    async function readCloudRecords(uid) {
        const snap = await fns().getDoc(docRef(...PATHS.gachaRecords(root.envAppId, uid)));
        const list = snap.exists() ? snap.data().records : [];
        return Array.isArray(list) ? list : [];
    }

    // 角色名冊：characters.json 套上管理員的修改檔 (Firestore shared/roster)，所以管理員的修改立刻生效。
    //   修改檔讀不到時只用 characters.json。→ { base, edits, data (套用後的名冊), names: { 編號: 名稱 } }
    //   同一個頁面只讀一次；force = true 時重新讀取
    let rosterPromise = null;
    function loadRoster(force) {
        if (!rosterPromise || force) {
            rosterPromise = (async () => {
                const base = await fetchJson(ROSTER_URL);
                let edits = null;
                try {
                    edits = await readShared('roster', ROSTER_EDITS_DOC);
                } catch (e) {
                    console.warn('[CLOUD] 讀不到管理員對名冊的修改，只用 characters.json', e);
                }
                return { base, edits, ...root.Roster.applyEdits(base, edits) };
            })();
            rosterPromise.catch(() => { rosterPromise = null; });
        }
        return rosterPromise;
    }

    // 管理員在編輯模式修改名冊：transaction 裡讀最新的修改檔，套用這一個修改後寫回
    // (不會蓋掉其他管理員剛存的修改)。回傳新的名冊 (和 loadRoster 相同的格式)
    async function saveRosterOp(op, openedBase, poolsData) {
        const base = openedBase || (await loadRoster()).base;
        const ref = docRef(...ROSTER_EDITS_DOC);
        let saved = null;
        await fns().runTransaction(root.db, async (tx) => {
            const snap = await tx.get(ref);
            saved = root.Roster.applyOp(base, snap.exists() ? snap.data() : null, op, poolsData);
            tx.set(ref, { ...saved, updatedAt: fns().serverTimestamp() });
        });
        const cached = rosterPromise;
        const viewBase = (cached && await cached.catch(() => null))?.base || base;
        const result = { base: viewBase, edits: saved, ...root.Roster.applyEdits(viewBase, saved) };
        if (rosterPromise === cached) rosterPromise = Promise.resolve(result);
        return result;
    }

    // 卡池讀不到時回傳空陣列 (只是不標卡池)。角色名稱用名冊的 (含管理員剛改的)，名冊讀不到時用 pools.json 自己附的。
    // 管理員在編輯模式手動補的卡池也套上
    const loadPoolsData = () => fetchJson(POOLS_URL);
    async function loadPools({ rawData, rawVariant } = {}) {
        try {
            const data = rawData === undefined ? await loadPoolsData() : rawData;
            if (!data) return [];
            let names;
            let pools = data;
            try {
                const r = await loadRoster();
                names = { ...((data && data.names) || {}), ...r.names };
                // 管理員手動補的卡池 (還沒寫回 pools.json 的) 立刻生效
                pools = root.Roster.applyPoolEdits(data, r.edits);
            } catch (e) {
                console.warn('[DATA] 讀不到角色名冊，卡池用 pools.json 附的名稱', e);
            }
            return root.CharacterPools.readPools(pools, names, { rawVariant });
        } catch (e) {
            console.warn('[DATA] 讀不到 pools.json', e);
            return [];
        }
    }

    // 屬性表 → 查詢函式：角色名稱 → CSS class (el-fire…)，不知道屬性時回傳空字串 (照一般顏色顯示)
    //   比對時忽略空白、間隔號、全形半形 (和卡池相同)
    // 屬性表 elements.json → { 名稱: 屬性 (不知道時是空字串) }；讀不到時是空的 (只是不上色)
    let elementTablePromise = null;
    function loadElementTable() {
        if (!elementTablePromise) {
            elementTablePromise = fetchJson(ELEMENTS_URL)
                .then((d) => (d && d.elements && typeof d.elements === 'object' ? d.elements : {}))
                .catch((e) => { console.warn('[DATA] 讀不到 elements.json', e); return {}; });
        }
        return elementTablePromise;
    }

    async function loadElementClasses() {
        const { poolKey } = root.CharacterPools;
        try {
            const table = await loadElementTable();
            const { data } = await loadRoster();
            const map = new Map();
            Object.entries(table).forEach(([name, element]) => {
                const cls = ELEMENT_CLASS[element];
                if (cls && poolKey(name)) map.set(poolKey(name), cls);
            });
            ((data && data.characters) || []).forEach((c) => {
                const cls = ELEMENT_CLASS[c && c.element];
                if (!cls) return;
                [c.name, ...(c.aliases || []), ...(c.forms || []).map((f) => f && f.name)]
                    .forEach((name) => { if (poolKey(name)) map.set(poolKey(name), cls); });
            });
            // 名稱完全對不到時，用共用的角色查詢再找一次 (拿掉「-2」「(同族)」這種同名編號與註記)
            const { buildCharacterIndex, lookupCharacter } = root.CharacterPools;
            const index = buildCharacterIndex ? buildCharacterIndex(data) : null;
            return (name) => {
                const direct = map.get(poolKey(name));
                if (direct) return direct;
                const c = index ? lookupCharacter(index, name) : null;
                return (c && ELEMENT_CLASS[c.element]) || '';
            };
        } catch (e) {
            console.warn('[DATA] 讀不到 characters.json，角色名稱不上色', e);
            return () => '';
        }
    }

    // 名稱修正讀不到時，照紀錄原樣顯示
    async function loadNameFixes() {
        const { readNameFixes } = root.CharacterPools;
        try {
            return readNameFixes(await readShared('characters', NAME_FIXES_DOC));
        } catch (e) {
            console.warn('[CLOUD] 讀不到名稱修正', e);
            return readNameFixes(null);
        }
    }

    // 管理員的名稱修正：transaction 裡讀最新的 shared/characters，套用修改後寫回
    // (不會蓋掉其他管理員剛存的修改)。回傳存好的資料。
    async function saveNameFix(op) {
        const { applyNameFix } = root.CharacterPools;
        const ref = docRef(...NAME_FIXES_DOC);
        let saved = null;
        await fns().runTransaction(root.db, async (tx) => {
            const snap = await tx.get(ref);
            saved = applyNameFix(snap.exists() ? snap.data() : null, op);
            tx.set(ref, { ...saved, updatedAt: fns().serverTimestamp() });
        });
        return saved;
    }

    // 管理員在行事曆編輯一場活動：transaction 裡讀最新的 shared/events，在最新的清單上套用這一場的修改後寫回
    // (爬蟲或其他管理員剛好也改了清單時，別場活動的修改不會被蓋掉；這場活動被改名、刪除，或同一個欄位被別人改了時會丟出錯誤)。base：開表單時的內容。
    // 回傳存好的清單。只有這個函式會寫入活動清單
    async function saveEventEdit(originalName, edit, base) {
        const ref = docRef(...EVENTS_DOC);
        let saved = null;
        await fns().runTransaction(root.db, async (tx) => {
            const snap = await tx.get(ref);
            const list = snap.exists() ? snap.data().events : null;
            if (!Array.isArray(list) || list.length === 0) throw new Error('雲端的活動清單是空的，先不寫入');
            saved = root.CalendarCore.applyEventEdit(list, originalName, edit, base);
            tx.set(ref, { events: saved, updatedAt: fns().serverTimestamp() });
        });
        return saved;
    }

    // admins/{uid} 存在即為管理員；真正的寫入權限由 Firestore 規則把關
    async function checkAdmin(user) {
        if (!user) return false;
        try {
            const snap = await fns().getDoc(docRef(...PATHS.admin(user.uid)));
            // 這台裝置第一次確認是管理員：剛才讀的是發布的檔案，重新整理一次改讀雲端最新的
            if (MS && MS.setLiveShared && MS.setLiveShared(snap.exists())) root.location.reload();
            return snap.exists();
        } catch (e) {
            return false;
        }
    }

    // =====================================================
    // 狀態列與登入
    // =====================================================
    function setStatus(state, text) {
        const dot = document.getElementById('statusDot');
        const label = document.getElementById('cloudStatusText');
        if (dot) dot.className = 'status-dot' + (state ? ` status-${state}` : '');
        if (label) label.textContent = text;
    }

    function renderAuthUI(user) {
        const $ = (id) => document.getElementById(id);
        $('google-login-btn').hidden = !!user;
        $('user-info').hidden = !user;
        $('user-display-name').textContent = user ? (user.displayName || '已登入') : '';
        $('user-display-name').title = $('user-display-name').textContent;
        const avatar = $('user-avatar');
        avatar.onerror = () => { avatar.hidden = true; };   // 大頭照載不到時收起來，不留破圖
        if (user && user.photoURL) avatar.src = user.photoURL; else avatar.removeAttribute('src');
        avatar.hidden = !(user && user.photoURL);
    }

    // 登入狀態改變時呼叫 onUser(user)；Firebase 沒有載入時回傳 false
    // beforeSignOut：登出前先把還在存的存完，回傳不能登出的原因 ('' = 可以登出)
    async function initAuth(onUser, beforeSignOut = () => '') {
        const loginBtn = document.getElementById('google-login-btn');
        const INCOMPLETE = '頁面沒有載入完整，請重新整理後再試一次。';
        const loaded = waitForFirebase();
        let reported;
        const firstReport = new Promise((resolve) => { reported = resolve; });   // 第一次回報後才知道原本有沒有登入
        loginBtn.addEventListener('click', async () => {
            if (!firebaseLoaded()) {   // 登入服務還在載入：先說明，好了自動繼續
                setStatus('saving', '登入服務載入中，好了會自動繼續…');
                if (!(await loaded)) return;
                await firstReport;
                if (root.firebaseAuth.currentUser) return;   // 等到後發現本來就登入
            }
            const { GoogleAuthProvider, signInWithPopup } = fns();
            const failed = MS && MS.signInWithGoogle
                ? await MS.signInWithGoogle({ auth: root.firebaseAuth, GoogleAuthProvider, signInWithPopup }) : INCOMPLETE;
            if (failed) setStatus('error', failed);
        });
        if (!(await loaded)) {
            loginBtn.disabled = true;
            if (MS && MS.recoverLateLogin) MS.recoverLateLogin(firebaseLoaded, (text) => setStatus('local', text));
            return false;
        }
        const { onAuthStateChanged, signOut } = fns();
        let session = 0;   // 登入狀態換過就加一：舊的登出要求不影響之後登入的人
        onAuthStateChanged(root.firebaseAuth, (user) => {
            session++;
            renderAuthUI(user);
            // 在別的頁面登出、登入失效，或逾時後才登出成功：這台電腦上的帳號資料也要清
            if (!user) MS?.clearSignedOutData?.();
            onUser(user);
            reported();
        });
        const logoutBtn = document.getElementById('logout-btn');
        logoutBtn.addEventListener('click', async () => {
            // 別的工具還有沒上傳的修改時，合成一個視窗問，不連問兩次
            const uid = root.firebaseAuth.currentUser?.uid;
            const asked = session;
            const changed = () => session !== asked || root.firebaseAuth.currentUser?.uid !== uid;
            const main = document.querySelector('main');
            const note = MS?.unsyncedNote?.(uid);
            if (!confirm(note ? `${note}\n\n其他工具（抽卡統計、果實分配、羈絆場次）也會一起登出。`
                : '登出後，其他工具（抽卡統計、果實分配、羈絆場次）也會一起登出。確定要登出嗎？')) return;
            logoutBtn.disabled = true;   // 登入服務沒回應時最多等 15 秒
            if (main) main.inert = true;   // 登出中不讓人再改東西，改了也存不進去
            setStatus('saving', '登出中…');
            try {
                const wait = await beforeSignOut();
                if (changed()) return;   // 等的時候已經登出或換人
                if (wait) { setStatus('error', wait); return; }
                const failed = MS && MS.signOutOfGoogle
                    ? await MS.signOutOfGoogle({ auth: root.firebaseAuth, signOut, asked: true }) : await signOut(root.firebaseAuth);
                if (failed && !changed()) setStatus('error', failed);
            } catch (e) {
                console.error('[AUTH] 登出失敗', e);
                if (!changed()) setStatus('error', '登出失敗，請重新整理後再試一次。');
            } finally {
                logoutBtn.disabled = false;
                if (main) main.inert = false;
            }
        });
        return true;
    }

    // =====================================================
    // 頂列工具箱：交給工具箱共用檔重建連結 (清單裡還沒有這個工具時補在最後)；
    // 共用檔沒載入或讀不到 tools.js 時維持 HTML 裡的連結
    // =====================================================
    function loadToolboxMenu() {
        if (MS && MS.loadToolboxMenu) MS.loadToolboxMenu(THIS_TOOL.id, { fallbackTool: THIS_TOOL });
        else console.warn('[TOOLBOX] 共用檔 shared.js 沒載入，使用內建連結');
    }

    function initPageBar() {
        const help = document.getElementById('howto');
        const toggle = document.getElementById('howto-toggle');
        if (help && toggle) {
            const sync = () => toggle.setAttribute('aria-expanded', String(help.open));
            const fromHash = () => {
                if (root.location.hash === '#howto') help.open = true;
                sync();
            };
            toggle.addEventListener('click', () => { help.open = !help.open; sync(); });
            help.addEventListener('toggle', sync);
            root.addEventListener('hashchange', fromHash);
            fromHash();
            help.querySelector('summary').hidden = true;
            toggle.hidden = false;
        }

        // 等共用選單初始化後才決定是否需要備援。
        root.addEventListener('load', () => {
            const wrap = document.querySelector('.ms-float .toolbox-menu-wrapper');
            if (!wrap || wrap.hasAttribute('data-toolbox-bound')) return;
            const button = wrap.querySelector('.toolbox-main-btn');
            wrap.setAttribute('data-toolbox-bound', 'fallback');
            function setOpen(open) {
                wrap.classList.toggle('is-open', open);
                button.setAttribute('aria-expanded', String(open));
            }
            button.addEventListener('click', () => setOpen(!wrap.classList.contains('is-open')));
            document.addEventListener('pointerdown', e => { if (!wrap.contains(e.target)) setOpen(false); });
            document.addEventListener('keydown', e => {
                if (e.key === 'Escape' && wrap.classList.contains('is-open')) {
                    setOpen(false);
                    button.focus();
                }
            });
        });
    }
    if (root.document && root.addEventListener) initPageBar();

    const poolsForEventCount = (pools, eventName) => root.CharacterPools.poolsForEvent(pools, eventName, { lineup: true }).length;

    root.Shared = {
        GACHA_LOCAL_KEY, THIS_TOOL,
        el, storage, waitForFirebase,
        loadEvents, readLocalRecords, readSignedOutRecords, readRecordsOnDevice, readCloudRecords, loadPools, loadPoolsData, loadRoster, saveRosterOp, loadElementClasses, loadElementTable, loadNameFixes, saveNameFix, saveEventEdit, checkAdmin, poolsForEventCount,
        setStatus, initAuth, loadToolboxMenu
    };
})(this);
