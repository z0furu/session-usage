import { card, fold, h, table } from '../dom.js'
import { cost, count, percent, tokens, usd } from '../format.js'
import { openingLabel, openingNotes, scopeOf } from '../summary.js'

const about = n => (n > 0 ? `≈ ${tokens(n)}` : '')

export function render(root, state) {
  const opening = state.activity?.opening
  if (!opening) return root.replaceChildren()
  const { total } = scopeOf(state.data.report, state.isChain)
  const notes = openingNotes(opening, total)
  const most = Math.max(...opening.parts.map(p => p.usd ?? p.tokens ?? 0), 1e-9)
  const shareOf = x => percent(x.usd !== null && total?.usd > 0 ? x.usd / total.usd : null)
  const columns = [
    { label: '名稱', of: i => h('span', { class: 'name' }, i.names.length > 1 ? `${i.name}（${count(i.names.length)}）` : i.name) },
    { label: '大小', isNumber: true, of: i => about(i.tokens) },
    { label: '費用', isNumber: true, of: i => usd(i.usd) },
    { label: '占總費用', isNumber: true, of: shareOf },
    { label: '這次', of: i => (i.isUsed === null ? '' : i.isUsed ? '用過' : '沒用到') },
  ]
  root.replaceChildren(
    card(
      '開場內容的費用',
      h('p', { class: 'muted' }, `估算 ${cost(opening)}　${notes.about}`),
      h(
        'div',
        { class: 'bars' },
        opening.parts.map(p => [
          h('span', null, openingLabel(p.id)),
          h('span', { class: 'track' }, h('i', { style: { width: `${((p.usd ?? p.tokens ?? 0) / most) * 100}%`, background: 'var(--series-2)' } })),
          h('span', { class: 'number' }, p.usd === null ? '未計價' : usd(p.usd)),
          h('span', { class: 'number muted' }, shareOf(p)),
          h('span', { class: 'number muted' }, p.count ? `${count(p.count)} 個` : about(p.tokens)),
        ]),
      ),
      notes.unused && h('p', null, notes.unused),
      opening.parts.filter(p => p.items).map(p => fold(state, `opening-${p.id}`, `${openingLabel(p.id)}明細（${count(p.items.length)}）`, table(columns, p.items))),
    ),
  )
}
