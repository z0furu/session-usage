import { expect, test } from 'claude-code/testing'

import { bandOf, cellsOf, formatTokens, isNear, lineOf, widthsOf } from './band'

const category = (id: string, tokens: number, kind = 'used') => ({ id, name: id, tokens, color: 'permission', isDeferred: false, kind })
const usage = (over: Record<string, unknown> = {}) =>
  ({
    startedAt: 0,
    rateLimits: [],
    context: {
      window: 1_000_000,
      breakdown: {
        totalTokens: 309_600,
        rawMaxTokens: 1_000_000,
        autoCompactThreshold: 967_000,
        isAutoCompactEnabled: true,
        categories: [category('system_prompt', 50_000), category('messages', 259_600), category('free_space', 657_400, 'free'), category('autocompact_buffer', 33_000, 'buffer')],
        ...over,
      },
    },
  }) as any

test('文字顯示用量和距離自動壓縮的空間', () => {
  expect(lineOf(bandOf('s', usage(), null, 1)!)).toBe('309.6k / 1m · 距離自動壓縮還有 657.4k（967.0k 時觸發）')
})
test('超過自動壓縮位置時說明超過多少', () => {
  expect(lineOf(bandOf('s', usage({ totalTokens: 970_000 }), null, 1)!)).toBe('970.0k / 1m · 已超過自動壓縮位置 3.0k（967.0k 時觸發）')
})
test('自動壓縮關閉', () => {
  expect(lineOf(bandOf('s', usage({ isAutoCompactEnabled: false }), null, 1)!)).toBe('309.6k / 1m · 自動壓縮已關閉')
})
test('取得失敗時保留上次數字並標示', () => {
  const old = bandOf('s', usage(), null, 1)
  const next = bandOf('s', undefined, old, 2)!
  expect(next.tokens).toBe(309_600)
  expect(next.isStale).toBe(true)
  expect(lineOf(next)).toMatch(/ · 未更新$/)
})
test('同一個 session 突然變成 0，視為取得失敗', () => {
  const next = bandOf('s', usage({ totalTokens: 0 }), bandOf('s', usage(), null, 1), 2)!
  expect(next.tokens).toBe(309_600)
  expect(next.isStale).toBe(true)
})
test('換了 session 就不沿用舊數字', () => {
  expect(bandOf('new', undefined, bandOf('s', usage(), null, 1), 2)).toBe(null)
})
test('恢復後不再標示未更新', () => {
  const stale = bandOf('s', undefined, bandOf('s', usage(), null, 1), 2)
  expect(bandOf('s', usage(), stale, 3)!.isStale).toBe(false)
})
test('剩餘空間不到總量 10% 時示警', () => {
  expect(isNear(bandOf('s', usage({ totalTokens: 867_001 }), null, 1)!)).toBe(true)
  expect(isNear(bandOf('s', usage({ totalTokens: 867_000 }), null, 1)!)).toBe(false)
  expect(isNear(bandOf('s', usage({ totalTokens: 990_000, isAutoCompactEnabled: false }), null, 1)!)).toBe(false)
})
test('開場內容排在對話前面', () => {
  const band = bandOf('s', usage({ categories: [category('messages', 259_600), category('system_prompt', 50_000)] }), null, 1)!
  expect(band.parts.map(p => [p.id, p.isOpening])).toEqual([['system_prompt', true], ['messages', false]])
})
test('長條總寬固定為 100%，分類估計值超過用量時也一樣', () => {
  const big = { categories: [category('system_prompt', 900_000), category('messages', 900_000)] }
  for (const over of [{}, { isAutoCompactEnabled: false }, { totalTokens: 999_000 }, big]) {
    const widths = widthsOf(bandOf('s', usage(over), null, 1)!)
    expect(Math.round(widths.reduce((n, x) => n + x.percent, 0))).toBe(100)
    expect(widths.every(x => x.percent >= 0)).toBe(true)
  }
})
test('數字縮寫', () => {
  expect([0, 999, 1000, 309_600, 1_000_000, 12_430_000].map(formatTokens)).toEqual(['0', '999', '1.0k', '309.6k', '1m', '12.4m'])
})
test('換成整數格數時總和不變，自動壓縮的記號至少一格', () => {
  const band = bandOf('s', usage(), null, 1)!
  for (const total of [20, 60, 100]) {
    const cells = cellsOf(band, total)
    expect(cells.reduce((n, x) => n + x.cells, 0)).toBe(total)
    expect(cells.every(x => Number.isInteger(x.cells) && x.cells >= 0)).toBe(true)
    expect(cells.find(x => x.id === 'threshold')!.cells).toBe(1)
  }
})
