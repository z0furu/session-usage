#!/usr/bin/env node
// 印出一個 session 的用量：node bin/session-meter.mjs <session ID> [--json]
import { Links } from '../core/discover.mjs'
import { SessionReader } from '../core/session.mjs'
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
  const { requests, up, down, usd } = report.total
  console.log(`${report.title ?? sid}\n請求 ${requests}　↑ ${up}　↓ ${down}　估算 $${usd.toFixed(2)}　代理 ${report.agents.length}`)
  if (report.staleAgents.length > 0) console.log(`未更新：${report.staleAgents.join('、')}`)
}
