import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { ensureServer, openCommand } from '../server/launch.mjs'
import { NO_CHMOD, tempConfig } from './helpers.mjs'

const SID = '11111111-1111-4111-8111-111111111111'
const LAUNCH = fileURLToPath(new URL('../server/launch.mjs', import.meta.url))
const run = promisify(execFile)

test('第二次會重用同一個程式', async t => {
  const configDir = await tempConfig(t)
  const a = await ensureServer({ configDir, version: '1' })
  const b = await ensureServer({ configDir, version: '1' })
  assert.equal(a.pid, b.pid)
  assert.notEqual(a.pid, process.pid)
})

test('同時啟動也只留下一個程式', async t => {
  const configDir = await tempConfig(t)
  const all = await Promise.all(Array.from({ length: 5 }, () => ensureServer({ configDir, version: '1' })))
  assert.equal(new Set(all.map(s => s.pid)).size, 1)
})

test('只有本人能讀取權杖', NO_CHMOD, async t => {
  const configDir = await tempConfig(t)
  const { token } = await ensureServer({ configDir, version: '1' })
  const file = join(configDir, 'session-usage', 'server.json')
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).token, token)
  assert.ok(token.length >= 32)
})

test('指令印出網址後立刻結束，本機程式繼續執行', async t => {
  const configDir = await tempConfig(t)
  const began = Date.now()
  const { stdout } = await run(process.execPath, [LAUNCH, '--no-open', SID], { env: { ...process.env, CLAUDE_CONFIG_DIR: configDir } })
  assert.ok(Date.now() - began < 3000)
  const { ok, url } = JSON.parse(stdout)
  assert.equal(ok, true)
  assert.match(url, new RegExp(`^http://127\\.0\\.0\\.1:\\d+/s/${SID}#t=.+$`))
  const page = await fetch(url)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /^text\/html/)
})

test('session ID 格式不對時說明原因，不啟動程式', async t => {
  const configDir = await tempConfig(t)
  const failed = await run(process.execPath, [LAUNCH, '--no-open', '../x'], { env: { ...process.env, CLAUDE_CONFIG_DIR: configDir } }).catch(e => e)
  assert.equal(failed.code, 1)
  assert.deepEqual(JSON.parse(failed.stdout), { ok: false, reason: 'session ID 格式不正確' })
  await assert.rejects(stat(join(configDir, 'session-usage', 'server.json')))
})

test('外掛更新後換成新版的本機程式', async t => {
  const configDir = await tempConfig(t)
  const old = await ensureServer({ configDir, version: '1' })
  const now = await ensureServer({ configDir, version: '2' })
  assert.notEqual(now.pid, old.pid)
  await assert.rejects(fetch(`http://127.0.0.1:${old.port}/hello?n=1`))
})

test('別的程式占用舊連接埠時，不會收到權杖', async t => {
  const configDir = await tempConfig(t)
  const heard = []
  const other = createServer((req, res) => {
    heard.push(req.url + JSON.stringify(req.headers))
    res.end('{"proof":"00"}')
  })
  await new Promise(done => other.listen(0, '127.0.0.1', done))
  t.after(() => other.close())
  const { port } = other.address()
  await mkdir(join(configDir, 'session-usage'), { recursive: true })
  await writeFile(join(configDir, 'session-usage', 'server.json'), JSON.stringify({ port, token: 'old-secret', pid: 1, version: '1' }))
  const now = await ensureServer({ configDir, version: '1' })
  assert.notEqual(now.port, port)
  assert.ok(heard.length > 0)
  assert.ok(heard.every(h => !h.includes('old-secret')))
})

test('依平台開啟預設瀏覽器，Windows 不經過 cmd', () => {
  const url = `http://127.0.0.1:1/s/${SID}#t=a-b_c`
  assert.deepEqual(openCommand(url, 'darwin', {}), ['/usr/bin/open', [url]])
  assert.deepEqual(openCommand(url, 'win32', { SystemRoot: 'D:\\Windows' }), ['D:\\Windows\\System32\\rundll32.exe', ['url.dll,FileProtocolHandler', url]])
})
