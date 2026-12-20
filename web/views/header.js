import { h } from '../dom.js'
import { time } from '../format.js'
import { noticesOf } from '../summary.js'

export function render(root, state) {
  const { report, version } = state.data
  const pick = (isChain, label) => h('button', { type: 'button', 'aria-pressed': String(state.isChain === isChain), onclick: () => state.setChain(isChain) }, label)
  const notices = [
    ...(state.lostAt ? [`連線中斷，顯示的是 ${time(state.lostAt)} 的資料。請回到 Claude Code，從用量面板再按一次「在瀏覽器開啟」。`] : []),
    ...noticesOf(report, state),
  ]
  root.replaceChildren(
    h(
      'div',
      { class: 'title' },
      h('div', null, h('h1', null, report.title ?? '未命名的 session'), h('p', { class: 'muted' }, h('span', { class: 'path' }, report.cwd ?? '—'), h('span', null, `更新於 ${time(report.updatedAt)}`), version && h('span', null, `v${version}`))),
      report.segments.length > 1 && h('div', { class: 'switch', role: 'group', 'aria-label': '計算範圍' }, pick(false, '目前 session'), pick(true, '含 /clear 之前')),
    ),
    ...notices.map(text => h('p', { class: 'notice', role: 'status' }, text)),
  )
}
