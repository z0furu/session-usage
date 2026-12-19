import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { bandOf, cellsOf, isNear, lineOf } from './band'

const band = atom({ plugin: 'session-usage', key: 'band' } as const, null)

const NODE_MISSING = '找不到 Node.js 22 以上。請執行 brew install node，再按一次。'
const COMPACT_SETTLE_MS = 1_000
const NODE_PLACES = ['node', '/opt/homebrew/bin/node', '/usr/local/bin/node']

async function stdoutOf($: EngineInterface, argv: string[]): Promise<string | undefined> {
  const out = await $.process.run(argv, { timeoutMs: 15_000 }).catch(() => undefined)
  return out?.stdout.trim()
}

async function isNewEnough($: EngineInterface, node: string): Promise<boolean> {
  const major = /^v(\d+)\./.exec((await stdoutOf($, [node, '--version'])) ?? '')?.[1]
  return Number(major) >= 22
}

// 從 Dock 開啟的桌面版，PATH 通常沒有 Homebrew，所以依序找常見位置，最後問登入 shell。
async function findNode($: EngineInterface): Promise<string | null> {
  for (const node of NODE_PLACES) if (await isNewEnough($, node)) return node
  const found = (await stdoutOf($, ['/bin/zsh', '-lc', 'command -v node']))?.split('\n').at(-1)
  return found?.startsWith('/') && (await isNewEnough($, found)) ? found : null
}

async function openPage($: EngineInterface) {
  const node = await findNode($)
  if (!node) {
    $.ui.toast(NODE_MISSING, { timeoutMs: 10_000 })
    return
  }
  let reason = '沒有回應'
  try {
    const said = JSON.parse((await stdoutOf($, [node, `${$.plugin.root}/server/launch.mjs`, await $.session.id()])) ?? '')
    if (said.ok === true) return
    if (typeof said.reason === 'string') reason = said.reason
  } catch {
    // 沒有印出可讀的結果：照「沒有回應」說明。
  }
  $.ui.toast(`無法開啟用量網頁：${reason}`, { timeoutMs: 10_000 })
}

let running: Promise<void> | undefined
let isAskedAgain = false

/** 同一時間只更新一次；更新途中又有變動，就在結束後再更新一次。 */
function refresh($: EngineInterface): Promise<void> {
  if (running) {
    isAskedAgain = true
    return running
  }
  running = (async () => {
    do {
      isAskedAgain = false
      await refreshOnce($).catch(() => undefined)
    } while (isAskedAgain)
  })().finally(() => {
    running = undefined
  })
  return running
}

/** 開始對話前也量得到開場內容的大小，但那時還沒有「這個 session 的用量」可看。讀不到對話時視為已開始。 */
async function hasReply($: EngineInterface): Promise<boolean> {
  const recent = await $.session.messages({ last: 20 }).catch(() => undefined)
  return !Array.isArray(recent) || recent.some(m => m.role === 'assistant')
}

async function refreshOnce($: EngineInterface) {
  const sessionId = await $.session.id()
  // 已經顯示過就不再檢查：壓縮後可能暫時沒有 Claude 的回覆。
  if ((await read($, band))?.sessionId !== sessionId && !(await hasReply($))) {
    await update($, band, () => null)
    return
  }
  const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
  const now = await $.clock.now()
  await update($, band, previous => bandOf(sessionId, usage, previous, now))
  const next = await read($, band)
  if (!next) return
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${await $.env.get('HOME')}/.claude`
  await $.fs.write(`${config}/session-usage/context/${sessionId}.json`, JSON.stringify(next))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await refresh($)
    return result
  })

  on('session.measure', async ($, e, next) => {
    await refresh($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await refresh($)
    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    // 這個事件結束後對話才會換成壓縮後的內容，所以稍後再量。
    if (e.agentId === undefined && !result.skip) $.clock.after(COMPACT_SETTLE_MS, () => void refresh($))
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = await read($, band)
    if (e.props.hasSurvey || !now) return next(e)
    if (now.sessionId !== (await $.session.id())) {
      // `/clear` 之後還留著上一個 session 的數字：先不畫，更新後會重畫。
      $.clock.after(0, () => void refresh($))
      return next(e)
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    const open = () => openPage($)
    const isDesktop = e.surface !== 'terminal'
    const colorOf = (id: string, color: string) => (id === 'free' ? 'promptBorder' : color)
    const glyphOf = (id: string) => (id === 'free' ? '░' : id === 'threshold' ? '┃' : id === 'buffer' ? '▒' : '█')
    const cells = cellsOf(now, isDesktop ? 100 : Math.max(20, e.props.bodyColumns - 5)).filter(c => c.cells > 0)
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={isNear(now) ? 'error' : 'promptBorder'} paddingX={1} width="100%">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Button plain key="line" onPress={open}>
            <Text color={isNear(now) ? 'error' : 'text'}>{lineOf(now)}</Text>
          </Button>
          <Button key="open" label="開啟詳情" onPress={open} />
        </Box>
        <Button plain key="bar" label="Context 用量" onPress={open}>
          {isDesktop ? (
            <Box flexDirection="row" width="100%" height={0.5} backgroundColor="promptBorder">
              {cells.map(c => (
                <Box width={`${c.cells}%`} height="100%" backgroundColor={colorOf(c.id, c.color)} />
              ))}
            </Box>
          ) : (
            <Text wrap="truncate">
              {cells.map(c => (
                <Text color={colorOf(c.id, c.color)}>{glyphOf(c.id).repeat(c.cells)}</Text>
              ))}
            </Text>
          )}
        </Button>
      </Box>
    )
  })
}
