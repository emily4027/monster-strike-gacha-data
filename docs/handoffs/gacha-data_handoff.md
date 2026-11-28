# gacha-data 元件 Session 交接檔

> 下一任只靠本檔＋`../monster-strike-toolbox/PROGRESS.md` 接手。最後更新：2026-11-28。

## 已完成（2026-11-28）
- 1.0.0 正式上線（1c34f95，tag v1.0.0）；1.0.1 爬蟲 push 前 pull --rebase、孤兒編號自動處理（見 docs/notes/gacha-data/2026-11-28-爬蟲推送與孤兒編號.md）。
- 上線前必修（主對話交辦）：備份還原測試與寫入檢查、Actions「備份比較（只讀）」、README 上線檢查表、改名自動加別名、懸浮選單補羈絆。細節：`docs/notes/gacha-data/2026-11-28-上線前必修.md`。
- 優化 #7（共用 firebase.js／shared.js）、#8（pools.js 共用名稱解析）已 push。

## 未完成／待決
- 還原腳本 `--yes` 沒有對正式資料寫入過（刻意）。

## 下一步
- 之後每次版本號 push 時照發版規則打 tag `v<版本>`。
- 每天看爬蟲：`gh run list --workflow scrape.yml -L 5`。

## 在跑的背景工作
- 無。爬蟲每天排程。
