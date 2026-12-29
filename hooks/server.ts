import type { EngineInterface } from 'claude-code'

// 啟動本機程式並向它要資料。

const NODE_MISSING = '找不到 Node.js 22 以上。請在終端機執行 brew install node，再按一次「重試」。'
const NODE_MISSING_WINDOWS = '找不到 Node.js 22 以上。請到 https://nodejs.org 下載安裝，重新開啟 Claude Code，再按一次「詳情」。'
const NODE_PLACES = ['node', '/opt/homebrew/bin/node', '/usr/local/bin/node']

type Reach = { base: string; token: string }
let reach: Reach | undefined

async function stdoutOf($: EngineInterface, argv: string[]): Promise<string | undefined> {
  const out = await $.process.run(argv, { timeoutMs: 15_000 }).catch(() => undefined)
  return out?.stdout.trim()
}

async function isNewEnough($: EngineInterface, node: string): Promise<boolean> {
  const major = /^v(\d+)\./.exec((await stdoutOf($, [node, '--version'])) ?? '')?.[1]
  return Number(major) >= 22
}

async function isWindows($: EngineInterface): Promise<boolean> {
  return (await $.env.get('OS')) === 'Windows_NT'
}

// 剛裝好 Node.js 時，已經開著的 Claude Code 還是舊的 PATH，所以也找官方安裝程式的位置。
async function findNodeOnWindows($: EngineInterface): Promise<string | null> {
  if (await isNewEnough($, 'node')) return 'node'
  const programs = await $.env.get('ProgramFiles')
  const local = await $.env.get('LOCALAPPDATA')
  for (const node of [programs && `${programs}\\nodejs\\node.exe`, local && `${local}\\Programs\\nodejs\\node.exe`]) {
    if (node && (await isNewEnough($, node))) return node
  }
  return null
}

// 從 Dock 開啟的桌面版，PATH 通常沒有 Homebrew，所以依序找常見位置，最後問登入 shell。
async function findNode($: EngineInterface): Promise<string | null> {
  for (const node of NODE_PLACES) if (await isNewEnough($, node)) return node
  const found = (await stdoutOf($, ['/bin/zsh', '-lc', 'command -v node']))?.split('\n').at(-1)
  return found?.startsWith('/') && (await isNewEnough($, found)) ? found : null
}

async function launch($: EngineInterface, flags: string[]): Promise<string> {
  const onWindows = await isWindows($)
  const node = onWindows ? await findNodeOnWindows($) : await findNode($)
  if (!node) throw new Error(onWindows ? NODE_MISSING_WINDOWS : NODE_MISSING)
  const line = await stdoutOf($, [node, `${$.plugin.root}/server/launch.mjs`, ...flags, await $.session.id()])
  let said: { ok?: unknown; url?: unknown; reason?: unknown } = {}
  try {
    said = JSON.parse(line ?? '')
  } catch {
    // 沒有印出可讀的結果：照「沒有回應」說明。
  }
  if (said.ok === true && typeof said.url === 'string') return said.url
  throw new Error(typeof said.reason === 'string' ? said.reason : '本機程式沒有回應')
}

/** 用預設瀏覽器開啟完整網頁。 */
export function openBrowser($: EngineInterface): Promise<string> {
  return launch($, [])
}

async function connect($: EngineInterface): Promise<Reach> {
  const [, base, token] = /^(http:\/\/127\.0\.0\.1:\d+)\/s\/[^#]*#t=(.+)$/.exec(await launch($, ['--no-open'])) ?? []
  if (!base || !token) throw new Error('本機程式沒有提供網址')
  return { base, token }
}

/** 讀取 `/api/<path>`；內容沒有變動時是 `null`。本機程式已結束時會重新啟動一次。 */
export async function ask($: EngineInterface, path: string): Promise<any> {
  const send = (to: Reach) => $.http.fetch(`${to.base}/api/${path}`, { headers: { authorization: `Bearer ${to.token}` }, timeoutMs: 20_000, redirect: 'manual' })
  let res = reach && (await send(reach).catch(() => undefined))
  if (!res || res.status === 401) {
    reach = await connect($)
    res = await send(reach)
  }
  if (res.status === 304) return null
  if (!res.ok) throw new Error(`本機程式回應 ${res.status}`)
  return JSON.parse(res.text)
}
