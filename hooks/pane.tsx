import type { EngineInterface } from 'claude-code'

import type { PaneTab, PaneView } from '../types'
import { cost, count, duration, modelName, percent, rebuild, time, tokens, usd } from '../web/format.js'
import { ADVICE_TITLE, adviceLabel, adviceNote, AVOIDABLE_NONE, avoidableOf, avoidableTitle, cacheNote, cacheShare, COST_KINDS, EVENT_KINDS, HISTORY_KINDS, HISTORY_MEASURES, HISTORY_RANGES, helperLabel, historyBy, historyNotes, labelOf, modelLabel, modelSource, noticesOf, openingLabel, openingNotes, periodLabel, projectLabel, roleLabel, rowsOf, scopeOf, summaryOf, turnOf } from '../web/summary.js'
import { segmentsOf } from './band'
import type { Segment } from './band'
import { barsSvg, COLORS, sparkOf } from './chart'
import { openBrowser } from './server'
import { adviceNow, EVENTS_SHOWN, isWatching, load, loadedFor, pathsOf, show, viewOf, watch } from './usage'

// 用量面板：在 Claude Code 裡顯示這個 session 的完整用量。

const TABS: [PaneTab, string][] = [['overview', '總覽'], ['history', '累計'], ['agents', '代理'], ['tools', '工具'], ['turns', '對話'], ['events', '事件']]
const SHOWN: Record<string, number> = { agents: 50, turns: 20, files: 20 }
const SHOWN_DEFAULT = 12
const about = (n: number) => `≈ ${tokens(n)}`
const join = (...parts: unknown[]) => parts.filter(Boolean).join(' · ')

/** 各區塊共用的東西。`ui` 是這個畫面可用的元件。 */
type Scene = { ui: any; show: (change: (v: PaneView) => Partial<PaneView>) => Promise<void>; v: PaneView; report: any; band: any; activity: any; part: (name: string) => any; width: number; isTerminal: boolean }

/** 還沒用到的部分，和自動壓縮之後的空間。終端機不支援半透明，所以分開設定。 */
const restOf = (isTerminal: boolean) => (isTerminal ? { free: 'userMessageBackground', buffer: '#a8616c' } : { free: '#8f8a7e40', buffer: '#d8526966' })

/** 一條分段的長條。`cells` 是百分比，總和不到 100 時，其餘畫成還沒用到的部分。不能放進 `Button`。 */
export function meter({ Box }: any, segments: { id: string; cells: number; color?: string }[], isTerminal: boolean) {
  const colors: Record<Segment['id'], string> = { ...COLORS, ...restOf(isTerminal) }
  const left = 100 - segments.reduce((n, s) => n + s.cells, 0)
  const bars = [...segments, ...(left > 0 ? [{ id: 'free', cells: left, color: undefined }] : [])].map(s => (
    <Box width={`${s.cells}%`} height="100%" backgroundColor={s.color ?? colors[s.id as Segment['id']]} />
  ))
  if (isTerminal) return <Box flexDirection="row" width="100%" height={1}>{bars}</Box>
  // 圓角只能靠框線取得，所以框線設成透明。
  return (
    <Box flexDirection="row" alignItems="center" width="100%">
      <Box flexDirection="row" columnGap={0.25} width="100%" height={0.5} borderStyle="round" borderColor="#00000000" padding={0} overflow="hidden">{bars}</Box>
    </Box>
  )
}

function bar(s: Scene, ratio: number, color = COLORS.messages) {
  const cells = ratio > 0 ? Math.max(1, Math.min(100, Math.round(ratio * 100))) : 0
  return meter(s.ui, cells > 0 ? [{ id: 'value', cells, color }] : [], s.isTerminal)
}

function section({ ui: { Box, Text } }: Scene, title: string, ...children: any[]) {
  return (
    <Box flexDirection="column" gap="sm" width="100%">
      <Text weight="semibold">{title}</Text>
      {children.flat().filter(Boolean)}
    </Box>
  )
}

/** 左邊一段文字、右邊一個數字；左邊太長時省略，數字一定看得到。 */
function line({ ui: { Box, Text } }: Scene, left: any, right?: string, isDim = false) {
  return (
    <Box flexDirection="row" justifyContent="space-between" gap="md" width="100%">
      <Box flexShrink={1} flexGrow={1} minWidth={0}>{typeof left === 'string' ? <Text dimColor={isDim} size={isDim ? 'footnote' : undefined} wrap="truncate-end">{left}</Text> : left}</Box>
      {right && <Box flexShrink={0}><Text tabular dimColor={isDim} size={isDim ? 'footnote' : undefined}>{right}</Text></Box>}
    </Box>
  )
}

/** 左邊是短的固定文字時用這個：面板太窄放不下時，數字換到下一行靠右，不省略左邊的字。 */
function pair({ ui: { Box, Text } }: Scene, left: any, right: string, isDim = false) {
  const style = { dimColor: isDim, size: isDim ? 'footnote' : undefined }
  return (
    <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" columnGap="md" width="100%">
      <Box flexShrink={1} minWidth={0}>{typeof left === 'string' ? <Text {...style}>{left}</Text> : left}</Box>
      <Box flexShrink={1} flexGrow={1} minWidth={0} justifyContent="flex-end"><Text tabular {...style}>{right}</Text></Box>
    </Box>
  )
}

function legend({ ui: { Box, Text } }: Scene, items: [string, string][]) {
  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap="md" width="100%">
      {items.map(([color, label]) => (
        <Box flexDirection="row" gap="xs">
          <Text color={color}>●</Text>
          <Text dimColor size="footnote">{label}</Text>
        </Box>
      ))}
    </Box>
  )
}

const muted = ({ ui: { Text } }: Scene, text: string) => <Text dimColor size="footnote">{text}</Text>

/** 可以展開的項目：目前是否展開，以及按一下要做的事。 */
function foldOf(s: Scene, key: string) {
  const isOpen = s.v.open.includes(key)
  return { isOpen, mark: isOpen ? '▾' : '▸', toggle: () => s.show(v => ({ open: isOpen ? v.open.filter(k => k !== key) : [...v.open, key] })) }
}

/** 預設收起的區塊。收起時只留標題和 `right` 的重點數字，不用展開也看得出要不要細看。 */
function foldSection(s: Scene, name: string, title: string, right: string, ...children: any[]) {
  const { Box, Button, Text } = s.ui
  const key = `section:${name}`
  const { isOpen, mark, toggle } = foldOf(s, key)
  return (
    <Box flexDirection="column" gap="sm" width="100%">
      {pair(s, <Button plain key={key} label={`${isOpen ? '收起' : '展開'}${title}`} onPress={toggle}><Text weight="semibold">{`${mark} ${title}`}</Text></Button>, right)}
      {isOpen && children.flat().filter(Boolean)}
    </Box>
  )
}

/** 分批顯示，避免幾百列一次全部畫出來。 */
function batch<T>(s: Scene, key: string, all: T[], draw: (item: T) => any) {
  const { Button } = s.ui
  const limit = (SHOWN[key] ?? SHOWN_DEFAULT) * (1 + (s.v.more[key] ?? 0))
  const left = all.length - limit
  return [
    ...all.slice(0, limit).map(draw),
    left > 0 && <Button key={`more-${key}`} label={`顯示更多（還有 ${count(left)}）`} onPress={() => s.show(v => ({ more: { ...v.more, [key]: (v.more[key] ?? 0) + 1 } }))} />,
  ]
}

// 總覽

function stats(s: Scene) {
  const { Box, Text } = s.ui
  const { total, official, agentCount, cacheRatio, turns, tools, away } = summaryOf(s.report, s.activity, s.v.isChain) as any
  const items: [string, string, string | false][] = [
    ['累計 ↑ 送出', tokens(total?.up), `快取讀取 ${percent(cacheRatio)}`],
    ['累計 ↓ 產生', tokens(total?.down), false],
    ['估算費用', cost(total), `官方計數 ${usd(official)}`],
    ['請求', count(total?.requests), `${count(tools)} 次工具呼叫`],
    ['對話', count(turns), `${count(agentCount)} 個代理`],
    ['無人介入', duration(away?.longestMs), `最長一段，中位數 ${duration(away?.medianMs)}`],
  ]
  const columns = s.width >= 96 ? 6 : s.width >= 42 ? 3 : 2
  return (
    <Box flexDirection="row" flexWrap="wrap" rowGap="md" width="100%">
      {items.map(([label, value, note]) => (
        <Box flexDirection="column" width={`${Math.floor(100 / columns)}%`} paddingRight={1}>
          <Text dimColor size="footnote">{label}</Text>
          <Text size="heading" weight="semibold" tabular>{value}</Text>
          {note && <Text dimColor size="caption">{note}</Text>}
        </Box>
      ))}
    </Box>
  )
}

/** 結論放在最前面：這個 session 有多少錢多花在重讀。只列事實。 */
function avoidable(s: Scene) {
  const { Box } = s.ui
  const { total } = scopeOf(s.report, s.v.isChain) as any
  const found = avoidableOf(s.activity, total)
  if (!found) return false
  if (found.items.length === 0) return muted(s, AVOIDABLE_NONE)
  return section(
    s,
    avoidableTitle(found, total),
    <Box flexDirection="column" gap="md" width="100%">
      {found.items.map(i => (
        <Box flexDirection="column" width="100%">
          {pair(s, i.title, usd(i.usd))}
          {muted(s, i.why)}
        </Box>
      ))}
    </Box>,
  )
}

function officialAdvice(s: Scene) {
  const { Text } = s.ui
  const advice = adviceNow()
  return advice && section(s, ADVICE_TITLE, advice.items.map(i => line(s, <Text>{adviceLabel(i.text)}</Text>, `${i.share}%`)), muted(s, adviceNote(advice)))
}

function context(s: Scene) {
  const { band } = s
  if (!band) return false
  const sum = band.parts.reduce((n: number, p: any) => n + p.tokens, 0) || 1
  const opening = (band.parts.filter((p: any) => p.isOpening).reduce((n: number, p: any) => n + p.tokens, 0) / sum) * band.tokens
  const { compactions, freed, since } = summaryOf(s.report, s.activity, s.v.isChain) as any
  return section(
    s,
    'Context',
    pair(s, `${tokens(band.tokens)} / ${tokens(band.max)}（${percent(band.tokens / band.max)}）${band.isStale ? ' · 未更新' : ''}`, band.threshold === undefined ? '自動壓縮已關閉' : `${tokens(band.threshold)} 時自動壓縮`),
    meter(s.ui, segmentsOf(band, 100), s.isTerminal),
    legend(s, [[COLORS.opening, `開場內容 ${tokens(opening)}`], [COLORS.messages, `對話 ${tokens(band.tokens - opening)}`]]),
    compactions > 0 && muted(s, join(`已壓縮 ${count(compactions)} 次，共釋放 ${tokens(freed)}`, since && `主代理上次壓縮後 ↑${tokens(since.up)} ↓${tokens(since.down)}`)),
  )
}

/** 開場內容各部分的費用。有明細的部分按一下展開，看得出哪個 MCP 伺服器或 skill 占最多。 */
function openings(s: Scene) {
  const { Box, Button, Text } = s.ui
  const opening = s.activity?.opening
  if (!opening) return false
  const { total } = scopeOf(s.report, s.v.isChain) as any
  const notes = openingNotes(opening, total)
  const most = Math.max(...opening.parts.map((p: any) => p.usd ?? p.tokens ?? 0), 1e-9)
  const share = (x: any) => (x.usd === null ? (opening.usd === null ? undefined : '未計價') : `${usd(x.usd)} · ${percent(total?.usd > 0 ? x.usd / total.usd : null)}`)
  const draw = (p: any) => {
    const key = `opening:${p.id}`
    const { isOpen, mark, toggle } = foldOf(s, key)
    const size = p.count ? `${count(p.count)} 個` : p.tokens > 0 && about(p.tokens)
    const name = <Text wrap="truncate-end">{p.items ? `${mark} ` : ''}{openingLabel(p.id)}<Text dimColor size="footnote">{size ? `  ${size}` : ''}</Text></Text>
    return (
      <Box flexDirection="column" gap="xs" width="100%">
        {line(s, p.items ? <Button plain key={key} label={`${openingLabel(p.id)}明細`} onPress={toggle}>{name}</Button> : name, share(p))}
        {bar(s, (p.usd ?? p.tokens ?? 0) / most, COLORS.opening)}
        {isOpen && p.items && (
          <Box flexDirection="column" width="100%" paddingLeft={2}>
            {batch(s, key, p.items, (i: any) => line(s, i.names.length > 1 ? `${i.name}（${count(i.names.length)}）` : i.name, join(i.isUsed === false && '沒用到', share(i) ?? about(i.tokens)), true))}
          </Box>
        )}
      </Box>
    )
  }
  return foldSection(
    s,
    'openings',
    '開場內容的費用',
    `估算 ${cost(opening)}`,
    <Text dimColor size="footnote">{notes.about}</Text>,
    ...opening.parts.map(draw),
    notes.unused && <Text size="footnote">{notes.unused}</Text>,
  )
}

function costs(s: Scene) {
  const { Box, Text } = s.ui
  const { total, official } = scopeOf(s.report, s.v.isChain) as any
  if (!total) return section(s, '費用', muted(s, '紀錄從未讀到，無法估算。'))
  const kinds = COST_KINDS.filter(([kind]) => total.usdByKind[kind] > 0 || total.tokens[kind] > 0)
  const most = Math.max(...kinds.map(([kind]) => total.usdByKind[kind]), 1e-9)
  const unpriced = Object.entries(total.unpriced)
  return foldSection(
    s,
    'costs',
    '費用',
    `估算 ${cost(total)}`,
    muted(s, official === null ? '紀錄裡沒有完整的官方計數。' : `官方計數 ${usd(official)}。官方計數包含沒留在紀錄裡的背景請求，通常略高。`),
    kinds.map(([kind, label]) => (
      <Box flexDirection="column" gap="xs" width="100%">
        {line(s, <Text wrap="truncate-end">{label}<Text dimColor size="footnote">{`  ${kind === 'webSearch' ? `${count(total.webSearches)} 次` : tokens(total.tokens[kind])}`}</Text></Text>, `${usd(total.usdByKind[kind])} · ${percent(total.usd > 0 ? total.usdByKind[kind] / total.usd : null)}`)}
        {bar(s, total.usdByKind[kind] / most)}
      </Box>
    )),
    unpriced.length > 0 && <Text color="warning" size="footnote">{`未計價（沒有公布價格，不含在估算內）：${unpriced.map(([m, n]) => `${m} ${n} 個請求`).join('、')}`}</Text>,
  )
}

/** 每種模型與 effort 的組合花了多少，看得出錢主要花在哪一種設定、平均一次對話多少。 */
function models(s: Scene) {
  const { Box, Text } = s.ui
  const all = (s.activity?.models ?? []) as any[]
  if (all.length === 0) return false
  const { total } = scopeOf(s.report, s.v.isChain) as any
  const most = Math.max(...all.map(m => m.usd ?? 0), 1e-9)
  return foldSection(
    s,
    'models',
    '模型與 effort',
    `${count(all.length)} 種`,
    muted(s, 'effort 是 Claude 思考的深度。平均費用也受任務大小影響，要拿相近的工作比較。'),
    ...batch(s, 'models', all, m => (
      <Box flexDirection="column" gap="xs" width="100%">
        {line(s, <Text wrap="truncate-end">{modelLabel(m)}<Text dimColor size="footnote">{m.turns > 0 ? `  ${count(m.turns)} 次對話` : ''}</Text></Text>, m.usd === null ? '未計價' : `${usd(m.usd)} · ${percent(total?.usd > 0 ? m.usd / total.usd : null)}`)}
        {bar(s, (m.usd ?? 0) / most)}
        {muted(s, join(m.perTurn !== null && `平均每次對話 ${usd(m.perTurn)}`, `${count(m.requests)} 個請求`, `↑${tokens(m.up)} ↓${tokens(m.down)}`, modelSource(m)))}
      </Box>
    )),
  )
}

const COLUMNS = { least: 12, most: 60 }
const CHART_HEIGHT = 110
// 桌面版的 `Box` 高度以列計算，一列 20px。
const CHART_ROWS = CHART_HEIGHT / 20

/** 每次對話一根長條，高度是費用；重建快取的部分用另一個顏色。只有一次對話時沒有東西可以比較，不顯示。 */
function turnCosts(s: Scene) {
  const { Box, Svg, Text } = s.ui
  const all = (s.activity?.turns ?? []) as any[]
  const ranked = all.filter(t => t.usd > 0).sort((a, b) => b.usd - a.usd)
  if (all.length < 2 || ranked.length === 0) return false
  const shown = all.slice(-COLUMNS.most)
  const rebuilt = all.filter(t => t.rebuilt)
  const partsOf = (t: any) => ([[COLORS.messages, t.usd - (t.rebuilt?.usd ?? 0)], [COLORS.opening, t.rebuilt?.usd ?? 0]] as [string, number][]).filter(([, value]) => value > 0)
  // 對話很少時右邊留空，長條才不會寬得像色塊。
  const columns = [...shown.map(partsOf), ...Array(Math.max(0, COLUMNS.least - shown.length)).fill([])]
  const highest = `最貴的一次 ${usd(Math.max(...shown.map(t => t.usd)))}`
  const nameOf = (t: any) => (t.n === 0 ? turnOf(0) : `${t.n}. ${t.text}`)
  // 桌面版每捲動一下就重畫面板，重畫時先把圖片搬出舊內容。按過按鈕後，面板會在這時量高度，少了圖片就把捲動位置往回拉，畫面一直抖動。
  // 所以外面要包一層 `Box` 保留高度，只指定圖片自己的高度沒有用。
  return foldSection(
    s,
    'turns',
    '每次對話的費用',
    highest,
    legend(s, [[COLORS.messages, '一般費用'], [COLORS.opening, '重建快取']]),
    <Box flexDirection="column" width="100%">
      {line(s, all.length > shown.length ? `最近 ${shown.length} 次，每根長條是一次對話` : '每根長條是一次對話', undefined, true)}
      {s.isTerminal ? <Text color={COLORS.messages} wrap="truncate-end">{sparkOf(shown.map(t => t.usd))}</Text> : <Box flexDirection="column" width="100%" minHeight={CHART_ROWS}><Svg source={barsSvg(columns, CHART_HEIGHT)} height={CHART_HEIGHT} alt={`每次對話的費用，${highest}`} /></Box>}
      {line(s, turnOf(shown[0].n), shown.length >= COLUMNS.least ? turnOf(shown.at(-1).n) : undefined, true)}
    </Box>,
    rebuilt.length > 0 && muted(s, `有 ${count(rebuilt.length)} 次對話重建快取，共 ${usd(rebuilt.reduce((n, t) => n + (t.rebuilt.usd ?? 0), 0))}。快取過期後，整段 context 要重新寫入，通常是隔太久才送出訊息。`),
    ...ranked.slice(0, 3).map(t => (
      <Box flexDirection="column" gap="xs" width="100%">
        {line(s, nameOf(t), cost(t))}
        {meter(s.ui, partsOf(t).map(([color, value]) => ({ id: color, cells: Math.max(1, Math.floor((value / ranked[0].usd) * 100)), color })), s.isTerminal)}
        {muted(s, join(time(t.ts), `${count(t.requests)} 個請求`, t.rebuilt && rebuild(t.rebuilt)))}
      </Box>
    )),
  )
}

// 累計

const PERIODS_SHOWN = 12
/** 清單裡的快取讀取占比。縮短成兩個字，窄面板才放得進同一行。 */
const shortCache = (x: any) => `快取 ${cacheShare(x)}`

/** 一個 session 的明細：主代理和派出去的代理各用了哪些模型，以及每個代理的費用或 Token 量。占比以這個 session 為準。 */
function sessionDetails(s: Scene, key: string, t: any) {
  const { Box, Text } = s.ui
  const { of, text } = HISTORY_MEASURES[s.v.by]
  const right = (x: any) => (of(x) > 0 ? `${text(x)} · ${percent(of(x) / of(t))}` : text(x))
  // 角色名稱比較長，自己一行，窄面板才看得到完整的模型和 effort。
  const title = (text: string) => <Text size="footnote" weight="semibold">{text}</Text>
  return (
    <Box flexDirection="column" width="100%" paddingLeft={2}>
      {[false, true].map(isOther => {
        const models = t.models.filter((m: any) => m.isOther === isOther)
        return models.length > 0 && [title(roleLabel(isOther)), ...models.map((m: any) => line(s, modelLabel(m), right(m), true))]
      })}
      {t.agents.length > 0 && title(`派出 ${count(t.agents.length)} 個`)}
      {batch(s, key, t.agents as any[], a => (
        <Box flexDirection="column" width="100%">
          {line(s, <Text size="footnote" wrap="truncate-end">{helperLabel(a)}</Text>, right(a))}
          {muted(s, join(a.models.map(modelLabel).join('、'), `${count(a.requests)} 個請求`, s.v.by === 'tokens' && shortCache(a)))}
        </Box>
      ))}
    </Box>
  )
}

/** 這台電腦所有 session 的累計，看得出這段時間的錢或 Token 花在哪裡。 */
function history(s: Scene) {
  const { Box, Button, Text } = s.ui
  const data = s.part('history')
  const { by } = s.v
  const measure = HISTORY_MEASURES[by]
  const { of, text } = measure
  const isTokens = by === 'tokens'
  const pick = (
    <Box flexDirection="row" flexWrap="wrap" columnGap="md" rowGap="xs" width="100%">
      <Box flexDirection="row" gap="xs">
        {HISTORY_RANGES.map(([days, label]: any) => <Button key={`days-${days}`} label={label} variant={s.v.days === days ? 'primary' : 'secondary'} onPress={() => s.show(() => ({ days }))} />)}
      </Box>
      <Box flexDirection="row" gap="xs">
        {Object.entries(HISTORY_MEASURES).map(([key, { label }]: any) => <Button key={`by-${key}`} label={label} variant={by === key ? 'primary' : 'secondary'} onPress={() => s.show(() => ({ by: key }))} />)}
      </Box>
    </Box>
  )
  const title = '這台電腦所有的 session'
  if (!data) return section(s, title, pick, muted(s, '讀取中…第一次要讀完所有紀錄，需要幾秒。'))
  const all = historyBy(data, by)
  const notes = historyNotes(all, by)
  const warning = notes.failed && <Text color="warning" size="footnote">{notes.failed}</Text>
  if (all.sessions === 0) return section(s, title, pick, warning, muted(s, '這段時間沒有用量。'))
  const share = (n: number) => percent(of(all.total) > 0 ? n / of(all.total) : null)
  const priced = (x: any) => (of(x) > 0 ? `${text(x)} · ${share(of(x))}` : text(x))
  const row = (name: string, note: string | false, right: string, ratio: number, color?: string) => (
    <Box flexDirection="column" gap="xs" width="100%">
      {line(s, <Text wrap="truncate-end">{name}<Text dimColor size="footnote">{note ? `  ${note}` : ''}</Text></Text>, right)}
      {bar(s, ratio, color)}
    </Box>
  )
  const mostOf = (list: any[]) => Math.max(...list.map(of), 1e-9)
  const periods = all.periods.slice(-PERIODS_SHOWN).reverse()
  const kinds = HISTORY_KINDS.filter(([kind]: any) => all.kinds[kind] > 0)
  return [
    section(
      s,
      title,
      pick,
      warning,
      <Text size="heading" weight="semibold" tabular>{isTokens ? `${text(all.total)} token` : text(all.total)}</Text>,
      muted(s, join(`${count(all.sessions)} 個 session`, `${count(all.total.requests)} 個請求`, `↑${tokens(all.total.up)} ↓${tokens(all.total.down)}`)),
      // 自己一行，窄面板才不會斷在分隔點。
      isTokens && muted(s, cacheNote(all.total)),
      all.days === 0 && notes.from && muted(s, notes.from),
    ),
    section(s, `${all.unit === 'day' ? '每天' : '每週'}${measure.amount}`, periods.map((p: any) => row(periodLabel(p.start, all.unit), false, p.requests > 0 ? text(p) : '—', of(p) / mostOf(periods)))),
    section(s, '花在哪些專案', ...batch(s, 'projects', all.projects as any[], p => row(projectLabel(p.name), `${count(p.sessions)} 個 session`, priced(p), of(p) / mostOf(all.projects)))),
    section(
      s,
      `${measure.top}的 session`,
      notes.most && <Text size="footnote">{notes.most}</Text>,
      all.top.map((t: any) => {
        const key = `top:${t.id}`
        const { isOpen, mark, toggle } = foldOf(s, key)
        const name = t.title ?? t.id.slice(0, 8)
        return (
          <Box flexDirection="column" width="100%">
            {line(s, <Button plain key={key} label={`${name}明細`} onPress={toggle}><Text wrap="truncate-end">{`${mark} ${name}`}</Text></Button>, priced(t))}
            {muted(s, join(projectLabel(t.project), time(t.lastAt), `${count(t.requests)} 個請求`, isTokens && shortCache(t)))}
            {isOpen && sessionDetails(s, key, t)}
          </Box>
        )
      }),
    ),
    kinds.length > 0 && section(s, '花在哪種內容', muted(s, `這幾項會互相重疊，相加不等於${measure.all}。`), kinds.map(([kind, label]: any) => row(label, false, `${measure.format(all.kinds[kind])} · ${share(all.kinds[kind])}`, all.kinds[kind] / Math.max(...(Object.values(all.kinds) as number[])), COLORS.opening))),
    ...[false, true].map(isOther => {
      const models = all.models.filter((m: any) => m.isOther === isOther) as any[]
      return models.length > 0 && section(s, `模型與 effort：${roleLabel(isOther)}`, ...batch(s, `history-models-${isOther}`, models, m => row(modelLabel(m), `${count(m.sessions)} 個 session`, priced(m), of(m) / mostOf(all.models))))
    }),
  ]
}

// 代理

const STATUS: Record<string, [string, string, string]> = {
  stale: ['⚠', 'warning', '未更新'],
  done: ['✓', 'success', '完成'],
  running: ['●', 'suggestion', '執行中'],
  idle: ['○', 'inactive', '閒置'],
  unknown: ['○', 'inactive', '沒有更新'],
}
const statusOf = (a: any) => STATUS[a.isStale ? 'stale' : a.status === 'unknown' && a.kind === 'main' ? 'idle' : a.status]

function agents(s: Scene) {
  const { Box, Button, Text } = s.ui
  const { agents: all, total } = scopeOf(s.report, s.v.isChain) as any
  const rows = [...rowsOf(all, (group: string) => s.v.open.includes(group))] as any[]
  const draw = (row: any) => {
    const indent = Math.min(row.depth, 4) * 2
    if (row.group) {
      const { mark, toggle } = foldOf(s, row.group)
      return <Box paddingLeft={indent}><Button key={row.group} label={`${mark} 已完成 ${count(row.count)} 個`} onPress={toggle} /></Box>
    }
    const a = row.agent
    const [mark, color, label] = statusOf(a)
    const more = s.activity?.counts[a.id]
    const size = s.activity?.handoffs[a.id]
    return (
      <Box flexDirection="column" width="100%" paddingLeft={indent}>
        {line(s, <Text wrap="truncate-end"><Text color={color}>{mark}</Text>{` ${labelOf(a)}`}<Text dimColor size="footnote">{`  ${label}`}</Text></Text>, cost(a.totals))}
        {muted(s, join(modelName(a.model) + (a.effort ? ` ${a.effort}` : ''), a.kind === 'subprocess' ? '另外開的 Claude' : a.kind === 'subagent' && a.name, `↑${tokens(a.totals?.up)} ↓${tokens(a.totals?.down)}`, `${count(a.totals?.requests)} 個請求`, `${count(a.totals && more?.tools)} 次工具`, more?.shells > 0 && `${more.shells} 個背景 shell`, `Context ${tokens(a.context)}`, size && `派工 ${about(size.dispatch)}／回報 ${size.report === null ? '—' : about(size.report)}`))}
      </Box>
    )
  }
  return section(s, `代理（${count(all.length)}）`, pair(s, `合計 · ↑${tokens(total?.up)} ↓${tokens(total?.down)} · ${count(total?.requests)} 個請求`, cost(total), true), ...batch(s, 'agents', rows, draw))
}

// 工具

function toolUse(s: Scene) {
  const { Box, Text } = s.ui
  const usage = s.activity?.usage
  if (!usage) return muted(s, '讀取中…')
  const group = (key: string, label: string) => {
    const list = usage[key] as any[]
    if (list.length === 0) return false
    const most = Math.max(...list.map(u => u.input + u.result), 1)
    return section(
      s,
      `${label}（${count(list.reduce((n, u) => n + u.count, 0))} 次）`,
      ...batch(s, key, list, u => (
        <Box flexDirection="column" gap="xs" width="100%">
          {line(s, <Text wrap="truncate-end">{u.name}<Text dimColor size="footnote">{`  ${count(u.count)} 次`}</Text>{u.errors > 0 && <Text color="error" size="footnote">{`  ${count(u.errors)} 次失敗`}</Text>}</Text>, about(u.input + u.result))}
          {bar(s, (u.input + u.result) / most)}
        </Box>
      )),
    )
  }
  const files = s.part('files')?.files as any[] | undefined
  const groups = [group('tools', '工具'), group('mcp', 'MCP 伺服器'), group('skills', 'skill')].filter(Boolean)
  return [
    muted(s, 'token 數由字元數推算，只供比較大小。'),
    ...(groups.length > 0 ? groups : [muted(s, '還沒有工具呼叫。')]),
    section(
      s,
      files ? `讀過的檔案（${count(files.length)}）` : '讀過的檔案',
      ...(!files
        ? [muted(s, '讀取中…')]
        : files.length === 0
          ? [muted(s, '沒有用 Read 工具讀過檔案。')]
          : batch(s, 'files', files, f => {
              const cut = Math.max(f.path.lastIndexOf('/'), f.path.lastIndexOf('\\')) + 1
              return (
                <Box flexDirection="column" width="100%">
                  {line(s, f.path.slice(cut), `${count(f.count)} 次 · ${about(f.tokens)}`)}
                  {line(s, f.path.slice(0, cut), undefined, true)}
                </Box>
              )
            })),
    ),
  ]
}

// 對話與事件

function turns(s: Scene) {
  const { Box, Text } = s.ui
  const all = s.activity?.turns as any[] | undefined
  if (!all) return muted(s, '讀取中…')
  return section(
    s,
    `對話（${count(all.filter(t => t.n > 0).length)}）`,
    all.length === 0 && muted(s, '還沒有輸入。'),
    ...batch(s, 'turns', all.toReversed(), t => (
      <Box flexDirection="column" width="100%">
        <Text maxLines={2}>{t.n === 0 ? '第一次輸入之前' : `${t.n}. ${t.text}`}</Text>
        {muted(s, join(time(t.ts), `${count(t.requests)} 個請求`, `${count(t.tools)} 次工具`, `↑${tokens(t.up)} ↓${tokens(t.down)}`, cost(t), t.rebuilt && rebuild(t.rebuilt)))}
      </Box>
    )),
  )
}

function events(s: Scene) {
  const { Box, Button, Select, Text } = s.ui
  const { agents: all } = scopeOf(s.report, s.v.isChain) as any
  const names = new Map<string, string>(all.map((a: any) => [a.id, labelOf(a)]))
  const page = s.part('events')
  const filter = (key: 'agent' | 'kind', label: string, options: [string, string][]) => (
    <Select key={key} options={[{ value: 'all', label }, ...options.map(([value, text]) => ({ value, label: text }))]} value={s.v[key] || 'all'} onSelect={(value: string) => void s.show(() => ({ [key]: value === 'all' ? '' : value, cursors: [] }))} />
  )
  const draw = (e: any) => {
    const size = e.compact ? `${tokens(e.compact.pre)} → ${tokens(e.compact.post)}` : e.up === null ? undefined : `↑${tokens(e.up)} ↓${tokens(e.down)}`
    const kind = EVENT_KINDS[e.kind as keyof typeof EVENT_KINDS]
    return (
      <Box flexDirection="column" width="100%">
        {line(s, <Text wrap="truncate-end">{e.name === kind || !e.name ? kind : `${kind} · ${e.name}`}{e.isError && <Text color="error">{' ⚠ 失敗'}</Text>}</Text>, size)}
        {e.detail && <Text dimColor maxLines={2} size="footnote">{e.detail}</Text>}
        {muted(s, join(time(e.ts), names.get(e.agentId) ?? e.agentId.slice(0, 8), turnOf(e.turn)))}
      </Box>
    )
  }
  const from = s.v.cursors.length * EVENTS_SHOWN
  return section(
    s,
    page ? `事件（${count(page.total)}）` : '事件',
    <Box flexDirection="row" flexWrap="wrap" gap="sm">
      {filter('agent', '所有代理', [...names])}
      {filter('kind', '所有種類', Object.entries(EVENT_KINDS))}
    </Box>,
    ...(page ? page.items.map(draw) : [muted(s, '讀取中…')]),
    page?.items.length === 0 && muted(s, '沒有符合的事件。'),
    page && (from > 0 || page.nextBefore) && (
      <Box flexDirection="row" alignItems="center" gap="sm">
        {from > 0 && <Button key="newer" label="較新" onPress={() => s.show(v => ({ cursors: v.cursors.slice(0, -1) }))} />}
        {page.nextBefore && <Button key="older" label="較早" onPress={() => s.show(v => ({ cursors: [...v.cursors, page.nextBefore] }))} />}
        {muted(s, `第 ${count(from + 1)}–${count(from + page.items.length)} 筆`)}
      </Box>
    ),
  )
}

const VIEWS: Record<PaneTab, (s: Scene) => any> = { overview: s => [avoidable(s), officialAdvice(s), stats(s), context(s), openings(s), turnCosts(s), models(s), costs(s)], history, agents, tools: toolUse, turns, events }

/** 最小化成小工具時只顯示重點，按鈕在那裡不一定按得到。 */
function glance({ ui: { Box, Text }, report, band, v }: Scene) {
  const { total } = scopeOf(report, v.isChain) as any
  return (
    <Box flexDirection="column">
      <Text size="heading" weight="semibold" tabular>{cost(total)}</Text>
      <Text dimColor size="footnote">{`↑${tokens(total?.up)} ↓${tokens(total?.down)}`}</Text>
      {band && <Text dimColor size="footnote">{`Context ${percent(band.tokens / band.max)}`}</Text>}
    </Box>
  )
}

export async function drawPane($: EngineInterface, e: any) {
  const ui = $.ui.resolve(e) as any
  const { Box, Button, Text } = ui
  const v = await viewOf($)
  const sessionId = await $.session.id()
  const now = loadedFor(sessionId)
  // 外掛重新載入，或 `/clear` 換了 session 之後，由這裡重新開始讀取。
  if (!now || !isWatching()) $.clock.after(0, () => void watch($))

  const retry = <Button key="retry" label="重試" onPress={() => load($)} />
  const note = (...children: any[]) => <Box flexDirection="column" alignItems="flex-start" gap="sm" padding={1}>{children}</Box>
  if (!now?.data) return now?.error ? note(<Text weight="semibold">無法讀取用量</Text>, <Text dimColor>{now.error}</Text>, retry) : note(<Text dimColor>讀取中…</Text>)
  const { report, band, version } = now.data
  if (report.isEmpty) return note(<Text weight="semibold">這個 session 還沒有紀錄</Text>, <Text dimColor>送出第一則訊息後，這裡會自動更新。</Text>, now.error !== undefined && retry)

  const paths = pathsOf(v)
  const part = (name: string) => (now.parts[name]?.path === paths[name] ? now.parts[name]?.body : undefined)
  const s: Scene = { ui, show: change => show($, change), v, report, band, activity: part('activity'), part, width: e.props.bodyColumns, isTerminal: e.surface === 'terminal' }
  if (e.props.placement === 'widget') return glance(s)

  const range = (isChain: boolean, key: string, label: string) => <Button key={key} label={label} variant={v.isChain === isChain ? 'primary' : 'secondary'} onPress={() => show($, () => ({ isChain, agent: '', cursors: [] }))} />
  return (
    <Box flexDirection="column" gap="lg" width="100%" padding={s.isTerminal ? 0 : 1}>
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="md" width="100%">
        <Box flexShrink={1} minWidth={0}><Text size="heading" weight="semibold" wrap="truncate-end">{report.title ?? '未命名的 session'}</Text></Box>
        <Box flexShrink={0}>{muted(s, join(version && `v${version}`, `更新於 ${time(report.updatedAt)}`))}</Box>
      </Box>
      {now.error !== undefined && (
        <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
          <Text color="warning">{`連線中斷，顯示的是 ${time(now.readAt)} 的資料：${now.error}`}</Text>
          {retry}
        </Box>
      )}
      {(noticesOf(report, v) as string[]).map(text => <Text color="warning" size="footnote">{text}</Text>)}
      {report.segments.length > 1 && v.tab !== 'history' && (
        <Box flexDirection="row" gap="xs">
          {range(false, 'range-session', '目前 session')}
          {range(true, 'range-chain', '含 /clear 之前')}
        </Box>
      )}
      <Box flexDirection="row" flexWrap="wrap" gap="xs">
        {TABS.map(([tab, label]) => <Button key={`tab-${tab}`} label={label} variant={v.tab === tab ? 'primary' : 'secondary'} onPress={() => show($, () => ({ tab }))} />)}
      </Box>
      {[VIEWS[v.tab](s)].flat().filter(Boolean)}
      <Box flexDirection="row">
        <Button key="browser" label="在瀏覽器開啟" dimColor onPress={() => openBrowser($).catch(error => $.ui.toast(`無法開啟瀏覽器：${error.message}`, { timeoutMs: 10_000 }))} />
      </Box>
    </Box>
  )
}
