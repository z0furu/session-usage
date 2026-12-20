import { readFileSync } from 'node:fs'

const { models } = JSON.parse(readFileSync(new URL('./prices.json', import.meta.url), 'utf8'))
const PER_TOKEN = 1 / 1_000_000
const WEB_SEARCH_USD = 0.01
const US_RATE = 1.1

export const promptOf = t => t.input + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h

/** 去掉雲端平台的前綴和日期等後綴。剩下的名稱必須完全相符，新模型才不會套用到舊模型的價格。 */
const nameOf = model => model.replace(/^.*(?=claude-)/, '').replace(/(?:\[1m\]|-latest|[-@]\d{8}.*)$/, '')

/** 一個請求各種 token 的費用（美元）。沒有公布價格時回傳 `null`。 */
export function costOf({ model, tokens, webSearches, isFast, isUS }) {
  const price = models[nameOf(model)]
  if (!price || (isFast && !price.fast)) return null
  const base = price.long && promptOf(tokens) > price.long.above ? price.long : price
  const input = isFast ? price.fast.input : base.input
  const output = isFast ? price.fast.output : base.output
  const cacheRead = base.cacheRead * (input / base.input)
  const rate = PER_TOKEN * (isUS ? US_RATE : 1)
  return {
    input: tokens.input * input * rate,
    cacheRead: tokens.cacheRead * cacheRead * rate,
    cacheWrite5m: tokens.cacheWrite5m * input * 1.25 * rate,
    cacheWrite1h: tokens.cacheWrite1h * input * 2 * rate,
    output: tokens.output * output * rate,
    webSearch: webSearches * WEB_SEARCH_USD,
  }
}

/**
 * 一個請求最前面 `size` 個 token 的費用；沒有公布價格時回傳 `null`。
 * 快取只能從開頭連續讀取，所以開頭的內容依序是：快取讀取、快取寫入、一般輸入。
 */
export function prefixUsdOf(request, size) {
  const cost = costOf(request)
  if (!cost) return null
  const t = request.tokens
  let left = size
  let usd = 0
  for (const [tokens, price] of [[t.cacheRead, cost.cacheRead], [t.cacheWrite5m + t.cacheWrite1h, cost.cacheWrite5m + cost.cacheWrite1h], [t.input, cost.input]]) {
    const taken = Math.min(left, tokens)
    if (taken > 0) usd += (price * taken) / tokens
    left -= taken
  }
  return usd
}
