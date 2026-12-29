// 讀取 Claude Code 官方的省用量建議：執行 `/usage` 並取出建議的部分。不會呼叫模型，也不花 token。
import { execFile } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const FRESH_MS = 10 * 60_000
const TIMEOUT_MS = 15_000
/** `--safe-mode` 不載入外掛和 hook，才不會又啟動自己；`--no-session-persistence` 不留下 session 紀錄。 */
const ARGS = ['-p', '/usage', '--safe-mode', '--no-session-persistence', '--output-format', 'json']

/** 從 `/usage` 的文字取出建議：優先用最近 24 小時，沒有時用 7 天。沒有建議或格式不同時是 `null`。 */
export function parseAdvice(text) {
  if (typeof text !== 'string') return null
  const found = { '24h': [], '7d': [] }
  let period = null
  for (const line of text.split('\n')) {
    const start = /^Last (\w+) · /.exec(line)
    if (start) period = start[1]
    const row = /^\s+(\d+)%\s+(\S.*)$/.exec(line)
    if (row) found[period]?.push({ share: Number(row[1]), text: row[2].trim() })
  }
  const known = Object.keys(found).find(p => found[p].length > 0)
  return known ? { period: known, items: found[known] } : null
}

/** 明確指定預設的資料夾時，Claude Code 會去找另一份登入資料，所以只在不是預設時指定。 */
export function envOf(configDir, env = process.env) {
  const { CLAUDE_CONFIG_DIR: _, ...rest } = env
  return resolve(configDir) === join(homedir(), '.claude') ? rest : { ...rest, CLAUDE_CONFIG_DIR: configDir }
}

/** 從 Dock 開啟的桌面版，PATH 通常找不到 `claude`，所以依序找常見位置。 */
export function claudePlaces(env, platform = process.platform) {
  const places = platform === 'win32'
    ? ['claude.exe', join(homedir(), '.local', 'bin', 'claude.exe')]
    : ['claude', join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']
  return [env.CLAUDE_CODE_EXECPATH, ...places].filter(Boolean)
}

export async function runUsage(configDir) {
  const env = envOf(configDir)
  for (const claude of claudePlaces(env)) {
    try {
      const running = promisify(execFile)(claude, ARGS, { cwd: tmpdir(), env, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true })
      running.child.stdin.end()
      return (await running).stdout
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  throw new Error('找不到 claude')
}

/** 回傳讀取函式。結果（包含失敗）保留 10 分鐘，同時要求時只執行一次。 */
export function adviceReader({ run, now = Date.now }) {
  let last
  let readAt
  return () => {
    if (last && now() - readAt < FRESH_MS) return last
    readAt = now()
    last = (async () => parseAdvice(JSON.parse(await run())?.result))().catch(() => null)
    return last
  }
}
