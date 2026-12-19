import { open, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { eachOf } from './pool.mjs'

const MARK = Buffer.from('"type":"derived-from"')
const NEWLINE = 0x0a

const namesIn = dir => readdir(dir).catch(() => [])

/** 在所有專案資料夾中尋找這個 session 的紀錄。有好幾份時採用最近更新的。 */
export async function findSession(configDir, sid) {
  const root = join(configDir, 'projects')
  let best = null
  for (const project of await namesIn(root)) {
    const path = join(root, project, `${sid}.jsonl`)
    const info = await stat(path).catch(() => null)
    if (info?.isFile() && (!best || info.mtimeMs > best.mtimeMs)) best = { path, mtimeMs: info.mtimeMs }
  }
  return best?.path ?? null
}

/** 所有 session 之間的 `/clear` 與子程序關係。每個檔案只讀新增的部分。 */
export class Links {
  #files = new Map()
  #previous = new Map()
  #children = new Map()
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
      if (link.via === 'clear') this.#previous.set(sid, link.id)
      else if (link.via === 'subprocess') {
        if (!this.#children.has(link.id)) this.#children.set(link.id, new Set())
        this.#children.get(link.id).add(sid)
      }
    }
  }
}
