import { card, fold, h, table } from '../dom.js'
import { cost as costOf, count, percent, tokens, usd } from '../format.js'
import { COST_KINDS, labelOf, modelLabel, modelSource, scopeOf } from '../summary.js'

const number = (label, of) => ({ label, of, isNumber: true })

export function render(root, state) {
  const { total, agents, official } = scopeOf(state.data.report, state.isChain)
  if (!total) return root.replaceChildren(card('費用', h('p', { class: 'muted' }, '估算 —　紀錄從未讀到。')))
  const most = Math.max(...Object.values(total.usdByKind), 1e-9)
  const unpriced = Object.entries(total.unpriced)
  const amountOf = kind => (kind === 'webSearch' ? `${count(total.webSearches)} 次` : tokens(total.tokens[kind]))
  const models = state.activity?.models ?? []
  const priced = agents.filter(a => a.totals).sort((a, b) => b.totals.usd - a.totals.usd)
  root.replaceChildren(
    card(
      '費用',
      h('p', { class: 'muted' }, `估算 ${costOf(total)}　`, official === null ? '紀錄裡沒有完整的官方計數。' : [`官方計數 ${usd(official)}。官方計數包含沒留在紀錄裡的背景請求，通常略高`, agents.some(a => a.kind === 'subprocess') && '；但不含另外開的 Claude 的費用', '。']),
      h(
        'div',
        { class: 'bars' },
        COST_KINDS.filter(([kind]) => total.usdByKind[kind] > 0 || total.tokens[kind] > 0).map(([kind, label]) => {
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
      models.length > 0 && fold(
        state,
        'cost-model',
        `依模型與 effort（${models.length}）`,
        table(
          [
            { label: '模型與 effort', of: m => modelLabel(m) },
            number('對話', m => count(m.turns)),
            number('請求', m => count(m.requests)),
            number('↑', m => tokens(m.up)),
            number('↓', m => tokens(m.down)),
            number('平均每次對話', m => usd(m.perTurn)),
            number('費用', m => (m.usd === null ? '未計價' : usd(m.usd))),
            number('占比', m => percent(m.usd !== null && total.usd > 0 ? m.usd / total.usd : null)),
            { label: '', of: m => modelSource(m) ?? '' },
          ],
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
