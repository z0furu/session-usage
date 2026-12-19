// 本機程式：只接受這台電腦的連線，提供用量網頁。由 launch.mjs 啟動。
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { configDirOf, ownDirOf, proofOf, SESSION_ID } from './launch.mjs'

const PAGE = `<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>session-meter</title></head>
<body><h1>session-meter</h1><p>連線成功。這個 session 的 ID：</p><p>SESSION</p></body></html>`

export async function startServer({ configDir, version }) {
  const token = randomBytes(32).toString('base64url')
  const own = ownDirOf(configDir)
  const file = join(own, 'server.json')
  const server = createServer((req, res) => {
    const send = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
    const json = (status, body) => send(status, 'application/json; charset=utf-8', JSON.stringify(body))
    const { port } = server.address()
    if (req.headers.host !== `127.0.0.1:${port}`) return json(403, { error: 'host' })
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    if (url.pathname === '/hello') return json(200, { proof: proofOf(token, url.searchParams.get('n') ?? '') })
    if (url.pathname.startsWith('/api/')) {
      if (req.headers.authorization !== `Bearer ${token}`) return json(401, { error: 'token' })
      if (url.pathname === '/api/stop' && req.method === 'POST') {
        json(200, { ok: true })
        return void close()
      }
      return json(404, { error: 'not found' })
    }
    const sessionId = /^\/s\/([^/]+)$/.exec(url.pathname)?.[1]
    if (!sessionId || !SESSION_ID.test(sessionId)) return json(404, { error: 'not found' })
    send(200, 'text/html; charset=utf-8', PAGE.replace('SESSION', sessionId))
  })
  async function close() {
    server.close()
    server.closeIdleConnections()
    const mine = await readFile(file, 'utf8').then(s => JSON.parse(s).pid === process.pid, () => false)
    if (mine) await rm(file, { force: true })
  }
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  await mkdir(own, { recursive: true, mode: 0o700 })
  const info = { port: server.address().port, token, pid: process.pid, version }
  await writeFile(`${file}.${process.pid}`, JSON.stringify(info), { mode: 0o600 })
  await rename(`${file}.${process.pid}`, file)
  return { ...info, close }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await startServer({ configDir: configDirOf(), version: process.argv[2] ?? '0' })
