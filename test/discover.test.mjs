import assert from 'node:assert/strict'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { findSession, Links } from '../core/discover.mjs'
import { derived, lines, sid, tempConfig, user, writeSession } from './helpers.mjs'

test('在任何專案資料夾都能找到 session，找不到時是 null', async t => {
  const config = await tempConfig(t)
  assert.equal(await findSession(config, sid(1)), null)
  await writeSession(config, 'other', sid(2), [])
  const path = await writeSession(config, 'p', sid(1), [])
  assert.equal(await findSession(config, sid(1)), path)
  assert.equal(await findSession(config, sid(9)), null)
})

test('記下 /clear 與子程序的關係，不理會 launch 和 compact', async t => {
  const config = await tempConfig(t)
  await writeSession(config, 'p', sid(2), [user({ text: 'x' }), derived(sid(2), { id: sid(1), via: 'clear' })])
  await writeSession(config, 'p', sid(3), [derived(sid(3), { id: sid(2), via: 'subprocess', started: sid(3) })])
  await writeSession(config, 'q', sid(4), [derived(sid(4), { id: sid(2), via: 'launch' }, { id: sid(4), via: 'compact' })])
  const links = new Links(config)
  await links.refresh()
  assert.equal(links.previousByClear(sid(2)), sid(1))
  assert.deepEqual(links.subprocessesOf(sid(2)), [sid(3)])
  assert.equal(links.previousByClear(sid(4)), null)
  assert.deepEqual(links.subprocessesOf(sid(4)), [])
})

test('之後新增的關係也會找到，包含分兩次寫入的行', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', sid(2), [user({ text: 'x' })])
  const links = new Links(config)
  await links.refresh()
  const line = lines([derived(sid(2), { id: sid(1), via: 'clear' })])
  await appendFile(path, line.slice(0, 40))
  await links.refresh()
  assert.equal(links.previousByClear(sid(2)), null)
  await appendFile(path, line.slice(40))
  await links.refresh()
  assert.equal(links.previousByClear(sid(2)), sid(1))
})

test('對話內容提到 derived-from 不會誤判，壞掉的行也不影響', async t => {
  const config = await tempConfig(t)
  const path = await writeSession(config, 'p', sid(2), [user({ text: lines([derived(sid(2), { id: sid(1), via: 'clear' })]) })])
  await appendFile(path, '{"type":"derived-from","sessions":"x"}\n{"type":"derived-from",\n')
  await mkdir(join(dirname(path), 'folder.jsonl'))
  await writeFile(join(config, 'projects', 'file'), '')
  const links = new Links(config)
  await links.refresh()
  assert.equal(links.previousByClear(sid(2)), null)
})
