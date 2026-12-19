import type { SessionUsage } from 'claude-code'

import type { Band } from '../types'

// 把 Claude Code 的用量資料轉成上方 UI 要畫的內容。純函式，不碰檔案也不碰畫面。

const MARK_PERCENT = 0.4

export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`
  return n % 1_000_000 === 0 ? `${n / 1_000_000}m` : `${(n / 1_000_000).toFixed(1)}m`
}

/** 取得失敗，或同一個 session 的用量突然變成 0 時，沿用上次的數字並標示未更新。 */
export function bandOf(sessionId: string, usage: SessionUsage | undefined, previous: Band | null, now: number): Band | null {
  const held = previous?.sessionId === sessionId ? previous : null
  const breakdown = usage?.context.breakdown
  if (!breakdown || !(breakdown.rawMaxTokens > 0)) return held && { ...held, isStale: true }
  if (!(breakdown.totalTokens > 0)) return held && { ...held, isStale: true }
  const parts = breakdown.categories
    .filter(c => c.kind === 'used' && c.tokens > 0)
    .map(c => ({ id: c.id ?? c.name, tokens: c.tokens, color: c.color, isOpening: c.id !== 'messages' }))
  return {
    sessionId,
    tokens: breakdown.totalTokens,
    max: breakdown.rawMaxTokens,
    ...(breakdown.isAutoCompactEnabled && breakdown.autoCompactThreshold ? { threshold: breakdown.autoCompactThreshold } : {}),
    parts: [...parts.filter(p => p.isOpening), ...parts.filter(p => !p.isOpening)],
    isStale: false,
    at: now,
  }
}

export function lineOf(band: Band): string {
  const used = `${formatTokens(band.tokens)} / ${formatTokens(band.max)}`
  const stale = band.isStale ? ' · 未更新' : ''
  if (band.threshold === undefined) return `${used} · 自動壓縮已關閉${stale}`
  const room = band.threshold - band.tokens
  const said = room >= 0 ? `距離自動壓縮還有 ${formatTokens(room)}` : `已超過自動壓縮位置 ${formatTokens(-room)}`
  return `${used} · ${said}（${formatTokens(band.threshold)} 時觸發）${stale}`
}

export const isNear = (band: Band): boolean => band.threshold !== undefined && band.threshold - band.tokens < band.max * 0.1

/** 長條每一段的寬度。分類是估計值，所以依比例縮放到實際用量。 */
export function widthsOf(band: Band): { id: string; color: string; percent: number }[] {
  const hasMark = band.threshold !== undefined
  const room = 100 - (hasMark ? MARK_PERCENT : 0)
  const used = Math.min(room, (band.tokens / band.max) * 100)
  const sum = band.parts.reduce((n, p) => n + p.tokens, 0)
  const parts = sum > 0 ? band.parts.map(p => ({ id: p.id, color: p.color, percent: (p.tokens / sum) * used })) : [{ id: 'used', color: 'permission', percent: used }]
  if (!hasMark) return [...parts, { id: 'free', color: 'inactive', percent: room - used }]
  const mark = Math.max(used, Math.min(room, ((band.threshold ?? 0) / band.max) * 100))
  return [...parts, { id: 'free', color: 'inactive', percent: mark - used }, { id: 'threshold', color: 'error', percent: MARK_PERCENT }, { id: 'buffer', color: 'error', percent: room - mark }]
}

/** 把寬度換成整數格數，總和固定為 `total`；自動壓縮的記號固定一格。 */
export function cellsOf(band: Band, total: number): { id: string; color: string; cells: number }[] {
  const widths = widthsOf(band)
  const marks = widths.filter(w => w.id === 'threshold').length
  const rest = widths.filter(w => w.id !== 'threshold')
  const sum = rest.reduce((n, w) => n + w.percent, 0) || 1
  const exact = rest.map(w => ({ ...w, exact: (w.percent / sum) * (total - marks) }))
  const cells = new Map(exact.map(w => [w.id, Math.floor(w.exact)]))
  let left = total - marks - [...cells.values()].reduce((n, c) => n + c, 0)
  for (const w of [...exact].sort((a, b) => (b.exact % 1) - (a.exact % 1))) {
    if (left-- <= 0) break
    cells.set(w.id, (cells.get(w.id) ?? 0) + 1)
  }
  return widths.map(w => ({ id: w.id, color: w.color, cells: w.id === 'threshold' ? 1 : (cells.get(w.id) ?? 0) }))
}
