# session-usage

開發、版本號與發版一律照 [CONTRIBUTING.md](CONTRIBUTING.md)。最容易出錯的幾點：

- `main` 只放已發布的版本，不要直接在 `main` commit 或推送。
- 動手前先從 `origin/main` 開分支和獨立的 worktree。這個資料夾要留在 `main`，因為使用者平常用的外掛直接讀取這裡。
- 改到會安裝的程式（`.claude-plugin`、`bin`、`core`、`hooks`、`server`、`types`、`web`，測試除外），要在同一個 PR 升版並更新 `CHANGELOG.md`。
- 推送、合併和發布前，都要先問使用者。
