import type { SessionRateLimit } from 'claude-code'

import type { RunOut } from '../types'

// 估計方案額度會不會在重置前用完。純函式，不碰檔案也不碰畫面。

const HOUR = 3_600_000
/** 只看方案的額度。閘道的 `spend_limit` 沒有固定長度，算不出速度。 */
const WINDOWS: Record<string, { name: string; ms: number }> = { five_hour: { name: '5 小時', ms: 5 * HOUR }, seven_day: { name: '7 天', ms: 7 * 24 * HOUR } }

/** 剛重置時用量少，差一點點就會差很多，所以先過了這個比例才估計。 */
const MIN_ELAPSED = 0.1
/** 只比重置早一點點時不提醒：估計本來就有誤差，提醒也會忽有忽無。 */
const MIN_EARLY = 0.05

/** 會在重置前用完的額度。速度是這一期開始到現在的平均；已經用完的由 Claude Code 自己說明。 */
export function runOutsOf(limits: readonly SessionRateLimit[] | undefined, now: number): RunOut[] {
  return (limits ?? []).flatMap(({ kind, percentUsed, resetsAt }) => {
    const window = WINDOWS[kind]
    const reset = Date.parse(resetsAt ?? '')
    if (!window || !(percentUsed > 0 && percentUsed < 100) || !(reset > now)) return []
    const elapsed = window.ms - (reset - now)
    if (elapsed < window.ms * MIN_ELAPSED) return []
    const at = now + (elapsed * (100 - percentUsed)) / percentUsed
    return reset - at >= window.ms * MIN_EARLY ? [{ kind, at, reset }] : []
  })
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 不是今天時附上日期。 */
function clockOf(at: number, now: number): string {
  const date = new Date(at)
  const isToday = date.toDateString() === new Date(now).toDateString()
  return `${isToday ? '' : `${date.getMonth() + 1}/${date.getDate()} `}${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function spanOf(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
  const parts = days > 0 ? [`${days} 天`, hours > 0 && `${hours} 小時`] : [hours > 0 && `${hours} 小時`, rest > 0 && `${rest} 分`]
  return parts.filter(Boolean).join(' ')
}

export const runOutText = ({ kind, at, reset }: RunOut, now: number): string =>
  `⚠ ${WINDOWS[kind]!.name}額度照目前速度，約 ${clockOf(at, now)} 用完，比重置早 ${spanOf(reset - at)}`
