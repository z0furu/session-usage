import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const SID = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const URL_LINE = '{"ok":true,"url":"http://127.0.0.1:5000/s/x#t=secret"}\n'
const PANE = {
  plugin: 'session-usage',
  component: 'Pane',
  requestId: 'session-usage',
  props: { title: '用量', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const totals = (over = {}) => ({
  requests: 12, up: 1_500_000, down: 20_000, usd: 3.5, webSearches: 0, unpriced: {},
  tokens: { input: 100, cacheRead: 1_400_000, cacheWrite5m: 0, cacheWrite1h: 99_900, output: 20_000 },
  usdByKind: { input: 0.01, cacheRead: 1.5, cacheWrite5m: 0, cacheWrite1h: 0.99, output: 1, webSearch: 0 },
  byModel: { 'claude-opus-5-5': { requests: 12, usd: 3.5, tokens: { input: 100, cacheRead: 1_400_000, cacheWrite5m: 0, cacheWrite1h: 99_900, output: 20_000 } } },
  ...over,
})
const agent = (id: string, over = {}) => ({ id, kind: 'subagent', parentId: SID, name: 'Explore', description: `任務 ${id}`, model: 'claude-haiku-5-5', effort: null, status: 'done', isStale: false, totals: totals({ usd: 0.2 }), sinceCompact: null, context: 9000, ...over })
const main = agent(SID, { kind: 'main', parentId: null, name: null, description: '標題', model: 'claude-opus-5-5', status: 'running' })
const report = (over = {}) => {
  const agents = [main, agent('a1'), agent('a2', { status: 'running' })]
  const base = { sessionId: SID, title: '測試標題', cwd: '/p', updatedAt: 1, isEmpty: false, total: totals(), officialUsd: 3.6, compactions: [], agents, staleAgents: [], isPartial: false, badLines: 0, segments: [{ sessionId: SID, isMissing: false }] }
  return { ...base, chainTotal: totals({ usd: 9 }), chainAgents: agents, chainOfficialUsd: 9.1, chainCompactions: [], ...over }
}
const bins = Array.from({ length: 120 }, (_, n) => ({ requests: n % 3, tools: n % 2, models: n % 3 ? { 'claude-opus-5-5': n % 3 } : {} }))
const ACTIVITY = {
  turns: Array.from({ length: 30 }, (_, n) => ({ n: n + 1, ts: '2026-12-19T00:00:00.000Z', text: `輸入 ${n + 1}`, requests: 1, tools: 2, up: 10, down: 5, usd: n === 6 ? 2.2 : 0.1, unpriced: {}, rebuilt: n === 6 ? { tokens: 270_000, usd: 2.16, gapMs: 78_840_000 } : null })),
  timeline: { start: '2026-12-19T00:00:00.000Z', end: '2026-12-19T01:00:00.000Z', binMs: 30_000, bins, marks: [{ kind: 'compact', agentId: SID, bin: 5, name: null }] },
  shells: [], usage: { tools: [{ name: 'Read', count: 7, errors: 1, input: 100, result: 900 }], mcp: [], skills: [] },
  away: { longestMs: 60_000, medianMs: 30_000, count: 2 }, handoffs: { a1: { dispatch: 100, report: 200 } }, counts: { [SID]: { tools: 7, shells: 0 } },
}
const MODELS = [
  { model: 'claude-opus-5-5', effort: 'high', isFast: false, isAdvisor: false, turns: 2, requests: 8, up: 1_200_000, down: 15_000, usd: 2.8, perTurn: 1.4, othersUsd: 0.7 },
  { model: 'claude-opus-5-5', effort: 'medium', isFast: false, isAdvisor: false, turns: 5, requests: 4, up: 300_000, down: 5000, usd: 0.7, perTurn: 0.14, othersUsd: 0 },
  { model: 'claude-new', effort: null, isFast: false, isAdvisor: false, turns: 0, requests: 1, up: 10, down: 5, usd: null, perTurn: null, othersUsd: null },
]
const OPENING = {
  tokens: 67_000, usd: 1.4, unpriced: {}, unused: { count: 2, tokens: 12_000, usd: 0.25 },
  parts: [
    { id: 'mcp_tools', tokens: 26_000, usd: 0.54, items: [{ key: 'db', name: 'db', tokens: 14_000, names: ['a', 'b'], usd: 0.29, isUsed: true }, { key: 'idle', name: 'idle 伺服器', tokens: 12_000, names: ['c'], usd: 0.25, isUsed: false }] },
    { id: 'others', tokens: null, usd: 0.5, count: 3 },
    { id: 'memory_files', tokens: 600, usd: 0.01, items: [{ key: '/p/CLAUDE.md', name: 'p/CLAUDE.md', tokens: 600, names: [], usd: 0.01, isUsed: null }] },
  ],
}
const sum = (usd: number, over = {}) => ({ requests: 10, up: 1000, down: 100, cacheRead: 900, usd, unpriced: {}, ...over })
const OPUS = { model: 'claude-opus-5-5', effort: 'high', isFast: false, isAdvisor: false }
const SONNET = { ...OPUS, model: 'claude-sonnet-5-5', effort: 'medium' }
const HISTORY = {
  days: 30, unit: 'week', firstAt: '2026-11-27T02:00:00.000Z', sessions: 303, failed: 0, total: sum(400, { requests: 6666 }),
  periods: [{ start: '2026-12-07', ...sum(116) }, { start: '2026-12-14', ...sum(0, { requests: 0 }) }],
  projects: [{ path: '/p/app', name: 'app', sessions: 204, ...sum(300) }, { path: null, name: null, sessions: 9, ...sum(100) }],
  kinds: { opening: 160, others: 80, rebuilt: 0 },
  kindTokens: { opening: 550, others: 110, rebuilt: 0 },
  models: [{ ...OPUS, isOther: false, sessions: 46, ...sum(320) }, { ...SONNET, isOther: true, sessions: 21, ...sum(80) }],
  top: [
    { id: SID, title: '最貴的工作', project: 'app', lastAt: '2026-12-19T00:00:00.000Z', ...sum(40), models: [{ ...OPUS, isOther: false, ...sum(30) }, { ...SONNET, isOther: true, ...sum(10) }], agents: Array.from({ length: 14 }, (_, n) => ({ kind: 'subagent', name: `Review ${n}。`, models: [SONNET], ...sum(n === 0 ? 4 : 0.5) })) },
    { id: OTHER, title: '沒有派工', project: 'app', lastAt: '2026-12-19T00:00:00.000Z', ...sum(4), models: [{ ...OPUS, isOther: false, ...sum(4) }], agents: [] },
  ],
  most: { count: 31, usd: 276, tokens: 660 },
}
const event = (n: number) => ({ key: `k${n}`, agentId: SID, turn: 1, ts: '2026-12-19T00:00:00.000Z', kind: 'tool', name: 'Bash', detail: `指令 ${n}`, isError: n === 1, up: 10, down: 5 })
const PARTS: Record<string, any> = { history: HISTORY, activity: ACTIVITY, files: { files: [{ path: '/p/src/a.ts', count: 3, ranges: ['全部'], tokens: 500, agents: [SID] }] }, events: { items: [event(1), event(2)], nextBefore: '["t","m",1]', total: 120 } }

const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const ok = (body: unknown) => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) } })

function world(on: On, over: { parts?: Record<string, any>; report?: () => any; fetch?: (url: string) => any; run?: (argv: readonly string[]) => any; sid?: () => string; isOpen?: () => boolean; env?: Record<string, string> } = {}) {
  const seen = { runs: [] as string[][], urls: [] as string[], tokens: new Set<unknown>(), clock: mock.clock(on, { now: 5 }) }
  mock.env(on, over.env ?? { HOME: '/home/me' })
  on('session.id', () => ({ value: over.sid?.() ?? SID }))
  on('ui.panes', () => ({ value: over.isOpen?.() === false ? [] : [{ id: 'session-usage', title: '用量', isPlaced: true }] }) as any)
  on('process.run', (_, e) => {
    seen.runs.push([...e.argv])
    return over.run?.(e.argv) ?? (e.argv.includes('--version') ? ran('v22.1.0\n') : ran(URL_LINE))
  })
  on('http.fetch', (_, e) => {
    seen.urls.push(e.url)
    seen.tokens.add(e.init?.headers?.authorization)
    const said = over.fetch?.(e.url)
    if (said) return said
    const part = /\/api\/(?:session\/[^/?]+\/)?([a-z]+)(?=\?)/.exec(e.url.replace(/session\/[^/?]+(\?|$)/, ''))?.[1]
    if (part) return ok(over.parts?.[part] ?? PARTS[part])
    return e.url.includes('rev=r1') ? { value: { status: 304, ok: false, headers: {}, text: '' } } : ok({ rev: 'r1', version: '1.2.3', report: over.report?.() ?? report(), band: null })
  })
  return seen
}
const launches = (runs: string[][]) => runs.filter(a => a.some(x => x.endsWith('/server/launch.mjs')))
const open = async ($: any, clock: any, surface = 'desktop', props = {}) => {
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, ...props }, surface })
  await clock.advance(1)
  return ui
}
/** 展開總覽裡預設收起的區塊。 */
const unfold = async (ui: any, ...names: string[]) => {
  for (const name of names) await ui.press({ key: `section:${name}` })
}
const words = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('\n')

for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
  test(`${surface}：總覽顯示累計、費用和每次對話的費用，每個分頁都畫得出來`, async ($, on) => {
    const seen = world(on)
    const ui = await open($, seen.clock, surface)
    await unfold(ui, 'turns', 'costs')
    const said = await words(ui)
    for (const part of ['測試標題', 'v1.2.3 · 更新於', '1.5m', '20.0k', '$3.50', '$3.60', '快取讀取', '每次對話的費用', '最貴的一次 $2.20', '7. 輸入 7', '重建快取 $2.16（距上一個請求 21h54m）']) expect(said).toContain(part)
    expect([...seen.tokens]).toEqual(['Bearer secret'])
    for (const [tab, part] of [['agents', '任務 a2'], ['tools', 'Read'], ['turns', '輸入 30'], ['turns', '對話（30）'], ['events', '指令 2'], ['events', '第 1 次對話']]) {
      await ui.press({ key: `tab-${tab}` })
      await seen.clock.advance(1)
      expect(await words(ui)).toContain(part)
    }
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：總覽最前面顯示重讀多花的費用，只列事實`, async ($, on) => {
    const avoidable = { large: { limit: 200_000, count: 150, usd: 0.5 }, rebuilt: { count: 2, usd: 1.25 } }
    const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, avoidable }) : undefined) })
    const ui = await open($, seen.clock, surface)
    const said = await words(ui)
    for (const part of ['花了 $3.50，其中 $1.75 是重讀舊對話多花的', '整段重讀 2 次', '$1.25', '對話太長，一直重讀', '有 150 步']) expect(said).toContain(part)
    expect(said.indexOf('多花的') < said.indexOf('累計 ↑ 送出')).toBe(true)
    await ui.unmount()
  })
}

test('沒有明顯多花的費用時，只顯示一句說明', async ($, on) => {
  const avoidable = { large: { limit: 200_000, count: 0, usd: 0 }, rebuilt: { count: 0, usd: 0 } }
  const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, avoidable }) : undefined) })
  const ui = await open($, seen.clock)
  const said = await words(ui)
  expect(said).toContain('沒有明顯多花在重讀的費用')
  expect(said).not.toContain('是重讀舊對話多花的')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：官方建議標明來源和範圍，10 分鐘內不重讀`, async ($, on) => {
    const advice = { period: '24h', items: [{ share: 74, text: 'Start fresh when you switch tasks · run /clear' }] }
    const seen = world(on, { fetch: url => (url.endsWith('/api/advice') ? ok({ advice }) : undefined) })
    const ui = await open($, seen.clock, surface)
    const said = await words(ui)
    for (const part of ['Claude Code 官方建議', '換工作時重新開始對話 · 執行 /clear', '74%', '最近 24 小時', '所有 session']) expect(said).toContain(part)
    await seen.clock.advance(60_000)
    expect(seen.urls.filter(u => u.endsWith('/api/advice')).length).toBe(1)
    await ui.unmount()
  })
}

test('讀不到官方建議時不顯示那一區，其他內容不受影響', async ($, on) => {
  const seen = world(on, { fetch: url => (url.endsWith('/api/advice') ? { value: { status: 500, ok: false, headers: {}, text: '' } } : undefined) })
  const ui = await open($, seen.clock)
  const said = await words(ui)
  expect(said).not.toContain('官方建議')
  expect(said).toContain('累計 ↑ 送出')
  await ui.unmount()
})

for (const [name, turns] of [
  ['只有一次對話', ACTIVITY.turns.slice(0, 1)],
  ['全部沒有公布價格', ACTIVITY.turns.map(t => ({ ...t, usd: 0, unpriced: { x: 1 }, rebuilt: null }))],
] as const) {
  test(`${name}時，不顯示每次對話的費用`, async ($, on) => {
    const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, turns }) : undefined) })
    const ui = await open($, seen.clock)
    expect(await words(ui)).not.toContain('每次對話的費用')
    expect(await words(ui)).not.toContain('開場內容的費用')
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：開場內容列出各部分的費用，按一下展開各項目並標示沒用到的`, async ($, on) => {
    const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, opening: OPENING }) : undefined) })
    const ui = await open($, seen.clock, surface)
    await unfold(ui, 'openings')
    const said = await words(ui)
    for (const part of ['開場內容的費用', '67.0k', '占總費用 40%', 'MCP 工具', '$0.54 · 15%', '子代理和另外開的 Claude', '3 個', '2 個 MCP 伺服器或 skill 這次沒用到', '$0.25']) expect(said).toContain(part)
    expect(said).not.toContain('idle 伺服器')
    await ui.press({ key: 'opening:mcp_tools' })
    const opened = await words(ui)
    expect(opened).toContain('idle 伺服器')
    // 名稱太長時會省略，所以「沒用到」和費用放在同一段不省略的文字。
    expect(opened).toContain('沒用到 · $0.25 · 7%')
    expect(opened.match(/沒用到 · /g)).toHaveLength(1)
    await ui.press({ key: 'opening:mcp_tools' })
    expect(await words(ui)).not.toContain('idle 伺服器')
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：依模型與 effort 列出對話數、費用和平均`, async ($, on) => {
    const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, models: MODELS }) : undefined) })
    const ui = await open($, seen.clock, surface)
    await unfold(ui, 'models')
    const said = await words(ui)
    for (const part of ['模型與 effort', 'Opus 5.5 high', '2 次對話', '$2.80 · 80%', '平均每次對話 $1.40 · 8 個請求 · ↑1.2m ↓15.0k · 子代理和另外開的 Claude 占 $0.70', 'Opus 5.5 medium', '平均每次對話 $0.14', 'claude-new', '未計價']) expect(said).toContain(part)
    expect(said).not.toContain('claude-new  0 次對話')
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：總覽的四個區塊預設收起，只留標題和重點數字，各自展開與收起`, async ($, on) => {
    const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, opening: OPENING, models: MODELS }) : undefined) })
    const ui = await open($, seen.clock, surface)
    const details = { openings: 'MCP 工具', turns: '每根長條是一次對話', models: 'effort 是 Claude 思考的深度', costs: '官方計數包含沒留在紀錄裡的背景請求' }
    const closed = await words(ui)
    for (const part of ['▸ 開場內容的費用', '估算 $1.40', '▸ 每次對話的費用', '最貴的一次 $2.20', '▸ 模型與 effort', '3 種', '▸ 費用', '估算 $3.50']) expect(closed).toContain(part)
    for (const detail of Object.values(details)) expect(closed).not.toContain(detail)
    for (const [name, detail] of Object.entries(details)) {
      await unfold(ui, name)
      const opened = await words(ui)
      for (const other of Object.values(details)) {
        if (other === detail) expect(opened).toContain(other)
        else expect(opened).not.toContain(other)
      }
      await unfold(ui, name)
      expect(await words(ui)).not.toContain(detail)
    }
    await ui.unmount()
  })
}

// 桌面版每捲動一下就重畫面板，圖表是重新載入的圖片。沒有指定高度時，載入完成前高度是 0，捲動位置會被往回拉。
test('圖表指定高度，捲動時重畫才不會讓內容變短', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  await unfold(ui, 'turns')
  const [chart] = await ui.findAll({ type: 'Svg' })
  expect(chart.props.height).toBe(Number(/^<svg[^>]* height="(\d+)"/.exec(chart.props.source)?.[1]))
  expect(chart.props.source).toContain('preserveAspectRatio="none"')
  await ui.unmount()
})

// 桌面版重畫時會先把圖片搬出舊內容。這時如果剛按過的按鈕失去焦點，面板會立刻量高度，捲動位置就被往回拉一張圖的高度。
test('圖表外層保留高度，圖片暫時不在時內容也不會變短', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  await unfold(ui, 'turns')
  const boxOf = (node: any): any => (node?.children ?? []).reduce((found: any, child: any) => found ?? (child?.type === 'Svg' ? node : boxOf(child)), undefined)
  const box = boxOf(await ui.drawn())
  expect(box.children).toHaveLength(1)
  // 桌面版一列是 20px。
  expect(box.props.minHeight * 20).toBe(box.children[0].props.height)
  await ui.unmount()
})

test('展開的區塊在切換分頁和更新資料後維持展開', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  await unfold(ui, 'turns')
  await ui.press({ key: 'tab-tools' })
  await ui.press({ key: 'tab-overview' })
  await seen.clock.advance(3_000)
  expect(await words(ui)).toContain('每根長條是一次對話')
  await ui.unmount()
})

test('開場內容同時展開兩個部分時，各自分批顯示', async ($, on) => {
  const many = (id: string) => ({ id, tokens: 3000, usd: 0.3, items: Array.from({ length: 30 }, (_, n) => ({ key: `${id}${n}`, name: `${id}-${n}。`, tokens: 100, names: [], usd: 0.01, isUsed: true })) })
  const opening = { ...OPENING, parts: [many('skills'), many('mcp_tools')] }
  const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, opening }) : undefined) })
  const ui = await open($, seen.clock)
  await unfold(ui, 'openings')
  for (const id of ['skills', 'mcp_tools']) await ui.press({ key: `opening:${id}` })
  expect(await words(ui)).not.toContain('skills-20。')
  await ui.press({ key: 'more-opening:skills' })
  const said = await words(ui)
  expect(said).toContain('skills-20。')
  expect(said).not.toContain('mcp_tools-20。')
  await ui.unmount()
})

test('開場內容沒有價格時只顯示大小', async ($, on) => {
  const opening = { ...OPENING, usd: null, unpriced: { x: 1 }, parts: [{ id: 'system_prompt', tokens: 9000, usd: null }], unused: { count: 0, tokens: 0, usd: null } }
  const seen = world(on, { fetch: url => (url.includes('/activity') ? ok({ ...ACTIVITY, opening }) : undefined) })
  const ui = await open($, seen.clock)
  await unfold(ui, 'openings')
  const said = await words(ui)
  expect(said).toContain('系統說明')
  expect(said).toContain('≈ 9.0k')
  expect(said).toContain('未計價')
  expect(said).not.toContain('沒用到')
  await ui.unmount()
})

/** 放不下時會把右邊換到下一行的列。 */
const wrapping = async (ui: any): Promise<string[]> =>
  (await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.justifyContent === 'space-between' && b.props.flexWrap === 'wrap').map((b: any) => b.text)

test('面板很窄時，收合標題右邊的數字換到下一行，不會把標題省略掉', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  const rows = await wrapping(ui)
  for (const title of ['每次對話的費用', '費用估算']) expect(rows.some(text => text.includes(title))).toBe(true)
  await ui.unmount()
})

test('標題和更新時間在同一行，標題太長時省略', async ($, on) => {
  const seen = world(on, { report: () => report({ title: '很長的標題'.repeat(30) }) })
  const ui = await open($, seen.clock)
  const title = await ui.find({ type: 'Text', text: /很長的標題/ })
  expect(title.props.wrap).toBe('truncate-end')
  expect(await words(ui)).toContain('更新於')
  await ui.unmount()
})

test('開啟面板不會打開瀏覽器；只有按「在瀏覽器開啟」才會', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  expect(launches(seen.runs).every(a => a.includes('--no-open'))).toBe(true)
  await ui.press({ key: 'browser' })
  expect(launches(seen.runs).at(-1)?.includes('--no-open')).toBe(false)
  await ui.unmount()
})

test('Context 區塊顯示壓縮次數和上次壓縮後的用量', async ($, on) => {
  const band = { sessionId: SID, tokens: 80_000, max: 200_000, threshold: 167_000, parts: [{ id: 'a', tokens: 20_000, color: 'x', isOpening: true }, { id: 'messages', tokens: 60_000, color: 'x', isOpening: false }], isStale: false, at: 1 }
  const squeezed = { ...main, sinceCompact: totals({ up: 4000, down: 300 }) }
  const seen = world(on, { fetch: url => (/session\/[^/]+$/.test(url) ? ok({ rev: 'r1', band, report: report({ agents: [squeezed], chainAgents: [squeezed], compactions: [{ pre: 150_000, post: 10_000 }] }) }) : undefined) })
  const ui = await open($, seen.clock)
  const said = await words(ui)
  for (const part of ['80.0k / 200.0k（40%）', '167.0k 時自動壓縮', '開場內容 20.0k', '已壓縮 1 次，共釋放 140.0k', '上次壓縮後 ↑4.0k ↓300']) expect(said).toContain(part)
  expect((await wrapping(ui)).some(text => text.includes('80.0k / 200.0k（40%）'))).toBe(true)
  await ui.unmount()
})

test('已完成的代理收合，按一下展開', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  await ui.press({ key: 'tab-agents' })
  expect(await words(ui)).not.toContain('任務 a1')
  await ui.press({ key: `done:${SID}` })
  expect(await words(ui)).toContain('任務 a1')
  await ui.unmount()
})

test('切換成含 /clear 之前的範圍', async ($, on) => {
  const seen = world(on, { report: () => report({ segments: [{ isMissing: false }, { isMissing: false }] }) })
  const ui = await open($, seen.clock)
  expect(await words(ui)).toContain('$3.50')
  await ui.press({ key: 'range-chain' })
  await seen.clock.advance(1)
  expect(await words(ui)).toContain('$9.00')
  expect(seen.urls.at(-1)).toContain('activity?chain=1')
  await ui.unmount()
})

test('只有一段紀錄時不顯示範圍切換', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  expect(await ui.find({ key: 'range-chain' })).toBeFalsy()
  await ui.unmount()
})

test('事件可以翻頁，換篩選條件後回到第一頁', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  await ui.press({ key: 'tab-events' })
  await seen.clock.advance(1)
  await ui.press({ key: 'older' })
  await seen.clock.advance(1)
  expect(seen.urls.at(-1)).toContain(`before=${encodeURIComponent('["t","m",1]')}`)
  await ui.select({ key: 'kind', value: 'tool' })
  await seen.clock.advance(1)
  expect(seen.urls.at(-1)).toContain('kind=tool')
  expect(seen.urls.at(-1)).not.toContain('before=')
  await ui.unmount()
})

test('定期更新；沒有變動時不重新下載活動資料；關閉面板後停止', async ($, on) => {
  let isOpen = true
  const seen = world(on, { isOpen: () => isOpen })
  const ui = await open($, seen.clock)
  const before = seen.urls.length
  await seen.clock.advance(3_000)
  expect(seen.urls.length).toBe(before + 1)
  expect(seen.urls.at(-1)).toContain('rev=r1')
  isOpen = false
  await ui.unmount()
  await seen.clock.advance(3_000)
  const after = seen.urls.length
  await seen.clock.advance(30_000)
  expect(seen.urls.length).toBe(after)
})

test('本機程式結束後自動重新啟動，數字不會消失', async ($, on) => {
  let isDown = false
  const seen = world(on, {
    fetch: () => (isDown ? { deny: 'ECONNREFUSED' } : undefined),
    run: argv => {
      if (argv.some(a => a.endsWith('launch.mjs'))) isDown = false
      return undefined
    },
  })
  const ui = await open($, seen.clock)
  const count = launches(seen.runs).length
  isDown = true
  await seen.clock.advance(3_000)
  expect(launches(seen.runs).length).toBe(count + 1)
  expect(await words(ui)).toContain('$3.50')
  expect(await ui.find({ key: 'retry' })).toBeFalsy()
  await ui.unmount()
})

test('連線中斷時保留上次的數字並說明，不會自動一直重試；按「重試」恢復', async ($, on) => {
  let isDown = false
  const seen = world(on, { fetch: () => (isDown ? { deny: 'ECONNREFUSED' } : undefined) })
  const ui = await open($, seen.clock)
  isDown = true
  await seen.clock.advance(3_000)
  const said = await words(ui)
  expect(said).toContain('$3.50')
  expect(said).toContain('連線中斷')
  const count = seen.runs.length
  await seen.clock.advance(30_000)
  expect(seen.runs.length).toBe(count)
  isDown = false
  await ui.press({ key: 'retry' })
  await seen.clock.advance(1)
  expect(await words(ui)).not.toContain('連線中斷')
  await ui.unmount()
})

test('找不到 node 時在面板說明怎麼安裝', async ($, on) => {
  const seen = world(on, { run: () => ({ deny: 'ENOENT' }) })
  const ui = await open($, seen.clock)
  expect(await words(ui)).toContain('brew install node')
  expect(await ui.find({ key: 'retry' })).toBeTruthy()
  await ui.unmount()
})

const WINDOWS = { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\me', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }

test('Windows 找不到 node 時說明到官網安裝，不執行 zsh', async ($, on) => {
  const seen = world(on, { env: WINDOWS, run: () => ({ deny: 'ENOENT' }) })
  const ui = await open($, seen.clock)
  const said = await words(ui)
  expect(said).toContain('nodejs.org')
  expect(said).not.toContain('brew')
  expect(seen.runs.some(a => a[0]!.startsWith('/'))).toBe(false)
  await ui.unmount()
})

test('Windows 的 PATH 裡沒有 node 時使用官方安裝位置', async ($, on) => {
  const seen = world(on, { env: WINDOWS, run: argv => (argv[0] === 'node' ? { deny: 'ENOENT' } : undefined) })
  const ui = await open($, seen.clock)
  expect(launches(seen.runs).at(-1)?.[0]).toBe('C:\\Program Files\\nodejs\\node.exe')
  await ui.unmount()
})

test('讀過的檔案在 Windows 也分成檔名和資料夾', async ($, on) => {
  const seen = world(on, { parts: { files: { files: [{ path: 'C:\\p\\src\\a.ts', count: 3, ranges: ['全部'], tokens: 500, agents: [SID] }] } } })
  const ui = await open($, seen.clock)
  await ui.press({ key: 'tab-tools' })
  await seen.clock.advance(1)
  expect((await words(ui)).split('\n')).toContain('a.ts')
  await ui.unmount()
})

test('本機程式啟動失敗時顯示原因', async ($, on) => {
  const seen = world(on, { run: argv => (argv.includes('--version') ? undefined : ran('{"ok":false,"reason":"等不到本機程式回應"}\n')) })
  const ui = await open($, seen.clock)
  expect(await words(ui)).toContain('等不到本機程式回應')
  await ui.unmount()
})

test('從未讀到的數字顯示「—」，不顯示 0', async ($, on) => {
  const unread = { ...main, totals: null }
  const seen = world(on, { report: () => report({ total: null, chainTotal: null, agents: [unread], chainAgents: [unread] }) })
  const ui = await open($, seen.clock)
  const said = await words(ui)
  expect(said).toContain('—')
  expect(said).toContain('從未讀到')
  expect(said).not.toMatch(/^0$|^\$0\.00$/m)
  await ui.unmount()
})

test('/clear 之後換成新的 session，不留下舊數字', async ($, on) => {
  let sid = SID
  const seen = world(on, { sid: () => sid, report: () => (sid === SID ? report() : report({ sessionId: OTHER, isEmpty: true, total: null })) })
  const ui = await open($, seen.clock)
  expect(await words(ui)).toContain('$3.50')
  sid = OTHER
  await seen.clock.advance(3_000)
  const said = await words(ui)
  expect(said).not.toContain('$3.50')
  expect(said).toContain('還沒有紀錄')
  expect(seen.urls.at(-1)).toContain(OTHER)
  await ui.unmount()
})

test('最小化成小工具時只顯示重點', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock, 'desktop', { placement: 'widget' })
  const said = await words(ui)
  expect(said).toContain('$3.50')
  expect(said).not.toContain('快取讀取')
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
  await ui.unmount()
})

test('代理很多時分批顯示', async ($, on) => {
  const many = [main, ...Array.from({ length: 300 }, (_, n) => agent(`x${n}`, { status: 'running' }))]
  const seen = world(on, { report: () => report({ agents: many, chainAgents: many }) })
  const ui = await open($, seen.clock)
  await ui.press({ key: 'tab-agents' })
  expect(await words(ui)).not.toContain('任務 x299')
  expect(await words(ui)).toContain('代理（301）')
  for (let n = 0; n < 10 && (await ui.find({ key: 'more-agents' })); n++) await ui.press({ key: 'more-agents' })
  expect(await words(ui)).toContain('任務 x299')
  await ui.unmount()
})

const custom = '/Users/me/.nvm/versions/node/v22.1.0/bin/node'
for (const [name, run, want] of [
  ['PATH 裡沒有 node 時使用 Homebrew 的 node', (argv: readonly string[]) => (argv[0] === 'node' ? { deny: 'ENOENT' } : undefined), '/opt/homebrew/bin/node'],
  ['node 太舊就繼續找下一個', (argv: readonly string[]) => (argv[0] === 'node' && argv[1] === '--version' ? ran('v18.20.0\n') : undefined), '/opt/homebrew/bin/node'],
  ['由登入 shell 找到其他位置的 node', (argv: readonly string[]) => (argv[0] === '/bin/zsh' ? ran(`${custom}\n`) : argv[0] === custom ? undefined : { deny: 'ENOENT' }), custom],
] as const) {
  test(name, async ($, on) => {
    const seen = world(on, { run })
    const ui = await open($, seen.clock)
    expect(launches(seen.runs).at(-1)?.[0]).toBe(want)
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：累計分頁列出所有 session 的費用，可以切換天數`, async ($, on) => {
    const seen = world(on)
    const ui = await open($, seen.clock, surface)
    expect(seen.urls.some(u => u.includes('/api/history'))).toBe(false)
    await ui.press({ key: 'tab-history' })
    await seen.clock.advance(1)
    expect(seen.urls.at(-1)).toContain('/api/history?days=30')
    const said = await words(ui)
    for (const part of ['$400.00', '303 個 session', '6,666 個請求', '每週的費用', '12/7 起', '$116.00', 'app', '204 個 session', '$300.00 · 75%', '沒有指定資料夾', '最貴的 31 個（共 303 個）占 69%', '最貴的工作', '$40.00 · 10%', '開場內容', '$160.00 · 40%', '模型與 effort：主代理', 'Opus 5.5 high', '$320.00 · 80%', '模型與 effort：子代理和另外開的 Claude', 'Sonnet 5.5 medium', '$80.00 · 20%']) expect(said).toContain(part)
    // 最近的排最上面。
    expect(said).toMatch(/12\/14 起[^]*12\/7 起/)
    // 沒有用量的項目不列，沒有用量的那一週是「—」。
    expect(said).not.toContain('重建快取')
    expect(said).not.toContain('$0.00')
    await ui.press({ key: 'days-7' })
    await seen.clock.advance(1)
    expect(seen.urls.at(-1)).toContain('/api/history?days=7')
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：最貴的 session 按一下展開，列出各模型和每個子代理的費用`, async ($, on) => {
    const seen = world(on)
    const ui = await open($, seen.clock, surface)
    await ui.press({ key: 'tab-history' })
    expect(await words(ui)).not.toContain('Review 0。')
    await ui.press({ key: `top:${SID}` })
    const said = await words(ui)
    // 占比以這個 session 為準。
    for (const part of ['主代理\nOpus 5.5 high\n$30.00 · 75%', '子代理和另外開的 Claude\nSonnet 5.5 medium\n$10.00 · 25%', '派出 14 個', 'Review 0。', '$4.00 · 10%', 'Sonnet 5.5 medium · 10 個請求']) expect(said).toContain(part)
    expect(said).not.toContain('Review 13。')
    await ui.press({ key: `more-top:${SID}` })
    expect(await words(ui)).toContain('Review 13。')
    await ui.press({ key: `top:${SID}` })
    expect(await words(ui)).not.toContain('Review 0。')
    await ui.press({ key: `top:${OTHER}` })
    expect(await words(ui)).not.toContain('派出 0 個')
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：累計可以切換成 Token 量，標出快取讀取占比`, async ($, on) => {
    const big = { ...HISTORY.top[1], title: 'Token 最多的工作', ...sum(4, { up: 2000, cacheRead: 1000 }) }
    const seen = world(on, { fetch: url => (url.includes('/api/history') ? ok({ ...HISTORY, top: [HISTORY.top[0], big] }) : undefined) })
    const ui = await open($, seen.clock, surface)
    await ui.press({ key: 'tab-history' })
    expect(await words(ui)).toMatch(/最貴的工作[^]*Token 最多的工作/)
    const reads = seen.urls.filter(u => u.includes('/api/history')).length
    await ui.press({ key: 'by-tokens' })
    await ui.press({ key: `top:${SID}` })
    const said = await words(ui)
    for (const part of ['1.1k token', '快取讀取 90%', '每週的 Token 量', 'Token 最多的 session', 'Token 最多的 31 個（共 303 個）占 60%', '10 個請求 · 快取 50%', 'Sonnet 5.5 medium · 10 個請求 · 快取 90%', '相加不等於總 Token 量', '550 · 50%', '110 · 10%', 'Review 0。']) expect(said).toContain(part)
    expect(said).toMatch(/Token 最多的工作[^]*最貴的工作/)
    expect(said).not.toContain('$')
    expect(said).not.toContain('費用')
    // 資料已經有了，切換時不用重新讀取；換天數後維持顯示 Token。
    expect(seen.urls.filter(u => u.includes('/api/history')).length).toBe(reads)
    await ui.press({ key: 'days-7' })
    expect(await words(ui)).toContain('Token 最多的 session')
    await ui.press({ key: 'by-usd' })
    expect(await words(ui)).toContain('最貴的 session')
    await ui.unmount()
  })
}

test('累計定期重讀，目前的 session 沒有變動也一樣', async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock)
  await ui.press({ key: 'tab-history' })
  const reads = () => seen.urls.filter(u => u.includes('/api/history')).length
  expect(reads()).toBe(1)
  await seen.clock.advance(3_000)
  expect(reads()).toBe(1)
  await seen.clock.advance(30_000)
  expect(reads()).toBe(2)
  await ui.unmount()
})

test('累計沒有用量、讀取失敗或沒有價格時照實說明', async ($, on) => {
  let body: any = { ...HISTORY, sessions: 0, failed: 2 }
  const seen = world(on, { fetch: url => (url.includes('/api/history') ? ok(body) : undefined) })
  const ui = await open($, seen.clock)
  await ui.press({ key: 'tab-history' })
  expect(await words(ui)).toContain('這段時間沒有用量')
  expect(await words(ui)).toContain('有 2 個檔案或資料夾讀取失敗')
  body = { ...HISTORY, days: 0, most: null, total: sum(0, { unpriced: { x: 3 } }), projects: [{ path: '/p/app', name: 'app', sessions: 1, ...sum(0, { unpriced: { x: 3 } }) }], periods: [], kinds: { opening: 0, others: 0, rebuilt: 0 }, kindTokens: { opening: 0, others: 0, rebuilt: 0 }, models: [], top: [] }
  await ui.press({ key: 'days-0' })
  const said = await words(ui)
  expect(said).toContain('未計價')
  expect(said).toContain('最早的紀錄是 11/27')
  expect(said).not.toContain('花在哪種內容')
  await ui.unmount()
})
