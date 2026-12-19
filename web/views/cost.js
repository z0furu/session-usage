import { card, fold, h, table } from '../dom.js'
import { cost as costOf, count, modelName, percent, tokens, usd } from '../format.js'
import { labelOf } from './agents.js'

const KINDS = [
  ['input', '輸入'],
  ['cacheRead', '快取讀取'],
  ['cacheWrite5m', '快取寫入（5 分鐘）'],
  ['cacheWrite1h', '快取寫入（1 小時）'],
  ['output', '輸出'],
  ['webSearch', '網頁搜尋'],
]
const upOf = t => t.input + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h
const number = (label, of) => ({ label, of, isNumber: true })

export function render(root, state) {
  const { report } = state.data
  const total = state.isChain ? report.chainTotal : report.total
  const agents = state.isChain ? report.chainAgents : report.agents
  const official = state.isChain ? report.chainOfficialUsd : report.officialUsd
  if (!total) return root.replaceChildren(card('費用', h('p', { class: 'muted' }, '估算 —　紀錄從未讀到。')))
  const most = Math.max(...Object.values(total.usdByKind), 1e-9)
  const unpriced = Object.entries(total.unpriced)
  const amountOf = kind => (kind === 'webSearch' ? `${count(total.webSearches)} 次` : tokens(total.tokens[kind]))
  const models = Object.entries(total.byModel).sort((a, b) => (b[1].usd ?? 0) - (a[1].usd ?? 0))
  const priced = agents.filter(a => a.totals).sort((a, b) => b.totals.usd - a.totals.usd)
  root.replaceChildren(
    card(
      '費用',
      h('p', { class: 'muted' }, `估算 ${costOf(total)}　`, official === null ? '紀錄裡沒有完整的官方計數。' : [`官方計數 ${usd(official)}。官方計數包含沒留在紀錄裡的背景請求，通常略高`, agents.some(a => a.kind === 'subprocess') && '；但不含子程序的費用', '。']),
      h(
        'div',
        { class: 'bars' },
        KINDS.filter(([kind]) => total.usdByKind[kind] > 0 || total.tokens[kind] > 0).map(([kind, label]) => {
          const cost = total.usdByKind[kind]
          return [
            h('span', null, label),
            h('span', { class: 'track' }, h('i', { style: { width: `${(cost / most) * 100}%` } })),
            h('span', { class: 'number' }, usd(cost)),
            h('span', { class: 'number muted' }, percent(total.usd > 0 ? cost / total.usd : null)),
            h('span', { class: 'number muted' }, amountOf(kind)),
          ]
        }),
      ),
      unpriced.length > 0 && h('p', { class: 'notice' }, `未計價（沒有公布價格，不含在估算內）：${unpriced.map(([m, n]) => `${m} ${n} 個請求`).join('、')}`),
      fold(
        state,
        'cost-model',
        `依模型（${models.length}）`,
        table(
          [{ label: '模型', of: ([m]) => modelName(m) }, number('請求', ([, t]) => count(t.requests)), number('↑', ([, t]) => tokens(upOf(t.tokens))), number('↓', ([, t]) => tokens(t.tokens.output)), number('費用', ([, t]) => (t.usd === null ? '未計價' : usd(t.usd)))],
          models,
        ),
      ),
      fold(
        state,
        'cost-agent',
        `依代理（${priced.length}）`,
        table([{ label: '代理', of: a => labelOf(a) }, number('費用', a => costOf(a.totals)), number('占比', a => percent(total.usd > 0 ? a.totals.usd / total.usd : null))], priced),
      ),
    ),
  )
}
