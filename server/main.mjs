// 本機程式：只接受這台電腦的連線，提供用量網頁和 API。由 launch.mjs 啟動。
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Links } from '../core/discover.mjs'
import { History } from '../core/history.mjs'
import { SessionReader } from '../core/session.mjs'
import { adviceReader, runUsage } from './advice.mjs'
import { configDirOf, ownDirOf, proofOf, SESSION_ID } from './launch.mjs'

const WEB = fileURLToPath(new URL('../web', import.meta.url))
const IDLE_MS = 30 * 60_000
const READER_IDLE_MS = 10 * 60_000
const TIMELINE_BINS = 120
const PAGE_SIZE = 200
/** 累計可以選的天數，其他都當成全部。 */
const RANGES = [7, 30]
const STATIC = /^\/(?:views\/)?[a-z][a-z-]*\.(?:js|css|svg)$/
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const HEADERS = {
  'content-security-policy': "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

const isSame = (a, b) => {
  const [x, y] = [Buffer.from(a ?? ''), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** 每個 session 共用一個讀取器；一段時間沒人查詢就釋放。 */
class Readers {
  #readers = new Map()

  constructor(configDir) {
    this.configDir = configDir
    this.links = new Links(configDir)
  }

  get(sid) {
    const now = Date.now()
    for (const [id, r] of this.#readers) if (id !== sid && now - r.usedAt > READER_IDLE_MS) this.#readers.delete(id)
    const known = this.#readers.get(sid) ?? { reader: new SessionReader(this.configDir, sid, this.links) }
    known.usedAt = now
    this.#readers.set(sid, known)
    return known.reader
  }
}

export async function startServer({ configDir, version, idleMs = IDLE_MS, readAdvice = adviceReader({ run: () => runUsage(configDir) }) }) {
  const token = randomBytes(32).toString('base64url')
  const own = ownDirOf(configDir)
  const file = join(own, 'server.json')
  const readers = new Readers(configDir)
  /** 顯示在畫面上的版本號，去掉程式檔的指紋。 */
  const release = version.split('+')[0]

  const requireSid = text => {
    if (!SESSION_ID.test(text)) throw new HttpError(400, 'session ID 格式不正確')
    return text
  }

  /** 對話框上方 UI 存下的 Context 用量。還沒有或讀不到時是 `null`。 */
  const snapshotOf = sid => readFile(join(own, 'context', `${sid}.json`), 'utf8').then(JSON.parse).catch(() => null)
  const openingOf = async a => a.opening(new Map(await Promise.all(a.agents.filter(x => x.kind === 'main').map(async x => [x.id, await snapshotOf(x.id)]))))

  const history = new History(configDir, readers.links, snapshotOf)

  const parts = {
    activity: async a => ({ turns: a.turns(), avoidable: a.avoidable(), models: a.models(), timeline: a.timeline(TIMELINE_BINS), shells: a.shells(), usage: a.usage(), away: a.away(), handoffs: a.handoffs(), counts: a.counts(), opening: await openingOf(a) }),
    events: (a, query) => {
      const limit = Number.parseInt(query.get('limit'), 10)
      return a.events({ agent: query.get('agent'), kind: query.get('kind'), before: query.get('before'), limit: limit > 0 ? Math.min(limit, PAGE_SIZE) : PAGE_SIZE })
    },
    files: a => ({ files: a.files() }),
  }

  const routes = {
    'GET health': () => ({ app: 'session-usage', version, pid: process.pid }),
    'POST stop': () => {
      setImmediate(close)
      return { ok: true }
    },
    'GET advice': async () => ({ advice: await readAdvice() }),
    'GET history': async url => {
      const days = Number(url.searchParams.get('days'))
      await history.refresh()
      return history.summary(RANGES.includes(days) ? days : 0)
    },
    'GET session': async (url, rest) => {
      const [id, part] = rest.split('/', 2)
      const sid = requireSid(id)
      const reader = readers.get(sid)
      const report = await reader.refresh()
      if (part !== undefined) {
        if (!Object.hasOwn(parts, part)) throw new HttpError(404, 'not found')
        return parts[part](reader.activity(url.searchParams.get('chain') === '1'), url.searchParams)
      }
      const band = await snapshotOf(sid)
      const rev = createHash('sha256').update(JSON.stringify([release, report, band])).digest('base64url').slice(0, 16)
      return url.searchParams.get('rev') === rev ? null : { rev, version: release, report, band }
    },
  }

  /** 回傳 `{ status, type, body }`；不合格的請求丟出 `HttpError`。 */
  async function answer(req) {
    const self = `127.0.0.1:${server.address().port}`
    if (req.headers.host !== self) throw new HttpError(403, 'host')
    if (req.headers.origin !== undefined && req.headers.origin !== `http://${self}`) throw new HttpError(403, 'origin')
    // 不用 new URL(req.url, …) 直接解析，`//host/path` 才不會被當成別的主機。
    const [path, query = ''] = req.url.split('?', 2)
    const url = { searchParams: new URLSearchParams(query) }
    const ok = (type, body) => ({ status: 200, type, body })

    const [, name, rest] = /^\/api\/([a-z]+)(?:\/(.*))?$/.exec(path) ?? []
    if (path.startsWith('/api/')) {
      if (!isSame(req.headers.authorization, `Bearer ${token}`)) throw new HttpError(401, 'token')
      const route = routes[`${req.method} ${name}`]
      if (!route) throw Object.keys(routes).some(r => r.split(' ')[1] === name) ? new HttpError(405, 'method') : new HttpError(404, 'not found')
      const body = await route(url, rest ?? '')
      return body === null ? { status: 304 } : ok('application/json', JSON.stringify(body))
    }
    if (req.method !== 'GET') throw new HttpError(405, 'method')
    if (path === '/hello') return ok('application/json', JSON.stringify({ proof: proofOf(token, url.searchParams.get('n') ?? '') }))
    if (path.startsWith('/s/')) {
      requireSid(path.slice(3))
      return ok(TYPES['.html'], await readFile(join(WEB, 'index.html')))
    }
    if (!STATIC.test(path)) throw new HttpError(404, 'not found')
    return ok(TYPES[extname(path)], await readFile(join(WEB, path)).catch(() => Promise.reject(new HttpError(404, 'not found'))))
  }

  const server = createServer(async (req, res) => {
    idle.refresh()
    const send = ({ status, type = 'application/json', body }) => {
      res.writeHead(status, { ...HEADERS, ...(body !== undefined && { 'content-type': `${type}; charset=utf-8` }) }).end(body)
    }
    try {
      send(await answer(req))
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error)
      send({ status: error.status ?? 500, body: JSON.stringify({ error: error.message }) })
    }
  })

  const closed = new Promise(resolve => server.once('close', resolve))
  async function close() {
    if (!server.listening) return closed
    clearTimeout(idle)
    const isMine = await readFile(file, 'utf8').then(s => JSON.parse(s).token === token).catch(() => false)
    if (isMine) await rm(file, { force: true })
    server.close()
    server.closeIdleConnections()
    setTimeout(() => server.closeAllConnections(), 200).unref()
    return closed
  }
  const idle = setTimeout(close, idleMs)

  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port, address } = server.address()
  await mkdir(own, { recursive: true, mode: 0o700 })
  const info = { port, token, pid: process.pid, version }
  await writeFile(`${file}.${process.pid}`, JSON.stringify(info), { mode: 0o600 })
  await rename(`${file}.${process.pid}`, file)
  return { ...info, address, close, closed }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await startServer({ configDir: configDirOf(), version: process.argv[2] ?? '0' })
