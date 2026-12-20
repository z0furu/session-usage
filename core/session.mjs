import { readFile } from 'node:fs/promises'

import { Activity, AgentLog, unwrapPastes } from './activity.mjs'
import { findAgents, findSession } from './discover.mjs'
import { Ledger, sumTotals, totalsOf } from './ledger.mjs'
import { eachOf } from './pool.mjs'
import { promptOf } from './pricing.mjs'
import { Tail } from './tail.mjs'

const RUNNING_MS = 10 * 60_000
const TITLE_LENGTH = 80

/** 一個代理的紀錄檔和累計。讀取失敗時保留上次的數字。 */
export class AgentReader {
  ledger = new Ledger()
  log = new AgentLog()
  meta = {}
  titles = {}
  cwd = null
  /** 工作資料夾 → 出現的行數。 */
  cwds = new Map()
  hasRead = false
  isStale = false
  #isMoved = false

  constructor(id, kind, path) {
    this.id = id
    this.kind = kind
    this.tail = new Tail(path)
  }

  /** 檔案搬到別處時換新路徑。請求以 ID 去除重複，所以重讀不會重複計算，也不會歸零。 */
  moveTo(path) {
    if (path === this.tail.path) return
    this.tail = new Tail(path)
    this.#isMoved = true
  }

  async poll() {
    const result = await this.tail.poll()
    this.isStale = result.status === 'stale'
    if (result.status !== 'ok') return result
    // 檔案被換掉或改寫時從頭重讀。累計不清除，已經用掉的 token 不會因此消失。
    if (result.wasReset) this.titles = {}
    if (result.wasReset || this.#isMoved) this.log.reset()
    this.#isMoved = false
    this.hasRead = true
    this.ledger.add(result.rows)
    this.log.add(result.rows)
    for (const row of result.rows) this.#note(row)
    return result
  }

  #note(row) {
    if (typeof row.cwd === 'string') {
      this.cwd = row.cwd
      this.cwds.set(row.cwd, (this.cwds.get(row.cwd) ?? 0) + 1)
    }
    if (row.type === 'custom-title') this.titles.custom = row.customTitle
    else if (row.type === 'ai-title') this.titles.ai = row.aiTitle
    else if (row.type === 'user') this.titles.first ??= promptText(row)
  }

  async readMeta() {
    if (this.meta.finished === true) return
    try {
      this.meta = JSON.parse(await readFile(this.tail.path.replace(/\.jsonl$/, '.meta.json'), 'utf8')) ?? {}
    } catch {
      // 還沒寫入或暫時讀不到：沿用上次的內容。
    }
  }

  get title() {
    return this.titles.custom || this.titles.ai || this.titles.first || null
  }

  get status() {
    if (this.meta.finished === true) return 'done'
    return Date.now() - this.tail.mtimeMs < RUNNING_MS ? 'running' : 'unknown'
  }

  /** `own`：這個代理自己的請求，不含已經算給別的代理的。 */
  report(parentId, own) {
    const requests = [...this.ledger.requests.values()].filter(r => !r.isAdvisor)
    const last = requests.at(-1)
    const compaction = this.ledger.compactions.at(-1)
    return {
      id: this.id,
      kind: this.kind,
      parentId,
      name: this.meta.agentType ?? null,
      description: this.kind === 'subagent' ? (this.meta.description ?? null) : this.title,
      model: last?.model ?? this.meta.model ?? null,
      effort: last?.effort ?? this.meta.effort ?? null,
      status: this.status,
      isStale: this.isStale,
      totals: this.hasRead ? totalsOf(own) : null,
      sinceCompact: this.hasRead && compaction ? totalsOf(own, compaction.ts) : null,
      context: last ? promptOf(last.tokens) : null,
    }
  }
}

/** 使用者親自輸入的第一句話；指令、系統補充和工具結果都不算。 */
function promptText(row) {
  if (row.isMeta || row.isCompactSummary) return undefined
  const content = row.message?.content
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.find(b => b?.type === 'text')?.text : null
  const line = typeof text === 'string' ? unwrapPastes(text).trim().replace(/\s+/g, ' ') : ''
  return !line || line.startsWith('<') ? undefined : line.slice(0, TITLE_LENGTH)
}

/** 一段紀錄：一個 session 的主代理、它的子代理和子程序。 */
class Segment {
  subagents = new Map()
  subprocesses = new Map()

  constructor(configDir, sid, kind) {
    this.configDir = configDir
    this.sid = sid
    this.main = new AgentReader(sid, kind, '')
    this.isFound = false
    /** 有子代理資料夾讀不到，可能少算。 */
    this.isPartial = false
  }

  async refresh(links, seen) {
    await this.#readMain()
    await this.#readSubagents()
    for (const sid of links.subprocessesOf(this.sid)) {
      if (seen.has(sid) && !this.subprocesses.has(sid)) continue
      seen.add(sid)
      if (!this.subprocesses.has(sid)) this.subprocesses.set(sid, new Segment(this.configDir, sid, 'subprocess'))
      await this.subprocesses.get(sid).refresh(links, seen)
    }
  }

  async #readMain() {
    if (this.isFound && (await this.main.poll()).status === 'ok') return
    let path
    try {
      path = await findSession(this.configDir, this.sid)
    } catch {
      this.main.isStale = true
      return
    }
    if (!this.isFound) this.main.isStale = false
    if (!path || (this.isFound && path === this.main.tail.path)) return
    this.isFound = true
    this.main.moveTo(path)
    await this.main.poll()
  }

  async #readSubagents() {
    const { files, isPartial } = await findAgents(this.configDir, this.sid, this.main.tail.path)
    this.isPartial = isPartial
    for (const [id, path] of files) {
      const known = this.subagents.get(id)
      if (known) known.moveTo(path)
      else this.subagents.set(id, new AgentReader(id, 'subagent', path))
    }
    await eachOf([...this.subagents.values()], async agent => {
      await agent.readMeta()
      // 檔案列出後又消失也算讀取失敗，不能當成沒有這個代理。
      if ((await agent.poll()).status === 'missing') agent.isStale = true
    })
  }

  get isMissing() {
    return !this.main.hasRead && !this.main.isStale && this.subagents.size === 0
  }

  /** 這一段所有的代理，每個都帶有派出它的代理。 */
  *agents(parentId = null) {
    yield { reader: this.main, parentId }
    const parentOf = new Map()
    for (const agent of [this.main, ...this.subagents.values()]) for (const id of agent.log.calls.keys()) parentOf.set(id, agent.id)
    for (const agent of this.subagents.values()) {
      const parent = parentOf.get(agent.meta.toolUseId)
      yield { reader: agent, parentId: parent && parent !== agent.id ? parent : this.sid }
    }
    for (const child of this.subprocesses.values()) yield* child.agents(this.sid)
  }

  /** 這一段和底下的子程序，是否有子代理資料夾讀不到。 */
  get hasGap() {
    return this.isPartial || [...this.subprocesses.values()].some(s => s.hasGap)
  }
}

/**
 * 把每個請求只分給第一個含有它的代理，各代理相加才會等於總數。
 * 同一個代理的紀錄在好幾段都有時（`/clear` 可能把它一起帶過去），只保留內容最完整的一份。
 */
function assign(agents) {
  const byId = new Map()
  for (const { reader } of agents) {
    const kept = byId.get(reader.id)
    if (!kept || reader.ledger.requests.size > kept.ledger.requests.size) byId.set(reader.id, reader)
  }
  const isCopy = ({ id, ledger }) => {
    const kept = byId.get(id).ledger.requests
    return kept !== ledger.requests && [...ledger.requests.keys()].every(key => kept.has(key))
  }
  const taken = new Set()
  return agents
    .filter(a => !isCopy(a.reader))
    .map(a => {
      const all = a.reader.ledger.requests
      const own = new Map([...all].filter(([id]) => !taken.has(id)))
      for (const id of all.keys()) taken.add(id)
      return { ...a, own }
    })
}

/** 讀取一個 session（含 `/clear` 之前的段落），每次 `refresh()` 只處理新增的內容。 */
export class SessionReader {
  #segments = new Map()
  #chain = []
  #running = null

  constructor(configDir, sid, links) {
    this.configDir = configDir
    this.sid = sid
    this.links = links
  }

  refresh() {
    return (this.#running ??= this.#refresh().finally(() => (this.#running = null)))
  }

  async #refresh() {
    await this.links.refresh()
    const chain = []
    for (let sid = this.sid; sid && !chain.includes(sid); sid = this.links.previousByClear(sid)) chain.unshift(sid)
    const seen = new Set(chain)
    for (const sid of chain) {
      if (!this.#segments.has(sid)) this.#segments.set(sid, new Segment(this.configDir, sid, 'main'))
      await this.#segments.get(sid).refresh(this.links, seen)
    }
    this.#chain = chain.map(sid => this.#segments.get(sid))
    return this.#report(this.#chain)
  }

  /** 上次 `refresh()` 讀到的活動紀錄；`isChain` 時包含 `/clear` 之前的段落。 */
  activity(isChain) {
    const agents = (isChain ? this.#chain : this.#chain.slice(-1)).flatMap(s => [...s.agents()])
    return new Activity(assign(agents).map(({ reader: r, parentId, own }) => ({ id: r.id, kind: r.kind, parentId, toolUseId: r.meta.toolUseId ?? null, log: r.log, requests: own })))
  }

  #report(segments) {
    const current = segments.at(-1)
    const present = segments.filter(s => s === current || !s.isMissing)
    const readers = present.flatMap(s => [...s.agents()].map(a => a.reader))
    const reportsOf = list => assign(list.flatMap(s => [...s.agents()])).map(a => a.reader.report(a.parentId, a.own))
    const agents = reportsOf([current])
    const chainAgents = present.length === 1 ? agents : reportsOf(present)
    // 全部都沒讀到時沒有總數；不能當成 0。
    const totalOf = list => (list.some(a => a.totals) ? sumTotals(list.flatMap(a => a.totals ?? [])) : null)
    const official = present.map(s => s.main.ledger.officialUsd)
    const updatedAt = Math.max(0, ...readers.map(r => r.tail.mtimeMs))
    return {
      sessionId: this.sid,
      title: current.main.title,
      cwd: current.main.cwd,
      updatedAt: updatedAt || null,
      isEmpty: current.isMissing,
      total: totalOf(agents),
      officialUsd: current.main.ledger.officialUsd,
      compactions: current.main.ledger.compactions,
      agents,
      staleAgents: chainAgents.filter(a => a.isStale).map(a => a.id),
      isPartial: present.some(s => s.hasGap),
      badLines: readers.reduce((n, r) => n + r.tail.badLines, 0),
      segments: segments.map(s => ({ sessionId: s.sid, isMissing: s.isMissing })),
      chainTotal: totalOf(chainAgents),
      chainAgents,
      // 有一段沒有官方計數時，加總會偏低又看不出來，所以不提供。
      chainOfficialUsd: official.includes(null) ? null : official.reduce((a, b) => a + b, 0),
      chainCompactions: present.flatMap(s => s.main.ledger.compactions),
    }
  }
}
