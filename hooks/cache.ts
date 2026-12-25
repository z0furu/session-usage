import type { SessionPromptCache } from 'claude-code'

import type { CacheLeft } from '../types'
import { formatTokens } from './band'

// 快取還有多久過期。純函式，不碰檔案也不碰畫面。

const MINUTE = 60_000
/** 剩下幾分鐘時改用醒目的顏色。5 分鐘的快取本來就短，太早提醒等於一直提醒。 */
const SOON = { '1h': 5, '5m': 1 }

/** 沒有快取資料（例如舊版 Claude Code）時是 `undefined`。 */
export function cacheOf(cache: SessionPromptCache | undefined, now: number): CacheLeft | undefined {
  if (!cache) return undefined
  const tokens = cache.recacheTokens
  if (cache.expiresAt === undefined) return !cache.isWarm && tokens ? { minutes: 0, isSoon: false, tokens } : undefined
  const minutes = Math.max(0, Math.ceil((cache.expiresAt - now) / MINUTE))
  return { minutes, isSoon: minutes > 0 && minutes <= SOON[cache.ttl], ...(tokens && { tokens }) }
}

/** 再過多久，畫面上的分鐘數會改變；已經過期或沒有資料時是 `undefined`。 */
export function nextChangeOf(cache: SessionPromptCache | undefined, now: number): number | undefined {
  const left = (cache?.expiresAt ?? 0) - now
  return left > 0 ? left - (Math.ceil(left / MINUTE) - 1) * MINUTE : undefined
}

export const cacheText = ({ minutes, tokens }: CacheLeft): string =>
  minutes > 0 ? `快取剩 ${minutes} 分` : `快取已過期${tokens ? `（重寫 ${formatTokens(tokens)}）` : ''}`
