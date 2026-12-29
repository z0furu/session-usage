import assert from 'node:assert/strict'
import { appendFile, chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { Links } from '../core/discover.mjs'
import { History, projectOf } from '../core/history.mjs'
import { totalsOf, Ledger } from '../core/ledger.mjs'
import { NO_CHMOD, assistant, derived, lines, sid, tempConfig, user, writeAgent, writeSession } from './helpers.mjs'

const NOW = new Date(2026, 11, 20, 15)
/** 當地時間 12 月 `day` 日 `hour` 點。 */
const at = (day, hour = 12) => new Date(2026, 11, day, hour).toISOString()
const ask = (id, day, more) => assistant({ id, ts: at(day), cwd: '/work/app', ...more })
const historyOf = (config, snapshotOf = async () => null) => new History(config, new Links(config), snapshotOf)
const usdOf = rows => {
  const ledger = new Ledger()
  ledger.add(rows)
  return totalsOf(ledger.requests).usd
}
const isNear = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ≠ ${b}`)
const read = async (history, days = 0) => {
  await history.refresh()
  return history.summary(days, NOW)
}

test('加總所有 session，包含子代理；複製到別的 session 的請求只算一次', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [user({ text: '第一件事', ts: at(19) }), ask('a', 19), ask('b', 19)])
  await writeAgent(config, 'p', sid(1), 'x', [ask('c', 19)])
  await writeSession(config, 'p', sid(2), [ask('a', 19), ask('b', 19), ask('d', 20)])
  const all = await read(historyOf(config))
  assert.deepEqual([all.sessions, all.total.requests, all.failed], [2, 4, 0])
  isNear(all.total.usd, usdOf([ask('a', 19), ask('b', 19), ask('c', 19), ask('d', 20)]))
  assert.deepEqual(all.top.map(s => [s.id, s.title, s.requests]), [[sid(1), '第一件事', 3], [sid(2), null, 1]])
  isNear(all.kinds.others, usdOf([ask('c', 19)]))
})

test('另外開的 Claude 歸給開它的 session；上層紀錄已不存在時自己算一個', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [ask('a', 19)])
  await writeSession(config, 'q', sid(2), [ask('b', 19, { cwd: '/work/other' }), derived(sid(2), { id: sid(1), via: 'subprocess', started: sid(2) })])
  await writeSession(config, 'q', sid(3), [ask('c', 19, { cwd: '/work/other' }), derived(sid(3), { id: sid(9), via: 'subprocess', started: sid(3) })])
  const all = await read(historyOf(config))
  assert.deepEqual(all.top.map(s => [s.id, s.requests]).sort(), [[sid(1), 2], [sid(3), 1]])
  assert.deepEqual(all.projects.map(p => [p.name, p.sessions, p.requests]), [['app', 1, 2], ['other', 1, 1]])
  isNear(all.kinds.others, usdOf([ask('b', 19)]))
})

test('範圍以當地日期計算，7 天含今天；每天都列出，沒有用量的是 0', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [assistant({ id: 'old', ts: at(13, 23) }), assistant({ id: 'in', ts: at(14, 0) }), ask('now', 20)])
  const history = historyOf(config)
  const week = await read(history, 7)
  assert.equal(week.total.requests, 2)
  assert.equal(week.unit, 'day')
  assert.deepEqual(week.periods.map(p => [p.start, p.requests]), [['2026-12-14', 1], ['2026-12-15', 0], ['2026-12-16', 0], ['2026-12-17', 0], ['2026-12-18', 0], ['2026-12-19', 0], ['2026-12-20', 1]])
  const all = history.summary(0, NOW)
  assert.deepEqual([all.total.requests, all.unit, all.firstAt], [3, 'week', at(13, 23)])
  // 一週從星期一開始。
  assert.deepEqual(all.periods.map(p => [p.start, p.requests]), [['2026-12-07', 1], ['2026-12-14', 2]])
  isNear(all.periods.reduce((n, p) => n + p.usd, 0), all.total.usd)
})

test('範圍內沒有用量的 session 不計入', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [ask('a', 1)])
  await writeSession(config, 'p', sid(2), [ask('b', 20)])
  const week = await read(historyOf(config), 7)
  assert.deepEqual([week.sessions, week.projects[0].sessions, week.top.length], [1, 1, 1])
})

test('worktree 併回原專案，子資料夾算同一個專案，暫存資料夾沒有專案', async t => {
  const root = await tempConfig(t)
  const app = join(root, 'app')
  const tree = join(root, 'elsewhere', 'app')
  await mkdir(join(app, '.git', 'worktrees', 'w'), { recursive: true })
  await mkdir(join(app, 'src', 'deep'), { recursive: true })
  await mkdir(tree, { recursive: true })
  await writeFile(join(tree, '.git'), `gitdir: ${app}/.git/worktrees/w\n`)
  for (const cwd of [app, join(app, 'src', 'deep'), tree, join(app, '.claude/worktrees/gone'), join(app, '.worktrees/gone/src')]) assert.equal(await projectOf(cwd), app, cwd)
  assert.equal(await projectOf('/work/gone/.claude/worktrees/x/src'), '/work/gone')
  assert.equal(await projectOf('/work/app'), '/work/app')
  for (const cwd of ['/private/tmp/x', '/tmp/x', '/Users/me/Library/Application Support/Claude/scratch-workspaces/a/b', null]) assert.equal(await projectOf(cwd), null, String(cwd))
})

test('Windows 的路徑：worktree 併回原專案，磁碟機代號不分大小寫，暫存資料夾沒有專案', async () => {
  const app = 'C:\\gone\\app'
  for (const cwd of [app, 'c:\\gone\\app', 'C:/gone/app', `${app}\\.claude\\worktrees\\x\\src`, `${app}\\.worktrees\\x`]) assert.equal(await projectOf(cwd), app, cwd)
  for (const cwd of ['C:\\Users\\me\\AppData\\Local\\Temp', 'c:\\Users\\me\\AppData\\Local\\Temp\\x', 'C:\\Users\\me\\AppData\\Roaming\\Claude\\scratch-workspaces\\a\\b']) assert.equal(await projectOf(cwd), null, cwd)
})

test('子資料夾裡的子代理也算進累計', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [ask('a', 19)])
  await writeAgent(config, 'p', sid(1), 'workflows/run1/x', [ask('b', 19)])
  assert.equal((await read(historyOf(config))).total.requests, 2)
})

test('session 的專案採用最常用的資料夾；同名的專案加上上層資料夾區分', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [ask('a', 19, { cwd: '/one/app' }), ask('b', 19, { cwd: '/one/app' }), ask('c', 19, { cwd: '/else' })])
  await writeSession(config, 'q', sid(2), [ask('d', 19, { cwd: '/two/app' })])
  await writeSession(config, 'r', sid(3), [ask('e', 19, { cwd: '/tmp/x' })])
  const all = await read(historyOf(config))
  assert.deepEqual(all.projects.map(p => p.name).sort(), ['one/app', 'two/app', null].sort())
})

test('資料夾改過名稱或已刪除時，採用同一個 session 裡還存在的專案', async t => {
  const config = await tempConfig(t)
  const now = join(config, 'new-name')
  await mkdir(join(now, '.git'), { recursive: true })
  await writeSession(config, 'p', sid(1), [ask('a', 19, { cwd: '/gone/old-name' }), ask('b', 19, { cwd: '/gone/old-name' }), ask('c', 19, { cwd: now }), ask('d', 19, { cwd: '/tmp/x' }), ask('e', 19, { cwd: '/tmp/x' })])
  assert.deepEqual((await read(historyOf(config))).projects.map(p => p.path), [now])
})

test('開場內容採用快照的大小，沒有快照時採用第一個請求；重建快取另外加總', async t => {
  const config = await tempConfig(t)
  const usage = (read, write) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 0 })
  const rows = [ask('a', 19, { usage: usage(0, 1000) }), ask('b', 20, { usage: usage(0, 1000) })]
  await writeSession(config, 'p', sid(1), rows)
  const whole = await read(historyOf(config))
  isNear(whole.kinds.opening, whole.total.usd)
  isNear(whole.kinds.rebuilt, whole.total.usd / 2)
  const half = await read(historyOf(config, async id => (id === sid(1) ? { parts: [{ tokens: 500, isOpening: true }, { tokens: 500, isOpening: false }] } : null)))
  isNear(half.kinds.opening, half.total.usd / 2)
})

test('依模型與 effort 分組；沒有價格的模型列出請求數，不當成 0 元', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [ask('a', 19, { effort: 'high' }), ask('b', 19, { effort: 'medium' }), ask('c', 19, { effort: 'medium' }), ask('d', 19, { model: 'claude-new' })])
  const all = await read(historyOf(config))
  assert.deepEqual(all.models.map(m => [m.model, m.effort, m.requests, m.sessions]), [['claude-opus-5-5', 'medium', 2, 1], ['claude-opus-5-5', 'high', 1, 1], ['claude-new', null, 1, 1]])
  assert.deepEqual([all.models[2].unpriced, all.total.unpriced, all.top[0].unpriced], [{ 'claude-new': 1 }, { 'claude-new': 1 }, { 'claude-new': 1 }])
})

test('主代理和子代理的模型分開統計；每個 session 列出各代理的說明、模型和費用', async t => {
  const config = await tempConfig(t)
  const big = { usage: { output_tokens: 9000 } }
  await writeSession(config, 'p', sid(1), [ask('a', 19, { effort: 'medium', ...big }), ask('b', 19, { effort: 'medium' })])
  await writeAgent(config, 'p', sid(1), 'x', [ask('c', 19, { model: 'claude-sonnet-5-5', effort: 'medium' }), ask('d', 19, { effort: 'medium', ...big })], { agentType: 'general-purpose', description: 'Review Task 3' })
  await writeAgent(config, 'p', sid(1), 'y', [ask('e', 19, { effort: 'medium' })], { agentType: 'Explore' })
  // 副本比較晚建立。Windows 的時鐘較粗，不等一下的話兩個檔案的建立時間會相同。
  await sleep(50)
  await writeAgent(config, 'p', sid(1), 'copy', [ask('e', 19, { effort: 'medium' })])
  await writeSession(config, 'q', sid(2), [user({ text: '另外的工作', ts: at(19) }), ask('f', 19, { effort: 'medium' }), derived(sid(2), { id: sid(1), via: 'subprocess', started: sid(2) })])
  const all = await read(historyOf(config))
  const opus = 'claude-opus-5-5'
  const byRole = list => list.map(m => [m.isOther, m.model, m.requests]).sort()
  const want = [[false, opus, 2], [true, opus, 3], [true, 'claude-sonnet-5-5', 1]].sort()
  assert.deepEqual(byRole(all.models), want)
  const [top] = all.top
  assert.deepEqual(byRole(top.models), want)
  isNear(top.models.reduce((n, m) => n + m.usd, 0), top.usd)
  assert.deepEqual(top.agents[0].name, 'Review Task 3')
  // 費用高的模型在前。
  assert.deepEqual(top.agents[0].models.map(m => m.model), [opus, 'claude-sonnet-5-5'])
  assert.deepEqual(top.agents.map(x => [x.kind, x.name, x.requests]).sort(), [['subagent', 'Explore', 1], ['subagent', 'Review Task 3', 2], ['subprocess', '另外的工作', 1]])
  isNear(top.agents.reduce((n, x) => n + x.usd, 0), all.kinds.others)
})

test('範圍內沒有請求的代理不列出', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(1), [ask('a', 20)])
  await writeAgent(config, 'p', sid(1), 'old', [ask('b', 1)], { description: '舊的' })
  const history = historyOf(config)
  assert.deepEqual((await read(history, 7)).top[0].agents, [])
  assert.equal(history.summary(0, NOW).top[0].agents.length, 1)
})

test('指出最貴的一成 session 占多少；session 太少時不提供', async t => {
  const config = await tempConfig(t)
  for (let n = 1; n <= 11; n++) await writeSession(config, 'p', sid(n), [ask(`a${n}`, 19, { usage: { output_tokens: n * 1000 } })])
  const history = historyOf(config)
  const all = await read(history)
  assert.equal(all.top.length, 10)
  assert.equal(all.most.count, 2)
  isNear(all.most.usd, all.top[0].usd + all.top[1].usd)
  for (let n = 1; n <= 2; n++) await rm(join(config, 'projects', 'p', `${sid(n)}.jsonl`))
  assert.equal((await read(history)).most, null)
})

test('Token 量另外排名：費用低但 Token 多的 session 也會列出，並記下快取讀取量', async t => {
  const config = await tempConfig(t)
  const usage = (read, output) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: 0, output_tokens: output })
  for (let n = 1; n <= 11; n++) await writeSession(config, 'p', sid(n), [ask(`a${n}`, 19, { usage: usage(0, 1000 + n) })])
  await writeSession(config, 'p', sid(12), [ask('b', 19, { usage: usage(9000, 1) })])
  const all = await read(historyOf(config))
  // 前 10 名：費用是 11 到 2，Token 是 12 和 11 到 3，合起來 11 個。
  assert.deepEqual(all.top.map(s => s.id), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 12].map(sid))
  assert.deepEqual([all.top.at(-1).cacheRead, all.total.cacheRead], [9000, 9000])
  assert.deepEqual([all.most.count, all.most.tokens], [2, 9001 + 1011])
})

test('開場內容、子代理和重建快取也有 Token 量，不受有沒有價格影響', async t => {
  const config = await tempConfig(t)
  const usage = (read, write) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 7 })
  const model = 'claude-new'
  await writeSession(config, 'p', sid(1), [ask('a', 19, { model, usage: usage(0, 1000) }), ask('b', 20, { model, usage: usage(0, 1500) })])
  await writeAgent(config, 'p', sid(1), 'x', [ask('c', 19, { model, usage: usage(0, 200) })])
  const all = await read(historyOf(config))
  assert.deepEqual(all.kindTokens, { opening: 2200, others: 207, rebuilt: 1000 })
})

test('新增的內容會更新，被刪除的紀錄不再計入，讀取失敗時保留上次的數字並回報', NO_CHMOD, async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', sid(1), [ask('a', 19)])
  const other = await writeSession(config, 'p', sid(2), [ask('b', 19)])
  const history = historyOf(config)
  assert.equal((await read(history)).total.requests, 2)
  await appendFile(path, lines([ask('c', 20)]))
  assert.equal((await read(history)).total.requests, 3)
  await rm(other)
  assert.equal((await read(history)).total.requests, 2)
  await appendFile(path, lines([ask('d', 20)]))
  await chmod(path, 0)
  const broken = await read(history)
  assert.deepEqual([broken.total.requests, broken.failed], [2, 1])
  await chmod(path, 0o600)
  const fixed = await read(history)
  assert.deepEqual([fixed.total.requests, fixed.failed], [3, 0])
})

test('完全沒有紀錄時是空的，不會出錯', async t => {
  const all = await read(historyOf(await tempConfig(t)), 30)
  assert.deepEqual([all.sessions, all.total.requests, all.firstAt, all.projects, all.models, all.top, all.most], [0, 0, null, [], [], [], null])
})
