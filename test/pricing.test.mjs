import assert from 'node:assert/strict'
import { test } from 'node:test'

import { costOf, prefixUsdOf } from '../core/pricing.mjs'

const M = 1_000_000
const NONE = { input: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0 }
const ALL = { input: M, cacheRead: M, cacheWrite5m: M, cacheWrite1h: M, output: M }
const request = (model, tokens, more) => ({ id: 'x', ts: '', model, tokens: { ...NONE, ...tokens }, webSearches: 0, isFast: false, isUS: false, isAdvisor: false, ...more })
const near = (actual, expected) => {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort())
  for (const k in expected) assert.ok(Math.abs(actual[k] - expected[k]) < 1e-9, `${k}: ${actual[k]} ≠ ${expected[k]}`)
}

test('Opus 5.5 各種 token 的價格', () => {
  near(costOf(request('claude-opus-5-5', ALL)), { input: 4, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8, output: 20, webSearch: 0 })
})

test('Sonnet 5.5 的快取讀取是 0.10', () => {
  near(costOf(request('claude-sonnet-5-5', { cacheRead: M })), { input: 0, cacheRead: 0.1, cacheWrite5m: 0, cacheWrite1h: 0, output: 0, webSearch: 0 })
})

test('Opus 5.6 和 Sonnet 5.6 的價格', () => {
  near(costOf(request('claude-opus-5-6', ALL)), { input: 4, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8, output: 20, webSearch: 0 })
  near(costOf(request('claude-opus-5-6', ALL, { isFast: true })), { input: 8, cacheRead: 0.4, cacheWrite5m: 10, cacheWrite1h: 16, output: 40, webSearch: 0 })
  near(costOf(request('claude-sonnet-5-6', ALL)), { input: 2, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4, output: 10, webSearch: 0 })
})

test('Haiku 5.5 的提示超過 100,000 才用高價，快取也算在提示內', () => {
  assert.ok(Math.abs(costOf(request('claude-haiku-5-5', { input: 40_000, cacheRead: 60_000, output: M })).output - 0.5) < 1e-9)
  const long = costOf(request('claude-haiku-5-5', { input: 40_000, cacheRead: 60_000, cacheWrite5m: 1, output: M }))
  assert.ok(Math.abs(long.output - 2.5) < 1e-9)
  assert.ok(Math.abs(long.cacheRead - 0.003) < 1e-9)
})

test('帶日期的模型名稱使用最相符的價格', () => {
  assert.equal(costOf(request('claude-opus-5-5-20260901', { input: M })).input, 4)
  assert.equal(costOf(request('claude-opus-5-20260101', { input: M })).input, 5)
  assert.equal(costOf(request('claude-opus-4-20250514', { input: M })).input, 15)
  assert.equal(costOf(request('claude-opus-5-5[1m]', { input: M })).input, 4)
  assert.equal(costOf(request('us.anthropic.claude-haiku-4-5-20251001-v1:0', { input: M })).input, 1)
})

test('未知模型沒有價格，也不會套用相近模型的價格', () => {
  assert.equal(costOf(request('claude-new', ALL)), null)
  assert.equal(costOf(request('claude-opus-5-7', ALL)), null)
  assert.equal(costOf(request('claude-opus-4-9', ALL)), null)
})

test('快速模式依倍率計價，沒有公布快速價格的模型視為沒有價格', () => {
  near(costOf(request('claude-opus-5-5', ALL, { isFast: true })), { input: 8, cacheRead: 0.4, cacheWrite5m: 10, cacheWrite1h: 16, output: 40, webSearch: 0 })
  assert.equal(costOf(request('claude-sonnet-5-5', ALL, { isFast: true })), null)
})

test('美國區域的 token 乘 1.1，網頁搜尋每次 0.01 且不加乘', () => {
  near(costOf(request('claude-opus-5-5', { input: M }, { isUS: true, webSearches: 3 })), { input: 4.4, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0, webSearch: 0.03 })
})

test('開頭一段內容的費用，依快取讀取、快取寫入、一般輸入的順序計算', () => {
  const request = { model: 'claude-opus-5-5', webSearches: 0, tokens: { input: 1000, cacheRead: 10_000, cacheWrite5m: 0, cacheWrite1h: 20_000, output: 500 } }
  const near = (n, usd) => assert.ok(Math.abs(prefixUsdOf(request, n) - usd) < 1e-9, `${n}：${prefixUsdOf(request, n)}`)
  near(0, 0)
  near(5000, 0.001)
  near(10_000, 0.002)
  near(15_000, 0.002 + 0.04)
  near(30_500, 0.002 + 0.16 + 0.002)
  // 比整個請求還長時，最多就是整個請求的輸入費用，不含輸出。
  near(999_999, 0.002 + 0.16 + 0.004)
})

test('兩種快取寫入並存時依比例計算；沒有價格時是 null', () => {
  const tokens = { input: 0, cacheRead: 0, cacheWrite5m: 10_000, cacheWrite1h: 10_000, output: 0 }
  assert.ok(Math.abs(prefixUsdOf({ model: 'claude-opus-5-5', webSearches: 0, tokens }, 10_000) - (0.025 + 0.04)) < 1e-9)
  assert.equal(prefixUsdOf({ model: 'claude-none-9', webSearches: 0, tokens }, 10_000), null)
})
