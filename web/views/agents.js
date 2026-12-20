import { card, h } from '../dom.js'
import { cost, count, modelName, tokens } from '../format.js'
import { labelOf, rowsOf, scopeOf, summaryOf } from '../summary.js'

function statusOf(a) {
  if (a.isStale) return h('span', { class: 'status stale' }, '⚠ 未更新')
  if (a.status === 'done') return h('span', { class: 'status done' }, '✓ 完成')
  if (a.status === 'running') return h('span', { class: 'status running' }, '● 執行中')
  return h('span', { class: 'status' }, a.kind === 'main' ? '閒置' : '沒有更新')
}

const COLUMNS = [
  ['模型', a => h('span', null, modelName(a.model), a.effort && h('small', null, ` ${a.effort}`))],
  ['請求', a => count(a.totals?.requests)],
  ['工具', (a, state) => count(a.isTotal ? summaryOf(state.data.report, state.activity, state.isChain).tools : a.totals && state.activity?.counts[a.id]?.tools)],
  ['↑', a => tokens(a.totals?.up)],
  ['↓', a => tokens(a.totals?.down)],
  ['費用', a => cost(a.totals)],
  ['Context', a => tokens(a.context)],
  ['派工／回報', (a, state) => sizeOf(state.activity?.handoffs[a.id])],
]
/** 合計列不顯示的欄位：相加沒有意義。 */
const NO_TOTAL = new Set(['模型', 'Context', '派工／回報'])

const sizeOf = size => (size ? `≈ ${tokens(size.dispatch)}／${tokens(size.report)}` : '')

const cells = (a, state) => COLUMNS.map(([label, of], n) => h('td', { class: n > 0 && 'number', 'data-label': label }, of(a, state)))

function agentRow(state, { agent: a, children, depth }) {
  const shells = state.activity?.counts[a.id]?.shells
  const note = [a.kind === 'subprocess' ? '另外開的 Claude' : a.kind === 'subagent' && a.name, children > 0 && `派出 ${children} 個`, shells > 0 && `${shells} 個背景 shell`].filter(Boolean).join(' · ')
  return h('tr', null, h('th', { scope: 'row', style: { '--depth': depth } }, h('span', { class: 'name' }, labelOf(a)), note && h('small', null, note)), ...cells(a, state), h('td', { 'data-label': '狀態' }, statusOf(a)))
}

function groupRow(state, { group, count: size, isOpen, depth }) {
  const toggle = () => {
    if (isOpen) state.open.delete(group)
    else state.open.add(group)
    state.redraw()
  }
  return h('tr', { class: 'group' }, h('th', { colspan: COLUMNS.length + 2, style: { '--depth': depth } }, h('button', { type: 'button', 'aria-expanded': String(isOpen), 'data-key': group, onclick: toggle }, `${isOpen ? '▾' : '▸'} 已完成 ${size} 個`)))
}

export function render(root, state) {
  const { agents, total: totals } = scopeOf(state.data.report, state.isChain)
  const total = { isTotal: true, totals, context: undefined }
  const rows = [...rowsOf(agents, group => state.open.has(group))]
  root.replaceChildren(
    card(
      `代理（${agents.length}）`,
      h(
        'table',
        { class: 'agents' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '代理'), COLUMNS.map(([label], n) => h('th', { scope: 'col', class: n > 0 && 'number' }, label)), h('th', { scope: 'col' }, '狀態'))),
        h('tbody', null, rows.map(row => (row.group ? groupRow(state, row) : agentRow(state, row)))),
        h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, '合計'), COLUMNS.map(([label, of], n) => h('td', { class: n > 0 && 'number', 'data-label': label }, NO_TOTAL.has(label) ? '' : of(total, state))), h('td', null, ''))),
      ),
    ),
  )
}
