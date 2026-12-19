import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { treeOf } from '../web/views/agents.js'
import { mergePage } from '../web/views/events.js'
import { colorsOf } from '../web/views/timeline.js'

const WEB = fileURLToPath(new URL('../web', import.meta.url))

test('網頁不把紀錄當成 HTML，也不載入外部資源', async () => {
  const names = (await readdir(WEB, { recursive: true })).filter(n => /\.(js|css|html|svg)$/.test(n))
  assert.ok(names.length > 5)
  for (const name of names) {
    const text = (await readFile(join(WEB, name), 'utf8')).replaceAll('http://www.w3.org/2000/svg', '')
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc|eval\(|https?:\/\/|@import/, name)
  }
})

test('代理樹：全部完成的分支收合，還有代理在執行的分支不收合', () => {
  const agent = (id, parentId, status = 'done') => ({ id, parentId, status, isStale: false })
  const [root] = treeOf([agent('m', null, 'running'), agent('a', 'm'), agent('b', 'm'), agent('c', 'b', 'running'), agent('d', 'm'), { ...agent('e', 'm'), isStale: true }, agent('x', 'gone')])
  assert.equal(root.agent.id, 'm')
  assert.deepEqual(root.children.map(n => [n.agent.id, n.isSettled]), [['a', true], ['b', false], ['d', true], ['e', false]])
  assert.equal(treeOf([agent('x', 'gone')]).length, 1)
})

test('自動更新只補上新事件，保留已經載入的舊事件', () => {
  const items = (...keys) => keys.map(key => ({ key }))
  const known = { items: items('c', 'b', 'a'), nextBefore: 'old' }
  const keys = r => [r.items.map(i => i.key).join(''), r.nextBefore]
  assert.deepEqual(keys(mergePage(known, { items: items('d', 'c'), nextBefore: 'new' })), ['dcba', 'old'])
  assert.deepEqual(keys(mergePage(null, { items: items('b'), nextBefore: null })), ['b', null])
  assert.deepEqual(keys(mergePage({ items: [], nextBefore: null }, { items: items('b'), nextBefore: null })), ['b', null])
  assert.deepEqual(keys(mergePage(known, { items: items('z', 'y'), nextBefore: 'new' })), ['zy', 'new'])
  assert.equal(mergePage(known, { items: [{ key: 'c', isError: true }], nextBefore: 'new' }).items[0].isError, true)
})

test('模型顏色依固定順序，前三個各自不同，其餘歸為其他', () => {
  const color = colorsOf(['b', 'a', 'c', 'd', 'e'])
  assert.equal(new Set(['a', 'b', 'c', 'd'].map(color)).size, 4)
  assert.equal(color('d'), color('e'))
  assert.equal(color('沒看過'), color('e'))
})
