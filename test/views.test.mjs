import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import { emptyTotals } from '../core/ledger.mjs'
import * as agents from '../web/views/agents.js'
import * as cost from '../web/views/cost.js'
import * as header from '../web/views/header.js'
import * as opening from '../web/views/opening.js'
import * as overview from '../web/views/overview.js'
import { installDom } from './dom.mjs'

let root
beforeEach(() => (root = installDom()))

const agent = (id, totals, more) => ({ id, kind: id === 'm' ? 'main' : 'subagent', parentId: id === 'm' ? null : 'm', name: null, description: id, model: null, effort: null, status: 'unknown', isStale: totals === null, totals, sinceCompact: null, context: null, ...more })
function stateOf(list, more) {
  const total = list.some(a => a.totals) ? { ...emptyTotals(), requests: 7 } : null
  const report = { title: 't', cwd: '/', updatedAt: null, isEmpty: false, total, chainTotal: total, officialUsd: null, chainOfficialUsd: null, compactions: [], chainCompactions: [], agents: list, chainAgents: list, staleAgents: list.filter(a => a.isStale).map(a => a.id), isPartial: false, badLines: 0, segments: [{ sessionId: 'm', isMissing: false }] }
  const activity = { turns: [], away: { longestMs: null, medianMs: null, count: 0 }, counts: {}, handoffs: {} }
  return { data: { rev: '1', report: { ...report, ...more }, band: null }, activity, isChain: false, open: new Set(), lostAt: null }
}
const textOf = (view, state) => {
  view.render(root, state)
  return root.textContent
}

test('從未讀到紀錄時，總覽、費用和代理都顯示「—」，不出現 0', () => {
  const state = stateOf([agent('m', null)])
  for (const view of [overview, cost, agents]) {
    const text = textOf(view, state).replace('代理（1）', '').replace('1 個代理', '')
    assert.match(text, /—/)
    assert.doesNotMatch(text, /\d/)
  }
  assert.match(textOf(header, state), /從未讀到/)
  assert.doesNotMatch(root.textContent, /上次的數字/)
})

test('總覽最前面顯示重讀多花的費用，沒有明顯多花的也會說明', () => {
  const state = stateOf([agent('m', emptyTotals())])
  state.data.report.total.usd = 20
  assert.doesNotMatch(textOf(overview, state), /重讀舊對話/)
  state.activity.avoidable = { large: { limit: 200_000, count: 150, usd: 4 }, rebuilt: { count: 2, usd: 6 } }
  assert.match(textOf(overview, state), /^花了 \$20\.00，其中 \$10\.00 是重讀舊對話多花的整段重讀 2 次\$6\.00/)
  state.activity.avoidable = { large: { limit: 200_000, count: 0, usd: 0 }, rebuilt: { count: 0, usd: 0 } }
  assert.match(textOf(overview, state), /^沒有明顯多花在重讀的費用/)
})

test('官方建議標明來源和範圍，讀不到時整區不顯示', () => {
  const state = stateOf([agent('m', emptyTotals())])
  assert.doesNotMatch(textOf(overview, state), /官方建議/)
  state.advice = { period: '24h', items: [{ share: 74, text: 'Start fresh when you switch tasks · run /clear' }] }
  assert.match(textOf(overview, state), /Claude Code 官方建議換工作時重新開始對話 · 執行 \/clear74%.*最近 24 小時.*所有 session/)
  state.advice.period = '7d'
  assert.match(textOf(overview, state), /最近 7 天/)
})

test('網頁標題區顯示版本號，舊資料沒有版本時不顯示', () => {
  const state = stateOf([agent('m', emptyTotals())])
  assert.doesNotMatch(textOf(header, state), /v\d|undefined/)
  state.data.version = '1.2.3'
  assert.match(textOf(header, state), /v1\.2\.3/)
})

test('讀取失敗分成「上次的數字」和「從未讀到」，資料夾讀不到也要說明', () => {
  const state = stateOf([agent('m', emptyTotals()), agent('舊的', emptyTotals(), { isStale: true }), agent('沒讀到', null)], { isPartial: true })
  const text = textOf(header, state)
  assert.match(text, /1 個代理的紀錄讀取失敗，顯示的是上次的數字：舊的/)
  assert.match(text, /1 個代理的紀錄從未讀到，合計不包含：沒讀到/)
  assert.match(text, /有子代理資料夾讀不到，合計可能偏低/)
})

let copies = 0
async function eventsView(respond) {
  const events = await import(`../web/views/events.js?${++copies}`)
  const calls = []
  const state = { ...stateOf([agent('m', emptyTotals())]), get: path => (calls.push(path), respond(path)) }
  const draw = async () => {
    events.render(root, state)
    await new Promise(setImmediate)
  }
  return { state, calls, draw }
}
const event = name => ({ key: name, ts: '2026-12-19T00:00:00.000Z', agentId: 'm', turn: 1, kind: 'tool', name, detail: '', up: null, down: null, isError: false })
const pageOf = (...names) => ({ items: names.map(event), nextBefore: null, total: names.length })

test('從「讀過的檔案」切回「動作」後，篩選器還在', async () => {
  const { draw } = await eventsView(async path => (path.startsWith('/files') ? { files: [] } : pageOf('Bash')))
  await draw()
  for (const [mode, hasFilter] of [['files', false], ['events', true]]) {
    root.byKey(`mode-${mode}`).click()
    await new Promise(setImmediate)
    assert.equal(root.byKey(`mode-${mode}`).attributes['aria-pressed'], 'true')
    assert.equal(root.byKey('filter-agent') !== null, hasFilter)
    assert.equal(document.activeElement, root.byKey(`mode-${mode}`))
  }
})

test('正在操作篩選器時，自動更新不重畫選單', async () => {
  const { draw, state } = await eventsView(async () => pageOf('Bash'))
  await draw()
  const select = root.byKey('filter-kind')
  select.focus()
  state.data = { ...state.data, rev: '2' }
  await draw()
  assert.equal(root.byKey('filter-kind'), select)
})

test('切換範圍時載入失敗，不留下舊範圍的事件，下次更新會重試', async () => {
  let isBroken = false
  const { draw, state, calls } = await eventsView(async path => {
    if (isBroken) throw new Error('500')
    return pageOf(path.includes('chain=1') ? 'OLD' : 'NEW')
  })
  state.isChain = true
  await draw()
  assert.match(root.textContent, /OLD/)
  isBroken = true
  state.isChain = false
  await draw()
  assert.doesNotMatch(root.textContent, /OLD/)
  assert.match(root.textContent, /讀取中/)
  assert.equal(state.isBehind, true)
  isBroken = false
  await draw()
  assert.match(root.textContent, /NEW/)
  const n = calls.length
  await draw()
  assert.equal(calls.length, n)
})

test('開場內容列出各部分與項目的費用，沒用到的標示出來；沒有資料時不顯示', () => {
  const state = stateOf([agent('m', emptyTotals())])
  assert.equal(textOf(opening, state), '')
  state.data.report.total.usd = 2
  state.activity.opening = {
    tokens: 40_000, usd: 1, unpriced: {}, unused: { count: 1, tokens: 10_000, usd: 0.25 },
    parts: [{ id: 'skills', tokens: 40_000, usd: 1, items: [{ key: 'a', name: 'a', tokens: 30_000, names: ['a'], usd: 0.75, isUsed: true }, { key: 'b', name: 'b', tokens: 10_000, names: ['b'], usd: 0.25, isUsed: false }] }],
  }
  const text = textOf(opening, state)
  for (const part of [/占總費用 50%/, /skill 清單/, /1 個 MCP 伺服器或 skill 這次沒用到/, /\$0\.75/]) assert.match(text, part)
  assert.equal(text.match(/沒用到/g).length, 2)
})

test('費用依模型與 effort 列出；活動資料還沒載入時不顯示', () => {
  const state = stateOf([agent('m', emptyTotals())])
  assert.doesNotMatch(textOf(cost, state), /依模型與 effort/)
  state.data.report.total.usd = 4
  state.activity.models = [{ model: 'claude-opus-5-5', effort: 'high', isFast: false, isAdvisor: false, turns: 2, requests: 8, up: 1000, down: 50, usd: 3, perTurn: 1.5, othersUsd: 3 }]
  const text = textOf(cost, state)
  for (const part of [/依模型與 effort（1）/, /Opus 5\.5 high/, /\$1\.50/, /\$3\.00/, /75%/, /都是子代理或另外開的 Claude/]) assert.match(text, part)
})

test('累計按下才讀取，切換天數重新讀取；載入失敗時保留內容並重試', async () => {
  const view = await import(`../web/views/history.js?${++copies}`)
  const sum = usd => ({ requests: 2, up: 10, down: 5, cacheRead: 9, usd, unpriced: {} })
  const opus = { model: 'claude-opus-5-5', effort: 'high', isFast: false, isAdvisor: false }
  const body = { days: 30, unit: 'week', firstAt: '2026-11-27T02:00:00.000Z', sessions: 20, failed: 0, total: sum(8), periods: [{ start: '2026-12-07', ...sum(0) }, { start: '2026-12-14', ...sum(8) }], projects: [{ path: '/p/app', name: 'app', sessions: 20, ...sum(8) }], kinds: { opening: 4, others: 0, rebuilt: 0 }, kindTokens: { opening: 6, others: 0, rebuilt: 0 }, models: [{ ...opus, isOther: false, sessions: 20, ...sum(6) }, { ...opus, effort: 'medium', isOther: true, sessions: 3, ...sum(2) }], top: [{ id: 'abcdefghij', title: null, project: null, lastAt: null, ...sum(2), models: [{ ...opus, isOther: true, ...sum(1) }], agents: [{ kind: 'subagent', name: 'Review Task 3', models: [opus], ...sum(1) }] }], most: { count: 2, usd: 6, tokens: 12 } }
  const calls = []
  let isBroken = false
  const state = { ...stateOf([agent('m', emptyTotals())]), getAll: async path => (calls.push(path), isBroken ? Promise.reject(new Error('500')) : body) }
  const settle = () => new Promise(setImmediate)
  view.render(root, state)
  await settle()
  assert.deepEqual(calls, [])
  root.byKey('history-open').click()
  await settle()
  assert.deepEqual(calls, ['history?days=30'])
  for (const part of [/每週的費用/, /12\/14 起/, /app/, /最貴的 2 個（共 20 個）占 75%/, /abcdefgh/, /沒有指定資料夾/, /模型與 effort：主代理/, /Opus 5\.5 high/, /模型與 effort：子代理和另外開的 Claude/, /Review Task 3/, /50%/]) assert.match(root.textContent, part)
  // 最近的排最上面。
  assert.match(root.textContent, /12\/14 起.*12\/7 起/s)
  view.render(root, state)
  assert.equal(calls.length, 1)
  assert.equal(root.byKey('by-usd').attributes['aria-pressed'], 'true')
  root.byKey('by-tokens').click()
  for (const part of [/每週的 Token 量/, /共 15 token/, /快取讀取 90%/, /Token 最多的 session/, /Token 最多的 2 個（共 20 個）占 80%/, /相加不等於總 Token 量/]) assert.match(root.textContent, part)
  assert.doesNotMatch(root.textContent, /\$|最貴|的費用|總費用/)
  // 資料已經有了，切換時不用重新讀取。
  assert.equal(calls.length, 1)
  isBroken = true
  root.byKey('days-7').click()
  await settle()
  assert.equal(calls.at(-1), 'history?days=7')
  assert.equal(state.isBehind, true)
  isBroken = false
  view.render(root, state)
  await settle()
  assert.match(root.textContent, /app/)
})
