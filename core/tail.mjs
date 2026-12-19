import { open } from 'node:fs/promises'

const BLOCK = 4 * 1024 * 1024
const NEWLINE = 0x0a
/** 記住已讀內容最後這麼多位元組，用來發現檔案被就地改寫。 */
const MARK_BYTES = 256

/** 逐步讀取一個 JSONL 檔，每次只回傳新增的完整行。 */
export class Tail {
  badLines = 0
  size = 0
  mtimeMs = 0
  /** 已處理完的位置，一定在某一行的開頭。 */
  #offset = 0
  #inode = null
  #mark = Buffer.alloc(0)

  constructor(path) {
    this.path = path
  }

  async poll() {
    let file
    try {
      file = await open(this.path, 'r')
      const { ino, size, mtimeMs } = await file.stat()
      const wasReset = this.#inode !== null && (ino !== this.#inode || size < this.#offset || !(await this.#isSameContent(file)))
      const { rows, badLines, offset } = await readLines(file, wasReset ? 0 : this.#offset, size)
      const mark = await readExact(file, Math.max(0, offset - MARK_BYTES), offset)
      // 全部讀完才更新狀態：中途失敗時，下次會從同一個位置重來，不會漏掉或重複。
      this.badLines = (wasReset ? 0 : this.badLines) + badLines
      this.size = size
      this.mtimeMs = mtimeMs
      this.#offset = offset
      this.#inode = ino
      this.#mark = mark
      return { rows, wasReset, status: 'ok' }
    } catch (error) {
      const status = error.code === 'ENOENT' && this.#inode === null ? 'missing' : 'stale'
      return { rows: [], wasReset: false, status, error: error.message }
    } finally {
      await file?.close().catch(() => undefined)
    }
  }

  async #isSameContent(file) {
    return this.#mark.equals(await readExact(file, this.#offset - this.#mark.length, this.#offset))
  }
}

async function readExact(file, from, to) {
  const bytes = Buffer.alloc(to - from)
  if (bytes.length > 0) await file.read(bytes, 0, bytes.length, from)
  return bytes
}

async function readLines(file, start, end) {
  const rows = []
  let badLines = 0
  let offset = start
  /** 還沒遇到換行字元的片段。以位元組保留，避免把一個中文字切成兩半。 */
  let pending = []
  const take = bytes => {
    const text = bytes.toString('utf8').trim()
    if (!text) return
    try {
      const row = JSON.parse(text)
      if (row && typeof row === 'object' && !Array.isArray(row)) rows.push(row)
      else badLines++
    } catch {
      badLines++
    }
  }
  for (let at = start; at < end; ) {
    const block = Buffer.allocUnsafe(Math.min(BLOCK, end - at))
    const { bytesRead } = await file.read(block, 0, block.length, at)
    if (bytesRead === 0) break
    const bytes = block.subarray(0, bytesRead)
    let from = 0
    for (let to = bytes.indexOf(NEWLINE); to !== -1; to = bytes.indexOf(NEWLINE, from)) {
      const line = bytes.subarray(from, to)
      take(pending.length > 0 ? Buffer.concat([...pending, line]) : line)
      pending = []
      from = to + 1
      offset = at + from
    }
    if (from < bytes.length) pending.push(bytes.subarray(from))
    at += bytesRead
  }
  return { rows, badLines, offset }
}
