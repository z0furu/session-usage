import assert from 'node:assert/strict'
import { test } from 'node:test'

import { adviceLabel, avoidableOf, avoidableTitle, helperLabel, historyBy, historyNotes, modelLabel, modelSource, noticesOf, rowsOf, summaryOf, turnOf } from '../web/summary.js'

const totals = (over = {}) => ({ requests: 3, up: 1000, down: 50, usd: 1, unpriced: {}, tokens: { cacheRead: 900 }, ...over })
const agent = (id, over = {}) => ({ id, kind: id === 'm' ? 'main' : 'subagent', parentId: id === 'm' ? null : 'm', status: 'running', isStale: false, totals: totals(), sinceCompact: null, ...over })
const report = (over = {}) => {
  const agents = over.agents ?? [agent('m'), agent('a')]
  return { total: totals(), officialUsd: 2, compactions: [{ pre: 900, post: 100 }], agents, segments: [{ isMissing: false }], badLines: 0, isPartial: false, chainTotal: totals({ requests: 9 }), chainAgents: [...agents, agent('old')], chainOfficialUsd: null, chainCompactions: [], ...over }
}
const activity = { turns: [{ n: 0 }, { n: 1 }, { n: 2 }], counts: { m: { tools: 4 }, a: { tools: 1 }, old: { tools: 10 } }, away: { longestMs: 5, medianMs: 3 } }

test('摘要依範圍計算', () => {
  const now = summaryOf(report(), activity, false)
  assert.deepEqual([now.total.requests, now.official, now.agentCount, now.compactions, now.freed, now.turns, now.tools, now.cacheRatio], [3, 2, 2, 1, 800, 2, 5, 0.9])
  const chain = summaryOf(report(), activity, true)
  assert.deepEqual([chain.total.requests, chain.official, chain.agentCount, chain.compactions, chain.tools], [9, null, 3, 0, 15])
})

test('事件標示屬於第幾次對話', () => {
  assert.deepEqual([turnOf(0), turnOf(3)], ['第一次輸入之前', '第 3 次對話'])
})

test('從未讀到紀錄時是空值，不是 0', () => {
  const s = summaryOf(report({ total: null, agents: [agent('m', { totals: null })] }), activity, false)
  assert.deepEqual([s.total, s.compactions, s.turns, s.tools, s.cacheRatio], [null, null, null, null, null])
})

test('活動資料還沒載入時，工具和對話是空值', () => {
  const s = summaryOf(report(), undefined, false)
  assert.deepEqual([s.tools, s.turns, s.away], [null, null, null])
})

test('提示說明哪些數字可能不完整', () => {
  assert.deepEqual(noticesOf(report(), { isChain: false }), [])
  const agents = [agent('m'), agent('a', { isStale: true, description: '查資料' }), agent('b', { totals: null, name: 'Explore' })]
  const all = noticesOf(report({ agents, chainAgents: agents, isPartial: true, badLines: 2, segments: [{ isMissing: true }, { isMissing: false }] }), { isChain: true })
  assert.equal(all.length, 5)
  assert.match(all[0], /1 個代理的紀錄讀取失敗.*查資料/)
  assert.match(all[1], /從未讀到.*Explore/)
})

test('代理清單：執行中的在前面，完成的收合成一列', () => {
  const agents = [agent('m'), agent('a', { status: 'done' }), agent('b'), agent('c', { status: 'done' })]
  const shown = [...rowsOf(agents, () => false)]
  assert.deepEqual(shown.map(r => r.group ? [r.group, r.count, r.depth] : [r.agent.id, r.depth]), [['m', 0], ['b', 1], ['done:m', 2, 1]])
  const open = [...rowsOf(agents, () => true)]
  assert.deepEqual(open.filter(r => r.agent).map(r => r.agent.id), ['m', 'b', 'a', 'c'])
})

test('模型名稱帶上 effort，快速模式和顧問另外標示', () => {
  const it = { model: 'claude-opus-5-5', effort: null, isFast: false, isAdvisor: false }
  assert.deepEqual([it, { ...it, effort: 'high' }, { ...it, effort: 'high', isFast: true }, { ...it, isAdvisor: true }].map(modelLabel), ['Opus 5.5', 'Opus 5.5 high', 'Opus 5.5 high（快速）', 'Opus 5.5（顧問）'])
})

test('說明費用有多少來自子代理和子程序', () => {
  assert.deepEqual([{ usd: 2, othersUsd: 0 }, { usd: 2, othersUsd: 0.5 }, { usd: 2, othersUsd: 2 }, { usd: null, othersUsd: null }].map(modelSource), [null, '子代理和另外開的 Claude 占 $0.50', '都是子代理或另外開的 Claude', null])
})

test('子代理以派工說明當名稱，另外開的 Claude 標示出來', () => {
  const it = { kind: 'subagent', name: 'Review Task 3' }
  assert.deepEqual([it, { ...it, name: null }, { kind: 'subprocess', name: '跑測試' }, { kind: 'subprocess', name: null }].map(helperLabel), ['Review Task 3', '子代理', '另外開的 Claude：跑測試', '另外開的 Claude'])
})

test('累計可以依費用或 Token 量排名，兩種各取前 10 名', () => {
  const row = (id, usd, up) => ({ id, requests: 1, up, down: 5, cacheRead: 0, usd, unpriced: {}, models: [], agents: [] })
  const top = Array.from({ length: 11 }, (_, n) => row(n, 11 - n, n * 100))
  const data = { sessions: 11, total: row('all', 66, 5500), periods: [], projects: [row('a', 2, 10), row('b', 1, 20)], models: [row('m', 2, 10), row('n', 1, 20)], kinds: { opening: 1 }, kindTokens: { opening: 9 }, top, most: { count: 2, usd: 21, tokens: 1910 } }
  const ids = list => list.map(x => x.id)
  const byUsd = historyBy(data, 'usd')
  assert.deepEqual([ids(byUsd.top), ids(byUsd.projects), ids(byUsd.models), byUsd.kinds], [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], ['a', 'b'], ['m', 'n'], { opening: 1 }])
  const byTokens = historyBy(data, 'tokens')
  assert.deepEqual([ids(byTokens.top), ids(byTokens.projects), ids(byTokens.models), byTokens.kinds], [[10, 9, 8, 7, 6, 5, 4, 3, 2, 1], ['b', 'a'], ['n', 'm'], { opening: 9 }])
  assert.match(historyNotes(data, 'usd').most, /^最貴的 2 個（共 11 個）占 32%/)
  assert.match(historyNotes(data, 'tokens').most, /^Token 最多的 2 個（共 11 個）占 35%/)
})

test('重讀多花的費用依金額排序，太小的不列出，無法判斷時是空值', () => {
  const of = (large, rebuilt, total = 20) => avoidableOf({ avoidable: { large: { limit: 200_000, count: 150, usd: large }, rebuilt: { count: 2, usd: rebuilt } } }, { usd: total })
  const both = of(4, 6)
  assert.deepEqual([both.items.map(i => i.id), both.usd], [['rebuilt', 'large'], 10])
  assert.equal(avoidableTitle(both, totals({ usd: 20 })), '花了 $20.00，其中 $10.00 是重讀舊對話多花的')
  // 這一區要讓不懂技術的人也看得懂。
  for (const { title, why } of both.items) assert.doesNotMatch(title + why, /token|context|快取|請求/i)
  // 只列事實：看紀錄無法知道該怎麼做，建議交給官方。
  for (const item of both.items) assert.deepEqual([Object.keys(item).sort(), /下次|\/compact/.test(item.why)], [['id', 'title', 'usd', 'why'], false])
  // 不到總費用的 5%，或不到 $0.1，都不列出，也不計入合計。
  assert.deepEqual([of(4, 0.9).items.map(i => i.id), of(4, 0.9).usd], [['large'], 4])
  assert.deepEqual(of(0.09, 0, 0.1).items, [])
  assert.deepEqual([of(4, 6, 0), avoidableOf(null, { usd: 1 }), avoidableOf({}, { usd: 1 }), avoidableOf({ avoidable: {} }, null)], [null, null, null, null])
})

test('看得懂的官方建議顯示中文，沒看過的保留原文', () => {
  const said = {
    'Start fresh when you switch tasks · run /clear': '換工作時重新開始對話 · 執行 /clear',
    "Turn off MCP servers you don't use · 19k tokens per request": '關掉用不到的 MCP 伺服器 · 每個請求 19k token',
    "Turn off ccd_turn when you don't need it": '不需要時關掉 ccd_turn',
    'Review the "superpowers" plugin': '檢查外掛「superpowers」',
    'Switch from max to high effort · /effort high': '把 effort 從 max 改成 high · /effort high',
    'Run fewer sessions at once · up to 4 at once': '減少同時執行的 session · 最多同時 4 個',
    'Something new · run /clear': 'Something new · 執行 /clear',
  }
  for (const [text, want] of Object.entries(said)) assert.equal(adviceLabel(text), want)
})
