import { costOf, prefixUsdOf, promptOf, readUsdOf } from './pricing.mjs'

const DETAIL_LENGTH = 200
const IDLE_MS = 15 * 60_000
const IMAGE_TOKENS = 3000
/** 正常的請求也會有不到 1% 沒接上快取；真正重建時至少兩成，取中間偏低的值。 */
const REBUILT_RATIO = 0.05
/** Context 超過這個大小後，重讀超出部分的費用算成多花的。 */
const LARGE_CONTEXT = 200_000
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g
const DETAIL_KEYS = ['description', 'command', 'file_path', 'path', 'pattern', 'query', 'url', 'skill', 'prompt', 'text']

/** 由字元數推算 token：中日韓每字 1 個，其他每 4 個字元 1 個，圖片固定 3,000。 */
export function estimate(content) {
  if (typeof content === 'string') {
    const cjk = content.match(CJK)?.length ?? 0
    return cjk + Math.ceil((content.length - cjk) / 4)
  }
  if (Array.isArray(content)) return content.reduce((n, b) => n + (b?.type === 'image' ? IMAGE_TOKENS : estimate(b?.text ?? (b ? JSON.stringify(b) : ''))), 0)
  return content === undefined || content === null ? 0 : estimate(JSON.stringify(content))
}

const short = value => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, DETAIL_LENGTH) : '')
const tagOf = (text, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1].trim()
const detailOf = input => {
  const known = DETAIL_KEYS.find(key => typeof input?.[key] === 'string')
  return short(known ? input[known] : Object.values(input ?? {}).find(v => typeof v === 'string'))
}

/** 拿掉 Claude Code 在貼上內容外面加的標籤，只留內容。開頭和結尾的 id 要相同，使用者自己打的標籤不受影響。 */
export const unwrapPastes = text => text.replace(/^<pasted_content id="([^"]*)">\n([\s\S]*?)\n<\/pasted_content id="\1">$/gm, '$2')

/** 輸入的顯示文字。系統補充的內容拿掉後如果沒有東西，就不算輸入。 */
function promptText(raw) {
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  const command = tagOf(text, 'command-name')
  if (command) return short(`${command} ${tagOf(text, 'command-args') ?? ''}`)
  const bash = tagOf(text, 'bash-input')
  if (bash) return short(`! ${bash}`)
  const scheduled = /^<scheduled-task name="([^"]*)"/.exec(text)
  if (scheduled) return short(`排程：${scheduled[1]}`)
  return /^<(local-command|bash-std|command-message|task-notification)/.test(text) ? '' : short(unwrapPastes(text))
}

/** 一個代理的事件。只保留顯示需要的摘要，不保留完整內容。 */
export class AgentLog {
  constructor() {
    this.reset()
  }

  reset() {
    this.events = []
    /** 工具呼叫 ID → 呼叫與結果的摘要。 */
    this.calls = new Map()
    this.shells = new Map()
    /** 已結束的背景工作：工作 ID → `{ ts, status }`。 */
    this.ended = new Map()
    /** 非同步子代理的回報：派工的工具呼叫 ID → 估計 token。 */
    this.reports = new Map()
    /** 有人操作的時間：輸入、插話、回答提問。 */
    this.humanAt = []
    /** 子代理以 `SubagentHandback` 交回的內容大小；沒有用過時是 `null`。 */
    this.handedBack = null
    this.seen = new Set()
    this.counted = new Set()
  }

  add(rows) {
    for (const row of rows) {
      if (typeof row.uuid === 'string') {
        if (this.seen.has(row.uuid)) continue
        this.seen.add(row.uuid)
      }
      if (row.type === 'assistant') this.#addReply(row)
      else if (row.type === 'user') this.#addUser(row)
      else if (row.type === 'attachment') this.#addAttachment(row)
      else if (row.type === 'system' && row.subtype === 'compact_boundary' && row.timestamp) {
        const { trigger, preTokens, postTokens } = row.compactMetadata ?? {}
        this.#push(row, { kind: 'compact', name: trigger === 'manual' ? '手動壓縮' : '自動壓縮', compact: { pre: preTokens ?? null, post: postTokens ?? null } })
      }
    }
  }

  #push(row, event) {
    const it = { index: this.events.length, ts: row.timestamp ?? '', detail: '', up: null, down: null, isError: false, ...event }
    this.events.push(it)
    return it
  }

  #addReply(row) {
    const { id, usage, content } = row.message ?? {}
    for (const block of Array.isArray(content) ? content : []) {
      let event
      if (block?.type === 'text' && short(block.text)) event = this.#push(row, { kind: 'reply', name: '回覆', detail: short(block.text) })
      else if (block?.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string' && !this.calls.has(block.id)) event = this.#addCall(row, block)
      if (!event || !usage || this.counted.has(id)) continue
      this.counted.add(id)
      event.up = promptOf({ input: usage.input_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0, cacheWrite5m: usage.cache_creation_input_tokens ?? 0, cacheWrite1h: 0 })
      event.down = usage.output_tokens ?? 0
    }
  }

  #addCall(row, { id, name, input }) {
    const call = { id, name, input: estimate(input), result: 0, hasResult: false, isAsync: false, ts: row.timestamp ?? '' }
    let shown = { kind: 'tool', name, detail: detailOf(input) }
    const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
    if (mcp) {
      call.server = mcp[1]
      shown = { kind: 'mcp', name: `${mcp[1]} · ${mcp[2]}`, detail: detailOf(input) }
    } else if (name === 'Skill') {
      call.skill = short(input?.skill) || 'Skill'
      shown = { kind: 'skill', name: call.skill, detail: short(input?.args) }
    } else if (name === 'Agent' || name === 'Task') {
      call.dispatch = estimate(input?.prompt ?? '')
      shown = { kind: 'agent', name: short(input?.subagent_type) || '子代理', detail: detailOf(input) }
    } else if (name === 'Read' && typeof input?.file_path === 'string') {
      const from = Number(input.offset) || null
      const size = Number(input.limit) || null
      call.file = { path: input.file_path, range: !from && !size ? '全部' : size ? `${from ?? 1}–${(from ?? 1) + size - 1}` : `${from} 起` }
    } else if (name === 'SubagentHandback') this.handedBack = (this.handedBack ?? 0) + estimate(input?.message ?? '')
    else if (name === 'TaskStop' || name === 'KillShell') call.stops = input?.task_id ?? input?.shell_id
    if (typeof input?.command === 'string') call.command = short(input.command)
    call.event = this.#push(row, shown)
    this.calls.set(id, call)
    return call.event
  }

  #addUser(row) {
    const content = row.message?.content
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content.filter(Boolean) : []
    const results = blocks.filter(b => b.type === 'tool_result')
    for (const block of results) this.#addResult(row, block)
    if (results.length > 0 || row.isCompactSummary) return
    const raw = blocks.map(b => (typeof b.text === 'string' ? b.text : '')).join('\n')
    if (/^\s*<task-notification/.test(raw)) return this.#addNotice(row, raw)
    if (row.isMeta) {
      // skill 的內容以系統補充的形式接在呼叫之後。
      const call = this.calls.get(row.sourceToolUseID)
      if (call?.skill) call.result += estimate(raw)
      return
    }
    const hasImage = blocks.some(b => b.type === 'image')
    const text = promptText(raw) || (hasImage ? '（圖片）' : '')
    if (!text) return
    const isAutomatic = ['system', 'host_synthetic', 'task_notification', 'peer'].includes(row.turnOrigin)
    this.#push(row, { kind: 'user', name: isAutomatic ? '自動訊息' : '輸入', detail: text, isTurn: !isAutomatic })
    if (!isAutomatic) this.humanAt.push(row.timestamp)
  }

  #addResult(row, block) {
    const call = this.calls.get(block.tool_use_id)
    if (!call || call.hasResult) return
    call.hasResult = true
    call.result += estimate(block.content)
    call.event.isError = block.is_error === true
    const said = row.toolUseResult
    call.isAsync = said?.isAsync === true
    if (typeof said?.backgroundTaskId === 'string') this.shells.set(said.backgroundTaskId, { id: said.backgroundTaskId, command: call.command ?? call.name, ts: call.ts })
    if (call.stops && !call.event.isError) this.#end(call.stops, row.timestamp, 'killed')
    if (call.name === 'AskUserQuestion') this.humanAt.push(row.timestamp)
  }

  #addAttachment(row) {
    const a = row.attachment
    if (a?.type === 'queued_command' && typeof a.prompt === 'string') {
      if (a.commandMode === 'task-notification') return this.#addNotice(row, a.prompt)
      const text = promptText(a.prompt)
      if (!text || a.isMeta || a.origin?.kind !== 'human') return
      this.#push(row, { kind: 'user', name: '插話', detail: text })
      this.humanAt.push(row.timestamp)
    } else if (a?.type === 'hook_success' || a?.type === 'hook_blocking_error') {
      const isError = a.type === 'hook_blocking_error'
      this.#push(row, { kind: 'hook', name: short(a.hookName) || 'hook', detail: short(isError ? a.blockingError?.blockingError : a.content), isError })
    }
  }

  #addNotice(row, text) {
    const status = tagOf(text.split('<result>')[0], 'status')
    const task = tagOf(text, 'task-id')
    if (!status || !task) return
    this.#end(task, row.timestamp, status)
    const tool = tagOf(text, 'tool-use-id')
    const report = /<result>([\s\S]*)<\/result>/.exec(text)?.[1]
    if (tool && report !== undefined) this.reports.set(tool, estimate(report))
  }

  #end(task, ts, status) {
    if (!this.ended.has(task)) this.ended.set(task, { ts: ts ?? null, status })
  }
}

const isBefore = (a, b) => a.ts < b.ts || (a.ts === b.ts && (a.agentId < b.agentId || (a.agentId === b.agentId && a.index < b.index)))
const cursorOf = e => JSON.stringify([e.ts, e.agentId, e.index])
function parseCursor(text) {
  try {
    const [ts, agentId, index] = JSON.parse(text)
    return { ts, agentId, index }
  } catch {
    return null
  }
}

/**
 * 一組代理的活動。每次查詢時由各代理的 `AgentLog` 和請求組成。
 * `agents`：`{ id, kind, parentId, toolUseId, log, requests }[]`
 */
export class Activity {
  constructor(agents) {
    this.agents = agents
    this.starts = agents
      .filter(a => a.kind === 'main')
      .flatMap(a => a.log.events.filter(e => e.isTurn))
      .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  }

  /** 這個時間點屬於第幾個回合；第一次輸入之前是 0。 */
  #turnAt(ts) {
    let low = 0
    let high = this.starts.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (this.starts[mid].ts <= ts) low = mid + 1
      else high = mid
    }
    return low
  }

  /**
   * 重建快取的請求：上一個請求已經送過的內容，這次沒有從快取讀到，又重新寫入了一次。
   * 壓縮後的第一個請求內容本來就不同，不算。回傳 請求 → `{ tokens, usd, gapMs }`。
   */
  rebuilds() {
    const rebuilds = new Map()
    for (const { log, requests } of this.agents) {
      const compactedAt = log.events.filter(e => e.kind === 'compact').map(e => e.ts)
      let last = null
      for (const r of requests.values()) {
        if (r.isAdvisor) continue
        const before = last
        last = r
        if (!before || compactedAt.some(ts => ts > before.ts && ts <= r.ts)) continue
        const sent = promptOf(before.tokens)
        const written = r.tokens.cacheWrite5m + r.tokens.cacheWrite1h
        const tokens = Math.min(written, sent - r.tokens.cacheRead)
        if (tokens <= sent * REBUILT_RATIO) continue
        const cost = costOf(r)
        rebuilds.set(r, { tokens, usd: cost && ((cost.cacheWrite5m + cost.cacheWrite1h) * tokens) / written, gapMs: Date.parse(r.ts) - Date.parse(before.ts) })
      }
    }
    return rebuilds
  }

  /**
   * 重讀舊對話多花的費用，兩項不重疊，可以相加。只計算有公布價格的請求。
   * `rebuilt`：重建快取比直接讀取快取多花的部分。
   * `large`：Context 超過 `limit` 之後，每個請求重讀超出部分的費用。只算之前送過的內容，新加入的不算。
   */
  avoidable() {
    const rebuilds = this.rebuilds()
    const rebuilt = { count: 0, usd: 0 }
    const large = { limit: LARGE_CONTEXT, count: 0, usd: 0 }
    for (const { requests } of this.agents) {
      for (const r of requests.values()) {
        if (r.isAdvisor) continue
        const again = rebuilds.get(r)
        const over = r.tokens.cacheRead + (again?.tokens ?? 0) - LARGE_CONTEXT
        if (again && again.usd !== null) {
          rebuilt.count++
          rebuilt.usd += again.usd - readUsdOf(r, again.tokens)
        }
        const usd = over > 0 ? readUsdOf(r, over) : null
        if (usd === null) continue
        large.count++
        large.usd += usd
      }
    }
    return { rebuilt, large }
  }

  /** 每次對話的用量，從輸入到下一次輸入之前，包含子代理。`rebuilt.gapMs` 是重建最多的那個請求距離上一個請求的時間。 */
  turns() {
    const rebuilds = this.rebuilds()
    const turns = [null, ...this.starts].map((e, n) => ({ n, ts: e?.ts ?? null, text: e?.detail ?? null, requests: 0, tools: 0, up: 0, down: 0, usd: 0, unpriced: {}, rebuilt: null }))
    const most = new Map()
    for (const { log, requests } of this.agents) {
      for (const r of requests.values()) {
        const turn = turns[this.#turnAt(r.ts)]
        if (!r.isAdvisor) turn.requests++
        turn.up += promptOf(r.tokens)
        turn.down += r.tokens.output
        const cost = costOf(r)
        if (cost) turn.usd += Object.values(cost).reduce((a, b) => a + b, 0)
        else turn.unpriced[r.model] = (turn.unpriced[r.model] ?? 0) + 1
        const rebuilt = rebuilds.get(r)
        if (!rebuilt) continue
        const isMost = rebuilt.tokens > (most.get(turn) ?? 0)
        if (isMost) most.set(turn, rebuilt.tokens)
        const sum = turn.rebuilt
        turn.rebuilt = {
          tokens: (sum?.tokens ?? 0) + rebuilt.tokens,
          usd: rebuilt.usd === null ? (sum?.usd ?? null) : (sum?.usd ?? 0) + rebuilt.usd,
          gapMs: isMost ? rebuilt.gapMs : sum.gapMs,
        }
      }
      for (const call of log.calls.values()) turns[this.#turnAt(call.ts)].tools++
    }
    return turns[0].requests === 0 && turns[0].tools === 0 ? turns.slice(1) : turns
  }

  /**
   * 依模型與 effort 分組的用量，費用高的在前。快速模式和顧問的計費方式不同，各自一組。
   * `turns` 是用到這個組合的對話數，`perTurn` 是平均每次對話的費用；第一次輸入之前的請求都不計入這兩項。
   * `othersUsd` 是子代理和子程序的部分。沒有公布價格時費用都是 `null`。
   */
  models() {
    const groups = new Map()
    for (const { kind, requests } of this.agents) {
      for (const r of requests.values()) {
        const key = JSON.stringify([r.model, r.effort, r.isFast, r.isAdvisor])
        const sum = groups.get(key) ?? { model: r.model, effort: r.effort, isFast: r.isFast, isAdvisor: r.isAdvisor, seen: new Set(), requests: 0, up: 0, down: 0, usd: null, turnsUsd: 0, othersUsd: null }
        groups.set(key, sum)
        const turn = this.#turnAt(r.ts)
        if (turn > 0) sum.seen.add(turn)
        sum.requests++
        sum.up += promptOf(r.tokens)
        sum.down += r.tokens.output
        const cost = costOf(r)
        if (!cost) continue
        const usd = Object.values(cost).reduce((a, b) => a + b, 0)
        sum.usd = (sum.usd ?? 0) + usd
        sum.othersUsd = (sum.othersUsd ?? 0) + (kind === 'main' ? 0 : usd)
        if (turn > 0) sum.turnsUsd += usd
      }
    }
    return [...groups.values()]
      .map(({ seen, turnsUsd, ...m }) => ({ ...m, turns: seen.size, perTurn: m.usd === null || seen.size === 0 ? null : turnsUsd / seen.size }))
      .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || b.requests - a.requests)
  }

  events({ agent, kind, before, limit = 200 }) {
    const all = []
    for (const { id, log } of this.agents) {
      if (agent && agent !== id) continue
      for (const e of log.events) if (!kind || kind === e.kind) all.push({ ...e, agentId: id })
    }
    all.sort((a, b) => (isBefore(a, b) ? 1 : -1))
    const cursor = before ? parseCursor(before) : null
    const from = cursor ? all.findIndex(e => isBefore(e, cursor)) : 0
    const page = from === -1 ? [] : all.slice(from, from + limit)
    const items = page.map(({ index, isTurn, ...e }) => ({ ...e, key: `${e.agentId}:${index}`, turn: this.#turnAt(e.ts) }))
    return { items, nextBefore: from !== -1 && from + limit < all.length ? cursorOf(page.at(-1)) : null, total: all.length }
  }

  files() {
    const files = new Map()
    for (const { id, log } of this.agents) {
      for (const { file, result, ts } of log.calls.values()) {
        if (!file) continue
        const known = files.get(file.path) ?? { path: file.path, count: 0, ranges: [], tokens: 0, agents: [], ts }
        known.count++
        known.tokens += result
        if (!known.ranges.includes(file.range)) known.ranges.push(file.range)
        if (!known.agents.includes(id)) known.agents.push(id)
        if (ts > known.ts) known.ts = ts
        files.set(file.path, known)
      }
    }
    return [...files.values()].sort((a, b) => b.count - a.count || b.tokens - a.tokens)
  }

  shells() {
    // 子代理啟動的 shell，結束通知可能出現在別的代理的紀錄裡。
    const ended = new Map(this.agents.flatMap(a => [...a.log.ended]))
    return this.agents
      .flatMap(a => [...a.log.shells.values()].map(s => ({ ...s, agentId: a.id, endTs: ended.get(s.id)?.ts ?? null, status: ended.get(s.id)?.status ?? 'running' })))
      .sort((a, b) => (a.ts < b.ts ? -1 : 1))
  }

  timeline(bins) {
    const requests = this.agents.flatMap(a => [...a.requests.values()].filter(r => !r.isAdvisor && r.ts))
    const calls = this.agents.flatMap(a => [...a.log.calls.values()].filter(c => c.ts))
    const times = [...requests, ...calls].map(x => Date.parse(x.ts)).filter(Number.isFinite)
    if (times.length === 0) return null
    const start = times.reduce((a, b) => Math.min(a, b))
    const end = times.reduce((a, b) => Math.max(a, b))
    const size = Math.max(1, end - start) / bins
    const binOf = ts => Math.max(0, Math.min(bins - 1, Math.floor((Date.parse(ts) - start) / size)))
    const list = Array.from({ length: bins }, () => ({ requests: 0, tools: 0, models: {} }))
    for (const r of requests) {
      const bin = list[binOf(r.ts)]
      bin.requests++
      bin.models[r.model] = (bin.models[r.model] ?? 0) + 1
    }
    for (const c of calls) list[binOf(c.ts)].tools++
    const mark = (kind, agentId, ts, name) => ({ kind, agentId, ts, name, bin: binOf(ts) })
    const marks = this.agents.flatMap(a => {
      const first = a.kind === 'main' ? null : (a.requests.values().next().value?.ts ?? null)
      return [...a.log.events.filter(e => e.kind === 'compact').map(e => mark('compact', a.id, e.ts, e.name)), ...(first ? [mark('agent', a.id, first, null)] : [])]
    })
    marks.push(...this.shells().map(s => mark('shell', s.agentId, s.ts, s.command)))
    marks.sort((a, b) => (a.ts < b.ts ? -1 : 1))
    return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), binMs: size, bins: list, marks }
  }

  /** 工具、MCP、skill 各自的次數與估計 token。`input` 是呼叫內容，`result` 是結果。 */
  usage() {
    const groups = { tools: new Map(), mcp: new Map(), skills: new Map() }
    for (const { log } of this.agents) {
      for (const call of log.calls.values()) {
        const [group, name] = call.server ? ['mcp', call.server] : call.skill ? ['skills', call.skill] : ['tools', call.name]
        const sum = groups[group].get(name) ?? { name, count: 0, errors: 0, input: 0, result: 0 }
        sum.count++
        sum.errors += call.event.isError ? 1 : 0
        sum.input += call.input
        sum.result += call.result
        groups[group].set(name, sum)
      }
    }
    return Object.fromEntries(Object.entries(groups).map(([key, map]) => [key, [...map.values()].sort((a, b) => b.input + b.result - (a.input + a.result))]))
  }

  /**
   * 無人介入的執行時間：從有人操作，到下一次有人操作之前的最後一個請求。
   * 所有代理都超過 15 分鐘沒有請求時算閒置，之後另外算一段。前景指令最長 10 分鐘，不會被誤切。
   */
  away() {
    const main = this.agents.filter(a => a.kind === 'main')
    const timesOf = (list, kind) => list.map(ts => ({ at: Date.parse(ts), kind })).filter(x => Number.isFinite(x.at))
    const all = [
      ...timesOf(main.flatMap(a => a.log.humanAt), 'human'),
      ...timesOf(this.agents.flatMap(a => [...a.requests.values()].map(r => r.ts)), 'request'),
    ].sort((a, b) => a.at - b.at)
    const spans = []
    let from = null
    let last = null
    const finish = () => {
      if (from !== null && last !== null) spans.push(last - from)
      last = null
    }
    for (const { at, kind } of all) {
      if (kind === 'human' || at - (last ?? from ?? at) > IDLE_MS) {
        finish()
        from = at
      }
      if (kind === 'request') last = at
    }
    finish()
    spans.sort((a, b) => a - b)
    const mid = spans.length >> 1
    const medianMs = spans.length === 0 ? null : spans.length % 2 === 1 ? spans[mid] : (spans[mid - 1] + spans[mid]) / 2
    return { medianMs, longestMs: spans.at(-1) ?? null, count: spans.length }
  }

  /** 各子代理的派工與回報大小（估計 token）；還沒回報時是 `null`。 */
  handoffs() {
    const calls = new Map(this.agents.flatMap(a => [...a.log.calls]))
    const reports = new Map(this.agents.flatMap(a => [...a.log.reports]))
    const sizes = {}
    for (const { id, toolUseId, log } of this.agents) {
      const call = calls.get(toolUseId)
      if (!call) continue
      sizes[id] = { dispatch: call.dispatch ?? call.input, report: log.handedBack ?? reports.get(toolUseId) ?? (call.hasResult && !call.isAsync ? call.result : null) }
    }
    return sizes
  }

  /** 回傳判斷函式：這個項目有沒有用過；看不出來的種類是 `null`。 */
  #usedCheck() {
    const calls = this.agents.flatMap(a => [...a.log.calls.values()])
    const servers = new Set(calls.map(c => c.server))
    // 使用者直接輸入的 `/指令` 不會有工具呼叫。
    const typed = this.agents.flatMap(a => a.log.events.filter(e => e.kind === 'user' && e.detail.startsWith('/')).map(e => e.detail.slice(1).split(' ')[0]))
    const skills = [...new Set([...calls.flatMap(c => c.skill ?? []), ...typed])]
    return (id, { key, names = [] }) => {
      if (!key) return null
      if (id === 'mcp_tools') return servers.has(key)
      if (id !== 'skills' || key === 'built-in') return null
      return skills.some(name => name === key || name.startsWith(`${key}:`) || names.some(n => n === name || n.endsWith(`:${name}`)))
    }
  }

  /**
   * 開場內容的費用：還沒開始對話就占用的部分，每個請求都會重新送出，所以每次都要計費。
   * `snapshots`：session ID → 對話框上方 UI 存下的 Context 用量。沒有時以第一個請求的大小計算，無法分類。
   * 子代理和子程序沒有明細，合併成 `others`。都沒有請求時回傳 `null`。
   */
  opening(snapshots) {
    const isUsed = this.#usedCheck()
    const parts = new Map()
    const unpriced = {}
    const add = (id, usd, more) => {
      const sum = parts.get(id) ?? { id, tokens: null, usd: null }
      parts.set(id, { ...sum, ...more, usd: usd === null ? sum.usd : (sum.usd ?? 0) + usd })
    }
    let tokens = null
    let others = 0
    for (const { id, kind, requests } of this.agents) {
      const sent = [...requests.values()].filter(r => !r.isAdvisor)
      if (sent.length === 0) continue
      const known = kind === 'main' ? (snapshots.get(id)?.parts ?? []).filter(p => p.isOpening && p.tokens > 0) : []
      const size = known.reduce((n, p) => n + p.tokens, 0) || promptOf(sent[0].tokens)
      let usd = null
      for (const r of sent) {
        const spent = prefixUsdOf(r, size)
        if (spent === null) unpriced[r.model] = (unpriced[r.model] ?? 0) + 1
        else usd = (usd ?? 0) + spent
      }
      if (kind !== 'main') {
        add('others', usd, { count: ++others })
        continue
      }
      // 大小以目前這一段為準，之前各段只累計費用。
      tokens = size
      for (const part of parts.values()) if (part.id !== 'others') Object.assign(part, { tokens: 0, items: undefined })
      const shareOf = n => (usd === null ? null : (usd * n) / size)
      if (known.length === 0) add('unsplit', usd, { tokens: size })
      for (const part of known) add(part.id, shareOf(part.tokens), { tokens: part.tokens, items: part.items?.map(i => ({ ...i, usd: shareOf(i.tokens), isUsed: isUsed(part.id, i) })) })
    }
    if (parts.size === 0) return null
    const addUp = list => list.reduce((n, x) => (x.usd === null ? n : (n ?? 0) + x.usd), null)
    const all = [...parts.values()].sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0) || (b.tokens ?? 0) - (a.tokens ?? 0))
    const unused = all.flatMap(p => p.items ?? []).filter(i => i.isUsed === false)
    return { tokens, usd: addUp(all), unpriced, parts: all, unused: { count: unused.length, tokens: unused.reduce((n, i) => n + i.tokens, 0), usd: addUp(unused) } }
  }

  /** 各代理的工具呼叫數和背景 shell 數。 */
  counts() {
    return Object.fromEntries(this.agents.map(a => [a.id, { tools: a.log.calls.size, shells: a.log.shells.size }]))
  }
}
