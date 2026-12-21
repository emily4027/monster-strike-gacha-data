// 太久沒有新的轉蛋公告就失敗 (GitHub 會寄信)：官網內頁改版時，爬蟲讀不到轉蛋也不會出錯，只能從「很久沒新公告」看出來。
// 平常相鄰兩篇轉蛋公告最多隔 6 天 (2026-11～12 的紀錄)，超過 10 天就不正常。
//
// 執行：node scraper/check-stale.js   (scrape.yml 最後一步，不影響前面的寫入)
'use strict';

const fs = require('fs');
const path = require('path');
const { daysSinceLatest } = require('./parse.js');

const MAX_DAYS = 10;
const seen = JSON.parse(fs.readFileSync(path.join(__dirname, 'seen.json'), 'utf8'));
const days = daysSinceLatest(seen, new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }));
if (days === null || days > MAX_DAYS) {
    console.log(`::error::已經 ${days === null ? '不知道幾' : days} 天沒有讀到新的轉蛋公告，官網版面可能改了。請對照官網公告，檢查 scraper/parse.js`);
    process.exit(1);
}
console.log(`最近一篇轉蛋公告是 ${days} 天前`);
