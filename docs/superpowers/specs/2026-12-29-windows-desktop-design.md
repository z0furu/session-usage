# 支援 Windows 桌面版

## 目的

讓使用 Windows 10（1809 以上）和 Windows 11 桌面版 Claude Code 的人也能看到 session 用量，數字和 macOS 一樣正確。

## 範圍（使用者 2026-12-29 選定）

- 只處理桌面版。原本只有 Windows 11，使用者同一天要求加上 Windows 10；程式沒有用到 Windows 11 才有的功能，所以不需要另外處理。先標為「實驗性」。面板要有人在 Windows 桌面版實際看過，才拿掉這個標示。
- macOS 的行為不變。
- 不做：終端機版、WSL、獨立的 Windows 安裝程式。

## 做法

| 做法 | 取捨 |
|---|---|
| **在現有程式補上 Windows 的處理（採用）** | 只有幾處寫死 macOS，改動集中，只需維護一份 |
| 另外做一份 Windows 版 | 大部分程式相同，每次修改都要做兩次 |

## 設計

| 部分 | Windows 的處理 | 檔案 |
|---|---|---|
| 尋找 Node.js | PATH 找不到時，找 `%ProgramFiles%\nodejs` 和 `%LOCALAPPDATA%\Programs\nodejs`；都沒有時提示到 nodejs.org 安裝。不執行 `zsh` | `hooks/server.ts` |
| Context 快照的位置 | 使用 `USERPROFILE`，和 Node.js 的 `homedir()` 一致。Git Bash 設定的 `HOME` 可能指向別處，所以不優先採用 | `hooks/register.tsx` |
| 本機程式 | 執行時不出現命令視窗；鎖定檔正在刪除時會回報 `EPERM`，要當成還鎖著 | `server/launch.mjs` |
| 開啟瀏覽器 | `rundll32 url.dll,FileProtocolHandler <網址>`。不經過 `cmd`，網址裡的字元不會被當成指令 | `server/launch.mjs` |
| 官方建議 | 找 `claude.exe` 和 `~\.local\bin\claude.exe` | `server/advice.mjs` |
| 累計 | 子資料夾裡的子代理也要算到；worktree 併回原專案；`AppData\Local\Temp` 視為暫存資料夾；磁碟機代號大小寫不同仍算同一個專案 | `core/discover.mjs`、`core/history.mjs` |
| 檔案路徑的顯示 | `\` 和 `/` 都能分開檔名和資料夾 | `hooks/band.ts`、`hooks/pane.tsx` |

`server.json` 的權限設定（`0600`）在 Windows 上沒有作用，由使用者資料夾本身的權限保護。README 要寫明。

## 驗證

- GitHub 在 macOS 和 Windows 都執行全部測試。用 `chmod` 模擬「讀不到檔案」的測試在 Windows 上略過，因為 Windows 不會因此擋下讀取。
- 桌面版畫面無法自動驗證，要在 Windows 上實際開過。GitHub 沒有 Windows 10 的測試環境。
