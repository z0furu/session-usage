import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { stopServer } from '../server/launch.mjs'

/** 用 `chmod` 讓檔案讀不到的測試。Windows 不會因此擋下讀取，所以略過。 */
export const NO_CHMOD = { skip: process.platform === 'win32' && 'Windows 沒有這種檔案權限' }

/** 暫存的 Claude 設定資料夾。測試結束後先停止在裡面啟動的本機程式，再刪除資料夾。 */
export async function tempConfig(t) {
  const dir = await mkdtemp(join(tmpdir(), 'session-usage-'))
  t.after(async () => {
    await stopServer({ configDir: dir })
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

export const lines = rows => rows.map(r => JSON.stringify(r) + '\n').join('')

const USAGE = { input_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 100, output_tokens: 1000 }

/** 一行請求紀錄。`usage` 只需要寫和預設值不同的欄位；傳 `null` 代表沒有這個欄位。 */
export function assistant({ id, model = 'claude-opus-5-5', usage = {}, ts = '2026-12-19T00:00:00.000Z', content = [], effort, ...rest }) {
  const message = { id, model, role: 'assistant', content, ...(usage && { usage: { ...USAGE, ...usage } }) }
  return { type: 'assistant', uuid: `a-${id}`, timestamp: ts, ...(effort && { effort }), message, ...rest }
}

/** 一行使用者紀錄。 */
export function user({ text, ts = '2026-12-19T00:00:00.000Z', origin, ...rest }) {
  return { type: 'user', uuid: `u-${ts}`, timestamp: ts, ...(origin && { turnOrigin: origin }), message: { role: 'user', content: text }, ...rest }
}

async function put(path, text) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
  return path
}

export const writeSession = (config, project, sid, rows) => put(join(config, 'projects', project, `${sid}.jsonl`), lines(rows))

/** `agentId` 可以含子資料夾，例如 `workflows/run1/x`。 */
export async function writeAgent(config, project, sid, agentId, rows, meta) {
  const at = agentId.split('/')
  const base = join(config, 'projects', project, sid, 'subagents', ...at.slice(0, -1), `agent-${at.at(-1)}`)
  if (meta) await put(`${base}.meta.json`, JSON.stringify(meta))
  return put(`${base}.jsonl`, lines(rows))
}

/** 第 n 個測試用 session ID。 */
export const sid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const derived = (sessionId, ...sessions) => ({ type: 'derived-from', v: 1, sessionId, sessions })
