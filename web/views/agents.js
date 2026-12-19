import { card, h } from '../dom.js'
import { cost, count, modelName, tokens } from '../format.js'

const KIND = { main: '主代理', subagent: '子代理', subprocess: '子程序' }

export const labelOf = a => (a.kind === 'main' ? '主代理' : (a.description ?? a.name ?? `${KIND[a.kind]} ${a.id.slice(0, 8)}`))

/** 依派出關係排成樹。`isSettled`：這個代理和底下全部都完成，而且讀取正常，可以收合。 */
export function treeOf(agents) {
  const nodes = new Map(agents.map(agent => [agent.id, { agent, children: [], isSettled: false }]))
  const roots = []
  for (const node of nodes.values()) (nodes.get(node.agent.parentId)?.children ?? roots).push(node)
  const settle = node => {
    const all = node.children.map(settle)
    node.isSettled = node.agent.status === 'done' && !node.agent.isStale && all.every(Boolean)
    return node.isSettled
  }
  roots.forEach(settle)
  return roots
}

function statusOf(a) {
  if (a.isStale) return h('span', { class: 'status stale' }, '⚠ 未更新')
  if (a.status === 'done') return h('span', { class: 'status done' }, '✓ 完成')
  if (a.status === 'running') return h('span', { class: 'status running' }, '● 執行中')
  return h('span', { class: 'status' }, a.kind === 'main' ? '閒置' : '沒有更新')
}

const COLUMNS = [
  ['模型', a => h('span', null, modelName(a.model), a.effort && h('small', null, ` ${a.effort}`))],
  ['請求', a => count(a.totals?.requests)],
  ['工具', (a, state) => count(a.isTotal ? sumOf(state, 'tools') : a.totals && state.activity?.counts[a.id]?.tools)],
  ['↑', a => tokens(a.totals?.up)],
  ['↓', a => tokens(a.totals?.down)],
  ['費用', a => cost(a.totals)],
  ['Context', a => tokens(a.context)],
  ['派工／回報', (a, state) => sizeOf(state.activity?.handoffs[a.id])],
]
/** 合計列不顯示的欄位：相加沒有意義。 */
const NO_TOTAL = new Set(['模型', 'Context', '派工／回報'])

const sizeOf = size => (size ? `≈ ${tokens(size.dispatch)}／${tokens(size.report)}` : '')
const sumOf = (state, key) => (state.isChain ? state.data.report.chainTotal : state.data.report.total) && state.activity && (state.isChain ? state.data.report.chainAgents : state.data.report.agents).reduce((n, a) => n + (state.activity.counts[a.id]?.[key] ?? 0), 0)

const cells = (a, state) => COLUMNS.map(([label, of], n) => h('td', { class: n > 0 && 'number', 'data-label': label }, of(a, state)))

function* rowsOf(state, nodes, depth) {
  const row = node => {
    const a = node.agent
    const shells = state.activity?.counts[a.id]?.shells
    const note = [a.kind === 'subprocess' ? '子程序' : a.kind === 'subagent' && a.name, node.children.length > 0 && `派出 ${node.children.length} 個`, shells > 0 && `${shells} 個背景 shell`].filter(Boolean).join(' · ')
    return h('tr', null, h('th', { scope: 'row', style: { '--depth': depth } }, h('span', { class: 'name' }, labelOf(a)), note && h('small', null, note)), ...cells(a, state), h('td', { 'data-label': '狀態' }, statusOf(a)))
  }
  const settled = nodes.filter(n => n.isSettled)
  for (const node of nodes.filter(n => !n.isSettled)) {
    yield row(node)
    yield* rowsOf(state, node.children, depth + 1)
  }
  if (settled.length === 0) return
  const key = `done:${settled[0].agent.parentId}`
  const isOpen = state.open.has(key)
  const toggle = () => {
    if (isOpen) state.open.delete(key)
    else state.open.add(key)
    state.redraw()
  }
  yield h('tr', { class: 'group' }, h('th', { colspan: COLUMNS.length + 2, style: { '--depth': depth } }, h('button', { type: 'button', 'aria-expanded': String(isOpen), 'data-key': key, onclick: toggle }, `${isOpen ? '▾' : '▸'} 已完成 ${settled.length} 個`)))
  if (!isOpen) return
  for (const node of settled) {
    yield row(node)
    yield* rowsOf(state, node.children, depth + 1)
  }
}

export function render(root, state) {
  const { report } = state.data
  const agents = state.isChain ? report.chainAgents : report.agents
  const total = { isTotal: true, totals: state.isChain ? report.chainTotal : report.total, context: undefined }
  root.replaceChildren(
    card(
      `代理（${agents.length}）`,
      h(
        'table',
        { class: 'agents' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '代理'), COLUMNS.map(([label], n) => h('th', { scope: 'col', class: n > 0 && 'number' }, label)), h('th', { scope: 'col' }, '狀態'))),
        h('tbody', null, ...rowsOf(state, treeOf(agents), 0)),
        h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, '合計'), COLUMNS.map(([label, of], n) => h('td', { class: n > 0 && 'number', 'data-label': label }, NO_TOTAL.has(label) ? '' : of(total, state))), h('td', null, ''))),
      ),
    ),
  )
}
