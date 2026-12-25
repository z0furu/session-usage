import { h } from './dom.js'
import * as agents from './views/agents.js'
import * as cost from './views/cost.js'
import * as events from './views/events.js'
import * as header from './views/header.js'
// 不能叫 `history`，會蓋掉瀏覽器的同名功能。
import * as historyView from './views/history.js'
import * as opening from './views/opening.js'
import * as overview from './views/overview.js'
import * as timeline from './views/timeline.js'
import * as turns from './views/turns.js'
import * as usage from './views/usage.js'

const POLL_MS = 2000
const RETRY_MS = 5000
const ADVICE_MS = 10 * 60_000
const VIEWS = { header, overview, opening, cost, timeline, agents, usage, turns, events, history: historyView }
/** 這些區塊只在活動資料更新時重畫，避免每次更新都重建大量元素。 */
const HEAVY = new Set(['opening', 'timeline', 'usage', 'turns'])
const sid = location.pathname.split('/').at(-1)
const app = document.getElementById('app')

// 權杖只放在 # 之後，讀到後就從網址列移除，重新整理時從這個分頁的暫存取回。
function takeToken() {
  const token = new URLSearchParams(location.hash.slice(1)).get('t')
  if (token) {
    sessionStorage.setItem('token', token)
    history.replaceState(null, '', location.pathname)
  }
}
takeToken()

let drawnActivity
let activityRev = null
const roots = Object.fromEntries(Object.keys(VIEWS).map(name => [name, h('div', { id: name })]))
const state = {
  data: null,
  activity: null,
  /** 官方建議；還沒讀到或沒有時是 `null`。 */
  advice: null,
  isChain: false,
  open: new Set(),
  lostAt: null,
  /** 有區塊載入失敗，下次更新時要重畫並重試。 */
  isBehind: false,
  redraw,
  get,
  getAll,
  setChain(isChain) {
    state.isChain = isChain
    redraw()
    loadActivity()
  },
}

/** 讀取 `/api/<path>`。 */
async function request(path) {
  const res = await fetch(`/api/${path}`, { headers: { authorization: `Bearer ${sessionStorage.getItem('token') ?? ''}` } })
  if (res.status !== 304 && !res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
  return res
}

async function getAll(path) {
  return (await request(path)).json()
}

/** 讀取目前 session 的資料。 */
function get(path) {
  return getAll(`session/${sid}${path}`)
}

async function loadActivity() {
  const { isChain } = state
  try {
    const activity = await get(`/activity?chain=${isChain ? 1 : 0}`)
    if (isChain !== state.isChain) return
    state.activity = activity
    redraw()
  } catch {
    // 保留上次的內容，下次更新時再試。
    activityRev = null
  }
}

let adviceAt = null
/** 要執行官方指令，比較慢，所以不讓其他內容等它。 */
async function loadAdvice() {
  if (adviceAt !== null && Date.now() - adviceAt < ADVICE_MS) return
  adviceAt = Date.now()
  const said = await getAll('advice').catch(() => null)
  state.advice = said?.advice ?? null
  redraw()
}

const message = (title, text) => app.replaceChildren(h('div', { class: 'empty' }, h('h1', null, title), h('p', null, text)))

function redraw() {
  if (!state.data) return
  const { report } = state.data
  document.title = `${report.title ?? sid.slice(0, 8)} · session-usage`
  if (report.isEmpty) return message('這個 session 還沒有紀錄', state.lostAt ? '連線中斷。請回到 Claude Code，從用量面板再按一次「在瀏覽器開啟」。' : '送出第一則訊息後，這裡會自動更新。')
  if (roots.header.parentNode !== app) app.replaceChildren(...Object.values(roots))
  const focused = document.activeElement?.dataset?.key
  const top = scrollY
  const isSame = drawnActivity === state.activity
  drawnActivity = state.activity
  for (const [name, view] of Object.entries(VIEWS)) if (!isSame || !HEAVY.has(name)) view.render(roots[name], state)
  if (focused) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
  scrollTo(0, top)
}

let timer
let receivedAt = null
let isPolling = false

async function poll() {
  if (isPolling) return
  isPolling = true
  clearTimeout(timer)
  let wait = POLL_MS
  try {
    const rev = state.data ? `?rev=${state.data.rev}` : ''
    const res = await request(`session/${sid}${rev}`)
    const wasLost = state.lostAt !== null
    receivedAt = Date.now()
    state.lostAt = null
    if (res.status !== 304) state.data = await res.json()
    const isBehind = state.isBehind
    state.isBehind = false
    if (res.status !== 304 || wasLost || isBehind) redraw()
    void loadAdvice()
    if (activityRev !== state.data.rev && !state.data.report.isEmpty) {
      activityRev = state.data.rev
      await loadActivity()
    }
  } catch (error) {
    wait = RETRY_MS
    if (state.data && state.lostAt === null) {
      state.lostAt = receivedAt
      redraw()
    } else if (!state.data) message(error.status === 400 ? '網址不正確' : '無法連線', '請回到 Claude Code，從用量面板再按一次「在瀏覽器開啟」。')
  } finally {
    isPolling = false
    if (!document.hidden) timer = setTimeout(poll, wait)
  }
}

document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : poll()))
addEventListener('hashchange', () => {
  takeToken()
  poll()
})
poll()
