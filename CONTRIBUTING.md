# 開發與發版流程

`main` 只放已發布的版本。新安裝的人會直接拿到 `main` 當下的內容，已安裝的人則要等版本號改變才會更新。程式改了卻沒升版，就會出現版本號相同、內容不同的情況。

## 開發

1. 從最新的 `main` 開分支。新功能用 `feat/…`，修正用 `fix/…`，只改文件用 `docs/…`。
2. 在獨立的 worktree 開發，不要在平常使用的資料夾切換分支。用[資料夾路徑安裝](README.md#開發)時，外掛會直接讀取那個資料夾，切換分支就會換掉正在用的版本。

   ```bash
   git fetch origin && git worktree add -b feat/名稱 ../session-usage-名稱 origin/main
   ```

3. 修正錯誤時，先加上會失敗的測試，再修改程式。
4. 在 worktree 裡執行測試，再用這個版本開一個 session 查看實際畫面。改到畫面時，桌面版和終端機版都要看。Windows 只支援桌面版，自動測試由 GitHub 執行。

   ```bash
   npm test
   ```

   ```bash
   claude --plugin-dir .
   ```

想把好幾個功能放在同一版時，放在同一條分支就好。

## 版本號

| 改了什麼 | 怎麼升 | 例子 |
|---|---|---|
| 修正錯誤、調整價格表 | 最後一碼 | 0.3.1 → 0.3.2 |
| 新功能、畫面或用法改變 | 中間一碼 | 0.3.1 → 0.4.0 |
| 只改文件、測試或開發工具 | 不升 | |

功能和畫面穩定後再升 1.0.0。之後，會讓原本用法失效的改變要升第一碼。

## 發 PR

1. 要升版時，在同一個 PR 修改 `.claude-plugin/plugin.json`、`package.json` 和 `CHANGELOG.md`。CHANGELOG 寫使用者會注意到的改變，不寫內部調整。
2. 發 PR。GitHub 會檢查版本號、外掛設定，並執行測試，通過才能合併。也可以先在本機 commit 後檢查版本號：

   ```bash
   node scripts/check-version.mjs
   ```

3. 用 squash 合併，讓 `main` 的每個 commit 對應一個 PR。如果其他 PR 先合併了，要先更新分支，版本號也要再往上升。

## 合併後發布

有升版的 PR 合併後，立刻在合併的 commit 加上 tag 並建立 GitHub Release，內容使用 CHANGELOG 那一版的文字。以 0.4.0 為例：

```bash
gh release create v0.4.0 --target main --title v0.4.0 --notes "CHANGELOG 那一版的內容"
```

接著更新平常使用的資料夾，並刪除用完的 worktree。

## 發布後發現問題

- 從 `main` 開 `fix/…` 分支，修好後升最後一碼。不用等其他還在開發的功能。
- 一時修不好，就先還原有問題的 commit，同樣升最後一碼再發布。
- 已發布的版本不重發，tag 也不移動，版本號只往上升。已安裝的人版本號沒變就不會更新，重發同一版他們收不到。
