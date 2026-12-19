/**
 * 建立元素。文字一律當成純文字，不會解讀成 HTML。
 * `on*` 是事件、`style` 是物件，其餘是屬性；`null`、`undefined`、`false` 會略過。
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (key === 'style') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v)
    else el.setAttribute(key, value === true ? '' : value)
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false))
  return el
}

/** 可收合的區塊，開關狀態記在 `state.open`，重畫後維持不變。 */
export function fold(state, key, summary, ...children) {
  const el = h('details', { open: state.open.has(key) }, h('summary', null, summary), ...children)
  el.addEventListener('toggle', () => (el.open ? state.open.add(key) : state.open.delete(key)))
  return el
}

/** `columns`：`[{ label, isNumber, of: row => 內容 }]`。窄畫面會把每一列改成卡片。 */
export function table(columns, rows, foot) {
  const line = row => h('tr', null, columns.map((c, n) => h(n === 0 ? 'th' : 'td', { scope: n === 0 && 'row', class: c.isNumber && 'number', 'data-label': c.label }, c.of(row))))
  return h(
    'table',
    null,
    h('thead', null, h('tr', null, columns.map(c => h('th', { scope: 'col', class: c.isNumber && 'number' }, c.label)))),
    h('tbody', null, rows.map(line)),
    foot && h('tfoot', null, line(foot)),
  )
}

export const card = (title, ...children) => h('section', { class: 'card' }, h('h2', null, title), ...children)
