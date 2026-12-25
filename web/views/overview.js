import { h } from '../dom.js'
import { cost, count, duration, percent, tokens, usd } from '../format.js'
import { ADVICE_TITLE, adviceLabel, adviceNote, AVOIDABLE_NONE, avoidableOf, avoidableTitle, summaryOf } from '../summary.js'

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

function avoidable(found, total) {
  if (found.items.length === 0) return h('p', { class: 'avoidable muted' }, AVOIDABLE_NONE)
  return h(
    'div',
    { class: 'card avoidable' },
    h('h2', null, avoidableTitle(found, total)),
    found.items.map(i => h('div', { class: 'saving' }, h('div', { class: 'row' }, h('span', null, i.title), h('b', { class: 'end number' }, usd(i.usd))), h('p', { class: 'muted' }, i.why))),
  )
}

function officialAdvice(advice) {
  return h(
    'div',
    { class: 'card avoidable' },
    h('h2', null, ADVICE_TITLE),
    advice.items.map(i => h('div', { class: 'row' }, h('span', null, adviceLabel(i.text)), h('b', { class: 'end number' }, `${i.share}%`))),
    h('p', { class: 'muted' }, adviceNote(advice)),
  )
}

export function render(root, state) {
  const { report, band } = state.data
  const { total, official, agentCount, cacheRatio, since, compactions, freed, turns, tools, away } = summaryOf(report, state.activity, state.isChain)
  const found = avoidableOf(state.activity, total)
  root.replaceChildren(
    ...(found ? [avoidable(found, total)] : []),
    ...(state.advice ? [officialAdvice(state.advice)] : []),
    h(
      'div',
      { class: 'tiles' },
      tile('累計 ↑ 送出', tokens(total?.up), `其中快取讀取 ${percent(cacheRatio)}`, since && `主代理上次壓縮後 ${tokens(since.up)}`),
      tile('累計 ↓ 產生', tokens(total?.down), since && `主代理上次壓縮後 ${tokens(since.down)}`),
      tile('估算費用', cost(total), `官方計數 ${usd(official)}`),
      tile('請求', count(total?.requests), `${count(tools)} 次工具呼叫`, `${count(agentCount)} 個代理`),
      tile('對話', count(turns)),
      tile('壓縮', compactions === null ? '—' : `${count(compactions)} 次`, compactions > 0 && `共釋放 ${tokens(freed)}`),
      tile('無人介入執行', duration(away?.longestMs), '最長一段', `中位數 ${duration(away?.medianMs)}`),
    ),
    ...(band ? [contextBar(band)] : []),
  )
}
