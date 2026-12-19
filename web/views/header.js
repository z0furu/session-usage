import { h } from '../dom.js'
import { time } from '../format.js'

const namesOf = agents => agents.map(a => a.description ?? a.name ?? a.id.slice(0, 8)).join('、')

export function render(root, state) {
  const { report } = state.data
  const pick = (isChain, label) => h('button', { type: 'button', 'aria-pressed': String(state.isChain === isChain), onclick: () => state.setChain(isChain) }, label)
  const missing = report.segments.filter(s => s.isMissing).length
  const stale = report.chainAgents.filter(a => a.isStale && a.totals)
  const unread = report.chainAgents.filter(a => !a.totals)
  const notices = [
    state.lostAt && `連線中斷，顯示的是 ${time(state.lostAt)} 的資料。請回到 Claude Code 再按一次「開啟詳情」。`,
    stale.length > 0 && `${stale.length} 個代理的紀錄讀取失敗，顯示的是上次的數字：${namesOf(stale)}`,
    unread.length > 0 && `${unread.length} 個代理的紀錄從未讀到，合計不包含：${namesOf(unread)}`,
    report.isPartial && '有子代理資料夾讀不到，合計可能偏低。',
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
