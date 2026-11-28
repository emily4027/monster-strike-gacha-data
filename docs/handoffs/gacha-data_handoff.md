# gacha-data 元件 Session 交接檔

> 下一任只靠本檔＋`../monster-strike-toolbox/PROGRESS.md` 接手。最後更新：2026-11-29（1.7.0）。負責：`local_c8c5904c-94df-43eb-b1ce-fcba7d1c3639`；前任 `local_7638d3a5-2aa7-4e30-baff-ec6f1eaa113a`（已封存）。

## 現況（1.7.0，143 測試全過，tag v1.7.0）
沒有做到一半的工作。各版細節看 `CHANGELOG.md`、`docs/notes/gacha-data/`。
- 1.0.0 上線；1.0.1 爬蟲 push 前 rebase、卡池孤兒編號自動處理。
- 1.1.0 新系列轉蛋只收限定角色（有 α／期間限定段落／名冊標過的）。
- 1.2.0 名冊 `characters.json` 只放 ★6 合作（非禮包）、限定、期間限定；其他在 `elements.json`（名稱 → 屬性，沒有 ID）；`lastId` 以前的編號不再使用。
- 1.3.0 回補 2022-10 起的合作卡池（使用者決定最早到 2022-10-01），PR #6 已 Merge。
- 1.3.1、1.4.0 是別的 Session 在這個 repo 做的（懸浮選單開關、深淺色）。發版前先 `git pull` 看最新 tag。
- 1.5.0 `pools.js` 共用角色查詢 `buildCharacterIndex`／`lookupCharacter`。
- 1.6.0 角色頁可把名冊以外的角色加回名冊、α 優先於屬性表、過時說明已改（見 `docs/notes/gacha-data/2026-11-29-名冊以外的角色可加回.md`）。
- 1.7.0 「打錯或簡寫」、常駐角色的造型不收、新系列常駐記進屬性表；名冊目前沒有待確認或缺屬性的角色（見 `docs/notes/gacha-data/2026-11-29-打錯簡寫與常駐造型.md`）。屬性表留著。

## 使用者已決定
- 共用名冊採「B 精簡版」：各工具照舊存名稱，查不到就不連結；不發屬性表 ID（見 `docs/notes/gacha-data/2026-11-28-共用名冊評估.md`）。
- 名稱有 α 的必定限定，其他新系列角色大概率常駐；注意 2026-07 世足激獸神那種沒有 α 的期間限定。
- 輝夜姬、地獄樂兩期是「合作混本家限定」。

## 未提交／未上傳
- 無（1.7.0 已 push）。

## 未完成／未驗證
- 【未驗證】「打錯或簡寫」實際存檔；新系列常駐自動寫進屬性表（只有測試）。
- 【未驗證】「名冊以外的角色」的「加進名冊」實際存檔、隔天編號並從屬性表拿掉：要管理員登入，等實際用到時看。
- 【未驗證】「是常駐」按鈕實際存檔、隔天寫回 `elements.json`；改名後的提醒 alert。都要管理員登入，等使用者實際用到時看。
- 【未驗證】workflow 的 `git pull --rebase` 遇到別人 commit、真的孤兒編號：只在本機或測試模擬過。
- 【未驗證】回補的舊合作卡池，和使用者抽卡紀錄裡的活動名稱對不對得上。
- 還原腳本 `--yes` 沒有對正式資料寫入過（刻意；要寫入先問使用者）。

## 下一步
- 沒有指定的工作，等使用者或主對話交辦。
- 看爬蟲：`gh run list --workflow scrape.yml -L 5`（2026-11-28 12:48 UTC 那次成功）；卡池 PR：`gh pr list --head pools-update`。

## 在跑的背景工作
- 無。爬蟲每天排程。注意：封存同資料夾的 Session 推定會停掉在跑的 Codex（2026-11-29 發生過，結束 hook 會關掉同資料夾的 broker），等 Codex 做完再封存。瀏覽器實測用 preview_start 的 `catalog`（8001，設定在上層 `.claude/launch.json`）。
- 本機測試：`node --test tests/`（在 gacha-data repo 根目錄）。網頁要從 `Monster-Strike` 資料夾開伺服器（用根相對路徑）。
