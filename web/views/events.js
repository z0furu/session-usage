import { card, h, table } from '../dom.js'
import { count, time, tokens } from '../format.js'
import { labelOf } from './agents.js'

const KINDS = { user: '輸入', reply: '回覆', tool: '工具', mcp: 'MCP', skill: 'skill', agent: '子代理', hook: 'hook', compact: '壓縮' }
const FILES_SHOWN = 200

/** 把最新的一頁併入已載入的事件。中間有缺漏時改用新的一頁重新開始。 */
export function mergePage(known, page) {
  if (!known || known.items.length === 0) return page
  const fresh = new Set(page.items.map(e => e.key))
  const isOverlapping = known.items.some(e => fresh.has(e.key))
  if (!isOverlapping && page.nextBefore !== null) return page
  return { ...page, items: [...page.items, ...known.items.filter(e => !fresh.has(e.key))], nextBefore: known.nextBefore }
}

/** 目前的篩選條件和已載入的內容。不放進共用的 state，其他區塊用不到。 */
const view = { mode: 'events', agent: '', kind: '', page: null, files: null, seenRev: null, seenChain: null, isLoading: false, request: 0 }
let parts = null
/** 目前控制列的內容。沒有改變就不重畫，以免打開中的選單被關掉。 */
let drawnControls = null

const queryOf = (state, more) => new URLSearchParams({ chain: state.isChain ? '1' : '0', ...(view.agent && { agent: view.agent }), ...(view.kind && { kind: view.kind }), ...more })

async function load(state, isMore) {
  if (isMore && (view.isLoading || !view.page?.nextBefore)) return
  const request = ++view.request
  view.isLoading = true
  try {
    if (view.mode === 'files') {
      const { files } = await state.get(`/files?${queryOf(state)}`)
      if (request === view.request) view.files = files
    } else {
      const page = await state.get(`/events?${queryOf(state, isMore && { before: view.page.nextBefore })}`)
      if (request !== view.request) return
      view.page = isMore ? { ...page, items: [...view.page.items, ...page.items] } : mergePage(view.page, page)
    }
    if (request === view.request) draw(state)
  } catch {
    // 連線中斷由上方的提示說明；這裡保留已載入的內容，下次更新時再試。
    if (request === view.request) {
      view.seenRev = null
      state.isBehind = true
    }
  } finally {
    if (request === view.request) view.isLoading = false
  }
}

function restart(state, change) {
  Object.assign(view, change, { page: null, files: null })
  parts.list.scrollTop = 0
  draw(state)
  load(state, false)
}

function eventRow(e, names) {
  const size = e.compact ? `${tokens(e.compact.pre)} → ${tokens(e.compact.post)}` : e.up === null ? '' : `↑${tokens(e.up)} ↓${tokens(e.down)}`
  return h(
    'li',
    { class: e.isError && 'error' },
    h('span', { class: 'muted nowrap' }, time(e.ts)),
    h('span', { class: 'kind' }, KINDS[e.kind]),
    h('span', { class: 'what' }, e.name !== KINDS[e.kind] && h('b', null, e.name), e.isError && ' ⚠ 失敗', e.detail && h('span', { class: 'detail' }, e.detail), h('small', null, `${names.get(e.agentId) ?? e.agentId.slice(0, 8)} · 回合 ${e.turn}`)),
    h('span', { class: 'number muted' }, size),
  )
}

function draw(state) {
  const { report } = state.data
  const agents = state.isChain ? report.chainAgents : report.agents
  const names = new Map(agents.map(a => [a.id, labelOf(a)]))
  const { list, controls } = parts
  const isFiles = view.mode === 'files'
  const select = (key, label, options) =>
    h('select', { 'aria-label': label, 'data-key': `filter-${key}`, onchange: e => restart(state, { [key]: e.target.value }) }, h('option', { value: '' }, label), options.map(([value, text]) => h('option', { value, selected: value === view[key] }, text)))
  const tab = (mode, label) => h('button', { type: 'button', 'data-key': `mode-${mode}`, 'aria-pressed': String(view.mode === mode), onclick: () => restart(state, { mode }) }, label)
  const wanted = JSON.stringify([view.mode, view.agent, view.kind, agents.map(a => [a.id, labelOf(a)])])
  const isChoosing = document.activeElement?.tagName === 'SELECT' && controls.contains(document.activeElement)
  if (wanted !== drawnControls && !isChoosing) {
    drawnControls = wanted
    const key = controls.contains(document.activeElement) ? document.activeElement.dataset.key : null
    controls.replaceChildren(
      h('div', { class: 'switch', role: 'group', 'aria-label': '顯示內容' }, tab('events', '動作'), tab('files', '讀過的檔案')),
      ...(isFiles ? [] : [select('agent', '所有代理', agents.map(a => [a.id, labelOf(a)])), select('kind', '所有種類', Object.entries(KINDS))]),
    )
    if (key) controls.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
  }

  const wasAt = list.scrollTop
  const height = list.scrollHeight
  if (isFiles) {
    const files = view.files ?? []
    list.replaceChildren(
      files.length > 0
        ? table(
            [
              { label: '檔案', of: f => h('span', { class: 'name' }, f.path) },
              { label: '次數', isNumber: true, of: f => count(f.count) },
              { label: '行數', of: f => f.ranges.slice(0, 5).join('、') + (f.ranges.length > 5 ? `…共 ${f.ranges.length} 段` : '') },
              { label: '大小', isNumber: true, of: f => `≈ ${tokens(f.tokens)}` },
              { label: '代理', of: f => f.agents.map(id => names.get(id) ?? id.slice(0, 8)).slice(0, 3).join('、') + (f.agents.length > 3 ? ` 等 ${f.agents.length} 個` : '') },
            ],
            files.slice(0, FILES_SHOWN),
          )
        : h('p', { class: 'muted' }, view.files ? '沒有用 Read 工具讀過檔案。' : '讀取中…'),
      files.length > FILES_SHOWN ? h('p', { class: 'muted' }, `只列出次數最多的 ${FILES_SHOWN} 個，共 ${files.length} 個。`) : '',
    )
    return
  }
  const items = view.page?.items ?? []
  list.replaceChildren(
    items.length > 0 ? h('ol', { class: 'events' }, items.map(e => eventRow(e, names))) : h('p', { class: 'muted' }, view.page ? '沒有符合的事件。' : '讀取中…'),
    view.page?.nextBefore ? h('button', { type: 'button', class: 'more', onclick: () => load(state, true) }, `載入更多（已顯示 ${count(items.length)}，共 ${count(view.page.total)}）`) : '',
  )
  // 最新的事件加在上方時，把位置往下推同樣的高度，正在看的內容才不會跳動。
  const isPrepended = wasAt > 0 && list.dataset.first !== items[0]?.key && list.dataset.first !== undefined
  list.scrollTop = isPrepended ? wasAt + (list.scrollHeight - height) : wasAt
  if (items[0]) list.dataset.first = items[0].key
  else delete list.dataset.first
}

export function render(root, state) {
  if (!parts) {
    const list = h('div', { class: 'scroll', tabindex: '0', 'aria-label': '事件清單' })
    list.addEventListener('scroll', () => list.scrollTop + list.clientHeight > list.scrollHeight - 300 && load(state, true))
    parts = { list, controls: h('div', { class: 'controls' }) }
    root.replaceChildren(card('事件紀錄', parts.controls, list))
    draw(state)
  }
  const isOtherRange = view.seenChain !== null && view.seenChain !== state.isChain
  if (view.seenRev === state.data.rev && !isOtherRange) return
  view.seenRev = state.data.rev
  view.seenChain = state.isChain
  if (isOtherRange) restart(state, { agent: '' })
  else load(state, false)
}
