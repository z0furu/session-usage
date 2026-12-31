import { HEIGHT, TARGET_SIZE } from './critter'

// 把使用者的圖片轉成 `Svg` 能畫的內容。純函式，不碰檔案。
// 桌面版畫不出來時會改成顯示說明文字，而且不會通知外掛，所以要先檢查。

/** 引擎和桌面版接受的字元數上限。 */
export const MAX_SOURCE = 131_072

/** 同一個狀態有好幾種格式時，用排在前面的。 */
export const KINDS = ['svg', 'gif', 'webp', 'png', 'jpg', 'jpeg'] as const
export type Kind = (typeof KINDS)[number]
export type Raster = Exclude<Kind, 'svg'>

type Made = { source: string; reason?: undefined } | { source?: undefined; reason: string }

export const RASTER_TOO_BIG = '檔案太大，點陣圖的上限約 95 KB'
export const SVG_TOO_BIG = '檔案太大，SVG 的上限約 128 KB'

const JPEG = { mime: 'image/jpeg', label: 'JPEG', head: /^\/9j\// }
/** `head` 比對 base64 編碼後的檔頭。 */
const RASTERS: Record<Raster, { mime: string; label: string; head: RegExp }> = {
  gif: { mime: 'image/gif', label: 'GIF', head: /^R0lGOD(?:lh|dh)/ },
  // `RIFF`、4 個位元組的長度，再來是 `WEBP`。
  webp: { mime: 'image/webp', label: 'WebP', head: /^UklGR.{6}XRUJQ/ },
  png: { mime: 'image/png', label: 'PNG', head: /^iVBORw0KGgo/ },
  jpg: JPEG,
  jpeg: JPEG,
}

const wrap = (kind: Raster, base64: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${HEIGHT}"><image width="100%" height="${HEIGHT}" preserveAspectRatio="xMaxYMid meet" href="data:${RASTERS[kind].mime};base64,${base64}"/></svg>`

/** 包好後仍放得下的檔案大小（位元組）。 */
export const rasterLimit = (kind: Raster): number => Math.floor((MAX_SOURCE - wrap(kind, '').length) / 4) * 3

const NAME = '[A-Za-z_][\\w.-]*(?::[A-Za-z_][\\w.-]*)?'
const ATTRIBUTE = `(${NAME})\\s*=\\s*("[^"<]*"|'[^'<]*')`
// 依序是：註解、CDATA、宣告、標籤，以及不該出現的 `<`。
const TOKEN = new RegExp(`<!--(?:(?!--)[^])*-->|<!\\[CDATA\\[[^]*?\\]\\]>|<\\?[^]*?\\?>|<!DOCTYPE[^<>[]*>|<(/?)(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>|<`, 'g')
const BAD_ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i

const attributesOf = (text: string): [string, string][] => [...text.matchAll(new RegExp(ATTRIBUTE, 'g'))].map(([, name, value]) => [name!, value!])

/** 檢查語法，回傳最外層標籤的屬性，以及它在文字裡的位置。語法有誤時是 `undefined`。 */
function rootOf(text: string): { attributes: [string, string][]; start: number; inside: number; end: number } | undefined {
  const open: string[] = []
  let root: { attributes: [string, string][]; start: number; inside: number; end: number } | undefined
  let isClosed = false
  let at = 0
  for (const token of text.matchAll(TOKEN)) {
    const [whole, slash, name, rest = '', isEmpty] = token
    const between = text.slice(at, token.index)
    if (BAD_ENTITY.test(between) || (open.length === 0 && between.trim())) return undefined
    at = token.index + whole.length
    if (!name) {
      if (whole === '<' || (open.length === 0 && whole.startsWith('<![')) || (root && whole.startsWith('<!D'))) return undefined
      continue
    }
    if (slash) {
      if (rest || isEmpty || open.pop() !== name) return undefined
    } else {
      if (isClosed) return undefined
      const attributes = attributesOf(rest)
      const names = attributes.map(([key]) => key)
      if (new Set(names).size < names.length || BAD_ENTITY.test(rest)) return undefined
      // 用了前綴（例如 `xlink:href`）卻沒有宣告，整張圖都畫不出來。
      for (const [prefix] of [name, ...names].filter(n => n.includes(':')).map(n => n.split(':')))
        if (prefix !== 'xml' && prefix !== 'xmlns' && !text.includes(`xmlns:${prefix}=`)) return undefined
      if (!root) {
        if (name !== 'svg') return undefined
        root = { attributes, start: token.index, inside: at, end: at }
      }
      if (!isEmpty) open.push(name)
    }
    if (root && open.length === 0) {
      isClosed = true
      root.end = at
    }
  }
  return isClosed && !text.slice(at).trim() ? root : undefined
}

const PX: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }
function pxOf(value: string | undefined): number | undefined {
  const [, number, unit = ''] = /^["']\s*(\d*\.?\d+)([a-z]*)\s*["']$/.exec(value ?? '') ?? []
  const px = Number(number) * (PX[unit] ?? NaN)
  return px > 0 ? px : undefined
}

// 只改寫最外層的標籤，不另外包一層：包在 `<image>` 裡的 SVG，動畫不會播放。
function svgFrom(raw: string): Made {
  const text = raw.replace(/^\uFEFF/, '')
  // 桌面版不畫內嵌字型，也不畫樣式裡的 SVG。
  if (/<font[\s>/]/.test(text) || (/@font-face|@import/i.test(text) && /data:/i.test(text)) || /data:\s*(?:image\/svg|text\/xml|application\/x)/i.test(text)) return { reason: 'SVG 裡不能內嵌字型或另一個 SVG' }
  const root = rootOf(text)
  const all = new Map(root?.attributes)
  const xmlns = all.get('xmlns')
  if (!root || (xmlns && xmlns.slice(1, -1) !== 'http://www.w3.org/2000/svg')) return { reason: '不是有效的 SVG，或語法有誤' }
  const [width, height] = [pxOf(all.get('width')), pxOf(all.get('height'))]
  if (!all.has('viewBox')) {
    if (!width || !height) return { reason: 'SVG 沒有 viewBox，也沒有固定的寬高，無法等比例縮放' }
    all.set('viewBox', `"0 0 ${width} ${height}"`)
  }
  const style = all.get('style') ?? '""'
  const quote = style[0]!
  const old = style.slice(1, -1).trim().replace(/;$/, '')
  all.set('xmlns', '"http://www.w3.org/2000/svg"')
  all.set('width', '"100%"')
  all.set('height', `"${HEIGHT}"`)
  all.set('preserveAspectRatio', '"xMaxYMid meet"')
  // 檔案裡的樣式也可能指定寬高，所以要用 `!important`。
  all.set('style', `${quote}${old && `${old};`}width:100%!important;height:${HEIGHT}px!important${quote}`)
  const isEmpty = text.slice(root.start, root.inside).endsWith('/>')
  const source = `<svg ${[...all].map(([name, value]) => `${name}=${value}`).join(' ')}${isEmpty ? '/' : ''}>${text.slice(root.inside, root.end)}`
  return source.length > MAX_SOURCE ? { reason: SVG_TOO_BIG } : { source }
}

/** `data` 是檔案內容：SVG 給文字，其他格式給 base64。 */
export function pictureFrom(kind: Kind, data: string): Made {
  if (kind === 'svg') return svgFrom(data)
  const { head, label } = RASTERS[kind]
  if (!head.test(data)) return { reason: `內容不是 ${label} 格式` }
  const source = wrap(kind, data)
  return source.length > MAX_SOURCE ? { reason: RASTER_TOO_BIG } : { source }
}

/** 被追的目標，回傳放進追逐畫面裡的 `<image>`。一律給 base64；SVG 另外給文字，用來檢查語法。 */
export function targetFrom(kind: Kind, base64: string, text = ''): Made {
  const checked = pictureFrom(kind, kind === 'svg' ? text : base64)
  if (checked.reason) return checked
  // 主角的 SVG 是直接寫進畫面的，目標再這樣做，兩張圖的樣式會互相影響，所以包成圖片；代價是 SVG 自己的動畫不會播放。
  if (kind === 'svg' && !/\sxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(text)) return { reason: 'SVG 沒有寫 xmlns="http://www.w3.org/2000/svg"' }
  const mime = kind === 'svg' ? 'image/svg+xml' : RASTERS[kind].mime
  return { source: `<image width="${TARGET_SIZE.width}" height="${TARGET_SIZE.height}" y="${HEIGHT - TARGET_SIZE.height}" preserveAspectRatio="xMidYMax meet" href="data:${mime};base64,${base64}"/>` }
}
