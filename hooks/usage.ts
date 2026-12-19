import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { PaneView } from '../types'
import { once } from './once'
import { ask } from './server'

// 面板的資料：面板開著時定期更新，關閉後停止。

export const PANE = 'session-usage'
export const EVENTS_SHOWN = 50
const POLL_MS = 3_000

const START: PaneView = { tab: 'overview', isChain: false, agent: '', kind: '', cursors: [], more: {}, open: [] }
const view = atom({ plugin: 'session-usage', key: 'view' } as const, START)
/** 資料放在模組變數（可能很大），這裡只記錄更新次數，讓面板知道要重畫。 */
const beat = atom({ plugin: 'session-usage', key: 'beat' } as const, 0)

type Part = { path: string; rev: string; body: any }
type Loaded = { sessionId: string; data?: { rev: string; report: any; band: any }; parts: Record<string, Part>; error?: string; readAt?: number }
let loaded: Loaded | undefined
let timer: Timer | undefined

/** 畫面讀取這裡之後，換分頁或資料更新都會重畫。 */
export async function viewOf($: EngineInterface): Promise<PaneView> {
  await read($, beat)
  return read($, view)
}

export const loadedFor = (sessionId: string): Loaded | undefined => (loaded?.sessionId === sessionId ? loaded : undefined)

/** 目前畫面需要的資料路徑。路徑不同的舊資料不會拿來顯示，避免混用兩種範圍的數字。 */
export function pathsOf(v: PaneView): Record<string, string> {
  const chain = `chain=${v.isChain ? 1 : 0}`
  const before = v.cursors.at(-1)
  const filters = [v.agent && `agent=${encodeURIComponent(v.agent)}`, v.kind && `kind=${encodeURIComponent(v.kind)}`, before && `before=${encodeURIComponent(before)}`]
  return {
    activity: `activity?${chain}`,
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
  if (loaded && loaded.sessionId !== sessionId) await update($, view, v => ({ ...START, tab: v.tab }))
  if (loaded?.sessionId !== sessionId) loaded = { sessionId, parts: {} }
  const now = loaded
  const paths = pathsOf(await read($, view))
  let isChanged = now.error !== undefined
  try {
    const next = await ask($, sessionId + (now.data ? `?rev=${now.data.rev}` : ''))
    if (next) {
      now.data = next
      isChanged = true
    }
    const { rev, report } = now.data!
    await Promise.all(
      Object.entries(report.isEmpty ? {} : paths).map(async ([name, path]) => {
        if (now.parts[name]?.rev === rev && now.parts[name]?.path === path) return
        now.parts[name] = { path, rev, body: await ask($, `${sessionId}/${path}`) }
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
  await update($, view, v => ({ ...v, ...change(v) }))
  await load($)
}
