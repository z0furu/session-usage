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
function world(on: On, over: { run?: (argv: readonly string[]) => any; usage?: () => any; sid?: () => string; messages?: () => any } = {}) {
  const seen = { runs: [] as string[][], toasts: [] as string[], writes: [] as { path: string; data: string }[], clock: mock.clock(on, { now: 5 }) }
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
  test(`${surface}：顯示 Context 用量和開啟按鈕`, async ($, on) => {
    world(on)
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ key: 'line' }))?.text).toContain('309.6k / 1m · 距離自動壓縮還有 657.4k（967.0k 時觸發）')
    expect((await ui.find({ key: 'open' }))?.text).toContain('開啟詳情')
    expect(await ui.find({ key: 'bar' })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}：按下文字、長條或按鈕都會開啟目前的 session`, async ($, on) => {
    const seen = world(on)
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    for (const key of ['line', 'bar', 'open']) {
      seen.runs.length = 0
      await ui.press({ key })
      const launch = seen.runs.find(a => a.some(x => x.endsWith('/server/launch.mjs')))
      expect(launch?.at(-1)).toBe(SID)
    }
    expect(seen.toasts).toEqual([])
    await ui.unmount()
  })
}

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
  expect((await ui.find({ key: 'line' }))?.text).toMatch(/309\.6k .* 未更新/)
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

test('PATH 裡沒有 node 時使用 Homebrew 的 node', async ($, on) => {
  const seen = world(on, {
    run: argv => (argv[0] === 'node' ? { deny: 'spawn node ENOENT' } : undefined),
  })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'open' })
  expect(seen.runs.at(-1)?.[0]).toBe('/opt/homebrew/bin/node')
  await ui.unmount()
})

test('node 太舊就繼續找下一個', async ($, on) => {
  const seen = world(on, {
    run: argv => (argv[0] === 'node' && argv[1] === '--version' ? ran('v18.20.0\n') : undefined),
  })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'open' })
  expect(seen.runs.at(-1)?.[0]).toBe('/opt/homebrew/bin/node')
  await ui.unmount()
})

test('由登入 shell 找到其他位置的 node', async ($, on) => {
  const custom = '/Users/me/.nvm/versions/node/v22.1.0/bin/node'
  const seen = world(on, {
    run: argv => (argv[0] === '/bin/zsh' ? ran(`${custom}\n`) : argv[0] === custom ? undefined : { deny: 'ENOENT' }),
  })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'open' })
  expect(seen.runs.at(-1)?.[0]).toBe(custom)
  await ui.unmount()
})

test('找不到 node 時說明怎麼安裝', async ($, on) => {
  const seen = world(on, { run: () => ({ deny: 'ENOENT' }) })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'open' })
  expect(seen.toasts).toEqual(['找不到 Node.js 22 以上。請執行 brew install node，再按一次。'])
  await ui.unmount()
})

test('本機程式啟動失敗時顯示原因', async ($, on) => {
  const seen = world(on, {
    run: argv => (argv.includes('--version') ? undefined : ran('{"ok":false,"reason":"等不到本機程式回應"}\n', 1)),
  })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'open' })
  expect(seen.toasts[0]).toContain('等不到本機程式回應')
  await ui.unmount()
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
