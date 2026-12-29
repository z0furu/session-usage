import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, win32 } from 'node:path'

import { Activity } from './activity.mjs'
import { listRecords } from './discover.mjs'
import { eachOf } from './pool.mjs'
import { costOf, prefixUsdOf, promptOf } from './pricing.mjs'
import { AgentReader } from './session.mjs'

const TOP = 10
/** 同時讀取的檔案數。紀錄檔可能很大，太多會占用大量記憶體。 */
const READING = 8
const WORKTREE = /^(.+?)[\\/]\.(?:claude[\\/])?worktrees[\\/][^\\/]+/
const WORKSPACE = /[\\/]scratch-workspaces[\\/]/
const SCRATCH = /^(?:\/private)?\/(?:tmp|var\/folders)\//
const WINDOWS_SCRATCH = /^[a-z]:\\users\\[^\\]+\\appdata\\local\\temp(?:\\|$)/i

/** Windows 的同一個資料夾有好幾種寫法（`c:\\a`、`C:/a`），統一成一種。其他路徑不變。 */
const tidy = path => (/^[a-z]:[\\/]/i.test(path) ? win32.normalize(path[0].toUpperCase() + path.slice(1)) : path)

/** 工作資料夾屬於哪個專案。git worktree 算原本的專案；暫存資料夾沒有專案，是 `null`。 */
export async function projectOf(cwd) {
  if (!cwd || WORKSPACE.test(cwd)) return null
  // 專案裡的 worktree 用完通常會刪掉，所以先看路徑，不依賴檔案還在不在。
  const from = tidy(WORKTREE.exec(cwd)?.[1] ?? cwd)
  for (let dir = from; dir !== dirname(dir) && dir !== homedir(); dir = dirname(dir)) {
    const git = join(dir, '.git')
    const info = await stat(git).catch(() => null)
    if (info?.isDirectory()) return dir
    if (info?.isFile()) return tidy(/^gitdir: (.+)\/\.git\/worktrees\/[^/]+\s*$/.exec(await readFile(git, 'utf8').catch(() => ''))?.[1] ?? dir)
  }
  return SCRATCH.test(from) || WINDOWS_SCRATCH.test(from) ? null : from
}

/** `cacheRead` 是 `up` 裡從快取讀取的部分。 */
const sums = () => ({ requests: 0, up: 0, down: 0, cacheRead: 0, usd: 0, unpriced: {} })
function addTo(sum, r) {
  if (!r.isAdvisor) sum.requests++
  sum.up += r.up
  sum.down += r.down
  sum.cacheRead += r.cacheRead
  if (r.usd === null) sum.unpriced[r.model] = (sum.unpriced[r.model] ?? 0) + 1
  else sum.usd += r.usd
}
const entryOf = (map, key, make) => {
  if (!map.has(key)) map.set(key, make())
  return map.get(key)
}
const addSums = (sum, more) => {
  for (const key of ['requests', 'up', 'down', 'cacheRead', 'usd']) sum[key] += more[key]
  for (const [model, n] of Object.entries(more.unpriced)) sum.unpriced[model] = (sum.unpriced[model] ?? 0) + n
}
const tokensOf = sum => sum.up + sum.down
/** 由費用高到低。 */
const ranks = map => [...map.values()].sort((a, b) => b.usd - a.usd || b.requests - a.requests)

const settingOf = ({ model, effort, isFast, isAdvisor }) => ({ model, effort, isFast, isAdvisor })
/** 把一個請求加到它的模型與 effort 那一組，回傳那一組。主代理和其他代理分開。 */
function addToModel(models, r, isOther) {
  const setting = settingOf(r)
  const sum = entryOf(models, JSON.stringify([isOther, ...Object.values(setting)]), () => ({ ...setting, isOther, ...sums() }))
  addTo(sum, r)
  // 顧問的請求不計入請求數，自己這一組仍要看得出用了幾次。
  if (r.isAdvisor) sum.requests++
  return sum
}

const dateOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 這個時間所在那一天或那一週（星期一開始）的起點，當地時間。 */
function startOf(time, unit) {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (unit === 'week' ? (d.getDay() + 6) % 7 : 0))
}

/** 這台電腦所有 session 的累計。每個檔案讀完只留下各請求的摘要，之後只重讀有變動的檔案。 */
export class History {
  #files = new Map()
  /** 工作資料夾 → 所屬的專案，以及專案的資料夾還在不在。 */
  #projects = new Map()
  #failed = 0
  #running = null

  /** `snapshotOf`：session ID → 對話框上方 UI 存下的 Context 用量，沒有時是 `null`。 */
  constructor(configDir, links, snapshotOf) {
    this.configDir = configDir
    this.links = links
    this.snapshotOf = snapshotOf
  }

  refresh() {
    return (this.#running ??= this.#refresh().finally(() => (this.#running = null)))
  }

  async #refresh() {
    const { records, failed } = await listRecords(this.configDir)
    this.#failed = failed
    const isListed = new Set(records.map(r => r.path))
    // 有資料夾讀不到時，不能把裡面的紀錄當成已刪除。
    if (failed === 0) for (const path of this.#files.keys()) if (!isListed.has(path)) this.#files.delete(path)
    await this.links.refresh()
    await eachOf(
      records,
      async record => {
        try {
          await this.#read(record)
        } catch (error) {
          if (error.code === 'ENOENT') this.#files.delete(record.path)
          else this.#failed++
        }
      },
      READING,
    )
  }

  /**
   * 一個 session 的專案：最常用的資料夾所屬的專案。改過名稱或已刪除的資料夾先跳過，
   * 找不到還存在的才採用，同一個專案才不會拆成好幾個。
   */
  async #projectFor(cwds) {
    let best = null
    for (const [cwd] of [...cwds].sort((a, b) => b[1] - a[1])) {
      if (!this.#projects.has(cwd)) {
        const path = await projectOf(cwd)
        this.#projects.set(cwd, { path, isThere: path !== null && (await stat(path).then(() => true, () => false)) })
      }
      const { path, isThere } = this.#projects.get(cwd)
      if (isThere) return path
      best ??= path
    }
    return best
  }

  async #read({ path, sid, kind }) {
    const { ino, size, mtimeMs, birthtimeMs } = await stat(path)
    const known = this.#files.get(path)
    if (known && known.ino === ino && known.size === size && known.mtimeMs === mtimeMs) return
    const reader = new AgentReader(sid, kind, path)
    const { status, error } = await reader.poll()
    if (status !== 'ok') throw new Error(error)
    if (kind !== 'main') await reader.readMeta()
    const { requests } = reader.ledger
    const rebuilds = new Activity([{ id: sid, kind, log: reader.log, requests }]).rebuilds()
    const first = [...requests.values()].find(r => !r.isAdvisor)
    const snapshot = kind === 'main' ? await this.snapshotOf(sid) : null
    const opening = (snapshot?.parts ?? []).reduce((n, p) => (p.isOpening ? n + p.tokens : n), 0) || (first ? promptOf(first.tokens) : 0)
    const summaryOf = r => {
      const cost = costOf(r)
      return {
        id: r.id,
        at: Date.parse(r.ts),
        model: r.model,
        effort: r.effort,
        isFast: r.isFast,
        isAdvisor: r.isAdvisor,
        up: promptOf(r.tokens),
        down: r.tokens.output,
        cacheRead: r.tokens.cacheRead,
        usd: cost && Object.values(cost).reduce((a, b) => a + b, 0),
        opening: r.isAdvisor ? 0 : (prefixUsdOf(r, opening) ?? 0),
        rebuilt: rebuilds.get(r)?.usd ?? 0,
        openingTokens: r.isAdvisor ? 0 : Math.min(opening, promptOf(r.tokens)),
        rebuiltTokens: rebuilds.get(r)?.tokens ?? 0,
      }
    }
    this.#files.set(path, { path, sid, kind, ino, size, mtimeMs, bornAt: birthtimeMs, title: kind === 'main' ? reader.title : (reader.meta.description ?? reader.meta.agentType ?? null), project: await this.#projectFor(reader.cwds), requests: [...requests.values()].map(summaryOf) })
  }

  /** 最近 `days` 天（含今天）的累計，`0` 是全部。 */
  summary(days, now = new Date()) {
    const unit = days === 7 ? 'day' : 'week'
    const since = days > 0 ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1).getTime() : -Infinity
    // 複製出來的紀錄比較晚建立，所以重複的請求算給最早的檔案。
    const files = [...this.#files.values()].sort((a, b) => a.bornAt - b.bornAt)
    const mains = new Map()
    for (const f of files) {
      const known = mains.get(f.sid)
      if (!known || (f.kind === 'main' && (known.kind !== 'main' || f.mtimeMs > known.mtimeMs))) mains.set(f.sid, f)
    }
    const rootOf = sid => {
      const seen = new Set([sid])
      for (let up = this.links.parentOf(sid); up && mains.has(up) && !seen.has(up); up = this.links.parentOf(sid)) seen.add((sid = up))
      return sid
    }

    const total = sums()
    const kinds = { opening: 0, others: 0, rebuilt: 0 }
    const kindTokens = { ...kinds }
    const sessions = new Map()
    const models = new Map()
    /** 模型那一組 → 用過它的 session。 */
    const usedBy = new Map()
    const periods = new Map()
    const taken = new Set()
    let firstAt = Infinity
    for (const f of files) {
      const id = rootOf(f.sid)
      const isOther = f.kind !== 'main' || id !== f.sid
      for (const r of f.requests) {
        if (taken.has(r.id)) continue
        taken.add(r.id)
        if (r.at < firstAt) firstAt = r.at
        if (days > 0 && !(r.at >= since)) continue
        const session = entryOf(sessions, id, () => ({ id, title: mains.get(id).kind === 'main' ? mains.get(id).title : null, path: mains.get(id).project, lastAt: 0, models: new Map(), agents: new Map(), ...sums() }))
        addTo(total, r)
        addTo(session, r)
        addToModel(session.models, r, isOther)
        entryOf(usedBy, addToModel(models, r, isOther), () => new Set()).add(id)
        if (isOther) {
          const agent = entryOf(session.agents, f.kind === 'main' ? f.sid : f.path, () => ({ kind: f.kind === 'main' ? 'subprocess' : 'subagent', name: f.title, models: new Map(), ...sums() }))
          addTo(agent, r)
          addToModel(agent.models, r, isOther)
        }
        if (Number.isFinite(r.at)) {
          addTo(entryOf(periods, dateOf(startOf(r.at, unit)), sums), r)
          session.lastAt = Math.max(session.lastAt, r.at)
        }
        kinds.opening += r.opening
        kinds.rebuilt += r.rebuilt
        kindTokens.opening += r.openingTokens
        kindTokens.rebuilt += r.rebuiltTokens
        if (isOther) {
          kinds.others += r.usd ?? 0
          kindTokens.others += tokensOf(r)
        }
      }
    }

    const projects = new Map()
    for (const s of sessions.values()) {
      const sum = entryOf(projects, s.path, () => ({ path: s.path, sessions: 0, ...sums() }))
      sum.sessions++
      addSums(sum, s)
    }
    const named = [...projects.keys()].filter(Boolean).map(path => basename(path))
    const nameOf = path => (path === null ? null : named.filter(n => n === basename(path)).length > 1 ? `${basename(dirname(path))}/${basename(path)}` : basename(path))

    const ranked = ranks(sessions)
    const byTokens = [...ranked].sort((a, b) => tokensOf(b) - tokensOf(a) || b.requests - a.requests)
    const isTop = new Set([...ranked.slice(0, TOP), ...byTokens.slice(0, TOP)])
    const mostCount = Math.ceil(ranked.length / 10)
    const mostOf = (list, of) => list.slice(0, mostCount).reduce((n, s) => n + of(s), 0)
    return {
      days,
      unit,
      firstAt: Number.isFinite(firstAt) ? new Date(firstAt).toISOString() : null,
      sessions: sessions.size,
      total,
      periods: periodsBetween(periods, days > 0 ? Math.max(since, firstAt) : firstAt, now, unit),
      projects: ranks(projects).map(p => ({ ...p, name: nameOf(p.path) })),
      kinds,
      kindTokens,
      models: ranks(models).map(m => ({ ...m, sessions: usedBy.get(m).size })),
      // 費用和 Token 量各自的前幾名都要有，畫面再依顯示的單位排序。
      top: ranked.filter(s => isTop.has(s)).map(({ path, lastAt, ...s }) => ({
        ...s,
        project: nameOf(path),
        lastAt: lastAt > 0 ? new Date(lastAt).toISOString() : null,
        models: ranks(s.models),
        agents: ranks(s.agents).map(a => ({ ...a, models: ranks(a.models).map(settingOf) })),
      })),
      most: ranked.length > TOP ? { count: mostCount, usd: mostOf(ranked, s => s.usd), tokens: mostOf(byTokens, tokensOf) } : null,
      failed: this.#failed,
    }
  }
}

/** 從 `from` 到現在的每一天或每一週，中間沒有用量的也列出。 */
function periodsBetween(periods, from, now, unit) {
  if (!Number.isFinite(from)) return []
  const list = []
  for (let d = startOf(from, unit); d <= now; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (unit === 'week' ? 7 : 1))) list.push({ start: dateOf(d), ...(periods.get(dateOf(d)) ?? sums()) })
  return list
}
