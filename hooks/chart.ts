// 長條圖。用 SVG 畫，終端機沒有 SVG，改用文字長條。

// 配色參考 session-lens：梅紫、陶土橘，加上偏暖的灰。淺色和深色主題共用同一組，網頁的 `--series-1`、`--series-2` 也要一致。
export const COLORS = { messages: '#7f74d6', opening: '#d97757' }

const WIDTH = 1000
const GAP = 3

/**
 * 堆疊長條圖。`columns` 每一項是由下往上的 `[顏色, 數值]`，`height` 是整張圖的高度，包含底線。
 * 畫面上要用 `<Svg height>` 指定同樣的高度，寬度隨面板伸縮，所以不維持長寬比。
 */
export function barsSvg(columns: [string, number][][], height: number): string {
  const base = height - 2
  const most = Math.max(...columns.map(c => c.reduce((n, [, v]) => n + v, 0))) || 1
  const step = WIDTH / columns.length
  const bars = columns.flatMap((parts, n) => {
    let top = base
    return parts.map(([color, value]) => {
      const size = Math.max(3, (value / most) * (base - 4))
      top -= size
      return `<rect x="${(n * step).toFixed(1)}" y="${top.toFixed(1)}" width="${(step - GAP).toFixed(1)}" height="${size.toFixed(1)}" fill="${color}"/>`
    })
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" preserveAspectRatio="none">${bars.join('')}<rect x="0" y="${base}" width="${WIDTH}" height="2" fill="#8a8a8a" opacity="0.5"/></svg>`
}

export function sparkOf(values: number[]): string {
  const most = Math.max(...values) || 1
  return values.map(v => (v > 0 ? '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor((v / most) * 8))] : ' ')).join('')
}
