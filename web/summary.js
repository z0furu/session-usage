// 網頁和 Claude Code 面板共用的計算，兩邊才會顯示同樣的數字。不碰畫面。

import { cost, count, modelName, percent, tokens, usd } from './format.js'

export const COST_KINDS = [
  ['input', '輸入'],
  ['cacheRead', '快取讀取'],
  ['cacheWrite5m', '快取寫入（5 分鐘）'],
  ['cacheWrite1h', '快取寫入（1 小時）'],
  ['output', '輸出'],
  ['webSearch', '網頁搜尋'],
]
const OPENING_PARTS = {
  system_prompt: '系統說明',
  system_tools: '內建工具',
  mcp_tools: 'MCP 工具',
  mcp_instructions: 'MCP 伺服器說明',
  memory_files: 'CLAUDE.md 與記憶',
  skills: 'skill 清單',
  custom_agents: '子代理清單',
  unsplit: '未分類（含第一則訊息）',
  others: '子代理和另外開的 Claude',
}
export const openingLabel = id => OPENING_PARTS[id] ?? id

/** 開場內容的兩句說明：占了多少，以及有多少這次沒用到（沒有時是 `null`）。 */
export function openingNotes(opening, total) {
  const { unused } = opening
  return {
    about: `開始對話前就占用的內容，${opening.tokens === null ? '' : `約 ${tokens(opening.tokens)} token，`}每個請求都會重新計費。${opening.usd === null || !(total?.usd > 0) ? '' : `占總費用 ${percent(opening.usd / total.usd)}。`}`,
    unused: unused.count > 0 ? `${count(unused.count)} 個 MCP 伺服器或 skill 這次沒用到，約 ${tokens(unused.tokens)} token${unused.usd === null ? '' : `、${usd(unused.usd)}`}。平常也用不到的可以停用，之後新開的 session 就不會載入。` : null,
  }
}

/** 占總費用不到這個比例，或低於這個金額的不列出，避免為了小錢提醒。 */
const AVOIDABLE_SHARE = 0.05
const AVOIDABLE_USD = 0.1

/**
 * 給不懂 token 和快取的人看的說明，所以不用技術名詞。只列事實：紀錄看不出該怎麼改，建議交給官方。
 * 重讀舊對話多花的費用，金額高的在前：`{ usd, items: { id, title, usd, why }[] }`。
 * `items` 是空的代表沒有明顯多花；無法判斷（還沒載入或都沒有價格）時是 `null`。
 */
export function avoidableOf(activity, total) {
  const found = activity?.avoidable
  if (!found || !(total?.usd > 0)) return null
  const { rebuilt, large } = found
  const items = [
    {
      id: 'large',
      title: '對話太長，一直重讀',
      usd: large.usd,
      why: `Claude 每做一步，都要把前面的對話從頭讀一遍，對話越長，每一步越貴。這次有 ${count(large.count)} 步是在對話很長時做的。多長算長是這個工具自己訂的；如果工作需要前面的內容，這筆錢就省不掉。`,
    },
    {
      id: 'rebuilt',
      title: `整段重讀 ${count(rebuilt.count)} 次`,
      usd: rebuilt.usd,
      why: 'Claude 會暫時記住讀過的對話，這時重讀很便宜。隔太久才回來、中途換模型或工具有變動時，就要用貴很多的價格整段重讀。',
    },
  ]
    .filter(i => i.usd >= AVOIDABLE_USD && i.usd / total.usd >= AVOIDABLE_SHARE)
    .sort((a, b) => b.usd - a.usd)
  return { usd: items.reduce((n, i) => n + i.usd, 0), items }
}
export const AVOIDABLE_NONE = '沒有明顯多花在重讀的費用'
export const avoidableTitle = (found, total) => `花了 ${cost(total)}，其中 ${usd(found.usd)} 是重讀舊對話多花的`

/** 官方建議目前只有英文。看得懂的句子換成中文，其他保留原文。 */
const ADVICE = [
  [/^Start fresh when you switch tasks$/, '換工作時重新開始對話'],
  [/^Compact before you step away$/, '離開前先壓縮對話'],
  [/^Run fewer sessions at once$/, '減少同時執行的 session'],
  [/^Review sessions active over many hours$/, '檢查持續很多小時的 session'],
  [/^Check which models your subagents use$/, '檢查子代理用了哪些模型'],
  [/^See what fills your context$/, '查看 Context 被什麼占用'],
  [/^Turn off MCP servers you don't use$/, '關掉用不到的 MCP 伺服器'],
  [/^Turn off skills you don't use$/, '關掉用不到的 skill'],
  [/^Remove agents you don't use$/, '移除用不到的子代理'],
  [/^Turn off (.+) when you don't need it$/, '不需要時關掉 $1'],
  [/^Review the "(.+)" plugin$/, '檢查外掛「$1」'],
  [/^Trim (.+)$/, '精簡 $1'],
  [/^Switch from (\w+) to (\w+) effort$/, '把 effort 從 $1 改成 $2'],
  [/^run (\/.+)$/, '執行 $1'],
  [/^(\S+) tokens per request$/, '每個請求 $1 token'],
  [/^up to (\d+) at once$/, '最多同時 $1 個'],
  [/^share covers whole sessions, not only subagents$/, '比例以整個 session 計算，不只子代理'],
]
export const adviceLabel = text =>
  text
    .split(' · ')
    .map(part => {
      const [pattern, said] = ADVICE.find(([p]) => p.test(part)) ?? []
      return pattern ? part.replace(pattern, said) : part
    })
    .join(' · ')
export const ADVICE_TITLE = 'Claude Code 官方建議'
export const adviceNote = ({ period }) => `依這台電腦最近 ${period === '24h' ? '24 小時' : '7 天'}所有 session 的用量，不只目前這個。百分比是這項建議涉及多少用量，不是能省多少，各項會重疊。`

/** 例如「Opus 5.5 high（快速）」。 */
export const modelLabel = m => `${modelName(m.model)}${m.effort ? ` ${m.effort}` : ''}${m.isFast ? '（快速）' : ''}${m.isAdvisor ? '（顧問）' : ''}`

/** 這個模型的費用有多少來自子代理和子程序；都是主代理用的時候是 `null`。 */
export const modelSource = ({ usd: all, othersUsd }) => (othersUsd > 0 ? (othersUsd === all ? '都是子代理或另外開的 Claude' : `子代理和另外開的 Claude 占 ${usd(othersUsd)}`) : null)

export const HISTORY_RANGES = [[7, '7 天'], [30, '30 天'], [0, '全部']]
export const HISTORY_KINDS = [
  ['opening', '開場內容'],
  ['others', '子代理和另外開的 Claude'],
  ['rebuilt', '重建快取'],
]
/** 最多列出幾個 session，和 `core/history.mjs` 的 `TOP` 相同。 */
const HISTORY_TOP = 10
const tokensOf = x => x.up + x.down
/**
 * 累計可以顯示費用或 Token 量。`of` 是拿來排名和計算占比的數字，`text` 是一列顯示的文字，
 * `format` 只給一個數字時使用。Token 量包含快取讀取，和畫面上的 ↑↓ 相加一致。
 */
export const HISTORY_MEASURES = {
  usd: { label: '費用', amount: '的費用', all: '總費用', top: '最貴', of: x => x.usd, text: cost, format: usd },
  tokens: { label: 'Token', amount: '的 Token 量', all: '總 Token 量', top: 'Token 最多', of: tokensOf, text: x => tokens(tokensOf(x)), format: tokens },
}
/** 依顯示的單位排名，並取出那個單位的內容占比。 */
export function historyBy(data, by) {
  const { of } = HISTORY_MEASURES[by]
  const ranks = list => [...list].sort((a, b) => of(b) - of(a) || b.requests - a.requests)
  return {
    ...data,
    projects: ranks(data.projects),
    models: ranks(data.models),
    kinds: by === 'tokens' ? data.kindTokens : data.kinds,
    top: ranks(data.top).slice(0, HISTORY_TOP).map(s => ({ ...s, models: ranks(s.models), agents: ranks(s.agents) })),
  }
}
/** ↑ 裡有多少是從快取讀取的。 */
export const cacheShare = x => percent(x.up > 0 ? x.cacheRead / x.up : null)
export const cacheNote = x => `快取讀取 ${cacheShare(x)}`
/** 主代理，或它派出去的其他代理。 */
export const roleLabel = isOther => (isOther ? OPENING_PARTS.others : AGENT_KINDS.main)
/** 派出去的一個代理：子代理用派工說明當名稱。 */
export const helperLabel = ({ kind, name }) => (kind === 'subprocess' ? `${AGENT_KINDS.subprocess}${name ? `：${name}` : ''}` : (name ?? AGENT_KINDS.subagent))
export const projectLabel = name => name ?? '沒有指定資料夾'

/** 例如「12/14」；以週計算時是「12/14 起」。 */
export function periodLabel(start, unit) {
  const [, month, day] = start.split('-').map(Number)
  return `${month}/${day}${unit === 'week' ? ' 起' : ''}`
}

/** 累計的說明：從哪一天開始、最貴的幾個占多少、有沒有漏算。沒有的是 `null`。 */
export function historyNotes({ firstAt, most, sessions, total, failed }, by) {
  const first = firstAt && new Date(firstAt)
  const { of, top } = HISTORY_MEASURES[by]
  return {
    from: first ? `最早的紀錄是 ${first.getMonth() + 1}/${first.getDate()}。Claude Code 會自動清掉舊紀錄，更早的用量不在這裡。` : null,
    most: most && of(total) > 0 ? `${top}的 ${count(most.count)} 個（共 ${count(sessions)} 個）占 ${percent(most[by] / of(total))}，先從這些開始檢查。` : null,
    failed: failed > 0 ? `有 ${count(failed)} 個檔案或資料夾讀取失敗，合計可能不完整。` : null,
  }
}

export const EVENT_KINDS = { user: '輸入', reply: '回覆', tool: '工具', mcp: 'MCP', skill: 'skill', agent: '子代理', hook: 'hook', compact: '壓縮' }
export const MARK_KINDS = [['compact', '壓縮'], ['agent', '子代理'], ['shell', '背景 shell']]
const AGENT_KINDS = { main: '主代理', subagent: '子代理', subprocess: '另外開的 Claude' }

export const labelOf = a => (a.kind === 'main' ? '主代理' : (a.description ?? a.name ?? `${AGENT_KINDS[a.kind]} ${a.id.slice(0, 8)}`))

/** 事件屬於第幾次對話。 */
export const turnOf = n => (n === 0 ? '第一次輸入之前' : `第 ${n} 次對話`)

/** 目前 session，或包含 `/clear` 之前的段落。 */
export const scopeOf = (report, isChain) =>
  isChain
    ? { total: report.chainTotal, official: report.chainOfficialUsd, agents: report.chainAgents, compactions: report.chainCompactions }
    : { total: report.total, official: report.officialUsd, agents: report.agents, compactions: report.compactions }

/** 總覽的數字。沒讀到或還沒載入的一律是 `null`，不能當成 0。 */
export function summaryOf(report, activity, isChain) {
  const { total, official, agents, compactions } = scopeOf(report, isChain)
  const hasMain = agents.some(a => a.kind === 'main' && a.totals)
  const live = (total && activity) || null
  return {
    total,
    official,
    agentCount: agents.length,
    cacheRatio: total?.up > 0 ? total.tokens.cacheRead / total.up : null,
    since: report.agents[0].sinceCompact,
    compactions: hasMain ? compactions.length : null,
    freed: compactions.reduce((n, c) => n + Math.max(0, c.pre - c.post), 0),
    turns: hasMain && live ? live.turns.filter(t => t.n > 0).length : null,
    tools: live && agents.reduce((n, a) => n + (live.counts[a.id]?.tools ?? 0), 0),
    away: live?.away ?? null,
  }
}

/** 數字可能不完整時的說明。 */
export function noticesOf(report, { isChain }) {
  const namesOf = agents => agents.map(a => a.description ?? a.name ?? a.id.slice(0, 8)).join('、')
  const missing = report.segments.filter(s => s.isMissing).length
  const stale = report.chainAgents.filter(a => a.isStale && a.totals)
  const unread = report.chainAgents.filter(a => !a.totals)
  return [
    stale.length > 0 && `${stale.length} 個代理的紀錄讀取失敗，顯示的是上次的數字：${namesOf(stale)}`,
    unread.length > 0 && `${unread.length} 個代理的紀錄從未讀到，合計不包含：${namesOf(unread)}`,
    report.isPartial && '有子代理資料夾讀不到，合計可能偏低。',
    missing > 0 && isChain && `較早的紀錄已不存在（${missing} 段），合計不包含這些段落。`,
    report.badLines > 0 && `紀錄中有 ${report.badLines} 行無法解讀，已略過。`,
  ].filter(Boolean)
}

/** 依派出關係排成樹。`isSettled`：這個代理和底下全部都完成，而且讀取正常，可以收合。 */
export function treeOf(agents) {
  const nodes = new Map(agents.map(agent => [agent.id, { agent, children: [], isSettled: false }]))
  const roots = []
  for (const node of nodes.values()) (nodes.get(node.agent.parentId)?.children ?? roots).push(node)
  const settle = node => {
    const all = node.children.map(settle)
    node.isSettled = node.agent.status === 'done' && !node.agent.isStale && all.every(Boolean)
    return node.isSettled
  }
  roots.forEach(settle)
  return roots
}

/**
 * 代理清單由上到下的每一列：`{ agent, children, depth }`，或收合的 `{ group, count, isOpen, depth }`。
 * 已完成的排在最後並收合；`isOpen(group)` 為真時展開。
 */
export function* rowsOf(agents, isOpen, nodes = treeOf(agents), depth = 0) {
  const settled = nodes.filter(n => n.isSettled)
  for (const node of nodes.filter(n => !n.isSettled)) {
    yield { agent: node.agent, children: node.children.length, depth }
    yield* rowsOf(agents, isOpen, node.children, depth + 1)
  }
  if (settled.length === 0) return
  const group = `done:${settled[0].agent.parentId}`
  yield { group, count: settled.length, isOpen: isOpen(group), depth }
  if (!isOpen(group)) return
  for (const node of settled) {
    yield { agent: node.agent, children: node.children.length, depth }
    yield* rowsOf(agents, isOpen, node.children, depth + 1)
  }
}
