#!/usr/bin/env node
// 印出一個 session 的用量：node bin/session-meter.mjs <session ID> [--json]
import { Links } from '../core/discover.mjs'
import { SessionReader } from '../core/session.mjs'
import { cost } from '../web/format.js'
import { configDirOf, SESSION_ID } from '../server/launch.mjs'

const args = process.argv.slice(2)
const sid = args.find(a => SESSION_ID.test(a))
const fail = reason => {
  console.error(reason)
  process.exit(1)
}
if (!sid) fail('用法：node bin/session-meter.mjs <session ID> [--json]')
const report = await new SessionReader(configDirOf(), sid, new Links(configDirOf())).refresh()
if (report.isEmpty) fail(`找不到 session ${sid} 的紀錄`)
if (args.includes('--json')) console.log(JSON.stringify(report, null, 2))
else {
  const total = report.total
  const exact = n => (n === undefined ? '—' : n)
  console.log(`${report.title ?? sid}\n請求 ${exact(total?.requests)}　↑ ${exact(total?.up)}　↓ ${exact(total?.down)}　估算 ${cost(total)}　代理 ${report.agents.length}`)
  const unread = report.agents.filter(a => !a.totals)
  if (unread.length > 0) console.log(`從未讀到，合計不包含：${unread.map(a => a.id).join('、')}`)
  if (report.isPartial) console.log('有子代理資料夾讀不到，合計可能偏低')
}
