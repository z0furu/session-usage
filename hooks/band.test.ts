import { expect, test } from 'claude-code/testing'

import { bandOf, formatTokens, isNear, roomOf, segmentsOf, usedOf } from './band'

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
  const band = bandOf('s', usage(), null, 1)!
  expect(usedOf(band)).toEqual({ percent: '31%', size: '309.6k / 1m' })
  expect(roomOf(band)).toBe('還有 657.4k 才自動壓縮')
})
test('超過自動壓縮位置時說明超過多少', () => {
  expect(roomOf(bandOf('s', usage({ totalTokens: 970_000 }), null, 1)!)).toBe('已超過自動壓縮位置 3.0k')
})
test('自動壓縮關閉', () => {
  expect(roomOf(bandOf('s', usage({ isAutoCompactEnabled: false }), null, 1)!)).toBe('自動壓縮已關閉')
})
test('取得失敗時保留上次數字並標示', () => {
  const old = bandOf('s', usage(), null, 1)
  const next = bandOf('s', undefined, old, 2)!
  expect(next.tokens).toBe(309_600)
  expect(next.isStale).toBe(true)
  expect(roomOf(next)).toMatch(/^未更新 · /)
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
test('長條總長固定，每一段都是整數，分類估計值超過用量時也一樣', () => {
  const big = { categories: [category('system_prompt', 900_000), category('messages', 900_000)] }
  for (const over of [{}, { isAutoCompactEnabled: false }, { totalTokens: 999_000 }, { totalTokens: 1 }, { totalTokens: 2_000_000 }, { categories: [] }, big]) {
    for (const total of [20, 60, 100]) {
      const all = segmentsOf(bandOf('s', usage(over), null, 1)!, total)
      expect(all.reduce((n, x) => n + x.cells, 0)).toBe(total)
      expect(all.every(x => Number.isInteger(x.cells) && x.cells > 0)).toBe(true)
    }
  }
})
test('長條依序是開場內容、對話、可用空間、自動壓縮之後的空間', () => {
  expect(segmentsOf(bandOf('s', usage(), null, 1)!, 100)).toEqual([{ id: 'opening', cells: 5 }, { id: 'messages', cells: 26 }, { id: 'free', cells: 66 }, { id: 'buffer', cells: 3 }])
})
test('數字縮寫', () => {
  expect([0, 999, 1000, 309_600, 1_000_000, 12_430_000].map(formatTokens)).toEqual(['0', '999', '1.0k', '309.6k', '1m', '12.4m'])
})

test('開場內容附上各項目的大小：MCP 依伺服器、skill 依外掛合併，沒載入的不算', () => {
  const tool = (name: string, serverName: string, tokens: number, isLoaded = true) => ({ name, serverName, tokens, isLoaded })
  const band = bandOf('s', usage({
    categories: [category('mcp_tools', 300), category('mcp_tools_deferred', 999, 'deferred'), category('skills', 95), category('memory_files', 40), category('system_prompt', 10), category('messages', 5)],
    mcpTools: [tool('mcp__git_hub__a', 'git hub', 100), tool('mcp__git_hub__b', 'git hub', 150), tool('mcp__big__c', 'big', 50), tool('mcp__later__d', 'later', 999, false)],
    skills: { totalSkills: 3, includedSkills: 3, tokens: 90, skillFrontmatter: [{ name: 'kit:plan', source: 'plugin', pluginName: 'kit', tokens: 30 }, { name: 'kit:do', source: 'plugin', pluginName: 'kit', tokens: 20 }, { name: 'tidy', source: 'userSettings', tokens: 40 }, { name: 'init', source: 'built-in', tokens: 3 }, { name: 'loop', source: 'built-in', tokens: 2 }] },
    memoryFiles: [{ path: '/Users/me/p/CLAUDE.md', type: 'Project', tokens: 40 }],
  }), null, 1)!
  const itemsOf = (id: string) => band.parts.find(p => p.id === id)!.items
  expect(itemsOf('mcp_tools')).toEqual([{ key: 'git_hub', name: 'git hub', tokens: 250, names: ['a', 'b'] }, { key: 'big', name: 'big', tokens: 50, names: ['c'] }])
  expect(itemsOf('skills')).toEqual([{ key: 'kit', name: 'kit', tokens: 50, names: ['kit:plan', 'kit:do'] }, { key: 'tidy', name: 'tidy', tokens: 40, names: ['tidy'] }, { key: 'built-in', name: 'Claude Code 內建', tokens: 5, names: ['init', 'loop'] }])
  expect(itemsOf('memory_files')).toEqual([{ key: '/Users/me/p/CLAUDE.md', name: 'p/CLAUDE.md', tokens: 40, names: [] }])
  expect(itemsOf('system_prompt')).toBe(undefined)
  expect(itemsOf('messages')).toBe(undefined)
})

test('Windows 的 CLAUDE.md 也只顯示最後兩層路徑', () => {
  const band = bandOf('s', usage({ categories: [category('memory_files', 40)], memoryFiles: [{ path: 'C:\\Users\\me\\p\\CLAUDE.md', type: 'Project', tokens: 40 }] }), null, 1)!
  expect(band.parts[0].items!.map(i => i.name)).toEqual(['p/CLAUDE.md'])
})

test('沒有延後載入時，引擎標示未載入的 MCP 工具也都在 Context 裡，全部列出', () => {
  const mcpTools = [{ name: 'mcp__a__x', serverName: 'a', tokens: 100, isLoaded: true }, { name: 'mcp__b__y', serverName: 'b', tokens: 900, isLoaded: false }]
  const band = bandOf('s', usage({ categories: [category('mcp_tools', 1002)], mcpTools }), null, 1)!
  expect(band.parts[0].items!.map(i => [i.key, i.tokens])).toEqual([['b', 900], ['a', 100]])
})
test('明細加起來比分類少很多時，差額另外列出，不會默默漏掉', () => {
  const mcpTools = [{ name: 'mcp__a__x', serverName: 'a', tokens: 100, isLoaded: true }, { name: 'mcp__b__y', serverName: 'b', tokens: 900, isLoaded: false }]
  const band = bandOf('s', usage({ categories: [category('mcp_tools', 1000), category('mcp_tools_deferred', 50, 'deferred')], mcpTools }), null, 1)!
  expect(band.parts[0].items).toEqual([{ key: '', name: '其他（沒有明細）', tokens: 900, names: [] }, { key: 'a', name: 'a', tokens: 100, names: ['x'] }])
})
