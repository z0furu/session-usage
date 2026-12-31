/** 開場內容裡的一個項目。`key` 和 `names` 用來比對這次有沒有用過。 */
export type BandItem = { key: string; name: string; tokens: number; names: string[] }

/** `color` 沒有用在畫面上，保留給讀取快照的網頁。`items` 由大到小，沒有明細時省略。 */
export type BandPart = { id: string; tokens: number; color: string; isOpening: boolean; items?: BandItem[] }

/** 照目前速度，會在重置前用完的額度。`at` 是估計用完的時間。 */
export type RunOut = { kind: string; at: number; reset: number }

/** 快取還有幾分鐘過期，0 是已經過期。`tokens` 是過期後下一個請求要重新寫入的量。 */
export type CacheLeft = { minutes: number; isSoon: boolean; tokens?: number }

/** 對話框上方 UI 的資料。沒有 `threshold` 代表自動壓縮已關閉。 */
export type Band = {
  sessionId: string
  tokens: number
  max: number
  threshold?: number
  parts: BandPart[]
  runOuts: RunOut[]
  cache?: CacheLeft
  isStale: boolean
  at: number
}

/** 主對話以外還在執行的工作。`commands` 是背景指令的 ID。 */
export type Background = { sessionId: string; commands: string[]; isAgentRunning: boolean }

/** 使用者自己放的圖片。沒有 `source` 代表不能用，改畫內建小動物。 */
export type Picture = { path: string; size: number; mtimeMs: number; source?: string }
/** `target` 是執行中被追的東西，`chase` 是合成好的追逐畫面。 */
export type Pictures = { running?: Picture; sleeping?: Picture; target?: Picture; chase?: string }

export type PaneTab = 'overview' | 'history' | 'agents' | 'tools' | 'turns' | 'events'

/** 面板目前顯示什麼。 */
export type PaneView = {
  tab: PaneTab
  /** 累計的天數，0 是全部。 */
  days: number
  /** 累計顯示費用或 Token 量。 */
  by: 'usd' | 'tokens'
  /** 包含 `/clear` 之前的段落。 */
  isChain: boolean
  /** 事件的篩選條件，空字串代表全部。 */
  agent: string
  kind: string
  /** 往前翻過的每一頁的起點，空陣列代表最新的一頁。 */
  cursors: string[]
  /** 各清單按過幾次「顯示更多」。 */
  more: Record<string, number>
  /** 展開的項目：總覽的區塊、各種明細、已完成的代理群組。 */
  open: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'session-usage': { band: Band | null; background: Background | null; pictures: Pictures | null; view: PaneView; beat: number }
  }
}
