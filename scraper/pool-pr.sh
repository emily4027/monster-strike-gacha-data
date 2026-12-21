#!/usr/bin/env bash
# 把卡池資料套用到 pools.json，在 pools-update 分支開 (或更新) PR 給管理員確認。GitHub Actions 用。
#
# 用法：bash scraper/pool-pr.sh <卡池資料.json> <PR 標題> [append|replace]
#   append (每天的爬蟲，預設)：已經有開著的卡池 PR 時接在那個分支後面，PR 說明加上這次的內容
#   replace (歷史回補)：已經有開著的卡池 PR 時，從最新的 main 重做整個分支，PR 標題和說明換成這次的內容
#   沒有開著的 PR：從 main 重新建立分支 (被關掉的 PR 裡的變動不會跑回來)
#   三份檔 (pools.json、characters.json、elements.json) 都沒變動、但有需要手動處理的事：開一個 issue
#   每天的爬蟲、沒有開著的 PR，且這次沒有新角色、新常駐名稱、需要確認的事：直接推到 main，不開 PR (2026-12-10 使用者決定)；
#   推之前先跑卡池與名冊的測試，沒過就改開 PR
# 需要環境變數 GH_TOKEN，以及 repo 設定「Allow GitHub Actions to create and approve pull requests」
set -euo pipefail

ITEMS="$1"
TITLE="$2"
MODE="${3:-append}"
BRANCH="pools-update"
TODAY="$(TZ=Asia/Taipei date +%F)"
REPORT="${RUNNER_TEMP:-/tmp}/pool-report.md"
BODY="${RUNNER_TEMP:-/tmp}/pool-body.md"
SUMMARY="${RUNNER_TEMP:-/tmp}/pool-summary.json"

if [ ! -s "$ITEMS" ]; then
  echo "沒有卡池資料"
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
# actions/checkout 預設只抓最新一個 commit (淺複本)，合併時會找不到共同祖先 (refusing to merge unrelated histories)
if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  git fetch --quiet --unshallow origin
fi
git fetch origin main

PR="$(gh pr list --head "$BRANCH" --state open --json number --jq '.[0].number // empty')"
if [ -n "$PR" ] && [ "$MODE" = "append" ]; then
  git fetch origin "$BRANCH"
  git checkout -B "$BRANCH" "origin/$BRANCH"
  if ! git merge --no-edit origin/main; then
    git merge --abort || true
    echo "::error::卡池 PR #$PR 和 main 有衝突 (多半是 PR 開著時 main 改了同一段 pools.json／characters.json)。請到 PR 解決衝突後 Merge，或直接關掉 PR，下次執行會從 main 重新開。這次的卡池變動沒有寫進 PR。"
    exit 1
  fi
else
  git checkout -B "$BRANCH" origin/main
fi

# 工作區有前面步驟留下沒提交的名冊修改 (例：名冊寫回的測試失敗)，就不直接合併，免得一起推上 main
CLEAN=""
if [ -z "$(git status --porcelain -- pools.json characters.json elements.json)" ]; then CLEAN=1; fi

node scraper/apply-pools.js "$ITEMS" "$REPORT" "$SUMMARY"
if [ ! -s "$REPORT" ]; then
  echo "卡池沒有變動"
  exit 0
fi

if [ -z "$(git status --porcelain -- pools.json characters.json elements.json)" ]; then
  {
    echo "爬蟲讀到的公告裡，有些卡池沒辦法自動更新，請確認後手動處理（可以把這個 issue 的內容貼給 Claude）。"
    echo
    cat "$REPORT"
  } > "$BODY"
  gh issue create --title "卡池需要手動處理 ($TODAY)" --body-file "$BODY"
  exit 0
fi

git add pools.json characters.json elements.json
git commit -m "卡池：依官網公告更新 ($TODAY)"

# 直接合併等於直接上線：先用實際資料跑一次測試，沒過就改開 PR 給管理員看
if [ -n "$CLEAN" ] && ! node --test tests/pools.test.js tests/roster.test.js; then
  CLEAN=""
  echo "::warning::卡池或名冊的測試沒過，不直接合併，改開 PR"
  printf '\n### 測試沒過\n\n- 卡池或名冊的測試沒過，請不要直接 Merge，把這次 Actions 的紀錄貼給 Claude\n' >> "$REPORT"
fi

# 沒有新名字、沒有要確認的事：直接合併進 main (說明附在 commit 裡)；推不上去 (main 剛好有新 commit) 就照舊開 PR
if [ -n "$CLEAN" ] && [ -z "$PR" ] && [ "$MODE" = "append" ] && node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).autoMerge ? 0 : 1)' "$SUMMARY"; then
  git commit --amend --quiet -F - <<MSG
卡池：依官網公告更新 ($TODAY，自動合併)

沒有新角色、沒有需要確認的事，直接合併。

$(cat "$REPORT")
MSG
  if git push origin HEAD:main; then
    echo "卡池變動沒有新名字，已直接合併進 main"
    exit 0
  fi
  # 推不上去：重查一次 PR，這段時間有人開了卡池 PR 就不動它，這次失敗 (讀過的公告不記，下次重跑會接在 PR 後面)
  PR="$(gh pr list --head "$BRANCH" --state open --json number --jq '.[0].number // empty')"
  if [ -n "$PR" ]; then
    echo "::error::直接合併進 main 失敗，且已有開著的卡池 PR #$PR；這次的變動下次執行會重試"
    exit 1
  fi
  echo "::warning::直接合併進 main 失敗，改開 PR"
fi

git push --force origin "$BRANCH"   # 分支只有爬蟲在用

new_body() {
  echo "爬蟲從官網公告整理出的卡池變動。請看過下面的內容和 Files changed，沒問題就按 **Merge pull request**；有錯就關掉這個 PR，或在下面留言。"
  echo
  echo "- 祭典等本家轉蛋：公告的「限定角色」與「轉出對象期間限定角色」，每個版本只用在它自己那個月"
  echo "- 合作活動：轉蛋段落角色表裡「★6（獸神化前）」和「★5」的角色（★4 不收）"
  echo "- 合作祭典：本家限定另外列；公告沒寫時沿用那個卡池之前最近一期的名單"
  echo
  echo "## $TODAY"
  echo
  cat "$REPORT"
}

if [ -n "$PR" ] && [ "$MODE" = "append" ]; then
  {
    gh pr view "$PR" --json body --jq .body
    echo
    echo "---"
    echo
    echo "## $TODAY"
    echo
    cat "$REPORT"
  } > "$BODY"
  gh pr edit "$PR" --body-file "$BODY"
elif [ -n "$PR" ]; then
  new_body > "$BODY"
  gh pr edit "$PR" --title "$TITLE" --body-file "$BODY"
else
  new_body > "$BODY"
  gh pr create --base main --head "$BRANCH" --title "$TITLE" --body-file "$BODY"
fi
