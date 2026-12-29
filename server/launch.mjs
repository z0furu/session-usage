// 啟動或重用本機程式，並打開指定 session 的網頁。
// 用法：node server/launch.mjs [--no-open] <session ID>，標準輸出一行 JSON。
import { execFile, spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, openSync, realpathSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, win32 } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const MAIN = fileURLToPath(new URL('./main.mjs', import.meta.url))
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const START_MS = 8000
const LOCK_STALE_MS = 15_000

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const configDirOf = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const ownDirOf = configDir => join(configDir, 'session-usage')

/** 這個檔案是不是直接用 node 執行的。Windows 的磁碟機代號大小寫可能不同，所以不能直接比較文字。 */
export function isEntry(url) {
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(url))
  } catch {
    return false
  }
}

export const proofOf = (token, nonce) => createHmac('sha256', token).update(nonce).digest('hex')

/** 版本號加上程式檔的指紋：只更新程式、沒改版本號時，也會換成新的本機程式。 */
export async function versionOf(root) {
  const { version } = JSON.parse(await readFile(join(root, '.claude-plugin', 'plugin.json'), 'utf8'))
  const hash = createHash('sha256')
  for (const dir of ['core', 'server']) {
    for (const name of (await readdir(join(root, dir))).sort()) {
      const { size, mtimeMs } = await stat(join(root, dir, name))
      hash.update(`${dir}/${name} ${size} ${mtimeMs}\n`)
    }
  }
  return `${version}+${hash.digest('hex').slice(0, 12)}`
}

async function savedServer(configDir) {
  try {
    const s = JSON.parse(await readFile(join(ownDirOf(configDir), 'server.json'), 'utf8'))
    return Number.isInteger(s.port) && typeof s.token === 'string' ? s : null
  } catch {
    return null
  }
}

// 先請對方證明它知道權杖，再相信它。別的程式占用同一個連接埠時答不出來，也收不到權杖。
async function isOurs({ port, token }) {
  const nonce = randomBytes(16).toString('hex')
  try {
    const res = await fetch(`http://127.0.0.1:${port}/hello?n=${nonce}`, { signal: AbortSignal.timeout(1500), redirect: 'error' })
    const said = Buffer.from((await res.json()).proof ?? '')
    const want = Buffer.from(proofOf(token, nonce))
    return said.length === want.length && timingSafeEqual(said, want)
  } catch {
    return false
  }
}

async function liveServer(configDir) {
  const saved = await savedServer(configDir)
  return saved && (await isOurs(saved)) ? saved : null
}

export async function stopServer({ configDir }) {
  const live = await liveServer(configDir)
  if (!live) return
  await fetch(`http://127.0.0.1:${live.port}/api/stop`, { method: 'POST', headers: { authorization: `Bearer ${live.token}` } }).catch(() => undefined)
  for (let n = 0; n < 60 && (await isOurs(live)); n++) await sleep(50)
}

// Windows 上，別人剛刪除的鎖定檔還沒完全消失時會回報 EPERM，這時也算還鎖著。
const isLocked = error => error.code === 'EEXIST' || (process.platform === 'win32' && error.code === 'EPERM')

async function withLock(configDir, work) {
  const path = join(ownDirOf(configDir), 'server.lock')
  await mkdir(ownDirOf(configDir), { recursive: true, mode: 0o700 })
  const until = Date.now() + START_MS + LOCK_STALE_MS
  for (;;) {
    try {
      await (await open(path, 'wx', 0o600)).close()
      break
    } catch (error) {
      if (!isLocked(error)) throw error
      const age = await stat(path).then(s => Date.now() - s.mtimeMs, () => 0)
      if (age > LOCK_STALE_MS) await rm(path, { force: true })
      else if (Date.now() > until) throw new Error('另一個啟動作業沒有結束')
      else await sleep(50)
    }
  }
  try {
    return await work()
  } finally {
    await rm(path, { force: true })
  }
}

export async function ensureServer({ configDir, version }) {
  const now = await liveServer(configDir)
  if (now?.version === version) return now
  return withLock(configDir, async () => {
    const live = await liveServer(configDir)
    if (live?.version === version) return live
    if (live) await stopServer({ configDir })
    const log = openSync(join(ownDirOf(configDir), 'server.log'), 'w', 0o600)
    const child = spawn(process.execPath, [MAIN, version], {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', log, log],
      env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
    })
    closeSync(log)
    let failed = null
    child.once('error', error => (failed = error.message))
    child.once('exit', code => (failed ??= `本機程式已結束（代碼 ${code}），詳見 ${join(ownDirOf(configDir), 'server.log')}`))
    child.unref()
    for (const until = Date.now() + START_MS; Date.now() < until; await sleep(40)) {
      if (failed) throw new Error(failed)
      const started = await liveServer(configDir)
      if (started?.pid === child.pid) return started
    }
    throw new Error('等不到本機程式回應')
  })
}

/** 用預設瀏覽器開啟網址的指令。Windows 不經過 `cmd`，網址裡的字元才不會被當成指令。 */
export const openCommand = (url, platform = process.platform, env = process.env) =>
  platform === 'win32' ? [win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]] : ['/usr/bin/open', [url]]

async function command(args) {
  const sessionId = args.at(-1) ?? ''
  if (!SESSION_ID.test(sessionId)) throw new Error('session ID 格式不正確')
  const { port, token } = await ensureServer({ configDir: configDirOf(), version: await versionOf(ROOT) })
  const url = `http://127.0.0.1:${port}/s/${sessionId}#t=${token}`
  if (!args.includes('--no-open')) await promisify(execFile)(...openCommand(url))
  return url
}

if (isEntry(import.meta.url)) {
  try {
    console.log(JSON.stringify({ ok: true, url: await command(process.argv.slice(2)) }))
    process.exit(0)
  } catch (error) {
    console.log(JSON.stringify({ ok: false, reason: error.message }))
    process.exit(1)
  }
}
