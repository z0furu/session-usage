export type BandPart = { id: string; tokens: number; color: string; isOpening: boolean }

/** 對話框上方 UI 的資料。沒有 `threshold` 代表自動壓縮已關閉。 */
export type Band = {
  sessionId: string
  tokens: number
  max: number
  threshold?: number
  parts: BandPart[]
  isStale: boolean
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'session-usage': { band: Band | null }
  }
}
