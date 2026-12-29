import assert from 'node:assert/strict'
import { appendFile, chmod, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import { Tail } from '../core/tail.mjs'
import { NO_CHMOD, lines, tempConfig } from './helpers.mjs'

const file = async (t, text) => {
  const path = join(await tempConfig(t), 'a.jsonl')
  if (text !== undefined) await writeFile(path, text)
  return path
}
const ns = result => result.rows.map(r => r.n)

test('之後只回傳新增的行', async t => {
  const path = await file(t, lines([{ n: 1 }, { n: 2 }]))
  const tail = new Tail(path)
  const first = await tail.poll()
  assert.deepEqual([ns(first), first.status, first.wasReset], [[1, 2], 'ok', false])
  assert.deepEqual(ns(await tail.poll()), [])
  await appendFile(path, lines([{ n: 3 }]))
  assert.deepEqual(ns(await tail.poll()), [3])
})

test('還沒寫完的最後一行，寫完後才回傳一次', async t => {
  const path = await file(t, '{"n":1}\n{"n":')
  const tail = new Tail(path)
  assert.deepEqual(ns(await tail.poll()), [1])
  await appendFile(path, '2}')
  assert.deepEqual(ns(await tail.poll()), [])
  await appendFile(path, '\n')
  assert.deepEqual(ns(await tail.poll()), [2])
  assert.deepEqual(ns(await tail.poll()), [])
  assert.equal(tail.badLines, 0)
})

test('中文字被切成兩次寫入也能還原', async t => {
  const bytes = Buffer.from('{"s":"測"}\n')
  const path = await file(t, bytes.subarray(0, 7))
  const tail = new Tail(path)
  assert.deepEqual((await tail.poll()).rows, [])
  await appendFile(path, bytes.subarray(7))
  assert.deepEqual((await tail.poll()).rows, [{ s: '測' }])
  assert.equal(tail.badLines, 0)
})

test('中文字剛好跨過讀取區塊的邊界也能還原', async t => {
  const BLOCK = 4 * 1024 * 1024
  for (const shift of [0, 1, 2]) {
    const s = 'x'.repeat(BLOCK - 6 - shift) + '測試'
    const tail = new Tail(await file(t, lines([{ s }, { s: '尾' }])))
    assert.deepEqual((await tail.poll()).rows, [{ s }, { s: '尾' }])
  }
})

test('檔案變小時從頭重讀', async t => {
  const path = await file(t, lines([{ n: 1 }, { n: 2 }]))
  const tail = new Tail(path)
  await tail.poll()
  await writeFile(path, lines([{ n: 9 }]))
  const again = await tail.poll()
  assert.deepEqual([ns(again), again.wasReset], [[9], true])
})

test('檔案被換成另一個時從頭重讀，壞行也重新計算', async t => {
  const path = await file(t, 'bad\n' + lines([{ n: 1 }]))
  const tail = new Tail(path)
  await tail.poll()
  assert.equal(tail.badLines, 1)
  await writeFile(`${path}.new`, lines([{ n: 1 }, { n: 2 }, { n: 3 }]))
  await rename(`${path}.new`, path)
  const again = await tail.poll()
  assert.deepEqual([ns(again), again.wasReset, tail.badLines], [[1, 2, 3], true, 0])
})

test('壞掉的行跳過並計數，空白行不算', async t => {
  const tail = new Tail(await file(t, '{"n":1}\n{oops\n\n{"n":2}\n'))
  assert.deepEqual(ns(await tail.poll()), [1, 2])
  assert.equal(tail.badLines, 1)
})

test('檔案不存在是 missing，出現後正常讀取', async t => {
  const path = await file(t)
  const tail = new Tail(path)
  const none = await tail.poll()
  assert.deepEqual([none.status, none.rows], ['missing', []])
  await writeFile(path, lines([{ n: 1 }]))
  const now = await tail.poll()
  assert.deepEqual([now.status, ns(now), now.wasReset], ['ok', [1], false])
})

test('讀取失敗是 stale，恢復後從原位置繼續', NO_CHMOD, async t => {
  const path = await file(t, lines([{ n: 1 }]))
  const tail = new Tail(path)
  await tail.poll()
  await appendFile(path, lines([{ n: 2 }]))
  await chmod(path, 0o000)
  const failed = await tail.poll()
  assert.deepEqual([failed.status, failed.rows, failed.wasReset], ['stale', [], false])
  assert.match(failed.error, /EACCES/)
  await chmod(path, 0o600)
  const back = await tail.poll()
  assert.deepEqual([back.status, ns(back), back.wasReset], ['ok', [2], false])
})

test('曾經讀到的檔案不見了，是 stale 而不是 missing', async t => {
  const path = await file(t, lines([{ n: 1 }]))
  const tail = new Tail(path)
  await tail.poll()
  await rm(path)
  assert.equal((await tail.poll()).status, 'stale')
})

test('20 MB 的檔案內容完整', async t => {
  const rows = Array.from({ length: 2000 }, (_, n) => ({ n, s: '字'.repeat(3500) }))
  const text = lines(rows)
  const tail = new Tail(await file(t, text))
  assert.ok(Buffer.byteLength(text) > 20_000_000)
  assert.deepEqual((await tail.poll()).rows, rows)
  assert.equal(tail.size, Buffer.byteLength(text))
})

test('檔案被就地改寫後又變長，從頭重讀，不漏掉內容', async t => {
  const path = join(await tempConfig(t), 'x.jsonl')
  await writeFile(path, '{"n":1}\n{"n":2}\n')
  const tail = new Tail(path)
  await tail.poll()
  await writeFile(path, '{"n":1}\n{"n":3}\n{"n":4}\n')
  const r = await tail.poll()
  assert.deepEqual([r.wasReset, r.rows.map(x => x.n)], [true, [1, 3, 4]])
  await appendFile(path, '{"n":5}\n')
  const next = await tail.poll()
  assert.deepEqual([next.wasReset, next.rows.map(x => x.n)], [false, [5]])
})
