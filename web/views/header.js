import { h } from '../dom.js'
import { time } from '../format.js'

const agentName = (agents, id) => {
  const a = agents.find(x => x.id === id)
  return a?.description ?? a?.name ?? id.slice(0, 8)
}

export function render(root, state) {
  const { report } = state.data
  const pick = (isChain, label) => h('button', { type: 'button', 'aria-pressed': String(state.isChain === isChain), onclick: () => state.setChain(isChain) }, label)
  const missing = report.segments.filter(s => s.isMissing).length
  const notices = [
    state.lostAt && `連線中斷，顯示的是 ${time(state.lostAt)} 的資料。請回到 Claude Code 再按一次「開啟詳情」。`,
    report.staleAgents.length > 0 && `${report.staleAgents.length} 個代理的紀錄讀取失敗，顯示的是上次的數字：${report.staleAgents.map(id => agentName(report.chainAgents, id)).join('、')}`,
    missing > 0 && state.isChain && `較早的紀錄已不存在（${missing} 段），合計不包含這些段落。`,
    report.badLines > 0 && `紀錄中有 ${report.badLines} 行無法解讀，已略過。`,
  ].filter(Boolean)
  root.replaceChildren(
    h(
      'div',
      { class: 'title' },
      h('div', null, h('h1', null, report.title ?? '未命名的 session'), h('p', { class: 'muted' }, h('span', { class: 'path' }, report.cwd ?? '—'), h('span', null, `更新於 ${time(report.updatedAt)}`))),
      report.segments.length > 1 && h('div', { class: 'switch', role: 'group', 'aria-label': '計算範圍' }, pick(false, '目前 session'), pick(true, '含 /clear 之前')),
    ),
    ...notices.map(text => h('p', { class: 'notice', role: 'status' }, text)),
  )
}
