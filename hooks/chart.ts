// 時間軸的圖。用 SVG 畫，終端機沒有 SVG，改用文字長條。

export const COLORS = { messages: '#338ced', opening: '#e76624', series: ['#338ced', '#e76624', '#00a888'], other: '#7d7d7d' }

const WIDTH = 1000
const GAP = 3

/** 依整個 session 的模型順序決定顏色，切換範圍時同一個模型的顏色不變。 */
export const colorsOf = (models: string[]) => (model: string) => COLORS.series[models.indexOf(model)] ?? COLORS.other

type Bin = { requests: number; tools: number; models: Record<string, number> }

/** 相鄰的兩段合成一段，面板比較窄，長條才不會細到看不清楚。 */
export function halve(bins: Bin[]): Bin[] {
  return bins.flatMap((a, n) => {
    if (n % 2 === 1) return []
    const b = bins[n + 1] ?? { requests: 0, tools: 0, models: {} }
    const models = { ...a.models }
    for (const [m, c] of Object.entries(b.models)) models[m] = (models[m] ?? 0) + c
    return [{ requests: a.requests + b.requests, tools: a.tools + b.tools, models }]
  })
}

/** 堆疊長條圖。`columns` 每一項是由下往上的 `[顏色, 數值]`。 */
export function barsSvg(columns: [string, number][][], height: number): string {
  const most = Math.max(1, ...columns.map(c => c.reduce((n, [, v]) => n + v, 0)))
  const step = WIDTH / columns.length
  const bars = columns.flatMap((parts, n) => {
    let top = height
    return parts.map(([color, value]) => {
      const size = Math.max(3, (value / most) * (height - 4))
      top -= size
      return `<rect x="${(n * step).toFixed(1)}" y="${top.toFixed(1)}" width="${(step - GAP).toFixed(1)}" height="${size.toFixed(1)}" fill="${color}"/>`
    })
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height + 2}" viewBox="0 0 ${WIDTH} ${height + 2}">${bars.join('')}<rect x="0" y="${height}" width="${WIDTH}" height="2" fill="#8a8a8a" opacity="0.5"/></svg>`
}

/** 一排圓點。`at` 是 0～1 的位置。 */
export function dotsSvg(at: number[], color: string): string {
  const dots = at.map(p => `<circle cx="${(8 + p * (WIDTH - 16)).toFixed(1)}" cy="10" r="7" fill="${color}"/>`)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="20" viewBox="0 0 ${WIDTH} 20">${dots.join('')}</svg>`
}

export function sparkOf(values: number[]): string {
  const most = Math.max(1, ...values)
  return values.map(v => (v > 0 ? '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor((v / most) * 8))] : ' ')).join('')
}
