import { costOf, promptOf } from './pricing.mjs'

const count = value => (Number.isFinite(value) && value > 0 ? value : 0)
export const noTokens = () => ({ input: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0 })
export const noCost = () => ({ ...noTokens(), webSearch: 0 })
const addTo = (sum, more) => {
  for (const key in sum) sum[key] += more[key] ?? 0
}

function tokensOf(usage) {
  const written = count(usage.cache_creation_input_tokens)
  const cacheWrite1h = Math.min(written, count(usage.cache_creation?.ephemeral_1h_input_tokens))
  return {
    input: count(usage.input_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite5m: written - cacheWrite1h,
    cacheWrite1h,
    output: count(usage.output_tokens),
  }
}

/** 一個代理的累計。只會增加；只有紀錄檔被換掉時才由外部呼叫 `reset()`。 */
export class Ledger {
  constructor() {
    this.reset()
  }

  reset() {
    /** @type {Map<string, object>} 以 `message.id` 去除重複。 */
    this.requests = new Map()
    this.compactions = []
    this.#compactionIds = new Set()
    this.#official = new Map()
  }

  #compactionIds
  #official

  get officialUsd() {
    return this.#official.size > 0 ? [...this.#official.values()].reduce((a, b) => a + b, 0) : null
  }

  add(rows) {
    for (const row of rows) {
      if (row.type === 'assistant') this.#addRequest(row)
      else if (row.type === 'system' && row.subtype === 'compact_boundary') this.#addCompaction(row)
      else if (row.type === 'cost-state' && Number.isFinite(row.totalCostUSD)) {
        this.#official.set(row.startTime, Math.max(row.totalCostUSD, this.#official.get(row.startTime) ?? 0))
      }
    }
  }

  #addRequest(row) {
    const { id, model, usage } = row.message ?? {}
    if (typeof id !== 'string' || typeof model !== 'string' || model === '<synthetic>' || !usage || typeof usage !== 'object') return
    const known = this.requests.get(id)
    const base = {
      ts: known?.ts ?? row.timestamp ?? '',
      effort: typeof row.effort === 'string' ? row.effort : (known?.effort ?? null),
      isFast: usage.speed === 'fast',
      isUS: usage.inference_geo === 'us',
    }
    this.requests.set(id, { ...base, id, model, tokens: tokensOf(usage), webSearches: count(usage.server_tool_use?.web_search_requests), isAdvisor: false })
    const steps = Array.isArray(usage.iterations) ? usage.iterations : []
    for (const [n, step] of steps.entries()) {
      if (step?.type !== 'advisor_message') continue
      const advisorId = `${id}#${n}`
      this.requests.set(advisorId, { ...base, id: advisorId, model: step.model ?? row.advisorModel ?? 'unknown', effort: null, isFast: false, tokens: tokensOf(step), webSearches: 0, isAdvisor: true })
    }
  }

  #addCompaction(row) {
    const { trigger, preTokens, postTokens } = row.compactMetadata ?? {}
    if (!row.timestamp || this.#compactionIds.has(row.uuid)) return
    this.#compactionIds.add(row.uuid)
    this.compactions.push({ ts: row.timestamp, trigger: trigger ?? null, pre: count(preTokens), post: count(postTokens) })
  }

  /** 全部的累計；指定 `since` 時，只算那個時間之後的請求。 */
  totals(since = '') {
    const all = emptyTotals()
    for (const request of this.requests.values()) {
      if (since && request.ts <= since) continue
      const n = request.isAdvisor ? 0 : 1
      const cost = costOf(request)
      const usd = cost && Object.values(cost).reduce((a, b) => a + b, 0)
      const model = (all.byModel[request.model] ??= { requests: 0, tokens: noTokens(), usd: null })
      all.requests += n
      all.up += promptOf(request.tokens)
      all.down += request.tokens.output
      all.webSearches += request.webSearches
      addTo(all.tokens, request.tokens)
      model.requests += n
      addTo(model.tokens, request.tokens)
      if (cost) {
        all.usd += usd
        addTo(all.usdByKind, cost)
        model.usd = (model.usd ?? 0) + usd
      } else all.unpriced[request.model] = (all.unpriced[request.model] ?? 0) + 1
    }
    return all
  }
}

export const emptyTotals = () => ({ requests: 0, up: 0, down: 0, tokens: noTokens(), usd: 0, usdByKind: noCost(), unpriced: {}, webSearches: 0, byModel: {} })

/** 把幾份累計相加。 */
export function sumTotals(list) {
  const all = emptyTotals()
  for (const t of list) {
    for (const key of ['requests', 'up', 'down', 'usd', 'webSearches']) all[key] += t[key]
    addTo(all.tokens, t.tokens)
    addTo(all.usdByKind, t.usdByKind)
    for (const [model, n] of Object.entries(t.unpriced)) all.unpriced[model] = (all.unpriced[model] ?? 0) + n
    for (const [model, m] of Object.entries(t.byModel)) {
      const to = (all.byModel[model] ??= { requests: 0, tokens: noTokens(), usd: null })
      to.requests += m.requests
      addTo(to.tokens, m.tokens)
      if (m.usd !== null) to.usd = (to.usd ?? 0) + m.usd
    }
  }
  return all
}
