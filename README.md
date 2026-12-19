# session-usage

Claude Code 外掛，顯示目前 session 的 Context 用量，並在 Claude Code 的面板列出整個 session 的累計用量：主代理、子代理和 `claude -p` 子程序都會計入，壓縮或 `/clear` 之後也不會歸零。

資料只從這台電腦的 session 紀錄讀取，不會修改紀錄，也不會傳到網路上。

## 功能

- **對話框上方**：Context 用量、長條、距離自動壓縮還有多少。收到 Claude 第一次回覆後出現。
- **用量面板**：按「詳情」，直接在 Claude Code 裡開啟。分成總覽（累計 ↑↓、費用、時間軸）、代理、工具、回合和事件五個分頁，開著時每 3 秒更新。
- **本機網頁（選用）**：同樣的內容，在面板最下方按「在瀏覽器開啟」。
- **指令列**：`node bin/session-usage.mjs <session ID> [--json]`，用來核對數字。

## 需求

- macOS
- Claude Code 桌面版或終端機版
- Node.js 22 以上（`brew install node`）。不需要其他套件。

## 安裝

```bash
claude plugin marketplace add z0furu/session-usage
```

```bash
claude plugin install session-usage@session-usage
```

之後開啟的 session 就會載入。

如果同時啟用原版 session-lens，對話框上方會出現兩條 UI，建議只保留一個。

## 更新

```bash
claude plugin marketplace update session-usage
```

```bash
claude plugin update session-usage@session-usage
```

之後開啟的 session 會使用新版。下次按「詳情」時，本機程式也會自動換成新版。

## 移除

```bash
claude plugin uninstall session-usage@session-usage
```

```bash
claude plugin marketplace remove session-usage
```

外掛自己的資料都在 `~/.claude/session-usage/`，移除後可以刪掉這個資料夾。

## 資料位置

| 路徑 | 內容 |
|---|---|
| `~/.claude/projects/` | Claude Code 的 session 紀錄，只讀取 |
| `~/.claude/session-usage/context/` | 各 session 最近一次的 Context 用量 |
| `~/.claude/session-usage/server.json` | 本機程式的連接埠與權杖，只有本人能讀取 |
| `~/.claude/session-usage/server.log` | 本機程式的錯誤訊息，每次啟動時清空 |

有設定 `CLAUDE_CONFIG_DIR` 時，以它取代 `~/.claude`。

本機程式只接受這台電腦的連線，沒有權杖就讀不到資料。30 分鐘沒有人使用會自動結束。

## 數字怎麼算

- 同一個請求在紀錄裡會重複出現，以 `message.id` 去除重複。
- ↑ = 輸入 + 快取讀取 + 快取寫入；↓ = 輸出。
- 檔案讀取失敗時保留上次的數字並標示「未更新」；從未讀到的顯示「—」，不會顯示 0。子代理資料夾讀不到時，會提示合計可能偏低。
- 標示「≈」的是由字元數推算的估計值。
- 費用依 [官方價格](https://platform.claude.com/docs/en/about-claude/pricing) 估算。價格調整或有新模型時，修改 `core/prices.json`；沒有價格的模型會標示「未計價」。

## 開發

修改程式時，把儲存庫下載到本機，安裝時改用資料夾路徑：

```bash
claude plugin marketplace add ~/Project/session-usage
```

這樣外掛會直接讀取該資料夾，改完開新的 session 就會生效。發布新版時要提高 `.claude-plugin/plugin.json` 的 `version`，其他電腦才會更新。

```bash
npm test
```

```bash
node scripts/audit.mjs
```

`audit.mjs` 用另一份獨立的 Python 程式，核對這台電腦所有已結束的 session，只印出統計數字。

設計文件在 [docs/superpowers/specs](docs/superpowers/specs/2026-12-19-session-usage-design.md)，尚未製作的項目在 [TODO.md](TODO.md)。
