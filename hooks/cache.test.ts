import { expect, test } from 'claude-code/testing'

import { cacheOf, cacheText, nextChangeOf } from './cache'

const MINUTE = 60_000
const cache = (minutes: number, over = {}) => ({ isWarm: minutes > 0, expiresAt: minutes * MINUTE, ttl: '1h', recacheTokens: 309_600, ...over }) as any
const textOf = (c: any) => cacheText(cacheOf(c, 0)!)

test('不滿一分鐘算一分鐘，過期後顯示要重新寫入多少', () => {
  expect(textOf(cache(42))).toBe('快取剩 42 分')
  expect(textOf(cache(0.2))).toBe('快取剩 1 分')
  expect(textOf(cache(0))).toBe('快取已過期（重寫 309.6k）')
  expect(textOf(cache(-9, { recacheTokens: undefined }))).toBe('快取已過期')
  expect(textOf(cache(0, { expiresAt: undefined }))).toBe('快取已過期（重寫 309.6k）')
})
test('快過期才醒目：1 小時的剩 5 分鐘，5 分鐘的剩 1 分鐘', () => {
  expect([6, 5, 0].map(m => cacheOf(cache(m), 0)!.isSoon)).toEqual([false, true, false])
  expect([5, 1].map(m => cacheOf(cache(m, { ttl: '5m' }), 0)!.isSoon)).toEqual([false, true])
})
test('沒有快取資料，或沒有存過快取時不顯示', () => {
  expect(cacheOf(undefined, 0)).toBe(undefined)
  expect(cacheOf({ isWarm: false, ttl: '1h' }, 0)).toBe(undefined)
})
test('分鐘數改變時才更新，過期後停止', () => {
  expect([cache(42), cache(41.5), cache(0.2)].map(c => nextChangeOf(c, 0))).toEqual([MINUTE, MINUTE / 2, MINUTE / 5])
  expect([cache(0), undefined].map(c => nextChangeOf(c, 0))).toEqual([undefined, undefined])
})
