import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Ledger } from '../core/ledger.mjs'
import { assistant, user } from './helpers.mjs'

const at = n => `2026-12-19T00:00:0${n}.000Z`
const boundary = (n, more) => ({ type: 'system', subtype: 'compact_boundary', uuid: `c${n}`, timestamp: at(n), compactMetadata: { trigger: 'auto', preTokens: 900, postTokens: 50 }, ...more })
const of = (...batches) => {
  const ledger = new Ledger()
  for (const rows of batches) ledger.add(rows)
  return ledger
}

test('同一個請求寫成多行只算一次，採用最後一行', () => {
  const rows = [1, 2, 3].map(output_tokens => assistant({ id: 'm1', usage: { output_tokens } }))
  for (const ledger of [of(rows), of(rows.slice(0, 1), rows.slice(1))]) {
    const t = ledger.totals()
    assert.deepEqual([t.requests, t.up, t.down], [1, 111, 3])
  }
})

test('快取寫入依保存時間分開，沒有明細時算 5 分鐘', () => {
  const t = of([
    assistant({ id: 'a', usage: { cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 70 } } }),
    assistant({ id: 'b', usage: { cache_creation_input_tokens: 100 } }),
  ]).totals()
  assert.deepEqual(t.tokens, { input: 2, cacheRead: 20, cacheWrite5m: 130, cacheWrite1h: 70, output: 2000 })
  assert.deepEqual([t.up, t.down], [222, 2000])
})

test('合成訊息與看不懂的紀錄都忽略', () => {
  const ledger = of([
    assistant({ id: 's', model: '<synthetic>' }), assistant({ id: 'n', usage: null }),
    { type: 'assistant' }, { type: 'assistant', message: { id: 'x', model: 'claude-opus-5-5', usage: {} } },
    { type: 'assistant', message: 'text' }, { type: 'future-kind', usage: 5 }, {}, { type: 'system', subtype: 'compact_boundary' },
    { type: 'cost-state' }, user({ text: 'hi' }),
  ])
  const t = ledger.totals()
  assert.deepEqual([t.requests, t.up, t.down, t.usd], [1, 0, 0, 0])
})

test('壓縮後總數不減少，可以只看壓縮之後', () => {
  const ledger = of([assistant({ id: 'a', ts: at(1) }), boundary(2), boundary(2), assistant({ id: 'b', ts: at(3) })])
  assert.deepEqual(ledger.compactions, [{ ts: at(2), trigger: 'auto', pre: 900, post: 50 }])
  assert.equal(ledger.totals().requests, 2)
  assert.equal(ledger.totals(ledger.compactions.at(-1).ts).requests, 1)
})

test('顧問模型另外計價，不增加請求數', () => {
  const row = assistant({
    id: 'a', model: 'claude-sonnet-5-5',
    usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0, iterations: [
      { type: 'message', input_tokens: 9, output_tokens: 9 },
      { type: 'advisor_message', model: 'claude-opus-5-5', input_tokens: 1_000_000, output_tokens: 1_000_000 },
    ] },
  })
  const t = of([row], [row]).totals()
  assert.equal(t.requests, 1)
  assert.ok(Math.abs(t.usd - 24) < 1e-9)
  assert.equal(t.byModel['claude-opus-5-5'].requests, 0)
  assert.equal(t.byModel['claude-sonnet-5-5'].requests, 1)
})

test('官方計數：同一次執行取最大，不同次執行相加', () => {
  const cost = (startTime, totalCostUSD) => ({ type: 'cost-state', startTime, totalCostUSD })
  assert.equal(of([assistant({ id: 'a' })]).officialUsd, null)
  assert.equal(of([cost(1, 2), cost(1, 5), cost(2, 1)], [cost(1, 4)]).officialUsd, 6)
})

test('沒有價格的模型列出請求數，不當成 0 元', () => {
  const t = of([assistant({ id: 'a', model: 'claude-new' }), assistant({ id: 'b' })]).totals()
  assert.deepEqual(t.unpriced, { 'claude-new': 1 })
  assert.equal(t.byModel['claude-new'].usd, null)
  assert.ok(t.usd > 0)
})

test('費用依種類相加等於總費用', () => {
  const t = of([assistant({ id: 'a', usage: { server_tool_use: { web_search_requests: 2 } } }), assistant({ id: 'b' })]).totals()
  assert.equal(t.webSearches, 2)
  assert.ok(Math.abs(Object.values(t.usdByKind).reduce((a, b) => a + b, 0) - t.usd) < 1e-12)
  assert.ok(Math.abs(t.usdByKind.webSearch - 0.02) < 1e-12)
})

test('重設後從零開始', () => {
  const ledger = of([assistant({ id: 'a' }), boundary(2), { type: 'cost-state', startTime: 1, totalCostUSD: 1 }])
  ledger.reset()
  assert.deepEqual([ledger.totals().requests, ledger.compactions, ledger.officialUsd], [0, [], null])
})
