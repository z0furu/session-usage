import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage, Timer } from 'claude-code'

import { addCommand, endedOf, finishSoon, isBusy, keepCommands, lookAtAgents } from './background'
import { bandOf, isNear, roomOf, segmentsOf, usedOf } from './band'
import { cacheOf, cacheText, nextChangeOf } from './cache'
import { dataDir } from './config'
import { HEIGHT, RUNNING, SLEEPING } from './critter'
import { customSource, lookAtPictures } from './custom'
import { once } from './once'
import { drawPane, meter } from './pane'
import { runOutText } from './quota'
import { PANE, watch } from './usage'

const band = atom({ plugin: 'session-usage', key: 'band' } as const, null)

/** 桌面版一列的高度（px）。 */
const ROW_PX = 20

const COMPACT_SETTLE_MS = 1_000

async function openPane($: EngineInterface) {
  const opened = await $.ui.open({ id: PANE, title: 'Session 用量', columns: 64 })
  if (opened.isPlaced) await watch($)
  else $.ui.toast(`這個畫面無法顯示用量面板：${opened.reason}`, { timeoutMs: 10_000 })
}

/** 開始對話前也量得到開場內容的大小，但那時還沒有「這個 session 的用量」可看。讀不到對話時視為已開始。 */
async function hasReply($: EngineInterface): Promise<boolean> {
  const recent = await $.session.messages({ last: 20 }).catch(() => undefined)
  return !Array.isArray(recent) || recent.some(m => m.role === 'assistant')
}

/** 到了估計用完的時間還沒用完，代表速度變慢了，要重新估計。 */
let recheck: Timer | undefined

/** 快取的倒數：分鐘數改變時才更新畫面，過期後停止。每次收到回覆，快取會重新計時。 */
let countdown: Timer | undefined
async function count($: EngineInterface, sessionId: string, usage: SessionUsage | undefined) {
  const now = await $.clock.now()
  const cache = cacheOf(usage?.promptCache, now)
  await update($, band, held => (held?.sessionId === sessionId ? { ...held, cache } : held))
  countdown?.cancel()
  const wait = nextChangeOf(usage?.promptCache, now)
  countdown = wait === undefined ? undefined : $.clock.after(wait, () => void recount($))
}
async function recount($: EngineInterface) {
  const sessionId = await $.session.id()
  await count($, sessionId, await $.session.usage().catch(() => undefined))
}

/** 終端機畫不出圖片，所以不讀自訂圖片的檔案。 */
let isDrawingPictures = false

const refreshing = once()
const looking = once()
/** 兩件事分開執行：讀取圖片出錯或太慢時，不影響用量。 */
async function refresh($: EngineInterface): Promise<void> {
  await Promise.all([refreshing(() => refreshOnce($)), isDrawingPictures && looking(() => lookAtPictures($))])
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
  await count($, sessionId, usage)
  const next = await read($, band)
  recheck?.cancel()
  recheck = undefined
  if (!next) return
  if (!next.isStale && next.runOuts.length > 0) recheck = $.clock.after(Math.min(...next.runOuts.map(r => r.at)) - now, () => void refresh($))
  const { runOuts: _, cache: __, ...snapshot } = next
  await $.fs.write(`${await dataDir($)}/context/${sessionId}.json`, JSON.stringify(snapshot))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    isDrawingPictures = e.surface !== 'terminal'
    await refresh($)
    await lookAtAgents($)
    return result
  })

  on('session.measure', async ($, e, next) => {
    await refresh($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await refresh($)
    else finishSoon($)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) await lookAtAgents($)
    return next(e)
  })

  on('classic.Stop', async ($, e, next) => {
    await keepCommands($, e.background_tasks)
    await lookAtAgents($)
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    const { backgroundTaskId: id, backgroundEndsWithFinalResponse: isBound } = (ran.result ?? {}) as { backgroundTaskId?: string; backgroundEndsWithFinalResponse?: true }
    // 會隨子代理一起結束的指令不會有結束通知，記了就停不下來。
    if (id && !isBound) await addCommand($, id)
    return ran
  })

  // 指令結束或被停止時都有通知，主對話閒置時也一樣。
  on('session.append', { door: 'queue' }, ($, e, next) => {
    for (const block of e.message.content) {
      const id = block.type === 'text' ? endedOf(block.text) : undefined
      if (id) finishSoon($, id)
    }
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
    let critter = null
    if (e.surface === 'desktop') {
      const { Svg } = $.ui.resolve(e)
      const isRunning = e.props.isWorking || (await isBusy($, now.sessionId))
      if (!isDrawingPictures) {
        // 在終端機開始的 session，也可能從桌面版觀看。
        isDrawingPictures = true
        $.clock.after(0, () => void refresh($))
      }
      const custom = await customSource($, isRunning)
      const doing = isRunning ? 'Claude 或背景工作執行中' : 'Claude 閒置'
      // `width={0}` 加上 `flexGrow`：只用剩下的空間，不會擠到兩邊的文字。圖的寬度會自動縮到外框的寬度。
      critter = (
        <Box width={0} minWidth={0} flexGrow={1} minHeight={HEIGHT / ROW_PX} overflow="hidden">
          <Svg
            source={custom ?? (isRunning ? RUNNING : SLEEPING)}
            alt={`${doing}${custom ? '（自訂圖片）' : isRunning ? '，小動物拿著網子追蟲' : '，小動物在打瞌睡'}`}
            width={4096}
            height={HEIGHT}
          />
        </Box>
      )
    }
    const open = () => openPane($)
    const { percent, size } = usedOf(now)
    // 舊版存下的資料沒有 `runOuts`。
    const runOuts = now.isStale ? [] : (now.runOuts ?? [])
    const at = await $.clock.now()
    // 工作中每個請求都會重新計時，倒數沒有意義。
    const cache = e.props.isWorking || now.isStale ? undefined : now.cache
    return (
      <Box flexDirection="column" gap="xs" width="100%">
        {/* 對話欄很窄時要換行：左邊的按鈕不會縮，不換行就會把右邊的文字和「詳情」推出框外。 */}
        <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" columnGap="md" rowGap="xs" width="100%">
          {/* 小動物和文字同一組，換行時才不會自己占一列。 */}
          <Box flexDirection="row" alignItems="center" gap="md" flexGrow={1} flexShrink={1} minWidth={0}>
            <Button plain key="line" onPress={open}>
              <Text weight="medium">Context {percent}</Text>
              <Text dimColor>{`  ${size}`}</Text>
            </Button>
            {critter}
          </Box>
          <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="sm" rowGap="xs" flexShrink={1} minWidth={0}>
            {cache && <Text dimColor={!cache.isSoon} color={cache.isSoon ? 'warning' : undefined} size="footnote" wrap="truncate-end">{cacheText(cache)}</Text>}
            <Text dimColor={!isNear(now)} color={isNear(now) ? 'error' : undefined} size="footnote" wrap="truncate-end">
              {`${isNear(now) ? '⚠ ' : ''}${roomOf(now)}`}
            </Text>
            <Button key="open" label="詳情" onPress={open} />
          </Box>
        </Box>
        {/* 不要放進 Button：舊版 Claude Code（例如 2.1.332）的按鈕只能放文字，放了 Box 就整段都不畫。 */}
        {meter({ Box }, segmentsOf(now, 100), e.surface === 'terminal')}
        {runOuts.map(r => <Text color="error" size="footnote" wrap="truncate-end">{runOutText(r, at)}</Text>)}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => drawPane($, e))
}
