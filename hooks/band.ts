import type { SessionUsage } from 'claude-code'

import type { Band } from '../types'

// 把 Claude Code 的用量資料轉成上方 UI 要畫的內容。純函式，不碰檔案也不碰畫面。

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

/** 左側的用量：`31%` 和 `309.6k / 1m`。 */
export const usedOf = (band: Band) => ({ percent: `${Math.round((band.tokens / band.max) * 100)}%`, size: `${formatTokens(band.tokens)} / ${formatTokens(band.max)}` })

/** 右側的說明：離自動壓縮還有多少。 */
export function roomOf(band: Band): string {
  const stale = band.isStale ? '未更新 · ' : ''
  if (band.threshold === undefined) return `${stale}自動壓縮已關閉`
  const room = band.threshold - band.tokens
  return stale + (room >= 0 ? `還有 ${formatTokens(room)} 才自動壓縮` : `已超過自動壓縮位置 ${formatTokens(-room)}`)
}

export const isNear = (band: Band): boolean => band.threshold !== undefined && band.threshold - band.tokens < band.max * 0.1

export type Segment = { id: 'opening' | 'messages' | 'free' | 'buffer'; cells: number }

/**
 * 長條的四段：開場內容、對話、可用空間、自動壓縮之後的空間。回傳整數格數，總和固定為 `total`。
 * 分類是估計值，所以依比例縮放到實際用量。
 */
export function segmentsOf(band: Band, total: number): Segment[] {
  const used = Math.min(1, band.tokens / band.max)
  const sum = band.parts.reduce((n, p) => n + p.tokens, 0)
  const opening = sum > 0 ? (band.parts.filter(p => p.isOpening).reduce((n, p) => n + p.tokens, 0) / sum) * used : 0
  const mark = band.threshold === undefined ? 1 : Math.max(used, Math.min(1, band.threshold / band.max))
  // 先算每一段的終點再取整數，長度相加一定等於總數。
  const ends = [opening, used, mark, 1].map(at => Math.round(at * total))
  // 用量再少也看得到一格。
  if (ends[1] === 0 && total > 1) ends[1] = 1
  ends[2] = Math.max(ends[1], ends[2])
  const ids = ['opening', 'messages', 'free', 'buffer'] as const
  return ids.map((id, n) => ({ id, cells: ends[n] - (ends[n - 1] ?? 0) })).filter(s => s.cells > 0)
}
