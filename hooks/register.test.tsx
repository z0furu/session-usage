import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { chaseCustom, RUNNING, SLEEPING } from './critter'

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

/** 自訂圖片資料夾裡的檔案。沒有內容代表讀取失敗。`base64` 是 SVG 用位元組讀取時的內容。 */
type Files = Record<string, { data?: string; base64?: string; size?: number; mtimeMs?: number }>
const CRITTER_DIR = '/home/me/.claude/session-usage/critter/'
/** 在 macOS 執行時，引擎會把 `C:\\` 當成相對路徑，前面多一段目前的資料夾；在 Windows 執行時則會多一個磁碟代號。 */
const slashed = (path: string) => path.replaceAll('\\', '/')
const isIn = (dir: string, path: string) => slashed(path).replace(/\/?$/, '/').endsWith(dir)
const DRAWING = '<svg xmlns="http://www.w3.org/2000/svg" width="84" height="56"><style>.g{animation:hop 1s step-end infinite}@keyframes hop{50%{transform:translateY(-6px)}}</style><path class="g" fill="#5078f0" d="M20 52V28a22 22 0 0 1 44 0v24l-8-5-7 5-7-5-7 5-7-5z"/></svg>'
/** 1×1 的 PNG 和 GIF。 */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

/** 站在外掛底下、代替 Claude Code 回答的世界。 */
function world(on: On, over: { open?: () => any; run?: (argv: readonly string[]) => any; usage?: () => any; sid?: () => string; messages?: () => any; agents?: () => any; env?: Record<string, string>; files?: Files } = {}) {
  const seen = { reads: [] as string[], runs: [] as string[][], toasts: [] as string[], opened: [] as string[], writes: [] as { path: string; data: string }[], clock: mock.clock(on, { now: 5 }) }
  mock.env(on, over.env ?? { HOME: '/home/me' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.id', () => ({ value: over.sid?.() ?? SID }))
  on('session.messages', () => over.messages?.() ?? { value: [said('user'), said('assistant')] })
  on('session.usage', () => over.usage?.() ?? { value: USAGE })
  on('agent.list', () => over.agents?.() ?? { value: [] })
  const fileOf = (path: string) => over.files?.[slashed(path).split('/').at(-1)!]
  on('fs.list', (_, e) => {
    if (!over.files || !isIn(CRITTER_DIR, e.path)) return { deny: 'fs.list failed: ENOENT' }
    return { value: Object.entries(over.files).map(([name, f]) => ({ name, kind: 'file' as const, size: f.size ?? 100, mtimeMs: f.mtimeMs ?? 1, isLink: false })) }
  })
  on('fs.stat', (_, e) => {
    const file = fileOf(e.path)
    return file ? { value: { kind: 'file' as const, size: file.size ?? 100, mtimeMs: file.mtimeMs ?? 1, isLink: false } } : { deny: 'fs.stat failed: ENOENT' }
  })
  on('fs.read', (_, e) => {
    seen.reads.push(e.path)
    const file = fileOf(e.path)
    const data = file?.data
    if (data === undefined) return { deny: 'fs.read failed: EACCES' }
    return { value: e.as === 'bytes' ? { base64: file?.base64 ?? data } : data } as any
  })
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

for (const surface of ['desktop', 'terminal'] as const) {
  test(`${surface}：寬度不夠時換行，右側的文字和詳情按鈕不會被切掉`, async ($, on) => {
    world(on)
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    const boxes = (await ui.findAll({ type: 'Box' })).map(b => b.props as any)
    expect(boxes.find(b => b.justifyContent === 'space-between').flexWrap).toBe('wrap')
    // 裝著說明和按鈕的那一組。
    const right = boxes.find(b => b.flexShrink === 1 && !b.flexGrow)
    expect([right.flexWrap, right.minWidth]).toEqual(['wrap', 0])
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
  expect(running.alt).toContain('執行中')
  expect(sleeping.alt).toContain('打瞌睡')
  expect(running.source === sleeping.source).toBe(false)
  // 圖的內容一變，動畫就會從頭播放。
  tokens = 400_000
  await measure($)
  expect((await draw(true)).source).toBe(running.source)
})

/** 桌面版對話框上方那張圖的說明，主對話已經回完。 */
async function critterAlt($: any, isWorking = false): Promise<string> {
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking }, surface: 'desktop' })
  const { alt } = (await ui.find({ type: 'Svg' }))?.props as any
  await ui.unmount()
  return alt
}
const CHASING = '追蟲'
const DOZING = '打瞌睡'
const SETTLE_MS = 1_000
const stop = ($: any, background_tasks?: object[]) => $.classic.Stop({ stop_hook_active: false, background_tasks })
const shell = (id: string) => ({ id, type: 'shell', status: 'running', description: 'x', command: 'sleep 1' })
const notice = ($: any, id: string, status?: string) =>
  $.session.append({
    door: 'queue',
    origin: { kind: 'engine' },
    uuid: `n-${id}`,
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: `<task-notification>\n<task-id>${id}</task-id>\n${status ? `<status>${status}</status>\n` : ''}<summary>x</summary>\n</task-notification>` }] },
  })
/** 補上這些事件底下由 Claude Code 回答的部分。 */
function background(on: On) {
  on('classic.Stop', () => ({}) as any)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
}
const agentStart = ($: any, agentId: string) => $.turn.start({ text: 'x', turnId: 't', agentId })
const agentEnd = ($: any, agentId: string, reason = 'answer') =>
  $.turn.complete({ answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId: 't', agentId, reason })

for (const ending of ['completed', 'failed', 'killed']) {
  test(`背景子代理執行時追蟲，${ending} 後回到打瞌睡`, async ($, on) => {
    let status = 'running'
    const seen = world(on, { agents: () => ({ value: [{ id: 'a1', status }] }) })
    background(on)
    await start($)
    await agentStart($, 'a1')
    expect(await critterAlt($)).toContain(CHASING)
    status = ending
    await agentEnd($, 'a1', ending === 'completed' ? 'answer' : 'aborted')
    await seen.clock.advance(SETTLE_MS)
    expect(await critterAlt($)).toContain(DOZING)
  })

  test(`背景指令執行時追蟲，${ending} 後回到打瞌睡`, async ($, on) => {
    const seen = world(on)
    background(on)
    await start($)
    await stop($, [shell('b1'), shell('b2')])
    expect(await critterAlt($)).toContain(CHASING)
    await notice($, 'b1', ending)
    await seen.clock.advance(SETTLE_MS)
    expect(await critterAlt($)).toContain(CHASING)
    await notice($, 'b2', ending)
    await seen.clock.advance(SETTLE_MS)
    expect(await critterAlt($)).toContain(DOZING)
  })
}

test('閒置、等待中或已結束的子代理不算執行', async ($, on) => {
  world(on, { agents: () => ({ value: ['idle', 'waiting', 'completed', 'failed', 'killed'].map(status => ({ id: status, status })) }) })
  background(on)
  await start($)
  // 閒置的隊友也會列在 `background_tasks`，要以代理清單的狀態為準。
  await stop($, [{ id: 'idle', type: 'teammate', status: 'running', description: 'x' }, { id: 'waiting', type: 'subagent', status: 'running', description: 'x' }])
  expect(await critterAlt($)).toContain(DOZING)
})

test('回合被中斷、沒有 Stop 時，也知道 Bash 轉到背景；隨回覆結束的指令不算', async ($, on) => {
  let id = 'b1'
  world(on)
  background(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: id, ...(id === 'b1' && { backgroundEndsWithFinalResponse: true }) } }) as any)
  await start($)
  const bash = () => $.tool.call({ tool: 'Bash', input: { command: 'sleep 9', run_in_background: true } } as any)
  await bash()
  expect(await critterAlt($)).toContain(DOZING)
  id = 'b2'
  await bash()
  expect(await critterAlt($)).toContain(CHASING)
})

test('進度通知不算結束；漏掉結束通知時，下一次回合結束會修正', async ($, on) => {
  const seen = world(on)
  background(on)
  await start($)
  await stop($, [shell('b1')])
  await notice($, 'b1')
  await seen.clock.advance(SETTLE_MS)
  expect(await critterAlt($)).toContain(CHASING)
  await stop($, [])
  await seen.clock.advance(SETTLE_MS)
  expect(await critterAlt($)).toContain(DOZING)
})

test('換 session 後不沿用背景工作的狀態，還在跑的會重新列入', async ($, on) => {
  let sid = SID
  world(on, { sid: () => sid })
  background(on)
  await start($)
  await stop($, [shell('b1')])
  sid = '22222222-2222-4222-8222-222222222222'
  await measure($)
  expect(await critterAlt($)).toContain(DOZING)
  await stop($, [shell('b1')])
  expect(await critterAlt($)).toContain(CHASING)
})

test('主對話和背景工作接續時，圖和說明都不變，動畫不會從頭播放', async ($, on) => {
  const seen = world(on)
  background(on)
  await start($)
  const image = async (isWorking: boolean) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking }, surface: 'desktop' })
    const { source, alt } = (await ui.find({ type: 'Svg' }))?.props as any
    await ui.unmount()
    return source + alt
  }
  const before = await image(true)
  await stop($, [shell('b1')])
  expect(await image(false)).toBe(before)
  // 指令結束後主對話會接手，中間不能先睡著。
  await notice($, 'b1', 'completed')
  expect(await image(false)).toBe(before)
  await seen.clock.advance(SETTLE_MS)
  expect(await image(true)).toBe(before)
})

test('舊版沒有代理清單和背景工作資料時，照原本方式顯示', async ($, on) => {
  world(on, { agents: () => ({ deny: 'unsupported' }) })
  background(on)
  await start($)
  await stop($)
  await agentStart($, 'a1')
  expect(await critterAlt($)).toContain(DOZING)
  expect(await critterAlt($, true)).toContain(CHASING)
})

test('背景工作執行時，主對話閒置仍顯示快取倒數', async ($, on) => {
  world(on, { usage: () => ({ value: { ...USAGE, promptCache: { isWarm: true, ttl: '5m', expiresAt: 5 + 120_000, recacheTokens: 309_600 } } }) })
  background(on)
  await start($)
  await stop($, [shell('b1')])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^快取/ }))?.text).toBe('快取剩 2 分')
  await ui.unmount()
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
  expect(slashed(last.path)).toMatch(new RegExp(`^(?:[A-Z]:)?/home/me/\\.claude/session-usage/context/${SID}\\.json$`))
  expect(JSON.parse(last.data).tokens).toBe(309_600)
})

test('Windows 的 Context 快照寫在使用者資料夾，不受 Git Bash 的 HOME 影響', async ($, on) => {
  const seen = world(on, { env: { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\me', HOME: '/h/me' } })
  await start($)
  // 在 macOS 執行測試時，引擎會把 `C:\\` 當成相對路徑，前面多一段目前的資料夾。
  expect(slashed(seen.writes.at(-1)!.path)).toContain(`C:/Users/me/.claude/session-usage/context/${SID}.json`)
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

/** 桌面版對話框上方那張圖。 */
async function pictureOf($: any, isWorking: boolean): Promise<{ source: string; alt: string }> {
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking }, surface: 'desktop' })
  const { source, alt } = (await ui.find({ type: 'Svg' }))?.props as any
  await ui.unmount()
  return { source, alt }
}
/** 內建小動物的兩張圖。 */
const BUILT_IN = [RUNNING, SLEEPING]
const both = async ($: any) => [(await pictureOf($, true)).source, (await pictureOf($, false)).source]

test('自訂圖片：資料夾不存在或是空的時，用內建小動物，不提醒', async ($, on) => {
  const over: { files?: Files } = {}
  const seen = world(on, over)
  await start($)
  expect(await both($)).toEqual(BUILT_IN)
  over.files = { 'README.txt': { data: 'x' }, 'running.txt': { data: 'x' } }
  await measure($)
  expect(await both($)).toEqual(BUILT_IN)
  expect([seen.toasts, seen.reads]).toEqual([[], []])
})

for (const name of ['running.gif', 'sleeping.gif', 'Running.GIF']) {
  test(`自訂圖片：只放 ${name} 時，兩種狀態都用它，說明仍分得出狀態`, async ($, on) => {
    const seen = world(on, { files: { [name]: { data: GIF } } })
    await start($)
    const [running, sleeping] = [await pictureOf($, true), await pictureOf($, false)]
    expect(running.source).toContain(`data:image/gif;base64,${GIF}`)
    expect(sleeping.source).toBe(running.source)
    expect(running.alt).toContain('執行中')
    expect(sleeping.alt).toContain('閒置')
    expect(seen.toasts).toEqual([])
  })
}

test('自訂圖片：放兩張時，依狀態各用各的', async ($, on) => {
  world(on, { files: { 'running.svg': { data: DRAWING }, 'sleeping.gif': { data: GIF } } })
  await start($)
  const [running, sleeping] = await both($)
  expect(running).toContain('@keyframes hop')
  expect(sleeping).toContain('data:image/gif')
})

test('自訂圖片：用量更新時不重讀檔案，圖也完全相同；檔案更新或刪除後才換圖', async ($, on) => {
  const files: Files = { 'running.gif': { data: GIF } }
  const seen = world(on, { files })
  await start($)
  const before = await both($)
  await measure($)
  await measure($)
  expect(await both($)).toEqual(before)
  expect(seen.reads.length).toBe(1)
  const other = GIF.replace('AAAAAAAP', 'AAAAAAAA')
  files['running.gif'] = { data: other, mtimeMs: 2 }
  await measure($)
  expect((await both($))[0]).toContain(other)
  delete files['running.gif']
  await measure($)
  expect(await both($)).toEqual(BUILT_IN)
})

for (const [why, name, file, said] of [
  ['點陣圖太大', 'running.png', { data: 'iVBORw0KGgo', size: 100_000 }, '95 KB'],
  ['SVG 太大', 'running.svg', { data: DRAWING.replace('<path', `<!--${'x'.repeat(131_072)}--><path`) }, '128 KB'],
  ['讀不到', 'running.gif', {}, '讀不到'],
  ['內容和副檔名不符', 'running.png', { data: GIF }, 'PNG'],
  ['SVG 語法有誤', 'running.svg', { data: DRAWING.replace('</svg>', '') }, 'SVG'],
] as const) {
  test(`自訂圖片：${why}時改用內建小動物，說明檔案和原因，而且只提醒一次`, async ($, on) => {
    const files: Files = { [name]: { ...file } }
    const seen = world(on, { files })
    await start($)
    expect(await both($)).toEqual(BUILT_IN)
    await measure($)
    expect(seen.toasts.length).toBe(1)
    expect(slashed(seen.toasts[0]!)).toContain(CRITTER_DIR + name)
    expect(seen.toasts[0]).toContain(said)
    // 用量照常顯示。
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k / 1m')
    await ui.unmount()
    files[name] = { ...file, mtimeMs: 2 }
    await measure($)
    expect(seen.toasts.length).toBe(2)
  })
}

test('自訂圖片：一張壞掉時，只有那個狀態改用內建小動物', async ($, on) => {
  world(on, { files: { 'running.png': { data: GIF }, 'sleeping.gif': { data: GIF } } })
  await start($)
  const [running, sleeping] = await both($)
  expect(running).toBe(RUNNING)
  expect(sleeping).toContain('data:image/gif')
})

test('自訂圖片：另外放 target 時，執行中兩張圖一起追逐，閒置時不顯示 target', async ($, on) => {
  const seen = world(on, { files: { 'running.gif': { data: GIF }, 'target.png': { data: PNG } } })
  await start($)
  const [running, sleeping] = await both($)
  expect(running).toContain(`data:image/gif;base64,${GIF}`)
  expect(running).toContain(`data:image/png;base64,${PNG}`)
  expect(running).toContain('@keyframes su-flee')
  expect(running).toContain('preserveAspectRatio="xMidYMid meet"')
  expect(sleeping).toContain('data:image/gif')
  expect(sleeping.includes('data:image/png')).toBe(false)
  const reads = seen.reads.length
  await measure($)
  expect(await both($)).toEqual([running, sleeping])
  expect([seen.reads.length, seen.toasts]).toEqual([reads, []])
})

test('自訂圖片：只放 target 時，由內建小動物來追，閒置時照樣打瞌睡；拿掉後恢復原狀', async ($, on) => {
  const files: Files = { 'target.png': { data: PNG } }
  world(on, { files })
  await start($)
  const [running, sleeping] = await both($)
  expect(running).toContain(`data:image/png;base64,${PNG}`)
  expect(running).toContain('class="up"')
  expect(sleeping).toBe(SLEEPING)
  delete files['target.png']
  await measure($)
  expect(await both($)).toEqual(BUILT_IN)
})

test('自訂圖片：空間不夠寬時，自訂的主角停在原位、只隱藏 target；和內建小動物用相同的寬度判斷', () => {
  const narrow = (svg: string) => /@media \(max-width:(\d+)px\)\{((?:[^{}]*\{[^{}]*\})*)\}/.exec(svg)!.slice(1)
  const [limit, hidden] = narrow(RUNNING)
  expect(hidden).toBe('.all{display:none}')
  expect(narrow(chaseCustom('<image/>'))).toEqual([limit, hidden])
  const [customLimit, still] = narrow(chaseCustom('<image/>', '<svg/>'))
  expect(customLimit).toBe(limit)
  expect(still).toContain('.su-flee{display:none}')
  expect(still).toContain('.su-go{animation:none;')
  expect(still!.includes('.all')).toBe(false)
})

test('自訂圖片：target 不能用時，主角照常顯示，而且只提醒一次', async ($, on) => {
  const seen = world(on, { files: { 'running.gif': { data: GIF }, 'target.png': { data: GIF } } })
  await start($)
  await measure($)
  const [running, sleeping] = await both($)
  expect(running).toBe(sleeping)
  expect(running).toContain('data:image/gif')
  expect(seen.toasts.length).toBe(1)
  expect(slashed(seen.toasts[0]!)).toContain(`${CRITTER_DIR}target.png`)
})

test('自訂圖片：兩張加起來太大時，只顯示主角，而且只提醒一次', async ($, on) => {
  const big = (head: string) => ({ data: head.padEnd(80_000, 'A'), size: 60_000 })
  const seen = world(on, { files: { 'running.gif': big('R0lGODlh'), 'target.png': big('iVBORw0KGgo') } })
  await start($)
  await measure($)
  const [running, sleeping] = await both($)
  expect(running).toBe(sleeping)
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('加起來太大')
})

test('自訂圖片：Windows 從使用者資料夾讀取，不受 Git Bash 的 HOME 影響', async ($, on) => {
  const seen = world(on, { env: { OS: 'Windows_NT', USERPROFILE: 'C:\\home\\me', HOME: '/h/me' }, files: { 'running.gif': { data: GIF } } })
  await start($)
  expect(slashed(seen.reads[0]!)).toContain(`C:${CRITTER_DIR}running.gif`)
  expect((await both($))[0]).toContain('data:image/gif')
})

test('自訂圖片：有設定 CLAUDE_CONFIG_DIR 時從那裡讀取', async ($, on) => {
  const seen = world(on, { env: { HOME: '/h/me', CLAUDE_CONFIG_DIR: '/home/me/.claude' }, files: { 'running.gif': { data: GIF } } })
  await start($)
  expect(slashed(seen.reads[0]!)).toContain(`${CRITTER_DIR}running.gif`)
})

test('自訂圖片：終端機不畫、不讀檔也不提醒；之後從桌面版觀看時才讀取', async ($, on) => {
  const seen = world(on, { files: { 'running.png': { data: GIF }, 'sleeping.gif': { data: GIF } } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await measure($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Svg' })).toBeFalsy()
  await ui.unmount()
  expect([seen.toasts, seen.reads]).toEqual([[], []])
  await pictureOf($, false)
  await seen.clock.advance(1)
  expect((await pictureOf($, false)).source).toContain('data:image/gif')
})
