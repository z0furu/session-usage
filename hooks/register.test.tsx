import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const SID = '11111111-1111-4111-8111-111111111111'
const category = (id: string, tokens: number, kind = 'used') => ({ id, name: id, tokens, color: 'permission', isDeferred: false, kind })
const USAGE = {
  startedAt: 0,
  rateLimits: [],
  context: {
    window: 1_000_000,
    breakdown: {
      totalTokens: 309_600, rawMaxTokens: 1_000_000, maxTokens: 1_000_000, autoCompactThreshold: 967_000, isAutoCompactEnabled: true,
      autocompactSource: 'auto', percentage: 31, model: 'm', gridRows: [], memoryFiles: [], mcpTools: [], agents: [], apiUsage: null,
      categories: [category('system_prompt', 50_000), category('messages', 259_600)],
    },
  },
} as any
const BAND = {
  plugin: 'session-usage',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 80, scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const
const ran = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

const said = (role: 'user' | 'assistant') => ({ role, text: 'x', toolUses: [] })

/** 站在外掛底下、代替 Claude Code 回答的世界。 */
function world(on: On, over: { open?: () => any; run?: (argv: readonly string[]) => any; usage?: () => any; sid?: () => string; messages?: () => any } = {}) {
  const seen = { runs: [] as string[][], toasts: [] as string[], opened: [] as string[], writes: [] as { path: string; data: string }[], clock: mock.clock(on, { now: 5 }) }
  mock.env(on, { HOME: '/home/me' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.id', () => ({ value: over.sid?.() ?? SID }))
  on('session.messages', () => over.messages?.() ?? { value: [said('user'), said('assistant')] })
  on('session.usage', () => over.usage?.() ?? { value: USAGE })
  on('fs.write', (_, e) => {
    seen.writes.push({ path: e.path, data: e.text })
    return { value: undefined } as any
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push(String(e.text))
    return { value: undefined } as any
  })
  on('ui.open', (_, e) => {
    seen.opened.push(e.id)
    return over.open?.() ?? { value: { isPlaced: true } }
  })
  on('process.run', (_, e) => {
    seen.runs.push([...e.argv])
    return over.run?.(e.argv) ?? (e.argv.includes('--version') ? ran('v22.23.5\n') : ran('{"ok":true,"url":"http://127.0.0.1:1/"}\n'))
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return seen
}
const measure = ($: any) => $.session.measure({ context: { window: 1 }, rateLimits: [], changed: ['context'] })
const start = ($: any) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：顯示 Context 用量、剩餘空間和詳情按鈕`, async ($, on) => {
    world(on)
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ key: 'line' }))?.text).toContain('31%')
    expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k / 1m')
    expect(await ui.find({ type: 'Text', text: /還有 657\.4k/ })).toBeTruthy()
    expect((await ui.find({ key: 'open' }))?.text).toContain('詳情')
    // 2.1.332 的按鈕只能放文字，放了 Box 就整段不畫，所以長條不能是按鈕。
    expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['line', 'open'])
    await ui.unmount()
  })

  test(`${surface}：按下文字或按鈕都在 Claude Code 裡開啟面板，不會打開瀏覽器`, async ($, on) => {
    const seen = world(on)
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    for (const key of ['line', 'open']) await ui.press({ key })
    expect(seen.opened).toEqual(['session-usage', 'session-usage'])
    expect(seen.runs.filter(a => !a.includes('--version') && !a.includes('--no-open'))).toEqual([])
    expect(seen.toasts).toEqual([])
    await ui.unmount()
  })
}

test('桌面版：工作中跑步、閒置打瞌睡，用量改變時不換圖', async ($, on) => {
  let tokens = 309_600
  world(on, { usage: () => ({ value: { ...USAGE, context: { ...USAGE.context, breakdown: { ...USAGE.context.breakdown, totalTokens: tokens } } } }) })
  await start($)
  const draw = async (isWorking: boolean) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking }, surface: 'desktop' })
    const svg = (await ui.find({ type: 'Svg' }))?.props as any
    await ui.unmount()
    return svg
  }
  const [running, sleeping] = [await draw(true), await draw(false)]
  expect(running.alt).toContain('工作中')
  expect(sleeping.alt).toContain('打瞌睡')
  expect(running.source === sleeping.source).toBe(false)
  // 圖的內容一變，動畫就會從頭播放。
  tokens = 400_000
  await measure($)
  expect((await draw(true)).source).toBe(running.source)
})

test('終端機沒有向量圖，不畫小動物', async ($, on) => {
  world(on)
  await start($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking: true }, surface: 'terminal' })
  expect(await ui.find({ type: 'Svg' })).toBeFalsy()
  expect((await ui.find({ key: 'line' }))?.text).toContain('31%')
  await ui.unmount()
})

test('長條依序是陶土橘、梅紫、灰、淡紅；寬度填滿整行', async ($, on) => {
  world(on)
  await start($)
  for (const [surface, rest, outer] of [['desktop', ['#8f8a7e40', '#d8526966'], ['100%', '100%']], ['terminal', ['userMessageBackground', '#a8616c'], ['100%']]] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    // 上方 UI 的最後幾個 Box 就是長條：先是外層，再來是四段。
    const boxes = (await ui.findAll({ type: 'Box' })).map(b => b.props as any).slice(-4 - outer.length)
    expect(boxes.slice(0, outer.length).map(b => [b.width, b.backgroundColor])).toEqual(outer.map(width => [width, undefined]))
    expect(boxes.slice(outer.length).map(b => [b.width, b.backgroundColor])).toEqual([['5%', '#d97757'], ['26%', '#7f74d6'], ['66%', rest[0]], ['3%', rest[1]]])
    await ui.unmount()
  }
})

test('這個畫面放不下面板時說明原因', async ($, on) => {
  const seen = world(on, { open: () => ({ value: { isPlaced: false, reason: 'no-surface' } }) })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'open' })
  expect(seen.toasts[0]).toContain('no-surface')
  await ui.unmount()
})

test('沒有用量，或問卷占用位置時，不畫這一條', async ($, on) => {
  let usage: any = { deny: 'no usage' }
  world(on, { usage: () => usage })
  await start($)
  const empty = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await empty.find({ type: 'Text' }))?.text).toBe('engine')
  await empty.unmount()
  usage = { value: USAGE }
  await start($)
  const held = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
  expect((await held.find({ type: 'Text' }))?.text).toBe('engine')
  await held.unmount()
})

test('後來取得失敗時保留數字並標示未更新', async ($, on) => {
  let usage: any = { value: USAGE }
  world(on, { usage: () => usage })
  await start($)
  usage = { deny: 'gone' }
  await measure($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k')
  expect(await ui.find({ type: 'Text', text: /未更新/ })).toBeTruthy()
  await ui.unmount()
})

test('換了 session 後不顯示上一個 session 的數字', async ($, on) => {
  let sid = SID
  let usage: any = { value: USAGE }
  world(on, { sid: () => sid, usage: () => usage })
  await start($)
  sid = '22222222-2222-4222-8222-222222222222'
  usage = { deny: 'not yet' }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'line' })).toBeFalsy()
  await ui.unmount()
})

test('寫入 Context 快照給網頁使用', async ($, on) => {
  const seen = world(on)
  await start($)
  const last = seen.writes.at(-1)!
  expect(last.path).toBe(`/home/me/.claude/session-usage/context/${SID}.json`)
  expect(JSON.parse(last.data).tokens).toBe(309_600)
})

test('還沒有對話時不顯示也不寫快照，第一次回覆後才顯示，壓縮後仍然顯示', async ($, on) => {
  let messages: any[] = []
  const seen = world(on, { messages: () => ({ value: messages }) })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'line' })).toBeFalsy()
  messages = [said('user')]
  await measure($)
  expect(await ui.find({ key: 'line' })).toBeFalsy()
  expect(seen.writes.length).toBe(0)
  messages = [said('user'), said('assistant')]
  await measure($)
  expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k / 1m')
  messages = [said('user')]
  await measure($)
  expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k / 1m')
  await ui.unmount()
})

test('讀不到對話內容時照常顯示', async ($, on) => {
  world(on, { messages: () => ({ deny: 'no' }) })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k / 1m')
  await ui.unmount()
})

test('壓縮完成後更新 Context，子代理的壓縮不影響', async ($, on) => {
  let tokens = 82_300
  const seen = world(on, { usage: () => ({ value: { ...USAGE, context: { ...USAGE.context, breakdown: { ...USAGE.context.breakdown, totalTokens: tokens } } } }) })
  on('session.compact', (_, e) => ({ messages: e.messages }))
  await start($)
  tokens = 18_300
  const last = () => JSON.parse(seen.writes.at(-1)!.data).tokens
  await $.session.compact({ trigger: 'manual', messages: [said('user')], agentId: 'a1' } as any)
  await seen.clock.advance(1_000)
  expect(last()).toBe(82_300)
  await $.session.compact({ trigger: 'manual', messages: [said('user')] } as any)
  await seen.clock.advance(1_000)
  expect(last()).toBe(18_300)
})

const HOUR = 3_600_000
const limits = (percentUsed: number) => [{ kind: 'five_hour', percentUsed, resetsAt: new Date(5 + 3 * HOUR).toISOString() }]

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：額度會提早用完時多一行提醒，不寫進快照；到了估計的時間還沒用完就重新估計`, async ($, on) => {
    const seen = world(on, { usage: () => ({ value: { ...USAGE, rateLimits: limits(50) } }) })
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /5 小時額度照目前速度/ }))?.text).toContain('比重置早 1 小時')
    expect('runOuts' in JSON.parse(seen.writes.at(-1)!.data)).toBe(false)
    await seen.clock.advance(2 * HOUR)
    expect(await ui.find({ type: 'Text', text: /額度照目前速度/ })).toBeFalsy()
    await ui.unmount()
  })
}

test('額度撐得到重置，或資料未更新時，不提醒', async ($, on) => {
  let usage: any = { value: { ...USAGE, rateLimits: limits(30) } }
  world(on, { usage: () => usage })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const warned = () => ui.find({ type: 'Text', text: /額度照目前速度/ })
  expect(await warned()).toBeFalsy()
  usage = { value: { ...USAGE, rateLimits: limits(50) } }
  await measure($)
  expect(await warned()).toBeTruthy()
  usage = { deny: 'gone' }
  await measure($)
  expect(await warned()).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：閒置時倒數快取，過期後顯示要重新寫入多少；工作中不顯示，也不寫進快照`, async ($, on) => {
    const promptCache = { isWarm: true, expiresAt: 5 + 2 * 60_000, ttl: '1h', recacheTokens: 309_600 }
    const seen = world(on, { usage: () => ({ value: { ...USAGE, promptCache } }) })
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    const text = async () => (await ui.find({ type: 'Text', text: /^快取/ }))?.text
    expect(await text()).toBe('快取剩 2 分')
    await seen.clock.advance(60_000)
    expect(await text()).toBe('快取剩 1 分')
    await seen.clock.advance(60_000)
    expect(await text()).toBe('快取已過期（重寫 309.6k）')
    expect('cache' in JSON.parse(seen.writes.at(-1)!.data)).toBe(false)
    expect(seen.writes.length).toBe(1)
    await ui.unmount()
    const busy = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking: true }, surface })
    expect(await busy.find({ type: 'Text', text: /^快取/ })).toBeFalsy()
    await busy.unmount()
  })
}
