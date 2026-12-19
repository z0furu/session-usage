# session-meter 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做出一個 Claude Code 外掛：對話框上方顯示 Context 用量，按下按鈕後打開本機網頁，顯示這個 session 不會歸零的完整用量。

**Architecture:** 計算核心是純函式，逐步讀取 `~/.claude/projects` 的 JSONL 紀錄並累計。本機 Node.js 程式包住核心，提供 API 和網頁。外掛只負責畫上方 UI、寫 Context 快照和啟動本機程式，不經手明細資料。

**Tech Stack:** Node.js 22（ES modules、`node:test`，零第三方套件）、Claude Code 外掛 API（TypeScript/TSX）、原生 HTML/CSS/JS、Python 3（只用於獨立核對）。

**Spec:** [docs/superpowers/specs/2026-12-19-session-meter-design.md](../specs/2026-12-19-session-meter-design.md)

## Global Constraints

- 專案位置：`~/Project/session-meter`，只支援 macOS，Node.js 22 以上，不安裝第三方套件，不需要 jq。
- 對 session 紀錄一律唯讀。自己的檔案只寫在 `<設定資料夾>/session-meter/`，其中設定資料夾是 `CLAUDE_CONFIG_DIR`，沒設定時為 `~/.claude`。
- 讀取失敗時保留上次的數字並標示「未更新」；從未讀到時顯示「—」。只有確定沒有請求時才能顯示 0。
- 本機程式只綁定 `127.0.0.1`，網頁不載入任何外部資源，來自紀錄的文字只用 `textContent` 顯示。
- 介面使用台灣繁體中文。由字元數推算的 token 一律加「≈」。
- 自己重寫，不複製 session-lens 的程式。
- 測試資料一律由程式產生，不把真實對話放進儲存庫。

## Review Focus

1. **從 Dock 開啟的桌面版，PATH 裡沒有 Homebrew 的 `node`：** 應自動到常見位置尋找，找不到才顯示安裝方法。（Task 2）
2. **新 session 還沒寫入紀錄就按下按鈕：** 應顯示「這個 session 還沒有紀錄」，有紀錄後自動更新，不能是 404 或 0。（Task 7）
3. **`server.json` 留下舊的 PID 或連接埠，且已被別的程式使用：** 應驗證身分後啟動新程式，不能把權杖送給別的程式，也不能結束別人的程式。（Task 7）
4. **中文字剛好被切在兩次讀取之間：** 應正確還原，不能出現亂碼或壞行。（Task 3）
5. **session 執行中切換資料夾，紀錄檔被搬走：** 應重新找到檔案並繼續累計，不能重算或歸零。（Task 5）

## 檔案結構

| 檔案 | 責任 |
|---|---|
| `.claude-plugin/plugin.json`、`marketplace.json` | 外掛資訊、本機安裝來源 |
| `hooks/hooks.json`、`hooks/register.tsx` | 事件、上方 UI、按鈕 |
| `hooks/band.ts` | 把用量資料轉成上方 UI 的資料（純函式） |
| `types/index.d.ts` | 外掛狀態的型別 |
| `core/tail.mjs` | 逐步讀取單一 JSONL 檔 |
| `core/ledger.mjs` | 單一代理的累計 |
| `core/pricing.mjs`、`core/prices.json` | 計價 |
| `core/discover.mjs` | 尋找 session、子代理、子程序和 `/clear` 關係 |
| `core/session.mjs` | 組合整個 session 的報告 |
| `core/activity.mjs` | 回合、事件、背景 shell、時間軸、讀過的檔案 |
| `server/main.mjs`、`server/launch.mjs` | 本機程式；啟動或重用它並打開網頁 |
| `web/index.html`、`style.css`、`app.js`、`views/*.js` | 網頁，每個區塊一個檔案 |
| `bin/session-meter.mjs` | 指令列輸出 JSON |
| `scripts/audit.py` | 獨立核對，不共用核心的任何程式 |
| `test/helpers.mjs` | 產生測試紀錄 |

---

### Task 1: 專案骨架與 Context 長條的計算

**Files:**
- Create: `package.json`、`.gitignore`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`hooks/hooks.json`、`hooks/band.ts`、`types/index.d.ts`
- Copy: 設計文件、本計畫、`TODO.md`
- Test: `hooks/band.test.ts`

**Interfaces:**
- Produces:
  - `type BandPart = { id: string; tokens: number; color: string; isOpening: boolean }`
  - `type Band = { sessionId: string; tokens: number; max: number; threshold?: number; parts: BandPart[]; isStale: boolean; at: number }`，`threshold` 不存在代表自動壓縮已關閉
  - `bandOf(sessionId: string, usage: SessionUsage | undefined, previous: Band | null, now: number): Band | null`
  - `lineOf(band: Band): string`、`isNear(band: Band): boolean`、`formatTokens(n: number): string`
  - `widthsOf(band: Band): { id: string; color: string; percent: number }[]`，包含 `free`、`threshold`、`buffer`，總和為 100

- [ ] **Step 1:** 建立 `~/Project/session-meter`，`git init`，複製文件。`plugin.json` 的 `name` 是 `session-meter`，`version` 是 `0.1.0`，`types` 是 `./types/index.d.ts`。`hooks.json` 是 `{ "modules": ["./register.tsx"] }`。
- [ ] **Step 2:** 寫失敗的測試。`usage()` 輔助函式產生：`totalTokens` 309600、`rawMaxTokens` 1000000、`autoCompactThreshold` 967000、`isAutoCompactEnabled` true，分類為 `system_prompt` 50000 與 `messages` 259600。

```ts
test('文字顯示用量和距離自動壓縮的空間', () => {
  expect(lineOf(bandOf('s', usage(), null, 1)!)).toBe('309.6k / 1m · 距離自動壓縮還有 657.4k（967.0k 時觸發）')
})
test('自動壓縮關閉', () => {
  expect(lineOf(bandOf('s', usage({ isAutoCompactEnabled: false }), null, 1)!)).toBe('309.6k / 1m · 自動壓縮已關閉')
})
test('取得失敗時保留上次數字並標示', () => {
  const old = bandOf('s', usage(), null, 1)
  const next = bandOf('s', undefined, old, 2)!
  expect(next.tokens).toBe(309600)
  expect(next.isStale).toBe(true)
  expect(lineOf(next)).toMatch(/ · 未更新$/)
})
test('同一個 session 突然變成 0，視為取得失敗', () => {
  expect(bandOf('s', usage({ totalTokens: 0 }), bandOf('s', usage(), null, 1), 2)!.tokens).toBe(309600)
})
test('換了 session 就不沿用舊數字', () => {
  expect(bandOf('new', undefined, bandOf('s', usage(), null, 1), 2)).toBe(null)
})
test('剩餘空間不到總量 10% 時示警', () => {
  expect(isNear(bandOf('s', usage({ totalTokens: 867001 }), null, 1)!)).toBe(true)
  expect(isNear(bandOf('s', usage({ totalTokens: 867000 }), null, 1)!)).toBe(false)
})
test('長條總寬固定為 100%', () => {
  const sum = widthsOf(bandOf('s', usage(), null, 1)!).reduce((n, x) => n + x.percent, 0)
  expect(Math.round(sum)).toBe(100)
})
```

- [ ] **Step 3:** 執行 `claude plugin test ~/Project/session-meter`，預期失敗，原因是找不到 `./band`。
- [ ] **Step 4:** 實作 `hooks/band.ts`。只採用 `kind === 'used'` 的分類；`id === 'messages'` 是之後的對話，其餘是開場內容。`formatTokens`：小於 1000 顯示整數，小於一百萬顯示一位小數加 `k`，整百萬顯示 `1m`，其他顯示一位小數加 `m`。
- [ ] **Step 5:** 重跑測試，預期全部通過。
- [ ] **Step 6:** Commit：`feat: 建立專案並計算 Context 長條`

### Task 2: 上方 UI、按鈕與開啟網頁（優先驗證的風險）

**Files:**
- Create: `hooks/register.tsx`、`server/launch.mjs`、`server/main.mjs`（這一版只回應固定頁面）
- Test: `hooks/register.test.tsx`、`test/launch.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `bandOf`、`lineOf`、`isNear`、`widthsOf`
- Produces:
  - `findNode($): Promise<string | null>`，依序嘗試 `node`、`/opt/homebrew/bin/node`、`/usr/local/bin/node`、`zsh -lc 'command -v node'`，且版本必須 ≥ 22
  - 指令 `node server/launch.mjs <session ID> [--no-open]`，標準輸出一行 JSON：`{ ok: true, url }` 或 `{ ok: false, reason }`
  - `ensureServer({ configDir, version }): Promise<{ port: number, token: string, pid: number }>`
  - 網址格式：`http://127.0.0.1:<port>/s/<session ID>#t=<token>`
  - 快照檔：`<設定資料夾>/session-meter/context/<session ID>.json`，內容為 `Band`

- [ ] **Step 1:** 寫失敗的外掛測試，在 `desktop` 和 `terminal` 各跑一次：
  - 有用量時，上方 UI 有 key 為 `open`、文字為「開啟詳情」的按鈕，並顯示 Task 1 的文字。
  - `hasSurvey` 為 true，或還沒有用量時，交給 `next(e)`。
  - 按下 `open`、`line` 或 `bar`，都會以目前的 session ID 執行 `server/launch.mjs`。
  - `node` 無法啟動但 `/opt/homebrew/bin/node` 回報 `v22.0.0` 時，使用後者。
  - 全部找不到時，提示「找不到 Node.js 22 以上。請執行 brew install node，再按一次。」
  - 啟動回報 `{ ok: false, reason }` 時，提示內容包含 `reason`。
- [ ] **Step 2:** 寫失敗的 `launch.test.mjs`，使用暫存的設定資料夾：
  - 連續兩次 `ensureServer` 得到相同的 PID。
  - 兩個 `ensureServer` 同時執行，只會留下一個程式。
  - `server.json` 的權限是 `0600`。
  - `launch.mjs` 在伺服器持續執行時，自己會在 3 秒內結束。
- [ ] **Step 3:** 執行 `claude plugin test .` 與 `node --test test/`，確認失敗。
- [ ] **Step 4:** 實作 `register.tsx`。在 `session.start`、`session.measure`、`turn.complete` 呼叫 `$.session.usage({ breakdown: 'summary' })`，更新 `$.state` 並寫入快照檔。同一時間只執行一次更新。桌面版用 `Box` 以百分比寬度畫長條，終端機用 `█░┃▒` 畫。
- [ ] **Step 5:** 實作 `launch.mjs`。以 `spawn(process.execPath, …, { detached: true, stdio: 'ignore' })` 加 `unref()` 啟動，用獨占建立的鎖檔避免重複啟動，再用 `/usr/bin/open` 打開網址。
- [ ] **Step 6:** 執行兩組測試和 `claude plugin validate .`，預期全部通過。
- [ ] **Step 7:** **先徵求使用者同意**再安裝，因為這會修改使用者的 Claude Code 設定：`claude plugin marketplace add ~/Project/session-meter`，然後 `claude plugin install session-meter@session-meter`。
- [ ] **Step 8:** 在桌面版的新 session 確認：看得到上方 UI、長條比例正確、按下按鈕會打開瀏覽器，且頁面上的 session ID 正確。**如果桌面版做不到，停下來回報使用者，不要繼續後面的工作。**
- [ ] **Step 9:** Commit：`feat: 對話框上方 UI 與開啟網頁`

### Task 3: 逐步讀取紀錄檔

**Files:**
- Create: `core/tail.mjs`、`test/helpers.mjs`
- Test: `test/tail.test.mjs`

**Interfaces:**
- Produces:
  - `class Tail { constructor(path); poll(): Promise<{ rows: object[], wasReset: boolean, status: 'ok' | 'stale' | 'missing', error?: string }>; badLines: number; size: number; mtimeMs: number }`
  - `helpers.mjs`：`tempConfig()`、`assistant({ id, model, usage, ts, content, effort })`、`user({ text, ts, origin })`、`writeSession(config, project, sid, rows)`、`writeAgent(config, project, sid, agentId, rows, meta)`

- [ ] **Step 1:** 寫失敗的測試：
  - 第二次 `poll()` 只回傳新增的行；沒有新增時回傳空陣列。
  - 最後一行沒有換行字元時先不回傳，補完後回傳一次。
  - 把「測」的 UTF-8 位元組拆成兩次寫入，結果字串正確，`badLines` 為 0。
  - 檔案變小，或 inode 改變時，`wasReset` 為 true，並回傳全部內容。
  - 中間有一行壞掉的 JSON，`badLines` 為 1，其餘照常回傳。
  - 檔案不存在時是 `missing`；曾讀取成功、之後權限被拒時是 `stale`，恢復後從原位置繼續。
  - 單一檔案 20 MB 時，內容完整。
- [ ] **Step 2:** 執行 `node --test test/tail.test.mjs`，確認失敗。
- [ ] **Step 3:** 實作 `Tail`。每次讀 4 MiB，以位元組 `0x0A` 切行，切完再解碼。
- [ ] **Step 4:** 重跑測試，預期通過。
- [ ] **Step 5:** Commit：`feat: 逐步讀取紀錄檔`

### Task 4: 單一代理的累計與計價

**Files:**
- Create: `core/ledger.mjs`、`core/pricing.mjs`、`core/prices.json`
- Test: `test/ledger.test.mjs`、`test/pricing.test.mjs`

**Interfaces:**
- Consumes: Task 3 回傳的 `rows`
- Produces:
  - `type Tokens = { input, cacheRead, cacheWrite5m, cacheWrite1h, output }`，都是 number
  - `type Request = { id, ts, model, effort, tokens: Tokens, webSearches, isFast, isUS, isAdvisor }`
  - `class Ledger { add(rows): void; reset(): void; requests: Map<string, Request>; compactions: { ts, trigger, pre, post }[]; officialUsd: number | null; totals(since?: string): Totals }`
  - `type Totals = { requests, up, down, tokens: Tokens, usd, unpriced: Record<string, number>, webSearches, byModel: Record<string, { requests, tokens, usd }> }`
  - `costOf(request): { input, cacheRead, cacheWrite5m, cacheWrite1h, output, webSearch } | null`

`prices.json` 依 [官方價格](https://platform.claude.com/docs/en/about-claude/pricing)（2026-12-19 查詢），單位是每百萬 token 美元：

| 模型開頭 | 輸入 | 快取讀取 | 輸出 | 快速模式輸入／輸出 |
|---|---|---|---|---|
| `claude-fable-5-2`、`claude-mythos-5-2` | 8 | 0.20 | 40 | 16／80 |
| `claude-fable-5-1`、`claude-mythos-5-1` | 10 | 0.25 | 50 | |
| `claude-fable-5`、`claude-mythos-5` | 10 | 1 | 50 | |
| `claude-opus-5-5` | 4 | 0.20 | 20 | 8／40 |
| `claude-opus-5` | 5 | 0.50 | 25 | 10／50 |
| `claude-opus-4-5` 到 `claude-opus-4-8` | 5 | 0.50 | 25 | |
| `claude-opus-4`、`claude-opus-4-1` | 15 | 1.50 | 75 | |
| `claude-sonnet-5-5` | 2 | 0.10 | 10 | |
| `claude-sonnet-5` | 2 | 0.20 | 10 | |
| `claude-sonnet-4`、`4-5`、`4-6` | 3 | 0.30 | 15 | |
| `claude-haiku-5-5`（提示 ≤ 100,000） | 0.10 | 0.01 | 0.50 | |
| `claude-haiku-5-5`（提示 > 100,000） | 0.50 | 0.05 | 2.50 | |
| `claude-haiku-4-5` | 1 | 0.10 | 5 | |

5 分鐘快取寫入是輸入價的 1.25 倍，1 小時是 2 倍。快速模式的快取讀取依同樣比例放大。`inference_geo` 為 `us` 時，token 費用乘 1.1。網頁搜尋每次 0.01 美元。提示長度 = 輸入 + 快取讀取 + 快取寫入。

- [ ] **Step 1:** 寫失敗的計價測試：
  - Opus 5.5 的輸入、快取讀取、5 分鐘寫入、1 小時寫入、輸出各一百萬，依序是 4、0.20、5、8、20。
  - Sonnet 5.5 的快取讀取一百萬是 0.10。
  - Haiku 5.5 提示剛好 100,000 用低價，100,001 用高價。
  - 以最長的開頭比對：`claude-opus-5-5-20260901` 用 5.5 的價格，不用 `claude-opus-5`。
  - 未知模型回傳 `null`，`totals().unpriced` 為 `{ 'claude-new': 1 }`。
- [ ] **Step 2:** 寫失敗的累計測試：
  - 同一個 `message.id` 寫成三行，只算一個請求，採用最後一行的用量。三行分兩次 `add` 也一樣。
  - `<synthetic>` 不計入。未知的紀錄種類、缺少 `usage` 或欄位的行直接忽略，不會拋出錯誤。
  - 中間有 `compact_boundary` 時，`totals()` 包含全部，`totals(壓縮時間)` 只包含之後的。
  - `usage.iterations` 中的 `advisor_message` 另外計價，不增加請求數。
  - `cost-state`：相同 `startTime` 取最大的 `totalCostUSD`，不同 `startTime` 相加。沒有這種紀錄時，`officialUsd` 為 `null`。
- [ ] **Step 3:** 執行 `node --test test/ledger.test.mjs test/pricing.test.mjs`，確認失敗。
- [ ] **Step 4:** 實作三個檔案，重跑測試，預期通過。
- [ ] **Step 5:** Commit：`feat: 代理用量累計與官方計價`

### Task 5: 尋找 session 與組合報告

**Files:**
- Create: `core/discover.mjs`、`core/session.mjs`、`bin/session-meter.mjs`
- Test: `test/discover.test.mjs`、`test/session.test.mjs`

**Interfaces:**
- Consumes: `Tail`、`Ledger`
- Produces:
  - `findSession(configDir, sid): Promise<string | null>`
  - `class Links { refresh(): Promise<void>; previousByClear(sid): string | null; subprocessesOf(sid): string[] }`
  - `class SessionReader { constructor(configDir, sid, links); refresh(): Promise<Report> }`
  - `type AgentReport = { id, kind: 'main' | 'subagent' | 'subprocess', parentId, name, description, model, effort, status: 'running' | 'done' | 'unknown', isStale, totals: Totals | null, sinceCompact: Totals | null, context: number | null }`
  - `type Report = { sessionId, title, cwd, updatedAt, isEmpty, total: Totals, officialUsd, compactions: { ts, trigger, pre, post }[], agents: AgentReport[], staleAgents: string[], badLines, segments: { sessionId, isMissing }[], chainTotal: Totals, chainAgents: AgentReport[] }`
  - 指令 `node bin/session-meter.mjs <session ID> --json`

- [ ] **Step 1:** 寫失敗的測試：
  - 主代理 2 個請求、兩個子代理各 3 個，總請求數為 8，且等於各代理相加。
  - 主代理壓縮後，`total` 不減少，主代理的 `sinceCompact` 較小。
  - 其中一個子代理改為無法讀取，總數不變，`staleAgents` 只有它。恢復並新增一個請求後，總數加 1，`staleAgents` 為空。
  - 從一開始就讀不到的子代理，`totals` 為 `null`，並列在 `staleAgents`。
  - 主紀錄在執行中搬到另一個專案資料夾，再新增一個請求，總數加 1。
  - A 經 `/clear` 到 B 再到 C，C 的 `chainTotal` 是三段相加，`total` 只有 C。刪除 A 後，`segments` 中的 A 為 `isMissing: true`。
  - `via: "launch"` 不相加；`/clear` 關係形成循環時不會無限執行，每段只算一次。
  - `via: "subprocess"` 的 session 會成為代理，它的請求計入總數，它的 `cost-state` 不計入 `officialUsd`。
  - `workflows/<run>/` 裡的子代理會計入。
  - 500 個子代理、合計超過 10 MB，總請求數正確。
- [ ] **Step 2:** 執行 `node --test test/discover.test.mjs test/session.test.mjs`，確認失敗。
- [ ] **Step 3:** 實作。`Links` 只掃描 `"type":"derived-from"` 的行，依路徑、大小和修改時間快取，新增內容只讀新增部分。代理狀態：`meta.finished` 為 true 是 `done`；否則 10 分鐘內有更新是 `running`，其他是 `unknown`。代理的 `context` 是最後一個請求的 ↑。session 名稱依序採用 `customTitle`、`aiTitle`、第一句話。
- [ ] **Step 4:** 重跑測試，預期通過。
- [ ] **Step 5:** Commit：`feat: 組合 session 報告`

### Task 6: 用真實紀錄獨立核對

**Files:**
- Create: `scripts/audit.py`、`scripts/audit.mjs`

**Interfaces:**
- Consumes: `SessionReader`
- Produces: `node scripts/audit.mjs`，有任何不一致時以代碼 1 結束

- [ ] **Step 1:** 寫 `audit.py`，只用 Python 標準函式庫，從原始紀錄計算每個 session（含子代理）的請求數與五種 token 數，輸出 JSON。不參考 `core/` 的程式。
- [ ] **Step 2:** 寫 `audit.mjs`，用核心計算同一批 session 並比較。先取得檔案大小，兩邊都只讀到那個位置，並排除 10 分鐘內有更新的 session。只輸出統計數字和 session ID 前 8 碼，不輸出對話內容。
- [ ] **Step 3:** 執行 `node scripts/audit.mjs`。預期請求數與 token 數完全一致，且估算費用與官方計數的比值，沒有子代理的 session 中位數在 0.98 到 1.02 之間，有子代理的在 0.95 到 1.02 之間（撰寫計畫時實測為 1.00 與 0.97）。如果不符，用 superpowers:systematic-debugging 找出原因，不能放寬標準。
- [ ] **Step 4:** Commit：`test: 以獨立程式核對真實紀錄`

### Task 7: 本機程式與 API

**Files:**
- Modify: `server/main.mjs`、`server/launch.mjs`
- Test: `test/server.test.mjs`

**Interfaces:**
- Consumes: `SessionReader`、`Links`、`ensureServer`
- Produces（以下 `/api/` 都需要 `Authorization: Bearer <token>`）：
  - `GET /api/health` → `{ app: 'session-meter', version, pid }`
  - `GET /api/session/<session ID>` → `{ rev, report: Report, band: Band | null }`；帶 `?rev=` 且沒有變化時回 304
  - `GET /s/<session ID>` 與靜態檔案不需要權杖，內容不含任何 session 資料

- [ ] **Step 1:** 寫失敗的測試：
  - 沒有權杖或權杖錯誤回 401；`Host` 是 `evil.example` 回 403；帶有外部 `Origin` 回 403。
  - 只監聽 `127.0.0.1`。
  - session ID 不符合 `/^[0-9a-f-]{36}$/` 回 400；`/../package.json` 等路徑回 404。
  - 沒有紀錄的 session 回 200，`report.isEmpty` 為 true；寫入紀錄後再查詢，變成 false。
  - 回應標頭有 `Content-Security-Policy: default-src 'self'`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`。
  - 超過閒置時間後自動結束並刪除 `server.json`（測試將 30 分鐘改為 200 毫秒）。
  - `server.json` 的 PID 屬於另一個仍在執行的程式時，會啟動新的伺服器，而那個程式仍在執行。
  - 記錄的連接埠被別的 HTTP 程式使用時，那個程式收不到權杖。
  - 版本不同時，舊伺服器結束，新的啟動。
- [ ] **Step 2:** 執行 `node --test test/server.test.mjs`，確認失敗。
- [ ] **Step 3:** 實作。身分驗證採用質詢：`GET /hello?n=<隨機值>` 回傳以權杖計算的 HMAC-SHA256，核對後才送出權杖。要結束舊版時，呼叫需要權杖的 `POST /api/stop`，不直接對 PID 送出訊號。每個 session 的 `SessionReader` 共用，同時只執行一次更新，10 分鐘沒人查詢就釋放。
- [ ] **Step 4:** 重跑全部測試，預期通過。
- [ ] **Step 5:** Commit：`feat: 本機程式與 API`

### Task 8: 網頁的總覽、費用與代理

**Files:**
- Create: `web/index.html`、`web/style.css`、`web/app.js`、`web/format.js`、`web/views/{header,overview,cost,agents}.js`
- Test: `test/format.test.mjs`、`test/web.test.mjs`

**Interfaces:**
- Consumes: Task 7 的 API
- Produces: 每個 view 匯出 `render(root: HTMLElement, state: { data, isChain, open: Set<string> }): void`；`format.js` 匯出 `tokens(n)`、`usd(n)`、`duration(ms)`、`time(ts)`，遇到 `null` 一律回傳 `'—'`

- [ ] **Step 1:** 寫失敗的測試：
  - `tokens(null)`、`usd(null)` 是 `—`；`tokens(0)` 是 `0`；`usd(0.004)` 是 `<$0.01`；`duration(5160000)` 是 `1h26m`。
  - 掃描 `web/`，不得出現 `innerHTML`、`insertAdjacentHTML`、`http://` 或 `https://`（SVG 命名空間除外）。
- [ ] **Step 2:** 執行測試確認失敗，再實作。前景每 2 秒以 `rev` 查詢，`visibilitychange` 為背景時停止。更新時保留展開狀態與捲動位置。連線中斷時保留畫面並顯示「連線中斷，顯示的是 <時間> 的資料。請回到 Claude Code 再按一次開啟詳情。」
- [ ] **Step 3:** 依設計文件 6.2 的第 1、2、3、5 項完成畫面。代理列表最下方加上「合計」列。費用並列「估算」與「官方計數」。未計價的模型顯示名稱與請求數。
- [ ] **Step 4:** 執行 `node --test test/`，預期通過。
- [ ] **Step 5:** 用瀏覽器打開有 18 個子代理的真實 session，確認：數字與 `bin/session-meter.mjs --json` 相同；深色與淺色模式、寬度 400 與 1200 都能正常閱讀；主控台沒有錯誤。
- [ ] **Step 6:** Commit：`feat: 網頁總覽、費用與代理`

到這裡已能取代原版的主要用途，先請使用者試用，再繼續。

### Task 9: 回合、事件、背景 shell 與時間軸的計算

**Files:**
- Create: `core/activity.mjs`
- Modify: `core/session.mjs`、`server/main.mjs`
- Test: `test/activity.test.mjs`

**Interfaces:**
- Consumes: 各代理的 `rows`、`Ledger`
- Produces:
  - `class Activity { add(agentId, rows): void; resetAgent(agentId): void; turns(): Turn[]; events(filter): { items: Event[], nextBefore: string | null, total }; files(): FileRead[]; shells(): Shell[]; timeline(bins): Timeline; usage(): UsageTable; away(): { medianMs, longestMs }; handoffs(): Record<string, { dispatch: number, report: number }> }`，`handoffs` 是各子代理的派工與回報大小（估計 token）
  - `type Event = { key, ts, agentId, turn, kind: 'user' | 'reply' | 'tool' | 'mcp' | 'skill' | 'agent' | 'hook' | 'compact', name, detail, up, down, isError }`，`detail` 最多 200 字
  - `GET /api/session/<ID>/activity?chain=0|1` → 回合、時間軸（120 段）、shell、用量統計、無人介入時間、派工與回報大小
  - `GET /api/session/<ID>/events?chain=&agent=&kind=&before=&limit=200`
  - `GET /api/session/<ID>/files?chain=0|1`

- [ ] **Step 1:** 寫失敗的測試：
  - 一般輸入開啟新回合；`task-notification`、`isMeta`、工具結果不會。執行中插入的 `queued_command` 不開啟新回合，但會結束一段「無人介入」時間。
  - 各段無人介入時間為 1、3、10 分鐘時，中位數 3 分鐘，最長 10 分鐘。
  - `mcp__github__list_issues` 的種類是 `mcp`，伺服器是 `github`；`Skill` 是 `skill`；`Agent` 是 `agent`。
  - 同一個工具呼叫重複出現時只算一次，並與它的結果配對。
  - 500 個事件、每頁 200 筆，三頁共 500 筆，沒有重複。換頁途中新增事件，舊事件也不會重複或遺漏。
  - `backgroundTaskId` 開始、對應的 `task-notification` 結束一個 shell；沒有結束通知時是「執行中」。
  - 時間軸各段的請求數相加等於總請求數，壓縮與子代理出現在正確的時間段。
  - 子代理的 `toolUseId` 對應到 `Agent` 呼叫時，`handoffs()` 的派工大小來自呼叫的輸入，回報大小來自它的結果。
  - 同一個檔案讀了兩次，`files()` 的次數為 2，並列出行數範圍。
- [ ] **Step 2:** 執行 `node --test test/activity.test.mjs`，確認失敗。
- [ ] **Step 3:** 實作。工具與 skill 的 token 以字元數除以 4 估算，中日韓字元每字算 1。圖片每張算 3,000。
- [ ] **Step 4:** 重跑全部測試與 `node scripts/audit.mjs`，預期通過。
- [ ] **Step 5:** Commit：`feat: 回合、事件與時間軸計算`

### Task 10: 網頁的時間軸、統計、回合與事件

**Files:**
- Create: `web/views/{timeline,usage,turns,events}.js`
- Modify: `web/app.js`、`web/index.html`、`web/style.css`、`web/views/{overview,agents}.js`

**Interfaces:**
- Consumes: Task 9 的 API 與 Task 8 的 `render` 慣例

- [ ] **Step 1:** 依設計文件 6.2 的第 4、6、7、8 項完成畫面，並把回合數、無人介入時間、工具呼叫數、shell 數、派工與回報大小補進總覽和代理。
- [ ] **Step 2:** 事件可依代理和種類篩選，並可切換成「讀過的檔案」。捲到底時載入下一頁，自動更新不會打斷正在看的舊事件。
- [ ] **Step 3:** 執行 `node --test test/`，包含 Task 8 對 `web/` 的安全檢查，預期通過。
- [ ] **Step 4:** 用瀏覽器檢查 Task 8 Step 5 的相同項目，並用模擬的 500 個子代理 session 確認可以正常捲動與篩選。
- [ ] **Step 5:** Commit：`feat: 網頁時間軸、統計、回合與事件`

### Task 11: 安裝說明與整體驗收

**Files:**
- Create: `README.md`
- Modify: `TODO.md`（記錄驗收時發現、但不在第一版範圍的項目）

- [ ] **Step 1:** 寫 README：用途、需求、安裝、更新、移除、資料位置、價格更新方式，以及和 session-lens 同時啟用會出現兩條上方 UI 的說明。
- [ ] **Step 2:** 執行 `node --test test/ && claude plugin test . && claude plugin validate . && node scripts/audit.mjs`，預期全部通過。
- [ ] **Step 3:** 在桌面版開新的 session，派出至少 3 個子代理，執行一次 `/compact` 和一次 `/clear`。確認「含 /clear 之前」的總數從未減少，且與 `bin/session-meter.mjs --json` 一致。
- [ ] **Step 4:** 逐項核對設計文件第 10 節的 9 個驗收標準，列出結果。第 9 項要在另一台電腦進行，未完成前如實標示。
- [ ] **Step 5:** Commit：`docs: 安裝說明與驗收結果`
- [ ] **Step 6:** 詢問使用者如何安裝到另一台電腦。若選擇 GitHub，先問要公開還是私人，同意後才建立儲存庫。
