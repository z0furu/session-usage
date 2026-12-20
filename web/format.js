// 數字與時間的顯示方式。沒有資料一律是「—」，不能顯示成 0。
const NONE = '—'
const isNone = value => value === null || value === undefined || Number.isNaN(value)

export function tokens(n) {
  if (isNone(n)) return NONE
  if (n < 1000) return String(Math.round(n))
  if (n < 999_950) return `${(n / 1000).toFixed(1)}k`
  return `${(n / 1_000_000).toFixed(1)}m`.replace(/^1\.0m$/, '1m')
}

export function usd(n) {
  if (isNone(n)) return NONE
  if (n > 0 && n < 0.005) return '<$0.01'
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** 一份累計的費用。有未計價的請求時加上「＋」，全部未計價時不顯示金額。 */
export function cost(totals) {
  if (isNone(totals)) return NONE
  if (Object.keys(totals.unpriced).length === 0) return usd(totals.usd)
  return totals.usd > 0 ? `${usd(totals.usd)}＋` : '未計價'
}

/** 一次對話的重建快取：上一個請求之後隔了多久，又花了多少重新寫入。 */
export const rebuild = r => `重建快取 ${r.usd === null ? `${tokens(r.tokens)} token` : usd(r.usd)}（距上一個請求 ${duration(r.gapMs)}）`

export const count = n => (isNone(n) ? NONE : n.toLocaleString('en-US'))

export const percent = ratio => (isNone(ratio) ? NONE : ratio > 0 && ratio < 0.01 ? '<1%' : `${Math.round(ratio * 100)}%`)

export function duration(ms) {
  if (isNone(ms)) return NONE
  if (ms > 0 && ms < 1000) return '<1s'
  const s = Math.floor(ms / 1000)
  const parts = [[Math.floor(s / 86400), 'd'], [Math.floor(s / 3600) % 24, 'h'], [Math.floor(s / 60) % 60, 'm'], [s % 60, 's']]
  const first = parts.findIndex(([n]) => n > 0)
  if (first === -1) return '0s'
  return parts.slice(first, first + 2).filter(([n]) => n > 0).map(([n, unit]) => `${n}${unit}`).join('')
}

export function time(ts) {
  if (isNone(ts)) return NONE
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return NONE
  const isToday = date.toDateString() === new Date().toDateString()
  return date.toLocaleString('zh-TW', { ...(!isToday && { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

/** `claude-opus-5-5-20260901` → `Opus 5.5` */
export function modelName(model) {
  if (isNone(model)) return NONE
  const [, family, version] = /claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})?)(?!\d)/.exec(model) ?? []
  return family ? `${family[0].toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}` : model
}
