import { card, fold, h, table } from '../dom.js'
import { cost, count, percent, time, tokens, usd } from '../format.js'
import { HISTORY_KINDS, HISTORY_RANGES, helperLabel, historyNotes, modelLabel, periodLabel, projectLabel, roleLabel } from '../summary.js'

const FRESH_MS = 30_000
const PERIODS_SHOWN = 12
/** 展開後才載入，第一次要讀完這台電腦所有的紀錄。 */
const view = { isOpen: false, days: 30, data: null, readAt: 0, request: 0 }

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
const shareOf = (x, all) => percent(x.usd > 0 && all.usd > 0 ? x.usd / all.usd : null)

/** 一個 session，展開後列出各模型和派出去的每個代理。占比以這個 session 為準。 */
function sessionRow(state, s, total) {
  const amounts = [number('請求', x => count(x.requests)), number('費用', x => cost(x)), number('占這個 session', x => shareOf(x, s))]
  return fold(
    state,
    `top-${s.id}`,
    h(
      'span',
      { class: 'spread' },
      h('span', { class: 'name' }, h('b', null, s.title ?? s.id.slice(0, 8)), h('small', null, `　${projectLabel(s.project)} · ${time(s.lastAt)} · ${count(s.requests)} 個請求`)),
      h('span', { class: 'number' }, `${cost(s)} · ${shareOf(s, total)}`),
    ),
    table([{ label: '代理', of: m => roleLabel(m.isOther) }, { label: '模型與 effort', of: m => modelLabel(m) }, ...amounts], s.models),
    s.agents.length > 0 && table([{ label: `派出 ${count(s.agents.length)} 個`, of: a => h('span', { class: 'name' }, helperLabel(a)) }, { label: '模型與 effort', of: a => a.models.map(modelLabel).join('、') }, ...amounts], s.agents),
  )
}

function contents(state, data) {
  if (!data) return [h('p', { class: 'muted' }, '讀取中…第一次要讀完所有紀錄，需要幾秒。')]
  const notes = historyNotes(data)
  const failed = notes.failed && h('p', { class: 'notice' }, notes.failed)
  if (data.sessions === 0) return [failed, h('p', { class: 'muted' }, '這段時間沒有用量。')]
  const bars = (rows, color, most = Math.max(...rows.map(r => r.usd), 1e-9)) => {
    return h(
      'div',
      { class: 'bars' },
      rows.map(r => [
        h('span', null, r.label),
        h('span', { class: 'track' }, h('i', { style: { width: `${(r.usd / most) * 100}%`, ...(color && { background: color }) } })),
        h('span', { class: 'number' }, r.text ?? cost(r)),
        h('span', { class: 'number muted' }, shareOf(r, data.total)),
        h('span', { class: 'number muted' }, r.note ?? ''),
      ]),
    )
  }
  const sessionsOf = x => `${count(x.sessions)} 個 session`
  return [
    failed,
    h('p', { class: 'muted' }, `估算 ${cost(data.total)}　${sessionsOf(data)}　${count(data.total.requests)} 個請求　↑${tokens(data.total.up)} ↓${tokens(data.total.down)}`),
    data.days === 0 && notes.from && h('p', { class: 'muted' }, notes.from),
    h('h3', null, data.unit === 'day' ? '每天的費用' : '每週的費用'),
    bars(data.periods.slice(-PERIODS_SHOWN).reverse().map(p => ({ ...p, label: periodLabel(p.start, data.unit), text: p.requests > 0 ? cost(p) : '—' }))),
    h('h3', null, '花在哪些專案'),
    bars(data.projects.map(p => ({ ...p, label: projectLabel(p.name), note: sessionsOf(p) }))),
    h('h3', null, '最貴的 session'),
    notes.most && h('p', null, notes.most),
    data.top.map(s => sessionRow(state, s, data.total)),
    h('h3', null, '花在哪種內容'),
    h('p', { class: 'muted' }, '這幾項會互相重疊，相加不等於總費用。'),
    bars(HISTORY_KINDS.map(([kind, label]) => ({ label, usd: data.kinds[kind], text: usd(data.kinds[kind]) })), 'var(--series-2)'),
    [false, true].map(isOther => {
      const models = data.models.filter(m => m.isOther === isOther)
      return models.length > 0 && [h('h3', null, `模型與 effort：${roleLabel(isOther)}`), bars(models.map(m => ({ ...m, label: modelLabel(m), note: sessionsOf(m) })), null, Math.max(...data.models.map(m => m.usd), 1e-9))]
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
  root.replaceChildren(
    card(
      '這台電腦所有 session 的累計',
      view.isOpen
        ? [h('div', { class: 'controls' }, h('div', { class: 'switch', role: 'group', 'aria-label': '時間範圍' }, HISTORY_RANGES.map(pick))), contents(state, view.data)]
        : h('button', { type: 'button', class: 'more', 'data-key': 'history-open', onclick: () => change({ isOpen: true }) }, '讀取所有 session 的累計'),
    ),
  )
  if (focused) root.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
}

export function render(root, state) {
  if (!root.firstChild) draw(root, state)
  if (view.isOpen && Date.now() - view.readAt > FRESH_MS) load(root, state)
}
