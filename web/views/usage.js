import { card, fold, h, table } from '../dom.js'
import { count, tokens } from '../format.js'

const SHOWN = 8
const about = n => `≈ ${tokens(n)}`
const COLUMNS = [
  { label: '名稱', of: u => h('span', { class: 'name' }, u.name) },
  { label: '次數', isNumber: true, of: u => count(u.count) },
  { label: '錯誤', isNumber: true, of: u => (u.errors > 0 ? count(u.errors) : '') },
  { label: '呼叫內容', isNumber: true, of: u => about(u.input) },
  { label: '結果', isNumber: true, of: u => about(u.result) },
]

export function render(root, state) {
  const usage = state.activity?.usage
  if (!usage) return root.replaceChildren()
  const part = (key, label, rows) =>
    rows.length > 0 && [
      h('h3', null, `${label}（${count(rows.reduce((n, u) => n + u.count, 0))} 次）`),
      table(COLUMNS, rows.slice(0, SHOWN)),
      rows.length > SHOWN && fold(state, `usage-${key}`, `其餘 ${rows.length - SHOWN} 項`, table(COLUMNS, rows.slice(SHOWN))),
    ]
  const parts = [part('tools', '工具', usage.tools), part('mcp', 'MCP 伺服器', usage.mcp), part('skills', 'skill', usage.skills)].filter(Boolean)
  root.replaceChildren(card('用量統計', h('p', { class: 'muted' }, 'token 數由字元數推算，只供比較大小。'), parts.length > 0 ? parts : h('p', { class: 'muted' }, '還沒有工具呼叫。')))
}
