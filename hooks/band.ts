import type { SessionContextBreakdown, SessionUsage } from 'claude-code'

import type { Band, BandItem } from '../types'
import { runOutsOf } from './quota'

// 把 Claude Code 的用量資料轉成上方 UI 要畫的內容。純函式，不碰檔案也不碰畫面。

/** 引擎的分類和明細各自估算，會差一點點；超過這個比例才算漏掉。 */
const REST_RATIO = 0.1

export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`
  return n % 1_000_000 === 0 ? `${n / 1_000_000}m` : `${(n / 1_000_000).toFixed(1)}m`
}

/** 把同一個來源的項目合併，由大到小。 */
function itemsOf(list: BandItem[]): BandItem[] | undefined {
  const all = new Map<string, BandItem>()
  for (const { key, name, tokens, names } of list) {
    const sum = all.get(key)
    all.set(key, { key, name, tokens: (sum?.tokens ?? 0) + tokens, names: [...(sum?.names ?? []), ...names] })
  }
  return all.size > 0 ? [...all.values()].sort((a, b) => b.tokens - a.tokens) : undefined
}

/** 各分類的明細。MCP 依伺服器、skill 依外掛合併，因為停用時也是以它們為單位。 */
function detailsOf({ categories, mcpTools, skills, memoryFiles, systemTools, agents }: SessionContextBreakdown): Record<string, BandItem[] | undefined> {
  // 沒有延後載入時所有工具都在 Context 裡，這時引擎的 `isLoaded` 仍可能是 false，不能採用。
  const isOnDemand = categories.some(c => c.id === 'mcp_tools_deferred')
  return {
    mcp_tools: itemsOf((mcpTools ?? []).filter(t => t.isLoaded || !isOnDemand).map(t => {
      const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(t.name) ?? [, t.serverName, t.name]
      return { key: server!, name: t.serverName, tokens: t.tokens, names: [tool!] }
    })),
    skills: itemsOf((skills?.skillFrontmatter ?? []).map(s => {
      // 內建的 skill 無法停用，合併成一項，不列入「沒用到」。
      const key = s.source === 'built-in' ? 'built-in' : (s.pluginName ?? s.name)
      return { key, name: key === 'built-in' ? 'Claude Code 內建' : key, tokens: s.tokens, names: [s.name] }
    })),
    memory_files: itemsOf((memoryFiles ?? []).map(f => ({ key: f.path, name: f.path.split(/[\\/]/).slice(-2).join('/'), tokens: f.tokens, names: [] }))),
    system_tools: itemsOf((systemTools ?? []).map(t => ({ key: t.name, name: t.name, tokens: t.tokens, names: [] }))),
    custom_agents: itemsOf((agents ?? []).map(a => ({ key: a.agentType, name: a.agentType, tokens: a.tokens, names: [] }))),
  }
}

/** 明細比分類的大小少很多時，把差額列成一項，畫面上才不會看起來完整卻漏掉一塊。 */
function withRest(items: BandItem[] | undefined, tokens: number): BandItem[] | undefined {
  const rest = tokens - (items ?? []).reduce((n, i) => n + i.tokens, 0)
  if (!items || rest <= tokens * REST_RATIO) return items
  return [...items, { key: '', name: '其他（沒有明細）', tokens: rest, names: [] }].sort((a, b) => b.tokens - a.tokens)
}

/** 取得失敗，或同一個 session 的用量突然變成 0 時，沿用上次的數字並標示未更新。 */
export function bandOf(sessionId: string, usage: SessionUsage | undefined, previous: Band | null, now: number): Band | null {
  const held = previous?.sessionId === sessionId ? previous : null
  const breakdown = usage?.context.breakdown
  if (!breakdown || !(breakdown.rawMaxTokens > 0)) return held && { ...held, isStale: true }
  if (!(breakdown.totalTokens > 0)) return held && { ...held, isStale: true }
  const details = detailsOf(breakdown)
  const parts = breakdown.categories
    .filter(c => c.kind === 'used' && c.tokens > 0)
    .map(c => {
      const items = c.id && withRest(details[c.id], c.tokens)
      return { id: c.id ?? c.name, tokens: c.tokens, color: c.color, isOpening: c.id !== 'messages', ...(items && { items }) }
    })
  return {
    sessionId,
    tokens: breakdown.totalTokens,
    max: breakdown.rawMaxTokens,
    ...(breakdown.isAutoCompactEnabled && breakdown.autoCompactThreshold ? { threshold: breakdown.autoCompactThreshold } : {}),
    parts: [...parts.filter(p => p.isOpening), ...parts.filter(p => !p.isOpening)],
    runOuts: runOutsOf(usage.rateLimits, now),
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
