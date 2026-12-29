import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, chmod, copyFile, link, mkdir, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { Links } from '../core/discover.mjs'
import { SessionReader } from '../core/session.mjs'
import { NO_CHMOD, assistant, derived, lines, sid, tempConfig, user, writeAgent, writeSession } from './helpers.mjs'

const S = sid(1)
const reqs = (prefix, n, more) => Array.from({ length: n }, (_, i) => assistant({ id: `${prefix}${i}`, ...more }))
const reader = (config, id = S) => new SessionReader(config, id, new Links(config))
const agentSum = (agents, key = 'requests') => agents.reduce((n, a) => n + (a.totals?.[key] ?? 0), 0)

test('總數等於主代理和所有子代理相加', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 2))
  await writeAgent(config, 'p', S, 'a', reqs('a', 3), { agentType: 'Explore', description: '找檔案', model: 'sonnet', finished: true })
  await writeAgent(config, 'p', S, 'b', reqs('b', 3))
  const r = await reader(config).refresh()
  assert.equal(r.total.requests, 8)
  for (const key of ['requests', 'up', 'down']) assert.equal(agentSum(r.agents, key), r.total[key])
  const a = r.agents.find(x => x.id === 'a')
  assert.deepEqual([a.kind, a.parentId, a.name, a.description, a.status, a.context], ['subagent', S, 'Explore', '找檔案', 'done', 111])
  assert.equal(r.agents[0].kind, 'main')
  assert.equal(r.isEmpty, false)
})

test('子代理再派出的子代理，掛在派出它的代理底下', async t => {
  const config = await tempConfig(t)
  const call = id => [{ type: 'tool_use', id, name: 'Agent', input: {} }]
  await writeSession(config, 'p', S, [assistant({ id: 'm', content: call('t1') })])
  await writeAgent(config, 'p', S, 'a', [assistant({ id: 'a', content: call('t2') })], { toolUseId: 't1', spawnDepth: 1 })
  await writeAgent(config, 'p', S, 'b', reqs('b', 1), { toolUseId: 't2', spawnDepth: 2 })
  const r = await reader(config).refresh()
  assert.deepEqual(r.agents.map(a => [a.id, a.parentId]), [[S, null], ['a', S], ['b', 'a']])
})

test('壓縮後總數不減少', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 3, { ts: '2026-12-19T00:00:01.000Z' }))
  const session = reader(config)
  const before = await session.refresh()
  assert.equal(before.agents[0].sinceCompact, null)
  await appendFile(path, lines([
    { type: 'system', subtype: 'compact_boundary', uuid: 'c', timestamp: '2026-12-19T00:00:02.000Z', compactMetadata: { trigger: 'manual', preTokens: 9, postTokens: 1 } },
    ...reqs('n', 1, { ts: '2026-12-19T00:00:03.000Z' }),
  ]))
  const after = await session.refresh()
  assert.equal(after.total.requests, 4)
  assert.equal(after.agents[0].sinceCompact.requests, 1)
  assert.equal(after.compactions.length, 1)
})

test('一個子代理讀取失敗時，數字不變並標示未更新，恢復後繼續', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 1))
  const path = await writeAgent(config, 'p', S, 'a', reqs('a', 3))
  await writeAgent(config, 'p', S, 'b', reqs('b', 2))
  const session = reader(config)
  await session.refresh()
  await chmod(path, 0)
  const failed = await session.refresh()
  assert.equal(failed.total.requests, 6)
  assert.deepEqual(failed.staleAgents, ['a'])
  assert.equal(failed.agents.find(a => a.id === 'a').isStale, true)
  await chmod(path, 0o600)
  await appendFile(path, lines(reqs('new', 1)))
  const back = await session.refresh()
  assert.equal(back.total.requests, 7)
  assert.deepEqual(back.staleAgents, [])
})

test('從一開始就讀不到的子代理沒有數字，不當成 0', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 1))
  await chmod(await writeAgent(config, 'p', S, 'a', reqs('a', 3)), 0)
  const r = await reader(config).refresh()
  assert.equal(r.agents.find(a => a.id === 'a').totals, null)
  assert.deepEqual(r.staleAgents, ['a'])
  assert.equal(r.total.requests, 1)
})

test('整個子代理資料夾消失後，數字仍然保留', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 1))
  await writeAgent(config, 'p', S, 'a', reqs('a', 3))
  const session = reader(config)
  await session.refresh()
  await rm(join(dirname(path), S), { recursive: true })
  const r = await session.refresh()
  assert.equal(r.total.requests, 4)
  assert.deepEqual(r.staleAgents, ['a'])
})

test('執行中搬到別的專案資料夾，繼續累計', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 2))
  await writeAgent(config, 'p', S, 'a', reqs('a', 3))
  const session = reader(config)
  assert.equal((await session.refresh()).total.requests, 5)
  const moved = join(config, 'projects', 'q', `${S}.jsonl`)
  await mkdir(dirname(moved))
  await rename(path, moved)
  await rename(join(dirname(path), S), join(dirname(moved), S))
  await appendFile(moved, lines(reqs('n', 1)))
  const r = await session.refresh()
  assert.equal(r.total.requests, 6)
  assert.deepEqual(r.staleAgents, [])
  assert.equal(r.agents.length, 2)
})

test('/clear 之前的每一段都能相加，刪除的段落會說明', async t => {
  const config = await tempConfig(t)
  const [A, B, C] = [sid(11), sid(12), sid(13)]
  const first = await writeSession(config, 'p', A, reqs('a', 1))
  await writeAgent(config, 'p', A, 'x', reqs('x', 5))
  await writeSession(config, 'p', B, [derived(B, { id: A, via: 'clear' }), ...reqs('b', 2)])
  await writeSession(config, 'p', C, [derived(C, { id: B, via: 'clear' }), ...reqs('c', 3)])
  const r = await reader(config, C).refresh()
  assert.equal(r.total.requests, 3)
  assert.equal(r.chainTotal.requests, 11)
  assert.equal(agentSum(r.chainAgents), 11)
  assert.deepEqual(r.segments, [A, B, C].map(sessionId => ({ sessionId, isMissing: false })))
  await rm(first)
  await rm(join(dirname(first), A), { recursive: true })
  const later = await reader(config, C).refresh()
  assert.equal(later.chainTotal.requests, 5)
  assert.deepEqual(later.segments[0], { sessionId: A, isMissing: true })
  assert.deepEqual(later.staleAgents, [])
})

test('/clear 之前的官方計數與壓縮也相加，有一段沒有官方計數就是 null', async t => {
  const config = await tempConfig(t)
  const [A, B] = [sid(11), sid(12)]
  const extra = (n, ts) => [{ type: 'cost-state', startTime: n, totalCostUSD: n }, { type: 'system', subtype: 'compact_boundary', uuid: ts, timestamp: ts, compactMetadata: {} }]
  await writeSession(config, 'p', A, [...reqs('a', 1), ...extra(2, 't1')])
  const path = await writeSession(config, 'p', B, [derived(B, { id: A, via: 'clear' }), ...reqs('b', 1)])
  const session = reader(config, B)
  assert.equal((await session.refresh()).chainOfficialUsd, null)
  await appendFile(path, lines(extra(3, 't2')))
  const r = await session.refresh()
  assert.deepEqual([r.officialUsd, r.chainOfficialUsd], [3, 5])
  assert.deepEqual([r.compactions.length, r.chainCompactions.map(c => c.ts)], [1, ['t1', 't2']])
})

test('launch 不相加，循環的關係每段只算一次', async t => {
  const config = await tempConfig(t)
  const [A, B, C] = [sid(11), sid(12), sid(13)]
  await writeSession(config, 'p', A, [derived(A, { id: B, via: 'clear' }), ...reqs('a', 1)])
  await writeSession(config, 'p', B, [derived(B, { id: A, via: 'clear' }), ...reqs('b', 1)])
  await writeSession(config, 'p', C, [derived(C, { id: A, via: 'launch' }), ...reqs('c', 1)])
  assert.equal((await reader(config, B).refresh()).chainTotal.requests, 2)
  assert.equal((await reader(config, C).refresh()).chainTotal.requests, 1)
})

test('子程序和它的子代理計入總數，官方計數不重複相加', async t => {
  const config = await tempConfig(t)
  const cost = totalCostUSD => ({ type: 'cost-state', startTime: 1, totalCostUSD })
  const [P, Q] = [sid(21), sid(22)]
  await writeSession(config, 'p', S, [...reqs('m', 1), cost(5)])
  await writeSession(config, 'tmp', P, [derived(P, { id: S, via: 'subprocess', started: P }), user({ text: '子工作' }), ...reqs('p', 2), cost(3)])
  await writeAgent(config, 'tmp', P, 'x', reqs('x', 4))
  await writeSession(config, 'tmp', Q, [derived(Q, { id: P, via: 'subprocess', started: Q }), ...reqs('q', 8)])
  const r = await reader(config).refresh()
  assert.equal(r.total.requests, 15)
  assert.equal(r.officialUsd, 5)
  assert.deepEqual(r.agents.map(a => [a.id, a.kind, a.parentId]), [[S, 'main', null], [P, 'subprocess', S], ['x', 'subagent', P], [Q, 'subprocess', P]])
  assert.equal(r.agents[1].description, '子工作')
})

test('工作流程裡的代理計入總數', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 1))
  await writeAgent(config, 'p', S, 'workflows/run1/a', reqs('a', 2))
  await writeAgent(config, 'p', S, 'workflows/run2/a', reqs('b', 2))
  assert.equal((await reader(config).refresh()).total.requests, 5)
})

test('還沒有紀錄的 session 標示為空，有紀錄後正常', async t => {
  const config = await tempConfig(t)
  const session = reader(config)
  const none = await session.refresh()
  assert.deepEqual([none.isEmpty, none.staleAgents, none.agents[0].totals], [true, [], null])
  await writeSession(config, 'p', S, reqs('m', 1))
  const now = await session.refresh()
  assert.deepEqual([now.isEmpty, now.total.requests], [false, 1])
})

test('名稱依序採用自訂名稱、自動名稱、第一句話', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, [
    user({ text: '<command-name>/x</command-name>' }), user({ text: '提示', isMeta: true }),
    user({ text: [{ type: 'text', text: '第一句話' }], cwd: '/work' }), user({ text: '第二句' }),
  ])
  const session = reader(config)
  const r = await session.refresh()
  assert.deepEqual([r.title, r.cwd], ['第一句話', '/work'])
  await appendFile(path, lines([{ type: 'ai-title', aiTitle: '自動' }]))
  assert.equal((await session.refresh()).title, '自動')
  await appendFile(path, lines([{ type: 'custom-title', customTitle: '自訂' }, { type: 'ai-title', aiTitle: '自動2' }]))
  assert.equal((await session.refresh()).title, '自訂')
})

test('第一句話是貼上的內容時，名稱不含外層標籤', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, [user({ text: '\n\n<pasted_content id="5cc9">\n貼上的\n內容\n</pasted_content id="5cc9">\n' })])
  assert.equal((await reader(config).refresh()).title, '貼上的 內容')
})

test('沒有完成標記時，依最近更新時間判斷是否執行中', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 1))
  await writeAgent(config, 'p', S, 'a', reqs('a', 1), {})
  const old = await writeAgent(config, 'p', S, 'b', reqs('b', 1))
  const past = new Date(Date.now() - 11 * 60_000)
  await utimes(old, past, past)
  const r = await reader(config).refresh()
  assert.deepEqual(r.agents.slice(1).map(a => a.status), ['running', 'unknown'])
})

test('500 個子代理、超過 10 MB，總數正確，同時更新也不重複', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 1))
  const pad = 'x'.repeat(7000)
  let bytes = 0
  for (let i = 0; i < 500; i++) {
    const rows = reqs(`a${i}-`, 3, { content: [{ type: 'text', text: pad }] })
    bytes += lines(rows).length
    await writeAgent(config, 'p', S, `a${i}`, rows)
  }
  assert.ok(bytes > 10_000_000)
  const session = reader(config)
  const all = await Promise.all([session.refresh(), session.refresh()])
  for (const r of all) assert.equal(r.total.requests, 1501)
  assert.equal((await session.refresh()).total.requests, 1501)
})

test('從未讀到任何紀錄時沒有總數，不當成 0', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  await chmod(await writeSession(config, 'p', S, reqs('m', 3)), 0)
  const r = await reader(config).refresh()
  assert.deepEqual([r.total, r.chainTotal, r.isEmpty, r.staleAgents], [null, null, false, [S]])
})

test('projects 資料夾讀不到時標示讀取失敗，不當成還沒有紀錄', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 3))
  const session = reader(config)
  await chmod(join(config, 'projects'), 0)
  const failed = await session.refresh()
  await chmod(join(config, 'projects'), 0o700)
  assert.deepEqual([failed.isEmpty, failed.total, failed.staleAgents], [false, null, [S]])
  const back = await session.refresh()
  assert.deepEqual([back.total.requests, back.staleAgents], [3, []])
})

test('只有主紀錄被搬走時，新的讀取器仍然找得到子代理', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 3))
  await writeAgent(config, 'p', S, 'a', reqs('a', 5))
  await mkdir(join(config, 'projects', 'q'))
  await rename(path, join(config, 'projects', 'q', `${S}.jsonl`))
  await writeAgent(config, 'q', S, 'b', reqs('b', 1))
  const session = reader(config)
  for (let i = 0; i < 2; i++) assert.equal((await session.refresh()).total.requests, 9)
})

test('同一個子代理在兩個專案資料夾都有時只算一次', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'q', S, reqs('m', 1))
  const old = await writeAgent(config, 'p', S, 'a', reqs('a', 2))
  const past = new Date(Date.now() - 60_000)
  await utimes(old, past, past)
  await writeAgent(config, 'q', S, 'a', reqs('a', 4))
  const r = await reader(config).refresh()
  assert.deepEqual([r.total.requests, r.agents.length], [5, 2])
})

test('子代理資料夾讀取失敗時要標示不完整，其他資料夾照常計算', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 1))
  await writeAgent(config, 'p', S, 'a', reqs('a', 2))
  await writeAgent(config, 'p', S, 'workflows/run1/b', reqs('b', 4))
  const dir = join(dirname(path), S, 'subagents')
  const session = reader(config)
  await chmod(join(dir, 'workflows'), 0)
  const some = await session.refresh()
  assert.deepEqual([some.total.requests, some.isPartial], [3, true])
  await chmod(join(dir, 'workflows'), 0o700)
  const all = await session.refresh()
  assert.deepEqual([all.total.requests, all.isPartial], [7, false])
  await chmod(dir, 0)
  const none = await reader(config).refresh()
  await chmod(dir, 0o700)
  assert.deepEqual([none.total.requests, none.isPartial], [1, true])
})

test('不相關的專案資料夾讀不到時，不影響這個 session', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 1))
  const other = join(config, 'projects', 'other')
  await mkdir(other)
  await chmod(other, 0)
  const [r, none] = [await reader(config).refresh(), await reader(config, sid(9)).refresh()]
  await chmod(other, 0o700)
  assert.deepEqual([r.isPartial, r.staleAgents, none.isEmpty], [false, [], true])
})

test('同一個請求出現在好幾個檔案時只算一次', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 3))
  await writeAgent(config, 'p', S, 'a', [...reqs('m', 3), ...reqs('a', 1)])
  const session = reader(config)
  const r = await session.refresh()
  assert.equal(r.total.requests, 4)
  assert.deepEqual(r.agents.map(a => a.totals.requests), [3, 1])
  assert.equal(session.activity(false).timeline(10).bins.reduce((n, b) => n + b.requests, 0), 4)
  const B = sid(2)
  await writeSession(config, 'p', B, [derived(B, { id: S, via: 'clear' }), ...reqs('n', 1)])
  await mkdir(join(dirname(path), B, 'subagents'), { recursive: true })
  await link(join(dirname(path), S, 'subagents', 'agent-a.jsonl'), join(dirname(path), B, 'subagents', 'agent-a.jsonl'))
  const later = await reader(config, B).refresh()
  assert.deepEqual([later.total.requests, later.chainTotal.requests, agentSum(later.chainAgents)], [5, 5, 5])
  assert.deepEqual(later.chainAgents.map(a => [a.id, a.totals.requests]), [[S, 3], ['a', 1], [B, 1]])
})

test('子程序紀錄的副本不當成另一個子程序', async t => {
  const config = await tempConfig(t)
  const [P, COPY] = [sid(21), sid(22)]
  await writeSession(config, 'p', S, reqs('m', 1))
  const path = await writeSession(config, 'p', P, [derived(P, { id: S, via: 'subprocess', started: P }), ...reqs('p', 2)])
  await copyFile(path, join(dirname(path), `${COPY}.jsonl`))
  assert.deepEqual((await reader(config).refresh()).agents.map(a => a.id), [S, P])
})

test('紀錄檔被清空或改寫時，累計不減少', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', S, reqs('m', 3))
  const session = reader(config)
  await session.refresh()
  await writeFile(path, '')
  assert.equal((await session.refresh()).total.requests, 3)
  await writeFile(path, lines([...reqs('m', 1), ...reqs('n', 1)]))
  const r = await session.refresh()
  assert.equal(r.total.requests, 4)
  assert.equal(agentSum(r.agents), 4)
})

test('指令輸出 JSON，找不到時說明原因', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', S, reqs('m', 2))
  const bin = fileURLToPath(new URL('../bin/session-usage.mjs', import.meta.url))
  const run = id => promisify(execFile)(process.execPath, [bin, id, '--json'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config } })
  assert.equal(JSON.parse((await run(S)).stdout).total.requests, 2)
  const failed = await run(sid(9)).catch(e => e)
  assert.equal(failed.code, 1)
  assert.match(failed.stderr, /找不到/)
})

test('指令說明哪些紀錄從未讀到', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  const bin = fileURLToPath(new URL('../bin/session-usage.mjs', import.meta.url))
  await chmod(await writeSession(config, 'p', S, reqs('m', 2)), 0)
  const unread = await promisify(execFile)(process.execPath, [bin, S], { env: { ...process.env, CLAUDE_CONFIG_DIR: config } })
  assert.match(unread.stdout, /請求 —　↑ —　↓ —　估算 —/)
  assert.match(unread.stdout, /從未讀到/)
})
