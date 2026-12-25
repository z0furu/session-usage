import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { ensureServer, versionOf } from '../server/launch.mjs'
import { startServer } from '../server/main.mjs'
import { assistant, sid, tempConfig, user, writeSession } from './helpers.mjs'

const S = sid(1)

/** 在測試程式裡啟動伺服器。`get` 可以指定任何標頭，包含 Host。 */
async function serve(t, more) {
  const configDir = await tempConfig(t)
  const server = await startServer({ configDir, version: '9', ...more })
  t.after(() => server.close())
  const get = async (path, headers = {}, method = 'GET') => {
    const req = request({ host: '127.0.0.1', port: server.port, path, method, agent: false, headers: { authorization: `Bearer ${server.token}`, ...headers } })
    req.end()
    const [res] = await once(req, 'response')
    let body = ''
    for await (const chunk of res) body += chunk
    return { status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body) }
  }
  return { configDir, server, get }
}

test('沒有正確權杖就拒絕，回應裡也沒有資料', async t => {
  const { configDir, get, server } = await serve(t)
  await writeSession(configDir, 'secret-project', S, [assistant({ id: 'a' })])
  for (const authorization of ['', 'Bearer wrong', `Basic ${server.token}`, `Bearer ${server.token}x`]) {
    for (const path of ['/api/health', `/api/session/${S}`]) {
      const res = await get(path, { authorization })
      assert.equal(res.status, 401)
      assert.ok(!res.body.includes('requests'))
    }
  }
  assert.equal((await get('/api/stop', { authorization: '' }, 'POST')).status, 401)
  assert.deepEqual((await get('/api/health')).json(), { app: 'session-usage', version: '9', pid: process.pid })
})

test('Host 或 Origin 不是自己就拒絕', async t => {
  const { get, server } = await serve(t)
  for (const path of ['/api/health', `/s/${S}`, '/hello?n=1']) {
    assert.equal((await get(path, { host: 'evil.example' })).status, 403)
    assert.equal((await get(path, { host: `localhost:${server.port}` })).status, 403)
    assert.equal((await get(path, { origin: 'https://evil.example' })).status, 403)
    assert.equal((await get(path, { origin: 'null' })).status, 403)
  }
  assert.equal((await get('/api/health', { origin: `http://127.0.0.1:${server.port}` })).status, 200)
})

test('只監聽 127.0.0.1', async t => {
  const { server } = await serve(t)
  assert.equal(server.address, '127.0.0.1')
})

test('格式不對的 session ID 和其他路徑都拒絕', async t => {
  const { get } = await serve(t)
  for (const bad of ['x', '..%2f..%2fetc', S.toUpperCase().replace('0', 'G'), `${S}x`]) {
    assert.equal((await get(`/api/session/${bad}`)).status, 400)
    assert.equal((await get(`/s/${bad}`)).status, 400)
  }
  for (const path of ['/', '/../package.json', '/views/../../package.json', '/%2e%2e/package.json', '/server.json', '/nope.js', '/api/nope', '//evil.example/x', '/views/..%2fapp.js']) {
    assert.equal((await get(path)).status, 404, path)
  }
  assert.equal((await get('/api/health', {}, 'DELETE')).status, 405)
})

test('還沒有紀錄時回報為空，寫入後自動出現', async t => {
  const { configDir, get } = await serve(t)
  const none = await get(`/api/session/${S}`)
  assert.equal(none.status, 200)
  assert.equal(none.json().report.isEmpty, true)
  await writeSession(configDir, 'p', S, [assistant({ id: 'a' })])
  const { rev, report, band } = (await get(`/api/session/${S}`)).json()
  assert.deepEqual([report.isEmpty, report.total.requests, band], [false, 1, null])
  assert.equal((await get(`/api/session/${S}?rev=${rev}`)).status, 304)
  await writeSession(configDir, 'p', S, [assistant({ id: 'a' }), assistant({ id: 'b' })])
  const next = await get(`/api/session/${S}?rev=${rev}`)
  assert.equal(next.status, 200)
  assert.equal(next.json().report.total.requests, 2)
})

test('附上外掛寫的 Context 快照，壞掉的快照當作沒有', async t => {
  const { configDir, get } = await serve(t)
  const dir = join(configDir, 'session-usage', 'context')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${S}.json`), JSON.stringify({ tokens: 5 }))
  assert.deepEqual((await get(`/api/session/${S}`)).json().band, { tokens: 5 })
  await writeFile(join(dir, `${S}.json`), '{"tok')
  assert.equal((await get(`/api/session/${S}`)).json().band, null)
})

test('每個回應都有安全標頭', async t => {
  const { get } = await serve(t)
  for (const path of [`/s/${S}`, '/api/health', '/nope', '/app.js']) {
    const { headers } = await get(path)
    assert.match(headers['content-security-policy'], /default-src 'self'/)
    assert.equal(headers['cache-control'], 'no-store')
    assert.equal(headers['referrer-policy'], 'no-referrer')
    assert.equal(headers['x-content-type-options'], 'nosniff')
  }
})

test('沒人使用一段時間後自動結束，並刪除 server.json', async t => {
  const { configDir, server, get } = await serve(t, { idleMs: 200 })
  const file = join(configDir, 'session-usage', 'server.json')
  for (let n = 0; n < 4; n++) {
    await sleep(80)
    assert.equal((await get('/api/health')).status, 200)
  }
  await server.closed
  await assert.rejects(stat(file))
  await assert.rejects(get('/api/health'))
})

test('停止後由權杖持有人才能結束，程式確實退出', async t => {
  const { get, server } = await serve(t)
  assert.equal((await get('/api/stop', {}, 'GET')).status, 405)
  assert.equal((await get('/api/stop', {}, 'POST')).status, 200)
  await server.closed
})

test('舊紀錄的 PID 屬於別的程式時，啟動新的，也不會結束那個程式', async t => {
  const configDir = await tempConfig(t)
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  t.after(() => other.kill())
  await once(other, 'spawn')
  await mkdir(join(configDir, 'session-usage'), { recursive: true })
  await writeFile(join(configDir, 'session-usage', 'server.json'), JSON.stringify({ port: 9, token: 'x', pid: other.pid, version: '1' }))
  const now = await ensureServer({ configDir, version: '1' })
  assert.notEqual(now.pid, other.pid)
  assert.equal(other.exitCode, null)
  assert.equal(other.signalCode, null)
})

test('程式檔有變動時，版本也跟著改變', async t => {
  const root = await tempConfig(t)
  for (const dir of ['.claude-plugin', 'core', 'server']) await mkdir(join(root, dir))
  await writeFile(join(root, '.claude-plugin', 'plugin.json'), '{"version":"1.2.3"}')
  await writeFile(join(root, 'core', 'a.mjs'), '1')
  const before = await versionOf(root)
  assert.match(before, /^1\.2\.3\+/)
  assert.equal(await versionOf(root), before)
  await utimes(join(root, 'core', 'a.mjs'), 1, 1)
  assert.notEqual(await versionOf(root), before)
})

test('session 資料附上版本號，不含程式檔的指紋；換版後不會當成沒有變動', async t => {
  const { configDir, get } = await serve(t, { version: '1.2.3+abc' })
  await writeSession(configDir, 'p', S, [assistant({ id: 'a' })])
  const { rev, version } = (await get(`/api/session/${S}`)).json()
  assert.equal(version, '1.2.3')
  const newer = await startServer({ configDir, version: '1.2.4+abc' })
  t.after(() => newer.close())
  const res = await fetch(`http://127.0.0.1:${newer.port}/api/session/${S}?rev=${rev}`, { headers: { authorization: `Bearer ${newer.token}` } })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).version, '1.2.4')
})

test('網頁本身不含任何 session 資料', async t => {
  const { configDir, get } = await serve(t)
  await writeSession(configDir, 'p', S, [assistant({ id: 'a' })])
  const page = await get(`/s/${S}`, { authorization: '' })
  assert.equal(page.status, 200)
  assert.match(page.headers['content-type'], /^text\/html/)
  assert.equal(page.body, await readFile(new URL('../web/index.html', import.meta.url), 'utf8'))
})

test('官方建議需要權杖，讀不到時是 null', async t => {
  const advice = { period: '24h', items: [{ share: 74, text: 'x' }] }
  const { get } = await serve(t, { readAdvice: async () => advice })
  assert.deepEqual((await get('/api/advice')).json(), { advice })
  assert.equal((await get('/api/advice', { authorization: '' })).status, 401)
  const none = await serve(t, { readAdvice: async () => null })
  assert.deepEqual((await none.get('/api/advice')).json(), { advice: null })
})

test('活動、事件和檔案都能查詢，參數不合理時採用預設值', async t => {
  const { configDir, get } = await serve(t)
  const content = [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: '/a' } }]
  await writeSession(configDir, 'p', S, [user({ text: '問題' }), assistant({ id: 'a', content, ts: '2026-12-19T00:00:01.000Z' })])
  const activity = (await get(`/api/session/${S}/activity?chain=1`)).json()
  assert.deepEqual(Object.keys(activity).sort(), ['avoidable', 'away', 'counts', 'handoffs', 'models', 'opening', 'shells', 'timeline', 'turns', 'usage'])
  assert.deepEqual([activity.turns.length, activity.timeline.bins.length, activity.counts[S].tools], [1, 120, 1])
  for (const query of ['', '?limit=-5&before=x&agent=', '?limit=abc', '?limit=99999']) {
    assert.equal((await get(`/api/session/${S}/events${query}`)).json().items.length, 2, query)
  }
  assert.equal((await get(`/api/session/${S}/events?limit=1`)).json().items.length, 1)
  assert.equal((await get(`/api/session/${S}/events?kind=tool`)).json().total, 1)
  assert.equal((await get(`/api/session/${S}/files`)).json().files[0].path, '/a')
  assert.equal((await get(`/api/session/${S}/nope`)).status, 404)
  assert.equal((await get('/api/session/x/events')).status, 400)
  assert.equal((await get(`/api/session/${S}/events`, { authorization: '' })).status, 401)
})

test('開場內容採用每一段自己的 Context 快照；快照壞掉時改用第一個請求的大小', async t => {
  const { configDir, get } = await serve(t)
  const B = sid(2)
  await writeSession(configDir, 'p', S, [assistant({ id: 'a' })])
  await writeSession(configDir, 'p', B, [{ type: 'derived-from', v: 1, sessionId: B, sessions: [{ id: S, via: 'clear' }] }, assistant({ id: 'b' })])
  const dir = join(configDir, 'session-usage', 'context')
  await mkdir(dir, { recursive: true })
  const save = (id, parts) => writeFile(join(dir, `${id}.json`), parts)
  await save(S, JSON.stringify({ parts: [{ id: 'skills', tokens: 50, isOpening: true }] }))
  await save(B, JSON.stringify({ parts: [{ id: 'system_prompt', tokens: 60, isOpening: true }] }))
  const idsOf = async chain => (await get(`/api/session/${B}/activity?chain=${chain}`)).json().opening.parts.map(p => p.id).sort()
  assert.deepEqual(await idsOf(0), ['system_prompt'])
  assert.deepEqual(await idsOf(1), ['skills', 'system_prompt'])
  await save(B, '{"parts":')
  assert.deepEqual(await idsOf(0), ['unsplit'])
})

test('累計包含所有 session，可以選天數；一樣要有權杖', async t => {
  const { configDir, get } = await serve(t)
  const [old, now] = [new Date(Date.now() - 20 * 86_400_000), new Date()].map(d => d.toISOString())
  await writeSession(configDir, 'p', S, [assistant({ id: 'a', ts: old })])
  await writeSession(configDir, 'q', sid(8), [assistant({ id: 'b', ts: now })])
  const requestsOf = async query => {
    const { days, total } = (await get(`/api/history${query}`)).json()
    return [days, total.requests]
  }
  assert.deepEqual(await requestsOf('?days=7'), [7, 1])
  assert.deepEqual(await requestsOf('?days=30'), [30, 2])
  assert.deepEqual(await requestsOf('?days=x'), [0, 2])
  assert.equal((await get('/api/history', { authorization: 'Bearer x' })).status, 401)
})
