import { card, h } from '../dom.js'
import { count, modelName, tokens, usd } from '../format.js'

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

export const COLUMNS = [
  ['模型', a => h('span', null, modelName(a.model), a.effort && h('small', null, ` ${a.effort}`))],
  ['請求', a => count(a.totals?.requests)],
  ['↑', a => tokens(a.totals?.up)],
  ['↓', a => tokens(a.totals?.down)],
  ['費用', a => usd(a.totals?.usd)],
  ['Context', a => tokens(a.context)],
]

const cells = a => COLUMNS.map(([label, of], n) => h('td', { class: n > 0 && 'number', 'data-label': label }, of(a)))

function* rowsOf(state, nodes, depth) {
  const row = node => {
    const a = node.agent
    const note = a.kind === 'main' ? null : [a.kind === 'subprocess' ? '子程序' : a.name, depth > 1 && `第 ${depth} 層`].filter(Boolean).join(' · ')
    return h('tr', null, h('th', { scope: 'row', style: { '--depth': depth } }, h('span', { class: 'name' }, labelOf(a)), note && h('small', null, note)), ...cells(a), h('td', { 'data-label': '狀態' }, statusOf(a)))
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
  const total = { totals: state.isChain ? report.chainTotal : report.total, context: undefined }
  root.replaceChildren(
    card(
      `代理（${agents.length}）`,
      h(
        'table',
        { class: 'agents' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '代理'), COLUMNS.map(([label], n) => h('th', { scope: 'col', class: n > 0 && 'number' }, label)), h('th', { scope: 'col' }, '狀態'))),
        h('tbody', null, ...rowsOf(state, treeOf(agents), 0)),
        h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, '合計'), COLUMNS.map(([label, of], n) => h('td', { class: n > 0 && 'number', 'data-label': label }, label === '模型' || label === 'Context' ? '' : of(total))), h('td', null, ''))),
      ),
    ),
  )
}
