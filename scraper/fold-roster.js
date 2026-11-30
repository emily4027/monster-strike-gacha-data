// 把管理員在角色頁編輯模式做的修改 (Firestore shared/roster) 寫回 characters.json 和 pools.json。
// GitHub Actions 每天執行爬蟲時跑一次，改到的檔案直接 commit 到 main (管理員自己的修改，不用再開 PR)。
//
// 執行：FIREBASE_SERVICE_ACCOUNT='<金鑰 JSON>' node scraper/fold-roster.js [--skip-adds] [--dry-run]
//   --skip-adds：還沒有編號的新角色這次先不編號。有開著的卡池 PR 時用：PR 裡可能也替新角色編了號，
//                兩邊各編各的會撞號，等 PR 處理完再編
//   --dry-run：只印出會改什麼，不寫檔、不改 Firestore
//
// 流程 (中途失敗重跑也不會出錯)：
//   1. 修改檔裡「已經在 characters.json 裡」的部分 (上次寫回並 commit 的) 從 Firestore 清掉
//   2. 剩下的修改寫回檔案。這次寫回的部分留在 Firestore，等下次執行、確定已經 commit 了才清掉
'use strict';

const fs = require('fs');
const path = require('path');
const R = require('../roster.js');
const { formatPoolsJson } = require('./pool-parse.js');
const { formatElements } = require('./apply-pools.js');
const { poolKey } = require('../pools.js');

const POOLS_FILE = path.join(__dirname, '..', 'pools.json');
const ROSTER_FILE = path.join(__dirname, '..', 'characters.json');
const ELEMENTS_FILE = path.join(__dirname, '..', 'elements.json');
const readText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function conflictWarning({ id, name, field, current, wanted, reason, addName }) {
    const show = (value) => value === undefined ? '（未填）' : JSON.stringify(value);
    const pending = addName ? `待新增的資料「${addName}」的` : '';
    const message = `${id}「${name}」${pending}${field}：${reason}；名冊值 ${show(current)}，使用者值 ${show(wanted)}`;
    return `::warning::${message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`;
}

async function main() {
    const dryRun = process.argv.includes('--dry-run');
    const skipAdds = process.argv.includes('--skip-adds');
    if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error('沒有設定 FIREBASE_SERVICE_ACCOUNT');
    const { initializeApp, cert } = require('firebase-admin/app');
    const { getFirestore, FieldValue } = require('firebase-admin/firestore');
    initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
    const ref = getFirestore().collection('shared').doc('roster');

    const rosterText = readText(ROSTER_FILE);
    const poolsText = readText(POOLS_FILE);
    const committed = JSON.parse(rosterText);
    const committedPools = JSON.parse(poolsText);
    const elementsText = fs.existsSync(ELEMENTS_FILE) ? readText(ELEMENTS_FILE) : '';
    const committedElements = elementsText ? JSON.parse(elementsText) : { elements: {} };
    const table = committedElements.elements || {};
    const snap = await ref.get();
    if (!snap.exists) { console.log('名冊：沒有管理員的修改'); return; }
    const edits = R.readEdits(snap.data());

    // 1. 已經寫回並 commit 的部分清掉 (transaction：不會蓋掉管理員剛好在這時候存的修改)
    if (!dryRun) {
        await getFirestore().runTransaction(async (tx) => {
            const latest = await tx.get(ref);
            const now = R.readEdits(latest.exists ? latest.data() : null);
            const pruned = R.pruneEdits(committed, now, committedPools, table);
            if (!same(pruned, now)) tx.set(ref, { ...pruned, updatedAt: FieldValue.serverTimestamp() });
        });
    }

    // 2. 剩下的寫回檔案
    const out = R.foldEdits(committed, committedPools, R.pruneEdits(committed, edits, committedPools, table), { skipAdds });
    // 進了名冊的名稱從屬性表拿掉，屬性帶進名冊
    const moved = R.moveRosterElements(out.data, table);
    const nextTable = moved.table;
    // 管理員標成常駐的名稱寫進屬性表 (屬性不知道，空字串)
    const tableKeys = new Set(Object.keys(nextTable).map(poolKey));
    out.regulars.forEach((n) => {
        const key = poolKey(n);
        if (tableKeys.has(key)) return;
        tableKeys.add(key);
        nextTable[n] = '';
    });
    const newElements = formatElements({ ...committedElements, elements: nextTable });
    const newRoster = R.formatRoster(moved.data);
    const newPools = formatPoolsJson(out.pools);
    console.log(`名冊：寫回 ${out.changed} 項修改${out.skipped ? `，${out.skipped} 隻新角色等卡池 PR 處理完再編號` : ''}`);
    out.conflicts.forEach((conflict) => console.log(conflictWarning(conflict)));
    // 卡池裡名冊沒有的編號：已自動處理，用 ::warning:: 標在 Actions 的執行結果，請管理員確認
    for (const o of out.orphans) {
        const where = `「${o.pool}」${o.month || ''}`;
        const who = `${o.id}${o.name ? `「${o.name}」` : ''}`;
        console.log(`::warning::${where}用到名冊沒有的編號 ${who}，` + (o.into ? `已換成 ${o.into}（名冊裡有這個名稱）` : '已從卡池拿掉，需要的話請在角色頁把正確的角色加回這期卡池'));
    }
    if (dryRun) return;
    if (newRoster !== rosterText) fs.writeFileSync(ROSTER_FILE, newRoster);
    if (newPools !== poolsText) fs.writeFileSync(POOLS_FILE, newPools);
    if (newElements !== elementsText) fs.writeFileSync(ELEMENTS_FILE, newElements);
}

module.exports = { conflictWarning };

if (require.main === module) {
    main().catch((e) => {
        console.error(e);
        process.exit(1);
    });
}
