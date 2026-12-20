import { card, fold, h, table } from '../dom.js'
import { cost, count, rebuild, time, tokens } from '../format.js'

const SHOWN = 10
const COLUMNS = [
  { label: '對話', of: t => h('span', { class: 'name clamp' }, t.n === 0 ? '第一次輸入之前' : `${t.n}. ${t.text}`) },
  { label: '時間', of: t => h('span', { class: 'nowrap' }, time(t.ts)) },
  { label: '請求', isNumber: true, of: t => count(t.requests) },
  { label: '工具呼叫', isNumber: true, of: t => count(t.tools) },
  { label: '↑', isNumber: true, of: t => tokens(t.up) },
  { label: '↓', isNumber: true, of: t => tokens(t.down) },
  { label: '費用', isNumber: true, of: t => h('span', null, cost(t), t.rebuilt && h('small', null, ` ${rebuild(t.rebuilt)}`)) },
]

export function render(root, state) {
  const turns = state.activity?.turns
  if (!turns) return root.replaceChildren()
  const rows = turns.toReversed()
  root.replaceChildren(
    card(
      `對話紀錄（${turns.filter(t => t.n > 0).length}）`,
      rows.length > 0 ? table(COLUMNS, rows.slice(0, SHOWN)) : h('p', { class: 'muted' }, '還沒有輸入。'),
      rows.length > SHOWN && fold(state, 'turns-rest', `較早的 ${rows.length - SHOWN} 次對話`, table(COLUMNS, rows.slice(SHOWN))),
    ),
  )
}
