import assert from 'node:assert/strict'
import { appendFile, mkdir, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { Activity, AgentLog, estimate } from '../core/activity.mjs'
import { Links } from '../core/discover.mjs'
import { Ledger, totalsOf } from '../core/ledger.mjs'
import { SessionReader } from '../core/session.mjs'
import { assistant, lines, sid, tempConfig, writeAgent, writeSession } from './helpers.mjs'

let serial = 0
const at = minutes => new Date(Date.UTC(2026, 11, 19) + minutes * 60_000).toISOString()
const uuid = () => `u${serial++}`
const say = (minutes, text, more) => ({ type: 'user', uuid: uuid(), timestamp: at(minutes), turnOrigin: 'human', message: { role: 'user', content: text }, ...more })
const ask = (minutes, id, content = [{ type: 'text', text: '好' }], more) => assistant({ id, ts: at(minutes), uuid: uuid(), content, ...more })
const call = (id, name, input = {}) => ({ type: 'tool_use', id, name, input })
const result = (minutes, id, content, more) => ({ type: 'user', uuid: uuid(), timestamp: at(minutes), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(more?.is_error && { is_error: true }) }] }, ...more })
const notice = (task, tool, status, report) => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${tool}</tool-use-id>\n<status>${status}</status>\n<summary>s</summary>\n${report ? `<result>${report}</result>\n` : ''}</task-notification>`
const queued = (minutes, prompt, commandMode = 'prompt') => ({ type: 'attachment', uuid: uuid(), timestamp: at(minutes), attachment: { type: 'queued_command', prompt, commandMode, origin: { kind: commandMode === 'prompt' ? 'human' : 'task-notification' } } })

function agent(id, rows, more) {
  const it = { id, kind: 'main', parentId: null, log: new AgentLog(), requests: new Map(), toolUseId: null, ...more }
  it.log.add(rows)
  const ledger = new Ledger()
  ledger.add(rows)
  it.requests = ledger.requests
  return it
}
const of = rows => new Activity([agent('m', rows)])

test('只有一般輸入和排程會開啟新回合', () => {
  const turns = of([
    ask(0, 'before'),
    say(1, '第一題'), ask(1.1, 'a', [call('t', 'Bash', { command: 'ls' })]), result(1.2, 't', 'x'),
    say(1.3, '補充', { isMeta: true, turnOrigin: undefined }),
    say(1.4, notice('x', 'y', 'completed'), { turnOrigin: 'task_notification' }),
    say(1.5, '外掛', { turnOrigin: 'system' }), say(1.6, '<system-reminder>r</system-reminder>', { turnOrigin: 'host_synthetic' }),
    say(1.7, '摘要', { isCompactSummary: true }), queued(1.8, '插話'), ask(2, 'b'),
    say(3, '<command-name>/review</command-name>\n<command-args>main</command-args>'), ask(4, 'c'),
    say(5, '<scheduled-task name="早報">跑</scheduled-task>', { turnOrigin: 'scheduled' }),
  ]).turns()
  assert.deepEqual(turns.map(t => [t.n, t.text, t.requests, t.tools]), [[0, null, 1, 0], [1, '第一題', 2, 1], [2, '/review main', 1, 0], [3, '排程：早報', 0, 0]])
  assert.equal(turns[1].up, 222)
})

test('貼上的內容不顯示外層標籤，使用者自己打的標籤保留', () => {
  const paste = (text, id = '5cc9') => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`
  const activity = of([
    say(1, `\n\n${paste('第一行\n第二行')}\n`),
    say(2, `看這個\n${paste('甲', 'a1')}\n還有\n${paste('乙', 'b2')}`),
    say(3, '出現了 <pasted_content id="5cc9">'),
    say(4, paste(notice('x', 'y', 'completed'))),
    queued(5, paste('插話')),
  ])
  const texts = activity.turns().map(t => t.text)
  assert.deepEqual(texts.slice(0, 3), ['第一行 第二行', '看這個 甲 還有 乙', '出現了 <pasted_content id="5cc9">'])
  assert.match(texts[3], /^<task-notification>/)
  assert.equal(activity.events({ kind: 'user' }).items[0].detail, '插話')
})

test('每次對話的費用相加等於總費用，並標出重建快取', () => {
  const size = (read, write) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation: { ephemeral_1h_input_tokens: write }, output_tokens: 0 })
  const boundary = { type: 'system', subtype: 'compact_boundary', uuid: 'c', timestamp: at(2000), compactMetadata: { trigger: 'auto' } }
  const spoke = [
    say(0, '開場'), ask(0, 'a', [], { usage: size(0, 100_000) }), ask(1, 'b', [], { usage: size(99_900, 50_100) }),
    say(5, '接著問'), ask(5, 'c', [], { usage: size(150_000, 1000) }),
    say(1445, '隔天'), ask(1445, 'd', [], { usage: size(51_000, 110_000) }), ask(1446, 'e', [], { usage: size(161_000, 10) }),
    boundary, say(2001, '壓縮後'), ask(2001, 'f', [], { usage: size(40_000, 60_000) }),
    say(2100, '未計價'), ask(2100, 'g', [], { model: 'claude-none-9', usage: size(0, 100_000) }),
  ]
  const m = agent('m', spoke)
  const turns = new Activity([m, agent('s', [ask(6, 'h', [], { usage: size(0, 1000) })], { kind: 'subagent', parentId: 'm' })]).turns()
  const total = totalsOf(m.requests).usd + 0.008
  assert.ok(Math.abs(turns.reduce((n, t) => n + t.usd, 0) - total) < 1e-9)
  // 只有隔天那次重寫了之前已經快取的 100,000；新增的 10,000 不算，壓縮後的第一個請求也不算。
  assert.deepEqual(turns.slice(0, 4).map(t => t.rebuilt && [t.rebuilt.tokens, +t.rebuilt.usd.toFixed(6), t.rebuilt.gapMs]), [null, null, [100_000, 0.8, 1440 * 60_000], null])
  assert.deepEqual([turns[4].usd, turns[4].unpriced, turns[4].rebuilt], [0, { 'claude-none-9': 1 }, { tokens: 100_000, usd: null, gapMs: 99 * 60_000 }])
})

test('可以省的費用：重建快取只算比讀取多花的部分，Context 過大只算重讀的舊內容', () => {
  const size = (read, write) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation: { ephemeral_1h_input_tokens: write }, output_tokens: 0 })
  const found = rows => {
    const { rebuilt, large } = of(rows).avoidable()
    return [rebuilt.count, +rebuilt.usd.toFixed(6), large.count, +large.usd.toFixed(6)]
  }
  // 第一次寫入 300,000 是新內容，不算；下一個請求重讀超出 200,000 的 100,000。
  const first = [ask(0, 'a', [], { usage: size(0, 300_000) }), ask(1, 'b', [], { usage: size(300_000, 10_000) })]
  assert.deepEqual(found(first), [0, 0, 1, 0.02])
  // 隔天重建 310,000：每百萬 token 寫入 $8、讀取 $0.2，差額算重建，超出部分的讀取費用算 Context 過大。
  assert.deepEqual(found([...first, ask(1441, 'c', [], { usage: size(0, 310_000) })]), [1, 2.418, 2, 0.042])
  // 剛好 200,000 不算過大。
  assert.deepEqual(found([ask(0, 'a', [], { usage: size(0, 200_000) }), ask(1, 'b', [], { usage: size(200_000, 0) })]), [0, 0, 0, 0])
  const none = { model: 'claude-none-9' }
  assert.deepEqual(found([ask(0, 'a', [], { ...none, usage: size(0, 300_000) }), ask(99, 'b', [], { ...none, usage: size(0, 300_000) })]), [0, 0, 0, 0])
})

test('無人介入時間的中位數與最長，插話會結束一段', () => {
  const away = of([
    say(0, 'a'), ask(1, '1'),
    say(100, 'b'), ask(103, '2'),
    say(200, 'c'), ask(204, '3'), queued(205, '插話'), ask(215, '4'),
    say(300, 'd'),
  ]).away()
  assert.deepEqual(away, { medianMs: 3.5 * 60_000, longestMs: 10 * 60_000, count: 4 })
  assert.deepEqual(of([say(0, 'a'), ask(1, '1'), say(10, 'b'), ask(13, '2'), say(20, 'c'), ask(30, '3')]).away(), { medianMs: 180_000, longestMs: 600_000, count: 3 })
  assert.deepEqual(of([]).away(), { medianMs: null, longestMs: null, count: 0 })
})

test('回答提問也算有人介入', () => {
  const away = of([say(0, 'a'), ask(2, '1', [call('q', 'AskUserQuestion')]), result(60, 'q', '選 A'), ask(61, '2')]).away()
  assert.equal(away.longestMs, 120_000)
})

test('工具、MCP、skill、子代理分開統計', () => {
  const activity = of([
    ask(0, 'a', [call('1', 'mcp__github__list_issues', { q: 'x' }), call('2', 'Skill', { skill: 'pdf' }), call('3', 'Agent', { subagent_type: 'Explore', description: '找檔案', prompt: 'p' }), call('4', 'Bash', { command: 'ls -la' })]),
    result(0, '1', 'x'.repeat(400)), result(0, '4', 'no', { is_error: true }),
    { ...say(0, [{ type: 'text', text: 'y'.repeat(800) }], { isMeta: true, turnOrigin: undefined }), sourceToolUseID: '2' },
  ])
  const kinds = activity.events({}).items.map(e => [e.kind, e.name, e.detail, e.isError]).reverse()
  assert.deepEqual(kinds, [['mcp', 'github · list_issues', 'x', false], ['skill', 'pdf', '', false], ['agent', 'Explore', '找檔案', false], ['tool', 'Bash', 'ls -la', true]])
  const usage = activity.usage()
  assert.deepEqual(usage.mcp.map(u => [u.name, u.count, u.result]), [['github', 1, 100]])
  assert.deepEqual(usage.skills.map(u => [u.name, u.count, u.result]), [['pdf', 1, 200]])
  assert.deepEqual(usage.tools.map(u => [u.name, u.count, u.errors]).sort(), [['Agent', 1, 0], ['Bash', 1, 1]])
})

test('重複出現的紀錄只算一次', () => {
  const row = ask(0, 'a', [call('1', 'Bash', { command: 'ls' })])
  const copy = { ...row, uuid: uuid() }
  const activity = of([row, row, copy, result(0, '1', 'abcd'), result(0, '1', 'abcd')])
  assert.equal(activity.events({}).total, 1)
  assert.deepEqual(activity.usage().tools.map(u => [u.count, u.result]), [[1, 1]])
})

test('token 估計：中日韓每字 1，其他 4 字元 1，圖片 3,000', () => {
  assert.equal(estimate('中文字abcd'), 4)
  const activity = of([ask(0, 'a', [call('1', 'Read', { file_path: '/a.png' })]), result(0, '1', [{ type: 'image', source: {} }, { type: 'text', text: 'abcd' }])])
  assert.equal(activity.usage().tools[0].result, 3001)
})

test('事件分頁沒有重複或遺漏，換頁途中新增也一樣', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ask(i % 50, `r${i}`, [call(`t${i}`, 'Bash', { command: `${i}` })]))
  const main = agent('m', rows)
  const activity = () => new Activity([main])
  const first = activity().events({ limit: 200 })
  main.log.add([ask(60, 'new', [call('tn', 'Bash', { command: 'new' })])])
  const second = activity().events({ limit: 200, before: first.nextBefore })
  const third = activity().events({ limit: 200, before: second.nextBefore })
  const keys = [...first.items, ...second.items, ...third.items].map(e => e.key)
  assert.deepEqual([first.total, keys.length, new Set(keys).size, third.nextBefore], [500, 500, 500, null])
  assert.equal(activity().events({ before: 'garbage' }).items.length, 200)
})

test('事件可依代理和種類篩選，並標示屬於哪個回合', () => {
  const activity = new Activity([
    agent('m', [say(0, '問'), ask(1, 'a'), say(10, '再問'), ask(11, 'b', [call('1', 'Bash')])]),
    agent('s', [ask(2, 'c'), ask(12, 'd')], { kind: 'subagent', parentId: 'm' }),
  ])
  assert.deepEqual(activity.events({ agent: 's' }).items.map(e => [e.agentId, e.turn]), [['s', 2], ['s', 1]])
  assert.deepEqual(activity.events({ kind: 'tool' }).items.map(e => e.name), ['Bash'])
  assert.equal(activity.events({ kind: 'user' }).total, 2)
  assert.equal(activity.turns()[1].requests, 2)
})

test('內容最多 200 字，請求用量只標在第一個事件上', () => {
  const { items } = of([ask(0, 'a', [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'x'.repeat(999) }, call('1', 'Bash')])]).events({})
  assert.deepEqual(items.map(e => [e.kind, e.up, e.down]), [['tool', null, null], ['reply', 111, 1000]])
  assert.equal(items[1].detail.length, 200)
})

test('背景 shell 從啟動到結束通知，沒有通知時是執行中', () => {
  const start = (n, id) => [ask(n, `r${id}`, [call(`t${id}`, 'Bash', { command: `run ${id}` })]), result(n, `t${id}`, 'ok', { toolUseResult: { backgroundTaskId: id } })]
  const shells = of([
    ...start(0, 'A'), ...start(1, 'B'), ...start(2, 'C'), ...start(3, 'D'),
    queued(5, notice('A', 'tA', 'completed'), 'task-notification'), say(6, notice('B', 'tB', 'failed'), { turnOrigin: 'task_notification' }),
    ask(7, 'k', [call('kill', 'TaskStop', { task_id: 'D' })]), result(8, 'kill', 'ok'),
  ]).shells()
  assert.deepEqual(shells.map(s => [s.command, s.status, s.endTs]), [['run A', 'completed', at(5)], ['run B', 'failed', at(6)], ['run C', 'running', null], ['run D', 'killed', at(8)]])
})

test('時間軸的請求數相加等於總數，壓縮與子代理在正確的時間段', () => {
  const boundary = { type: 'system', subtype: 'compact_boundary', uuid: 'c', timestamp: at(50), compactMetadata: { trigger: 'auto', preTokens: 5, postTokens: 1 } }
  const activity = new Activity([
    agent('m', [ask(0, 'a'), ask(10, 'b', [call('1', 'Bash')]), boundary, ask(100, 'c')]),
    agent('s', [ask(75, 'd'), ask(80, 'e')], { kind: 'subagent', parentId: 'm' }),
  ])
  const t = activity.timeline(10)
  assert.equal(t.bins.length, 10)
  assert.deepEqual(t.bins.map(b => b.requests), [1, 1, 0, 0, 0, 0, 0, 1, 1, 1])
  assert.equal(t.bins.reduce((n, b) => n + b.tools, 0), 1)
  assert.deepEqual([t.start, t.end], [at(0), at(100)])
  assert.deepEqual(t.marks.map(m => [m.kind, m.bin]), [['compact', 5], ['agent', 7]])
  assert.deepEqual(t.bins[0].models, { 'claude-opus-5-5': 1 })
  assert.equal(new Activity([]).timeline(10), null)
  assert.equal(of([ask(0, 'a')]).timeline(10).bins[0].requests, 1)
})

test('派工與回報大小：同步取工具結果，非同步取完成通知', () => {
  const handoffs = new Activity([
    agent('m', [
      ask(0, 'a', [call('t1', 'Agent', { prompt: 'x'.repeat(40) }), call('t2', 'Agent', { prompt: 'x'.repeat(80) }), call('t3', 'Agent', { prompt: 'x'.repeat(4) })]),
      result(1, 't1', 'y'.repeat(400), { toolUseResult: { agentId: 's1', status: 'completed' } }),
      result(1, 't2', 'launched '.repeat(50), { toolUseResult: { agentId: 's2', isAsync: true, status: 'async_launched' } }),
      result(1, 't3', 'launched', { toolUseResult: { agentId: 's3', isAsync: true, status: 'async_launched' } }),
      queued(9, notice('s2', 't2', 'completed', 'z'.repeat(800)), 'task-notification'),
    ]),
    agent('s1', [], { kind: 'subagent', toolUseId: 't1' }), agent('s2', [], { kind: 'subagent', toolUseId: 't2' }), agent('s3', [], { kind: 'subagent', toolUseId: 't3' }),
  ]).handoffs()
  assert.deepEqual(handoffs, { s1: { dispatch: 10, report: 100 }, s2: { dispatch: 20, report: 200 }, s3: { dispatch: 1, report: null } })
})

test('子代理用 SubagentHandback 回報時，採用它交回的內容', () => {
  const handoffs = new Activity([
    agent('m', [ask(0, 'a', [call('t1', 'Agent', { prompt: 'abcd' })]), queued(9, notice('s1', 't1', 'completed', '已交回'), 'task-notification')]),
    agent('s1', [ask(1, 'b', [call('h1', 'SubagentHandback', { message: 'x'.repeat(400) })]), ask(2, 'c', [call('h2', 'SubagentHandback', { message: 'x'.repeat(40) })])], { kind: 'subagent', toolUseId: 't1' }),
  ]).handoffs()
  assert.deepEqual(handoffs, { s1: { dispatch: 1, report: 110 } })
})

test('超過 15 分鐘沒有任何請求就算閒置，不計入執行時間', () => {
  const main = [say(0, 'a'), ask(5, '1'), say(600, notice('x', 'y', 'completed'), { turnOrigin: 'task_notification' }), ask(600.1, '2'), ask(614, '3')]
  const child = agent('p', [ask(6, 'p1'), ask(599.9, 'p2')], { kind: 'subprocess', parentId: 'm' })
  const away = new Activity([agent('m', main), child]).away()
  assert.deepEqual(away, { medianMs: 10.05 * 60_000, longestMs: 14.1 * 60_000, count: 2 })
})

test('同一個檔案讀兩次會合併，列出行數範圍', () => {
  const read = (id, input) => [ask(0, id, [call(id, 'Read', input)]), result(1, id, 'abcd')]
  const files = of([...read('1', { file_path: '/a' }), ...read('2', { file_path: '/a', offset: 10, limit: 5 }), ...read('3', { file_path: '/b', offset: 3 })]).files()
  assert.deepEqual(files.map(f => [f.path, f.count, f.ranges, f.tokens]), [['/a', 2, ['全部', '10–14'], 2], ['/b', 1, ['3 起'], 1]])
})

test('看不懂的紀錄不會造成錯誤', () => {
  const activity = of([{}, { type: 'user' }, { type: 'user', message: { content: 5 } }, { type: 'attachment' }, { type: 'attachment', attachment: { type: 'queued_command' } }, { type: 'assistant', message: { content: [null, { type: 'tool_use' }, { type: 'tool_use', id: 'x', name: 'Read' }] } }, { type: 'system', subtype: 'compact_boundary' }])
  activity.turns(); activity.shells(); activity.files(); activity.usage(); activity.timeline(5); activity.away()
  assert.equal(activity.events({}).total, 1)
})

test('session 搬移後事件不重複，含 /clear 之前時也包含較早的段落', async t => {
  const config = await tempConfig(t)
  const [A, B] = [sid(1), sid(2)]
  await writeSession(config, 'p', A, [say(0, '舊'), ask(1, 'a')])
  const path = await writeSession(config, 'p', B, [{ type: 'derived-from', v: 1, sessionId: B, sessions: [{ id: A, via: 'clear' }] }, say(5, '新'), ask(6, 'b')])
  await writeAgent(config, 'p', B, 'x', [ask(7, 'x')])
  const session = new SessionReader(config, B, new Links(config))
  await session.refresh()
  assert.equal(session.activity(false).events({}).total, 3)
  assert.equal(session.activity(true).events({}).total, 5)
  const moved = join(config, 'projects', 'q', `${B}.jsonl`)
  await mkdir(dirname(moved))
  await rename(path, moved)
  await appendFile(moved, lines([ask(8, 'c')]))
  await session.refresh()
  assert.equal(session.activity(false).events({}).total, 4)
  assert.equal(session.activity(false).turns().length, 1)
})

const sized = (read, write) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation: { ephemeral_1h_input_tokens: write }, output_tokens: 0 })
const part = (id, tokens, items) => ({ id, tokens, color: 'x', isOpening: id !== 'messages', ...(items && { items }) })
const item = (key, tokens, name = key) => ({ key, name, tokens })
const about = (value, want) => assert.ok(Math.abs(value - want) < 1e-9, `${value} 應為 ${want}`)

test('開場內容每個請求都計費一次，再依大小分給各項目', () => {
  const rows = [say(0, '開始'), ask(0, 'a', [], { usage: sized(0, 100_000) }), ask(1, 'b', [call('t', 'mcp__used__go')], { usage: sized(100_000, 10_000) })]
  const items = [item('used', 20_000, 'Used 伺服器'), item('idle', 10_000)]
  const opening = of(rows).opening(new Map([['m', { parts: [part('system_prompt', 10_000), part('mcp_tools', 30_000, items), part('messages', 70_000)] }]]))
  // 第一次寫入 4 萬 token（$8／百萬），第二次從快取讀取（$0.2／百萬）。
  const usd = 0.32 + 0.008
  about(opening.usd, usd)
  assert.equal(opening.tokens, 40_000)
  assert.deepEqual(opening.parts.map(p => [p.id, p.tokens]), [['mcp_tools', 30_000], ['system_prompt', 10_000]])
  about(opening.parts[0].usd, usd * 0.75)
  assert.deepEqual(opening.parts[0].items.map(i => [i.name, i.tokens, i.isUsed]), [['Used 伺服器', 20_000, true], ['idle', 10_000, false]])
  about(opening.parts[0].items[0].usd, usd * 0.5)
  about(opening.unused.usd, usd * 0.25)
  assert.equal(opening.unused.count, 1)
})

test('skill 用過的判斷包含使用者輸入的指令和子代理的呼叫，外掛裡用過一個就算用過', () => {
  const main = agent('m', [say(0, '<command-name>/tidy</command-name>\n<command-args>x</command-args>'), ask(0, 'a')])
  const sub = agent('s', [ask(1, 'b', [call('k', 'Skill', { skill: 'kit:plan' })])], { kind: 'subagent', parentId: 'm' })
  const skills = part('skills', 400, [item('tidy', 100), item('kit', 100), item('tid', 100), item('rest', 100)])
  const { parts, unused } = new Activity([main, sub]).opening(new Map([['m', { parts: [skills] }]]))
  assert.deepEqual(parts.find(p => p.id === 'skills').items.map(i => [i.key, i.isUsed]), [['tidy', true], ['kit', true], ['tid', false], ['rest', false]])
  assert.equal(unused.count, 2)
})

test('無法停用或看不出有沒有用到的項目，不標示沒用到', () => {
  const { parts, unused } = of([say(0, 'x'), ask(0, 'a')]).opening(new Map([['m', { parts: [part('memory_files', 50, [item('/p/CLAUDE.md', 50)]), part('skills', 40, [item('built-in', 40)]), part('mcp_tools', 30, [item('', 30)])] }]]))
  assert.deepEqual(parts.flatMap(p => p.items.map(i => i.isUsed)), [null, null, null])
  assert.equal(unused.count, 0)
})

test('沒有明細時，以第一個請求的大小計算並標示未分類；子代理另外列出', () => {
  const main = agent('m', [say(0, 'x'), ask(0, 'a', [], { usage: sized(0, 50_000) }), ask(1, 'b', [], { usage: sized(50_000, 9000) })])
  const sub = agent('s', [ask(1, 'c', [], { usage: sized(0, 10_000) }), ask(2, 'd', [], { usage: sized(10_000, 500) })], { kind: 'subagent', parentId: 'm' })
  const { parts, tokens, usd } = new Activity([main, sub]).opening(new Map())
  assert.deepEqual(parts.map(p => [p.id, p.tokens, p.count ?? null]), [['unsplit', 50_000, null], ['others', null, 1]])
  about(parts[0].usd, 0.4 + 0.01)
  about(parts[1].usd, 0.08 + 0.002)
  about(usd, 0.41 + 0.082)
  assert.equal(tokens, 50_000)
})

test('含 /clear 之前時，費用相加，大小採用目前這一段', () => {
  const first = agent('m1', [say(0, 'x'), ask(0, 'a', [], { usage: sized(0, 50_000) })])
  const now = agent('m2', [say(9, 'y'), ask(9, 'b', [], { usage: sized(0, 50_000) })])
  const sizes = n => ({ parts: [part('system_prompt', n)] })
  const { parts, tokens } = new Activity([first, now]).opening(new Map([['m1', sizes(10_000)], ['m2', sizes(20_000)]]))
  assert.equal(parts.length, 1)
  assert.equal(parts[0].tokens, 20_000)
  about(parts[0].usd, 0.08 + 0.16)
  assert.equal(tokens, 20_000)
})

test('沒有請求時沒有開場費用；沒有公布價格時費用是 null，大小照常顯示', () => {
  assert.equal(of([say(0, 'x')]).opening(new Map()), null)
  const { usd, parts, unused } = of([say(0, 'x'), ask(0, 'a', [], { model: 'claude-none-9' })]).opening(new Map([['m', { parts: [part('skills', 50, [item('rest', 50)])] }]]))
  assert.equal(usd, null)
  assert.equal(parts[0].usd, null)
  assert.equal(parts[0].tokens, 50)
  assert.deepEqual(unused, { count: 1, tokens: 50, usd: null })
})

test('依模型與 effort 分組，列出對話數、請求數、費用和平均', () => {
  const main = [
    say(1, '一'), ask(1.1, 'a', undefined, { effort: 'medium' }), ask(1.2, 'b', undefined, { effort: 'medium' }),
    say(2, '二'), ask(2.1, 'c', undefined, { effort: 'high' }),
    say(3, '三'), ask(3.1, 'd', undefined, { effort: 'medium' }),
  ]
  const helper = agent('x', [ask(2.2, 'e', undefined, { effort: 'medium' }), ask(2.3, 'f', undefined, { model: 'claude-haiku-5-5' })], { kind: 'subagent', parentId: 'm' })
  const activity = new Activity([agent('m', main), helper])
  const models = activity.models()
  assert.deepEqual(
    models.map(m => [m.model, m.effort, m.turns, m.requests, m.up, m.down]),
    [['claude-opus-5-5', 'medium', 3, 4, 444, 4000], ['claude-opus-5-5', 'high', 1, 1, 111, 1000], ['claude-haiku-5-5', null, 1, 1, 111, 1000]],
  )
  const [medium, high, haiku] = models
  assert.ok(Math.abs(medium.perTurn - medium.usd / 3) < 1e-12)
  assert.ok(Math.abs(medium.othersUsd - medium.usd / 4) < 1e-12)
  assert.equal(high.othersUsd, 0)
  assert.equal(haiku.othersUsd, haiku.usd)
  const total = activity.agents.reduce((n, a) => n + totalsOf(a.requests).usd, 0)
  assert.ok(Math.abs(models.reduce((n, m) => n + m.usd, 0) - total) < 1e-12)
})

test('第一次輸入之前的請求計入費用，但不算一次對話，也不影響平均', () => {
  const [only] = of([ask(0, 'before'), say(1, '一'), ask(1.1, 'a')]).models()
  assert.deepEqual([only.turns, only.requests], [1, 2])
  assert.ok(Math.abs(only.perTurn - only.usd / 2) < 1e-12)
  const [none] = of([ask(0, 'before')]).models()
  assert.deepEqual([none.turns, none.perTurn], [0, null])
})

test('快速模式和顧問模型各自一列，沒有價格的模型費用是空值', () => {
  const advisor = { usage: { iterations: [{ type: 'advisor_message', model: 'claude-opus-5-5', input_tokens: 5, output_tokens: 7 }] } }
  const models = of([say(1, '一'), ask(1.1, 'a'), ask(1.2, 'b', undefined, { usage: { speed: 'fast' } }), ask(1.3, 'c', undefined, advisor), ask(1.4, 'd', undefined, { model: 'claude-new' })]).models()
  assert.equal(models.length, 4)
  const find = key => models.find(m => m[key])
  assert.equal(find('isFast').requests, 1)
  assert.deepEqual([find('isAdvisor').requests, find('isAdvisor').up, find('isAdvisor').down], [1, 5, 7])
  assert.deepEqual([models.at(-1).model, models.at(-1).usd, models.at(-1).perTurn, models.at(-1).requests], ['claude-new', null, null, 1])
})

test('沒有請求時沒有任何模型', () => {
  assert.deepEqual(of([say(1, '一')]).models(), [])
})
