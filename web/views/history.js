import { card, fold, h, table } from '../dom.js'
import { count, percent, time, tokens } from '../format.js'
import { cacheNote, cacheShare, HISTORY_KINDS, HISTORY_MEASURES, HISTORY_RANGES, helperLabel, historyBy, historyNotes, modelLabel, periodLabel, projectLabel, roleLabel } from '../summary.js'

const FRESH_MS = 30_000
const PERIODS_SHOWN = 12
/** 展開後才載入，第一次要讀完這台電腦所有的紀錄。 */
const view = { isOpen: false, days: 30, by: 'usd', data: null, readAt: 0, request: 0 }

async function load(root, state) {
  const request = ++view.request
  view.readAt = Date.now()
  try {
    const data = await state.getAll(`history?days=${view.days}`)
    if (request !== view.request) return
    view.data = data
    draw(root, state)
  } catch {
    // 保留上次的內容，下次更新時再試。
    if (request !== view.request) return
    view.readAt = 0
    state.isBehind = true
  }
}

const number = (label, of) => ({ label, of, isNumber: true })
const share = (n, all) => percent(n > 0 && all > 0 ? n / all : null)

/** 一個 session，展開後列出各模型和派出去的每個代理。占比以這個 session 為準。 */
function sessionRow(state, s, total) {
  const { label, of, text } = HISTORY_MEASURES[view.by]
  const isTokens = view.by === 'tokens'
  const amounts = [number('請求', x => count(x.requests)), number(label, text), isTokens && number('快取讀取', cacheShare), number('占這個 session', x => share(of(x), of(s)))].filter(Boolean)
  return fold(
    state,
    `top-${s.id}`,
    h(
      'span',
      { class: 'spread' },
      h('span', { class: 'name' }, h('b', null, s.title ?? s.id.slice(0, 8)), h('small', null, `　${projectLabel(s.project)} · ${time(s.lastAt)} · ${count(s.requests)} 個請求${isTokens ? ` · ${cacheNote(s)}` : ''}`)),
      h('span', { class: 'number' }, `${text(s)} · ${share(of(s), of(total))}`),
    ),
    table([{ label: '代理', of: m => roleLabel(m.isOther) }, { label: '模型與 effort', of: m => modelLabel(m) }, ...amounts], s.models),
    s.agents.length > 0 && table([{ label: `派出 ${count(s.agents.length)} 個`, of: a => h('span', { class: 'name' }, helperLabel(a)) }, { label: '模型與 effort', of: a => a.models.map(modelLabel).join('、') }, ...amounts], s.agents),
  )
}

function contents(state, all) {
  if (!all) return [h('p', { class: 'muted' }, '讀取中…第一次要讀完所有紀錄，需要幾秒。')]
  const data = historyBy(all, view.by)
  const notes = historyNotes(data, view.by)
  const measure = HISTORY_MEASURES[view.by]
  const { of, text, format } = measure
  const isTokens = view.by === 'tokens'
  const failed = notes.failed && h('p', { class: 'notice' }, notes.failed)
  if (data.sessions === 0) return [failed, h('p', { class: 'muted' }, '這段時間沒有用量。')]
  /** 各列用 `value` 比較長短。 */
  const rowOf = x => ({ value: of(x), text: text(x) })
  const bars = (rows, color, most = Math.max(...rows.map(r => r.value), 1e-9)) => {
    return h(
      'div',
      { class: 'bars' },
      rows.map(r => [
        h('span', null, r.label),
        h('span', { class: 'track' }, h('i', { style: { width: `${(r.value / most) * 100}%`, ...(color && { background: color }) } })),
        h('span', { class: 'number' }, r.text),
        h('span', { class: 'number muted' }, share(r.value, of(data.total))),
        h('span', { class: 'number muted' }, r.note ?? ''),
      ]),
    )
  }
  const sessionsOf = x => `${count(x.sessions)} 個 session`
  return [
    failed,
    h('p', { class: 'muted' }, `${isTokens ? `共 ${text(data.total)} token` : `估算 ${text(data.total)}`}　${sessionsOf(data)}　${count(data.total.requests)} 個請求　↑${tokens(data.total.up)} ↓${tokens(data.total.down)}${isTokens ? `　${cacheNote(data.total)}` : ''}`),
    data.days === 0 && notes.from && h('p', { class: 'muted' }, notes.from),
    h('h3', null, `${data.unit === 'day' ? '每天' : '每週'}${measure.amount}`),
    bars(data.periods.slice(-PERIODS_SHOWN).reverse().map(p => ({ ...rowOf(p), label: periodLabel(p.start, data.unit), ...(p.requests === 0 && { text: '—' }) }))),
    h('h3', null, '花在哪些專案'),
    bars(data.projects.map(p => ({ ...rowOf(p), label: projectLabel(p.name), note: sessionsOf(p) }))),
    h('h3', null, `${measure.top}的 session`),
    notes.most && h('p', null, notes.most),
    data.top.map(s => sessionRow(state, s, data.total)),
    h('h3', null, '花在哪種內容'),
    h('p', { class: 'muted' }, `這幾項會互相重疊，相加不等於${measure.all}。`),
    bars(HISTORY_KINDS.map(([kind, label]) => ({ label, value: data.kinds[kind], text: format(data.kinds[kind]) })), 'var(--series-2)'),
    [false, true].map(isOther => {
      const models = data.models.filter(m => m.isOther === isOther)
      return models.length > 0 && [h('h3', null, `模型與 effort：${roleLabel(isOther)}`), bars(models.map(m => ({ ...rowOf(m), label: modelLabel(m), note: sessionsOf(m) })), null, Math.max(...data.models.map(of), 1e-9))]
    }),
  ]
}

function draw(root, state) {
  const focused = root.contains(document.activeElement) ? document.activeElement.dataset?.key : null
  const change = more => {
    Object.assign(view, more)
    draw(root, state)
    if (view.isOpen) load(root, state)
  }
  const pick = ([days, label]) => h('button', { type: 'button', 'data-key': `days-${days}`, 'aria-pressed': String(view.days === days), onclick: () => change({ days, data: null }) }, label)
  // 兩種單位的資料已經一起讀取，切換時只要重畫。
  const pickBy = ([by, { label }]) => h('button', { type: 'button', 'data-key': `by-${by}`, 'aria-pressed': String(view.by === by), onclick: () => ((view.by = by), draw(root, state)) }, label)
  const group = (label, buttons) => h('div', { class: 'switch', role: 'group', 'aria-label': label }, buttons)
  root.replaceChildren(
    card(
      '這台電腦所有 session 的累計',
      view.isOpen
        ? [h('div', { class: 'controls' }, group('時間範圍', HISTORY_RANGES.map(pick)), group('顯示單位', Object.entries(HISTORY_MEASURES).map(pickBy))), contents(state, view.data)]
        : h('button', { type: 'button', class: 'more', 'data-key': 'history-open', onclick: () => change({ isOpen: true }) }, '讀取所有 session 的累計'),
    ),
  )
  if (focused) root.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
}

export function render(root, state) {
  if (!root.firstChild) draw(root, state)
  if (view.isOpen && Date.now() - view.readAt > FRESH_MS) load(root, state)
}
