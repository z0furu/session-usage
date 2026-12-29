// 發布前確認沒有改壞原本的計算：用這台電腦的真實紀錄，比對目前的程式和已發布的版本。
// 用法：node scripts/compare.mjs [已發布版本的資料夾，預設 ../session-usage]
// 只印出統計數字和有差異的欄位名稱，不印對話內容。有不一致時以代碼 1 結束。
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { configDirOf } from '../server/launch.mjs'

const NEW = resolve(fileURLToPath(new URL('..', import.meta.url)))
const OLD = resolve(process.argv[2] ?? join(NEW, '..', 'session-usage'))
const TRIES = 3
const configDir = configDirOf()
const snapshotOf = sid => readFile(join(configDir, 'session-usage', 'context', `${sid}.json`), 'utf8').then(JSON.parse).catch(() => null)
const versionOf = async root => JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version

async function historyOf(root) {
  const load = name => import(pathToFileURL(join(root, 'core', name)))
  const [{ Links }, { History }] = [await load('discover.mjs'), await load('history.mjs')]
  return new History(configDir, new Links(configDir), snapshotOf)
}

if (OLD === NEW) {
  console.error('兩邊是同一個資料夾，請指定已發布版本的資料夾')
  process.exit(1)
}
const histories = [await historyOf(OLD), await historyOf(NEW)]
const now = new Date()
let different = []
// 正在使用的 session 會一直寫入紀錄，兩邊可能剛好讀到不同的內容，所以不一致時重讀再比。
for (let n = 0; n < TRIES; n++) {
  await Promise.all(histories.map(h => h.refresh()))
  different = []
  for (const days of [7, 30, 0]) {
    const [a, b] = histories.map(h => h.summary(days, now))
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (!isDeepStrictEqual(a[key], b[key])) different.push(`${days ? `${days} 天` : '全部'}的 ${key}`)
  }
  if (different.length === 0) break
}
const [a, b] = histories.map(h => h.summary(0, now))
const line = s => `${s.sessions} 個 session、${s.total.requests} 個請求、$${s.total.usd.toFixed(2)}、${s.projects.length} 個專案`
console.log(`${await versionOf(OLD)}：${line(a)}\n${await versionOf(NEW)}：${line(b)}`)
console.log(different.length > 0 ? `不一致：${different.join('、')}` : '完全相同')
process.exit(different.length > 0 ? 1 : 0)
