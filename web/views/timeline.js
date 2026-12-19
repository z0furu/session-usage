import { card, fold, h, table } from '../dom.js'
import { count, duration, modelName, time } from '../format.js'

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)']
const LANES = [['compact', '壓縮'], ['agent', '子代理'], ['shell', '背景 shell']]

/** 模型 → 顏色。依整個 session 的模型順序決定，畫面切換時顏色不變。 */
export function colorsOf(models) {
  return model => COLORS[models.indexOf(model)] ?? 'var(--series-other)'
}

const rangeOf = (t, n) => {
  const from = Date.parse(t.start) + n * t.binMs
  return [from, from + t.binMs]
}

function tipOf(t, n, marks) {
  const bin = t.bins[n]
  const [from, to] = rangeOf(t, n)
  return [
    h('b', null, `${time(from)} – ${time(to)}`),
    h('span', null, `${count(bin.requests)} 個請求、${count(bin.tools)} 次工具呼叫`),
    ...Object.entries(bin.models).map(([m, c]) => h('span', null, `${modelName(m)}：${count(c)}`)),
    ...marks.filter(m => m.bin === n).slice(0, 5).map(m => h('span', null, `${LANES.find(([kind]) => kind === m.kind)[1]}：${m.label}`)),
  ]
}

export function render(root, state) {
  const t = state.activity?.timeline
  if (!t) return root.replaceChildren()
  const { report } = state.data
  const color = colorsOf(Object.keys(report.chainTotal.byModel))
  const names = new Map(report.chainAgents.map(a => [a.id, a.description ?? a.name ?? a.id.slice(0, 8)]))
  const marks = t.marks.map(m => ({ ...m, label: m.name ?? names.get(m.agentId) ?? '' }))
  const models = [...new Set(t.bins.flatMap(b => Object.keys(b.models)))]
  const tip = h('div', { class: 'tip', hidden: true })

  const bars = (label, of, partsOf) => {
    const most = Math.max(...t.bins.map(of), 1)
    return h(
      'div',
      { class: 'chart' },
      h('span', { class: 'label' }, label),
      h('span', { class: 'label end' }, `最多 ${count(most)}`),
      h(
        'div',
        { class: 'columns', role: 'img', 'aria-label': `${label}，每段 ${duration(t.binMs)}，最多 ${most}` },
        t.bins.map((bin, n) => h('span', { 'data-bin': n }, partsOf(bin).map(([c, value]) => h('i', { style: { height: `${(value / most) * 100}%`, background: c } })))),
      ),
    )
  }
  const plot = h(
    'div',
    { class: 'plot' },
    bars('請求', b => b.requests, b => Object.entries(b.models).map(([m, c]) => [color(m), c])),
    bars('工具呼叫', b => b.tools, b => (b.tools > 0 ? [['var(--axis-strong)', b.tools]] : [])),
    LANES.map(([kind, label]) => {
      const list = marks.filter(m => m.kind === kind)
      return list.length > 0 && h('div', { class: 'lane' }, h('span', { class: 'label' }, `${label} ${list.length}`), h('div', { class: 'dots' }, list.map(m => h('i', { class: kind, 'data-bin': m.bin, style: { left: `${((m.bin + 0.5) / t.bins.length) * 100}%` } }))))
    }),
    h('div', { class: 'axis' }, [0, 0.5, 1].map(p => h('span', null, time(Date.parse(t.start) + p * t.binMs * t.bins.length)))),
    tip,
  )
  plot.addEventListener('pointermove', e => {
    const n = e.target.closest?.('[data-bin]')?.dataset.bin
    tip.hidden = n === undefined
    if (tip.hidden) return
    tip.replaceChildren(...tipOf(t, Number(n), marks))
    const box = plot.getBoundingClientRect()
    tip.style.left = `${Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth)}px`
    tip.style.top = `${e.clientY - box.top + 16}px`
  })
  plot.addEventListener('pointerleave', () => (tip.hidden = true))

  const busy = t.bins.map((bin, n) => ({ bin, n })).filter(({ bin }) => bin.requests > 0 || bin.tools > 0)
  root.replaceChildren(
    card(
      '時間軸',
      h('div', { class: 'keys' }, models.map(m => h('span', { class: 'key' }, h('i', { style: { background: color(m) } }), modelName(m))), h('span', null, `每段 ${duration(t.binMs)}`)),
      plot,
      fold(
        state,
        'timeline-table',
        `以表格顯示（${busy.length} 段有活動）`,
        table(
          [
            { label: '時間', of: ({ n }) => time(rangeOf(t, n)[0]) },
            { label: '請求', isNumber: true, of: ({ bin }) => count(bin.requests) },
            { label: '工具呼叫', isNumber: true, of: ({ bin }) => count(bin.tools) },
            { label: '模型', of: ({ bin }) => Object.keys(bin.models).map(modelName).join('、') },
          ],
          busy,
        ),
      ),
    ),
  )
}
