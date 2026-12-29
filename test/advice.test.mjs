import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { adviceReader, claudePlaces, envOf, parseAdvice } from '../server/advice.mjs'

const TEXT = `You are currently using your subscription to power your Claude Code usage

Current session: 17% used · 2h 1m of 5h · resets Dec 25 at 1:40pm (Asia/Taipei)

What's contributing to your usage?
Approximate · sessions on this machine only · shares overlap

Last 24h · 509 requests · 15 sessions
  74%  Start fresh when you switch tasks · run /clear
  26%  Turn off MCP servers you don't use · 19k tokens per request
  Top skills: /run 1%

Last 7d · 2434 requests · 86 sessions
  16%  Review the "superpowers" plugin
  Top plugins: superpowers 16%`

test('只取出官方建議，方案額度和排行不算', () => {
  assert.deepEqual(parseAdvice(TEXT), { period: '24h', items: [{ share: 74, text: 'Start fresh when you switch tasks · run /clear' }, { share: 26, text: "Turn off MCP servers you don't use · 19k tokens per request" }] })
})

test('最近 24 小時沒有建議時改用 7 天，都沒有或格式不同時是 null', () => {
  assert.deepEqual(parseAdvice(TEXT.replace(/^ {2}(74|26)%.*\n/gm, '')), { period: '7d', items: [{ share: 16, text: 'Review the "superpowers" plugin' }] })
  for (const text of ['', 'Total cost: $0.55', undefined, null, {}]) assert.equal(parseAdvice(text), null)
})

test('10 分鐘內只執行一次，同時要求也共用；失敗時是 null，不丟出錯誤', async () => {
  let now = 0
  let runs = 0
  const read = adviceReader({ run: async () => (runs++, JSON.stringify({ result: TEXT })), now: () => now })
  const [a, b] = await Promise.all([read(), read()])
  assert.equal(a, b)
  assert.equal(a.items.length, 2)
  now = 10 * 60_000 - 1
  await read()
  assert.equal(runs, 1)
  now++
  await read()
  assert.equal(runs, 2)
  for (const run of [async () => 'not json', async () => 'null', async () => Promise.reject(new Error('ENOENT'))]) assert.equal(await adviceReader({ run })(), null)
})

test('預設的設定資料夾不能明確指定，否則官方指令會找不到登入資料', () => {
  assert.equal('CLAUDE_CONFIG_DIR' in envOf(join(homedir(), '.claude'), { CLAUDE_CONFIG_DIR: join(homedir(), '.claude') }), false)
  assert.equal(envOf('/other', {}).CLAUDE_CONFIG_DIR, '/other')
})

test('依平台尋找 claude，Claude Code 提供的位置優先', () => {
  const windows = claudePlaces({ CLAUDE_CODE_EXECPATH: 'C:\\x\\claude.exe' }, 'win32')
  assert.deepEqual(windows, ['C:\\x\\claude.exe', 'claude.exe', join(homedir(), '.local', 'bin', 'claude.exe')])
  assert.deepEqual(claudePlaces({}, 'darwin'), ['claude', join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'])
})
