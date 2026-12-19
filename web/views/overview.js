import { h } from '../dom.js'
import { cost, count, duration, percent, tokens, usd } from '../format.js'

const tile = (label, value, ...notes) => h('div', { class: 'tile' }, h('span', { class: 'label' }, label), h('strong', null, value), notes.filter(Boolean).map(n => h('span', { class: 'note' }, n)))

function contextBar(band) {
  const sum = band.parts.reduce((n, p) => n + p.tokens, 0) || 1
  const share = n => `${(n / band.max) * 100}%`
  const opening = (band.parts.filter(p => p.isOpening).reduce((n, p) => n + p.tokens, 0) / sum) * band.tokens
  const isNear = band.threshold !== undefined && band.threshold - band.tokens < band.max * 0.1
  const key = (color, label, n) => h('span', { class: 'key' }, h('i', { style: { background: `var(${color})` } }), `${label} ${tokens(n)}`)
  return h(
    'div',
    { class: 'context' },
    h(
      'div',
      { class: 'row' },
      h('span', { class: 'label' }, 'Context'),
      h('span', null, h('b', null, tokens(band.tokens)), ` / ${tokens(band.max)}（${percent(band.tokens / band.max)}）`, band.isStale && ' · 未更新'),
      h('span', { class: isNear ? 'end warn' : 'end muted' }, band.threshold === undefined ? '自動壓縮已關閉' : `${isNear ? '⚠ ' : ''}${tokens(band.threshold)} 時自動壓縮`),
    ),
    h(
      'div',
      { class: 'meter', role: 'img', 'aria-label': `Context 已使用 ${percent(band.tokens / band.max)}` },
      h('i', { style: { width: share(opening), background: 'var(--series-2)' } }),
      h('i', { style: { width: share(band.tokens - opening), background: 'var(--series-1)' } }),
      band.threshold !== undefined && h('b', { style: { left: share(band.threshold) } }),
    ),
    h('div', { class: 'keys' }, key('--series-2', '開場內容', opening), key('--series-1', '對話', band.tokens - opening)),
  )
}

export function render(root, state) {
  const { report, band } = state.data
  const total = state.isChain ? report.chainTotal : report.total
  const official = state.isChain ? report.chainOfficialUsd : report.officialUsd
  const compactions = state.isChain ? report.chainCompactions : report.compactions
  const agents = state.isChain ? report.chainAgents : report.agents
  const freed = compactions.reduce((n, c) => n + Math.max(0, c.pre - c.post), 0)
  const since = report.agents[0].sinceCompact
  // 沒讀到的紀錄算不出次數，顯示「—」，不能顯示 0。
  const hasMain = agents.some(a => a.kind === 'main' && a.totals)
  const activity = total && state.activity
  const away = activity?.away
  const turns = hasMain ? activity?.turns.filter(t => t.n > 0).length : null
  const tools = activity && agents.reduce((n, a) => n + (activity.counts[a.id]?.tools ?? 0), 0)
  root.replaceChildren(
    h(
      'div',
      { class: 'tiles' },
      tile('累計 ↑ 送出', tokens(total?.up), `其中快取讀取 ${percent(total?.up > 0 ? total.tokens.cacheRead / total.up : null)}`, since && `主代理上次壓縮後 ${tokens(since.up)}`),
      tile('累計 ↓ 產生', tokens(total?.down), since && `主代理上次壓縮後 ${tokens(since.down)}`),
      tile('估算費用', cost(total), `官方計數 ${usd(official)}`),
      tile('請求', count(total?.requests), `${count(tools)} 次工具呼叫`, `${count(agents.length)} 個代理`),
      tile('回合', count(turns)),
      tile('壓縮', hasMain ? `${count(compactions.length)} 次` : '—', compactions.length > 0 && `共釋放 ${tokens(freed)}`),
      tile('無人介入執行', duration(away?.longestMs), '最長一段', `中位數 ${duration(away?.medianMs)}`),
    ),
    ...(band ? [contextBar(band)] : []),
  )
}
