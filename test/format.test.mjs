import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cost, duration, modelName, percent, time, tokens, usd } from '../web/format.js'

test('沒有資料時顯示 —，不顯示 0', () => {
  for (const format of [tokens, usd, duration, time, percent, modelName]) for (const none of [null, undefined, NaN]) assert.equal(format(none), '—')
})

test('token 數', () => {
  assert.deepEqual([0, 999, 1000, 309_600, 1_000_000, 14_998_081, 999_999].map(tokens), ['0', '999', '1.0k', '309.6k', '1m', '15.0m', '1m'])
})

test('金額', () => {
  assert.deepEqual([0, 0.004, 0.01, 10.553, 1234.5].map(usd), ['$0.00', '<$0.01', '$0.01', '$10.55', '$1,234.50'])
})

test('時間長度', () => {
  assert.deepEqual([0, 900, 45_000, 200_000, 5_160_000, 3_600_000, 180_000_000].map(duration), ['0s', '<1s', '45s', '3m20s', '1h26m', '1h', '2d2h'])
})

test('模型名稱', () => {
  assert.deepEqual(['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-20250514', 'other'].map(modelName), ['Opus 5.5', 'Haiku 4.5', 'Opus 4', 'other'])
})

test('沒有價格的請求不能顯示成 0 元', () => {
  assert.equal(cost(null), '—')
  assert.equal(cost({ usd: 0, unpriced: {} }), '$0.00')
  assert.equal(cost({ usd: 0, unpriced: { x: 3 } }), '未計價')
  assert.equal(cost({ usd: 1.5, unpriced: { x: 3 } }), '$1.50＋')
})
