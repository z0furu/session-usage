import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Picture, Pictures } from '../types'
import { dataDir } from './config'
import { chaseCustom } from './critter'
import { KINDS, MAX_SOURCE, pictureFrom, RASTER_TOO_BIG, rasterLimit, SVG_TOO_BIG, targetFrom } from './picture'
import type { Kind } from './picture'

// 使用者自己放的圖片，用來取代內建小動物。只讀本機檔案。

const pictures = atom({ plugin: 'session-usage', key: 'pictures' } as const, null)

/** `target` 是執行中被追的東西。 */
type Role = 'running' | 'sleeping' | 'target'

/** 檔名不分大小寫，因為 macOS 和 Windows 也不分。 */
function find(names: string[], role: Role): { name: string; kind: Kind } | undefined {
  for (const kind of KINDS) {
    const name = names.find(n => n.toLowerCase() === `${role}.${kind}`)
    if (name) return { name, kind }
  }
  return undefined
}

async function load($: EngineInterface, path: string, kind: Kind, size: number, role: Role): Promise<{ source?: string; reason?: string }> {
  try {
    // 明顯放不下的檔案不用讀。SVG 的上限是字元數，一個字元最多 3 個位元組。
    if (kind === 'svg' ? size > MAX_SOURCE * 3 : size > rasterLimit(kind)) return { reason: kind === 'svg' ? SVG_TOO_BIG : RASTER_TOO_BIG }
    const text = kind === 'svg' ? await $.fs.read(path) : ''
    if (kind === 'svg' && role !== 'target') return pictureFrom(kind, text)
    const { base64 } = await $.fs.read(path, { as: 'bytes' })
    return role === 'target' ? targetFrom(kind, base64, text) : pictureFrom(kind, base64)
  } catch {
    return { reason: '讀不到檔案' }
  }
}

async function look($: EngineInterface, dir: string, names: string[], role: Role, held: Picture | undefined): Promise<Picture | undefined> {
  const found = find(names, role)
  if (!found) return undefined
  const path = `${dir}/${found.name}`
  const { size, mtimeMs } = await $.fs.stat(path).catch(() => ({ size: -1, mtimeMs: -1 }))
  // 檔案沒變就沿用：圖的內容一變，動畫就會從頭播放；有問題的檔案也只提醒一次。
  if (held?.path === path && held.size === size && held.mtimeMs === mtimeMs) return held
  const { source, reason } = await load($, path, found.kind, size, role)
  if (reason) $.ui.toast(`無法使用自訂圖片 ${path}：${reason}。${role === 'target' ? '先不顯示這張圖。' : '先改用內建的小動物。'}`, { timeoutMs: 10_000 })
  return { path, size, mtimeMs, ...(source && { source }) }
}

/** 檢查圖片有沒有新增、更新或刪除。沒變時不寫入，畫面就不會重畫。 */
export async function lookAtPictures($: EngineInterface): Promise<void> {
  const dir = `${await dataDir($)}/critter`
  // 資料夾通常不存在。
  const names = (await $.fs.list(dir).catch(() => [])).filter(f => f.kind !== 'dir').map(f => f.name)
  const held = await read($, pictures)
  const running = await look($, dir, names, 'running', held?.running)
  const sleeping = await look($, dir, names, 'sleeping', held?.sleeping)
  const target = await look($, dir, names, 'target', held?.target)
  if (running === held?.running && sleeping === held?.sleeping && target === held?.target) return
  let chase = target?.source && chaseCustom(target.source, (running ?? sleeping)?.source)
  if (target && chase && chase.length > MAX_SOURCE) {
    chase = undefined
    $.ui.toast(`無法使用自訂圖片 ${target.path}：和主角的圖片加起來太大，兩張合計的上限約 95 KB。先不顯示這張圖。`, { timeoutMs: 10_000 })
  }
  await update($, pictures, (): Pictures => ({ ...(running && { running }), ...(sleeping && { sleeping }), ...(target && { target }), ...(chase && { chase }) }))
}

/** 目前狀態要畫的自訂圖片；沒有或不能用時是 `undefined`。主角只放一張時，兩種狀態都用它。 */
export async function customSource($: EngineInterface, isRunning: boolean): Promise<string | undefined> {
  const { running, sleeping, chase } = (await read($, pictures)) ?? {}
  return isRunning ? (chase ?? (running ?? sleeping)?.source) : (sleeping ?? running)?.source
}
