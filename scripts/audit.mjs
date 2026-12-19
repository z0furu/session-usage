// 用這台電腦的真實紀錄核對計算結果：node scripts/audit.mjs
// 只印出統計數字和 session ID 前 8 碼，不印對話內容。有任何不一致時以代碼 1 結束。
import { spawn } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { text } from 'node:stream/consumers'

import { Links } from '../core/discover.mjs'
import { emptyTotals } from '../core/ledger.mjs'
import { SessionReader } from '../core/session.mjs'
import { configDirOf } from '../server/launch.mjs'

const QUIET_MS = 10 * 60_000
const root = join(configDirOf(), 'projects')

// 這裡用最直接的方式重新找一次檔案，不使用 core/discover.mjs 的結果。
// 子代理不一定在主紀錄旁邊，所以每個專案資料夾都找。
const own = new Map()
const inside = new Map()
const parentOf = new Map()
for (const project of await readdir(root)) {
  for (const name of await readdir(join(root, project)).catch(() => [])) {
    if (!name.endsWith('.jsonl')) {
      const dir = join(root, project, name, 'subagents')
      const names = await readdir(dir, { recursive: true }).catch(() => [])
      inside.set(name, [...(inside.get(name) ?? []), ...names.filter(n => /(^|\/)agent-[^/]+\.jsonl$/.test(n)).map(n => join(dir, n))])
      continue
    }
    const sid = name.slice(0, -6)
    const main = join(root, project, name)
    own.set(sid, [...(own.get(sid) ?? []), main])
    for (const line of (await readFile(main, 'utf8')).split('\n')) {
      if (!line.startsWith('{"type":"derived-from"')) continue
      for (const link of JSON.parse(line).sessions) if (link.via === 'subprocess' && link.id !== sid && (link.started ?? sid) === sid) parentOf.set(sid, link.id)
    }
  }
}
const filesOf = sid => [...(own.get(sid) ?? []), ...(inside.get(sid) ?? []), ...[...parentOf].filter(([, parent]) => parent === sid).flatMap(([child]) => filesOf(child))]

const sizeOf = async path => {
  const { size, mtimeMs } = await stat(path)
  return { size, mtimeMs }
}
const sessions = {}
const sizes = {}
let active = 0
for (const sid of own.keys()) {
  const infos = await Promise.all(filesOf(sid).map(async path => [path, await sizeOf(path)]))
  if (infos.some(([, i]) => Date.now() - i.mtimeMs < QUIET_MS)) {
    active++
    continue
  }
  sessions[sid] = infos.map(([path]) => path)
  for (const [path, i] of infos) sizes[path] = i.size
}

const python = spawn('python3', [fileURLToPath(new URL('./audit.py', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'] })
python.stdin.end(JSON.stringify({ sessions, sizes }))
const expectedText = text(python.stdout)

const links = new Links(configDirOf())
const actual = {}
const ratios = { 沒有子代理: [], 有子代理: [] }
for (const sid of Object.keys(sessions)) {
  const { total: read, officialUsd, agents, staleAgents, segments } = await new SessionReader(configDirOf(), sid, links).refresh()
  const total = read ?? emptyTotals()
  const { input, cacheRead, cacheWrite5m, cacheWrite1h, output } = total.tokens
  actual[sid] = [total.requests, input, cacheRead, cacheWrite5m, cacheWrite1h, output]
  if (staleAgents.length > 0) console.log(`${sid.slice(0, 8)}：${staleAgents.length} 個代理讀取失敗`)
  // 官方計數不含子程序，所以有子程序的 session 不能拿來比較。
  const hasSubprocess = agents.some(a => a.kind === 'subprocess')
  if (hasSubprocess) console.log(`${sid.slice(0, 8)}：有子程序，不比較費用（含子程序時的比值 ${(total.usd / officialUsd).toFixed(2)}）`)
  if (officialUsd > 0.01 && segments.length === 1 && !hasSubprocess) ratios[agents.length > 1 ? '有子代理' : '沒有子代理'].push(total.usd / officialUsd)
}

const { sessions: expected, duplicates } = JSON.parse(await expectedText)
let wrong = 0
let changed = 0
let requests = 0
for (const [sid, paths] of Object.entries(sessions)) {
  if ((await Promise.all(paths.map(async p => (await sizeOf(p)).size !== sizes[p]))).some(Boolean)) {
    changed++
    continue
  }
  requests += expected[sid][0]
  if (JSON.stringify(expected[sid]) === JSON.stringify(actual[sid])) continue
  wrong++
  console.log(`不一致 ${sid.slice(0, 8)}：核對程式 ${expected[sid]}　核心 ${actual[sid]}`)
}
console.log(`核對 ${Object.keys(sessions).length - changed} 個 session、${requests} 個請求，不一致 ${wrong} 個（略過執行中 ${active} 個、核對期間有變動 ${changed} 個）`)
console.log(`跨檔案重複的請求 ${duplicates} 個，已合併`)

const LIMITS = { 沒有子代理: [0.98, 1.02], 有子代理: [0.95, 1.02] }
for (const [name, list] of Object.entries(ratios)) {
  list.sort((a, b) => a - b)
  const median = list[Math.floor(list.length / 2)]
  const [low, high] = LIMITS[name]
  const isOk = list.length === 0 || (median >= low && median <= high)
  if (!isOk) wrong++
  console.log(`估算費用／官方計數，${name} ${list.length} 個：${list.length > 0 ? `中位數 ${median.toFixed(3)}，範圍 ${list[0].toFixed(2)}～${list.at(-1).toFixed(2)}` : '沒有資料'}${isOk ? '' : `，超出 ${low}～${high}`}`)
}
process.exit(wrong > 0 ? 1 : 0)
