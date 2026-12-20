import { open, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { eachOf } from './pool.mjs'

const MARK = Buffer.from('"type":"derived-from"')
const NEWLINE = 0x0a

const isAbsent = error => error.code === 'ENOENT' || error.code === 'ENOTDIR'
const namesIn = dir => readdir(dir).catch(() => [])

/** 所有專案資料夾。還沒建立時是空的；讀不到時丟出錯誤，才不會被當成沒有紀錄。 */
const projectsIn = root => readdir(root).catch(error => (isAbsent(error) ? [] : Promise.reject(error)))

/** 在所有專案資料夾中尋找這個 session 的紀錄。有好幾份時採用最近更新的。`projects` 讀不到時丟出錯誤。 */
export async function findSession(configDir, sid) {
  const root = join(configDir, 'projects')
  let best = null
  for (const project of await projectsIn(root)) {
    const path = join(root, project, `${sid}.jsonl`)
    const info = await stat(path).catch(() => null)
    if (info?.isFile() && (!best || info.mtimeMs > best.mtimeMs)) best = { path, mtimeMs: info.mtimeMs }
  }
  return best?.path ?? null
}

/**
 * 一個 session 的所有子代理紀錄。主紀錄可能單獨被搬走，所以每個專案資料夾都找。
 * `files`：代理 ID（含子資料夾）→ 路徑，有好幾份時採用最近更新的。`isPartial`：有資料夾讀不到，可能少算。
 */
export async function findAgents(configDir, sid, mainPath) {
  const root = join(configDir, 'projects')
  const found = new Map()
  let isPartial = false
  const walk = async (dir, prefix) => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (!isAbsent(error)) isPartial = true
      return
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await walk(path, `${prefix}${entry.name}/`)
      else {
        const name = /^agent-(.+)\.jsonl$/.exec(entry.name)?.[1]
        if (name) found.set(prefix + name, [...(found.get(prefix + name) ?? []), path])
      }
    }
  }
  const projects = await projectsIn(root).catch(() => {
    isPartial = true
    return []
  })
  for (const project of projects) {
    const dir = join(root, project, sid, 'subagents')
    try {
      await stat(dir)
    } catch (error) {
      // 不相關的專案資料夾沒有權限時不提示；主紀錄旁邊的讀不到才可能少算。
      if (!isAbsent(error) && mainPath && dirname(mainPath) === join(root, project)) isPartial = true
      continue
    }
    await walk(dir, '')
  }
  const files = new Map()
  for (const [id, paths] of found) files.set(id, paths.length === 1 ? paths[0] : await newestOf(paths))
  return { files, isPartial }
}

async function newestOf(paths) {
  const times = await Promise.all(paths.map(path => stat(path).then(i => i.mtimeMs, () => -1)))
  return paths[times.indexOf(Math.max(...times))]
}

/**
 * 這台電腦的所有紀錄檔：`{ path, sid, kind }`，子代理的 `sid` 是派出它的 session。
 * `failed`：讀不到的資料夾數，這些資料夾的用量沒有算到。
 */
export async function listRecords(configDir) {
  const root = join(configDir, 'projects')
  const records = []
  let failed = 0
  const list = (dir, options) =>
    readdir(dir, options).catch(error => {
      if (!isAbsent(error)) failed++
      return []
    })
  for (const project of await projectsIn(root)) {
    for (const entry of await list(join(root, project), { withFileTypes: true })) {
      const path = join(root, project, entry.name)
      if (entry.isDirectory()) {
        const dir = join(path, 'subagents')
        for (const name of await list(dir, { recursive: true })) if (/(?:^|\/)agent-[^/]+\.jsonl$/.test(name)) records.push({ path: join(dir, name), sid: entry.name, kind: 'subagent' })
      } else if (entry.name.endsWith('.jsonl')) records.push({ path, sid: basename(entry.name, '.jsonl'), kind: 'main' })
    }
  }
  return { records, failed }
}

/** 所有 session 之間的 `/clear` 與子程序關係。每個檔案只讀新增的部分。 */
export class Links {
  #files = new Map()
  #previous = new Map()
  #children = new Map()
  #parents = new Map()
  #running = null

  constructor(configDir) {
    this.root = join(configDir, 'projects')
  }

  previousByClear(sid) {
    return this.#previous.get(sid) ?? null
  }

  subprocessesOf(sid) {
    return [...(this.#children.get(sid) ?? [])]
  }

  /** 用 `claude -p` 等指令開出這個 session 的 session。 */
  parentOf(sid) {
    return this.#parents.get(sid) ?? null
  }

  refresh() {
    return (this.#running ??= this.#scan().finally(() => (this.#running = null)))
  }

  async #scan() {
    const paths = []
    for (const project of await namesIn(this.root)) {
      for (const name of await namesIn(join(this.root, project))) if (name.endsWith('.jsonl')) paths.push(join(this.root, project, name))
    }
    // 讀取失敗的檔案保留已知的關係，下次再試。
    await eachOf(paths, path => this.#read(path).catch(() => undefined))
  }

  async #read(path) {
    const info = await stat(path)
    const known = this.#files.get(path)
    const isSame = known?.ino === info.ino && info.size >= known.offset
    if (!info.isFile() || (isSame && known.size === info.size)) return
    const start = isSame ? known.offset : 0
    const file = await open(path, 'r')
    let bytes
    try {
      const buffer = Buffer.allocUnsafe(info.size - start)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
      bytes = buffer.subarray(0, bytesRead)
    } finally {
      await file.close()
    }
    const end = bytes.lastIndexOf(NEWLINE) + 1
    for (let at = bytes.indexOf(MARK); at !== -1 && at < end; ) {
      const from = bytes.lastIndexOf(NEWLINE, at) + 1
      const to = bytes.indexOf(NEWLINE, at)
      this.#take(bytes.toString('utf8', from, to), basename(path, '.jsonl'))
      at = bytes.indexOf(MARK, to)
    }
    this.#files.set(path, { ino: info.ino, size: info.size, offset: start + end })
  }

  #take(line, sid) {
    let row
    try {
      row = JSON.parse(line)
    } catch {
      return
    }
    if (row.type !== 'derived-from' || !Array.isArray(row.sessions)) return
    for (const link of row.sessions) {
      if (typeof link?.id !== 'string' || link.id === sid) continue
      // `started` 是建立這筆關係的 session。不相符代表這個檔案是別的紀錄的副本。
      if (typeof link.started === 'string' && link.started !== sid) continue
      if (link.via === 'clear') this.#previous.set(sid, link.id)
      else if (link.via === 'subprocess') {
        if (!this.#children.has(link.id)) this.#children.set(link.id, new Set())
        this.#children.get(link.id).add(sid)
        this.#parents.set(sid, link.id)
      }
    }
  }
}
