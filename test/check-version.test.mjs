import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNewer, problemOf } from '../scripts/check-version.mjs'

test('版本號逐段用數字比較', () => {
  assert.equal(isNewer('0.3.2', '0.3.1'), true)
  assert.equal(isNewer('0.3.10', '0.3.9'), true)
  assert.equal(isNewer('0.4.0', '0.3.9'), true)
  assert.equal(isNewer('0.3.1', '0.3.1'), false)
  assert.equal(isNewer('0.3.9', '0.4.0'), false)
})

test('改到會安裝的程式卻沒升版時，列出檔案', () => {
  const problem = problemOf({ files: ['README.md', 'hooks/pane.tsx', 'core/prices.json'], base: '0.3.1', head: '0.3.1' })
  assert.match(problem, /hooks\/pane\.tsx/)
  assert.match(problem, /core\/prices\.json/)
  assert.doesNotMatch(problem, /README/)
})

test('有升版就通過，版本號變低則不通過', () => {
  const files = ['hooks/pane.tsx']
  assert.equal(problemOf({ files, base: '0.3.1', head: '0.4.0' }), null)
  assert.match(problemOf({ files, base: '0.3.1', head: '0.3.0' }), /低/)
})

test('只改文件、測試或開發工具時不用升版', () => {
  const files = ['README.md', 'test/web.test.mjs', 'hooks/pane.test.tsx', 'scripts/audit.mjs', '.github/workflows/check.yml']
  assert.equal(problemOf({ files, base: '0.3.1', head: '0.3.1' }), null)
})
