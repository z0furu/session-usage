import { expect, test } from 'claude-code/testing'

import { runOutsOf, runOutText } from './quota'

const HOUR = 3_600_000
const NOW = new Date(2026, 11, 25, 12, 0).getTime()
const limit = (kind: string, percentUsed: number, hoursLeft: number) => ({ kind, percentUsed, resetsAt: new Date(NOW + hoursLeft * HOUR).toISOString() })
const kinds = (...limits: any[]) => runOutsOf(limits, NOW).map(r => r.kind)

test('用平均速度估計用完的時間：2 小時用了 50%，再 2 小時就用完，比重置早 1 小時', () => {
  const [r] = runOutsOf([limit('five_hour', 50, 3)], NOW)
  expect(r).toEqual({ kind: 'five_hour', at: NOW + 2 * HOUR, reset: NOW + 3 * HOUR })
  expect(runOutText(r!, NOW)).toBe('⚠ 5 小時額度照目前速度，約 14:00 用完，比重置早 1 小時')
})
test('7 天額度不在今天用完時附上日期', () => {
  const [r] = runOutsOf([limit('seven_day', 50, 96)], NOW)
  expect(runOutText(r!, NOW)).toBe('⚠ 7 天額度照目前速度，約 12/28 12:00 用完，比重置早 1 天')
})
test('撐得到重置，或只早一點點，不提醒', () => {
  expect(kinds(limit('five_hour', 40, 3), limit('seven_day', 30, 96))).toEqual([])
  expect(kinds(limit('five_hour', 41, 3))).toEqual([])
})
test('剛重置、已經用完、還沒用、已經過了重置時間，都不估計', () => {
  expect(kinds(limit('five_hour', 20, 4.6), limit('five_hour', 100, 3), limit('five_hour', 0, 3), limit('five_hour', 90, -1))).toEqual([])
})
test('沒有額度資料、沒有重置時間或不認得的種類，都不估計', () => {
  expect(runOutsOf(undefined, NOW)).toEqual([])
  expect(kinds({ kind: 'five_hour', percentUsed: 90 }, limit('spend_limit', 90, 3))).toEqual([])
})
