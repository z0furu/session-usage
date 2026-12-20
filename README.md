# session-usage

Claude Code 外掛，顯示目前 session 的 Context 用量，並在 Claude Code 的面板列出整個 session 的累計用量：主代理、子代理和 `claude -p` 子程序都會計入，壓縮或 `/clear` 之後也不會歸零。

資料只從這台電腦的 session 紀錄讀取，不會修改紀錄，也不會傳到網路上。

## 功能

- **對話框上方**：Context 用量、長條、距離自動壓縮還有多少。收到 Claude 第一次回覆後出現。
- **用量面板**：按「詳情」，直接在 Claude Code 裡開啟。分成總覽（累計 ↑↓、費用、每次對話的費用）、代理、工具、對話和事件五個分頁，開著時每 3 秒更新。名詞說明見[怎麼看面板](#怎麼看面板)。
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

## 怎麼看面板

### 先認識四個詞

- **token**：Claude 計算文字量的單位，費用依 token 計算。
- **Context**：Claude 這次要讀的全部內容，包含系統說明、工具、之前的對話和讀過的檔案。對話越長，Context 越大。
- **請求**：向 Claude 送出一次內容並收到回覆。你送出一則訊息後，Claude 每用一輪工具就會再送出一次請求，所以一次對話通常有很多個請求。
- **快取**：每個請求都要送出整段 Context。之前送過的部分會暫存起來，下次用很低的價格讀取，不必付全價。

### 總覽

| 名詞 | 意思 |
|---|---|
| 累計 ↑ 送出 | 所有請求送給 Claude 的 token 總和。同一段內容每個請求都會重算一次，所以會比 Context 大很多 |
| 快取讀取 % | ↑ 裡有多少是從快取讀取的。越高越省錢 |
| 累計 ↓ 產生 | Claude 產生的 token，包含回覆和工具呼叫的內容 |
| 估算費用 | 用紀錄裡的 token 和官方價格算出的金額，不是帳單。有「＋」代表部分模型沒有價格，實際更高 |
| 官方計數 | Claude Code 自己記在紀錄裡的費用，紀錄裡沒有時顯示「—」 |
| 對話 | 你送出訊息的次數。子代理回報、系統自動訊息和執行途中的插話不算 |
| 代理 | 主代理（和你對話的 Claude）加上它派出的子代理和子程序 |
| 無人介入 | 你送出訊息後，Claude 自己連續工作的時間。超過 15 分鐘沒有任何請求就算閒置，不計入 |

### Context 長條

| 顏色 | 名稱 | 意思 |
|---|---|---|
| 橘 | 開場內容 | 還沒開始對話就占用的部分，例如系統說明、工具、skill 和 `CLAUDE.md` |
| 藍 | 對話 | 你的訊息、Claude 的回覆和工具結果 |
| 淺灰 | 可用空間 | 自動壓縮之前還能用的部分 |
| 深灰 | 自動壓縮之後的空間 | 用到這裡之前，Claude Code 會先把對話整理成摘要，騰出空間 |

### 每次對話的費用

一根長條是一次對話：從你送出訊息，到你下一次送出之前的所有請求，包含子代理。長條越高，費用越高。

| 顏色 | 名稱 | 意思 |
|---|---|---|
| 藍 | 一般費用 | 這次工作本來就要花的錢：讀取快取、加入新內容、產生回覆 |
| 橘 | 重建快取 | 額外多花的錢：之前的內容已經不在快取裡，必須重新寫入一次 |

可以把快取想成攤開在桌上的資料。資料還在桌上，接著做就好；離開太久，資料被收走了，回來就得全部重新攤開，這筆額外的費用就是「重建快取」。

以 Opus 5.5 和 1 小時快取為例，送出一則訊息時，光是舊內容就要花：

| Context | 快取還在 | 快取過期 |
|---|---|---|
| 100k | $0.02 | $0.80 |
| 500k | $0.10 | $4.00 |

橘色很多時，可以這樣做：

- 同一件工作盡量連續做完。快取只保留 5 分鐘或 1 小時，每次使用會重新計時。
- 隔很久才要繼續時，如果不需要之前的內容，改開新的 session，或先用 `/clear`。

「距上一個請求」是重建前隔了多久。如果只隔幾秒或幾分鐘，通常不是過期，可能是換了模型，或工具、設定有變動。

### 費用

| 名詞 | 意思 |
|---|---|
| 輸入 | 沒有使用快取的內容，以原價計算 |
| 快取讀取 | 從快取讀取的舊內容，最便宜 |
| 快取寫入（5 分鐘／1 小時） | 把內容存進快取，比原價貴。時間是沒有再使用時的保留期限 |
| 輸出 | Claude 產生的內容，單價最高 |
| 網頁搜尋 | 依搜尋次數計費 |

「重建快取」的費用已經包含在「快取寫入」裡，不會另外加一次。

### 其他分頁

| 名詞 | 意思 |
|---|---|
| 派工／回報 | 交給子代理的說明，和它交回的結果各有多大 |
| 背景 shell | Claude 放在背景執行的指令 |
| 工具、MCP 伺服器、skill | 各自用了幾次，以及呼叫內容和結果的大小 |
| 事件 | 每一個動作的紀錄：輸入、回覆、工具呼叫、壓縮等 |
| 含 /clear 之前 | 把同一個視窗裡 `/clear` 之前的用量也算進來 |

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
