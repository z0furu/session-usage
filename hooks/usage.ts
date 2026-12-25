import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { PaneView } from '../types'
import { once } from './once'
import { ask } from './server'

// 面板的資料：面板開著時定期更新，關閉後停止。

export const PANE = 'session-usage'
export const EVENTS_SHOWN = 50
const POLL_MS = 3_000

/** 累計最多多久重讀一次。別的 session 也會讓它變動，不能只看目前這個 session。 */
const HISTORY_MS = 30_000

/** 官方建議多久重讀一次。本機程式也保留同樣久。 */
const ADVICE_MS = 10 * 60_000

const START: PaneView = { tab: 'overview', days: 30, by: 'usd', isChain: false, agent: '', kind: '', cursors: [], more: {}, open: [] }
const view = atom({ plugin: 'session-usage', key: 'view' } as const, START)
/** 資料放在模組變數（可能很大），這裡只記錄更新次數，讓面板知道要重畫。 */
const beat = atom({ plugin: 'session-usage', key: 'beat' } as const, 0)

type Part = { path: string; rev: string; body: any }
type Loaded = { sessionId: string; data?: { rev: string; version?: string; report: any; band: any }; parts: Record<string, Part>; error?: string; readAt?: number }
let loaded: Loaded | undefined
let timer: Timer | undefined

type Advice = { period: string; items: { share: number; text: string }[] }
let advice: { readAt: number; said: Advice | null } | undefined
/** 官方建議；還沒讀到或沒有時是 `null`。 */
export const adviceNow = (): Advice | null => advice?.said ?? null

/** 畫面讀取這裡之後，換分頁或資料更新都會重畫。 */
export async function viewOf($: EngineInterface): Promise<PaneView> {
  await read($, beat)
  return current($)
}

/** 舊版存下的內容可能缺少新的欄位，用預設值補上。 */
async function current($: EngineInterface): Promise<PaneView> {
  return { ...START, ...(await read($, view)) }
}

export const loadedFor = (sessionId: string): Loaded | undefined => (loaded?.sessionId === sessionId ? loaded : undefined)

/** 目前畫面需要的資料路徑，除了 `history` 都屬於目前的 session。路徑不同的舊資料不會拿來顯示，避免混用兩種範圍的數字。 */
export function pathsOf(v: PaneView): Record<string, string> {
  const chain = `chain=${v.isChain ? 1 : 0}`
  const before = v.cursors.at(-1)
  const filters = [v.agent && `agent=${encodeURIComponent(v.agent)}`, v.kind && `kind=${encodeURIComponent(v.kind)}`, before && `before=${encodeURIComponent(before)}`]
  return {
    activity: `activity?${chain}`,
    ...(v.tab === 'history' && { history: `history?days=${v.days}` }),
    ...(v.tab === 'tools' && { files: `files?${chain}` }),
    ...(v.tab === 'events' && { events: ['events?limit=' + EVENTS_SHOWN, chain, ...filters.filter(Boolean)].join('&') }),
  }
}

const loading = once()
export function load($: EngineInterface): Promise<void> {
  return loading(() => loadOnce($))
}

async function loadOnce($: EngineInterface) {
  const sessionId = await $.session.id()
  if (loaded && loaded.sessionId !== sessionId) await update($, view, v => ({ ...START, tab: v.tab, days: v.days ?? START.days, by: v.by ?? START.by }))
  if (loaded?.sessionId !== sessionId) loaded = { sessionId, parts: {} }
  const now = loaded
  const paths = pathsOf(await current($))
  let isChanged = now.error !== undefined
  try {
    const next = await ask($, `session/${sessionId}` + (now.data ? `?rev=${now.data.rev}` : ''))
    if (next) {
      now.data = next
      isChanged = true
    }
    const { rev: sessionRev, report } = now.data!
    const historyRev = String(Math.floor((await $.clock.now()) / HISTORY_MS))
    await Promise.all(
      Object.entries(report.isEmpty ? {} : paths).map(async ([name, path]) => {
        const isHistory = name === 'history'
        const rev = isHistory ? historyRev : sessionRev
        if (now.parts[name]?.rev === rev && now.parts[name]?.path === path) return
        now.parts[name] = { path, rev, body: await ask($, isHistory ? path : `session/${sessionId}/${path}`) }
        isChanged = true
      }),
    )
    now.error = undefined
    now.readAt = await $.clock.now()
  } catch (error) {
    now.error = reasonOf(error)
    isChanged = true
  }
  if (isChanged) await update($, beat, n => n + 1)
  // 要執行官方指令，比較慢，所以不讓其他內容等它。
  if (now.error === undefined) void loadAdvice($)
}

async function loadAdvice($: EngineInterface) {
  const readAt = await $.clock.now()
  if (advice && readAt - advice.readAt < ADVICE_MS) return
  advice = { readAt, said: advice?.said ?? null }
  const body = await ask($, 'advice').catch(() => null)
  advice = { readAt, said: body?.advice ?? null }
  await update($, beat, n => n + 1)
}

/** 外掛 API 丟出的錯誤會帶一長串來源，只留下最後的原因。 */
function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.includes('$.http.fetch') ? '連不上本機程式' : text
}

async function tick($: EngineInterface) {
  const isOpen = (await $.ui.panes().catch(() => [])).some(p => p.id === PANE)
  if (!isOpen) {
    timer?.cancel()
    timer = undefined
    return
  }
  // 重新啟動也失敗時不一直重試，由使用者按「重試」。
  if (loaded?.error === undefined) await load($)
}

/** 開始更新，並立刻讀取一次。 */
export function watch($: EngineInterface): Promise<void> {
  timer ??= $.clock.every(POLL_MS, () => void tick($))
  return load($)
}

export const isWatching = () => timer !== undefined

export async function show($: EngineInterface, change: (v: PaneView) => Partial<PaneView>) {
  await update($, view, v => ({ ...START, ...v, ...change({ ...START, ...v }) }))
  await load($)
}
