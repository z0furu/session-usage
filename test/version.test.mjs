import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('外掛、package.json 和 CHANGELOG 最新一版的版本號一致', async () => {
  const { version } = JSON.parse(await read('.claude-plugin/plugin.json'))
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(JSON.parse(await read('package.json')).version, version)
  assert.equal(/^## ([\d.]+)/m.exec(await read('CHANGELOG.md'))?.[1], version)
})
