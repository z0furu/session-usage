// 檢查：會安裝到別人電腦上的程式有改，版本號就要比 main 高。
// 用法：node scripts/check-version.mjs [比較的分支，預設 origin/main]
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SHIPPED = /^(\.claude-plugin|bin|core|hooks|server|types|web)\//
const TEST = /\.test\.[a-z]+$/

const numbers = version => version.split('.').map(Number)

export function isNewer(version, than) {
  const [a, b] = [numbers(version), numbers(than)]
  const at = a.findIndex((n, i) => n !== b[i])
  return at !== -1 && a[at] > b[at]
}

/** 回傳問題說明；沒有問題時回傳 null。 */
export function problemOf({ files, base, head }) {
  if (head !== base) return isNewer(head, base) ? null : `版本號 ${head} 比 main 的 ${base} 低。`
  const shipped = files.filter(file => SHIPPED.test(file) && !TEST.test(file))
  if (!shipped.length) return null
  return `程式有改，但版本號還是 ${base}。請依 CONTRIBUTING.md 升版。改到的檔案：\n${shipped.map(file => `  ${file}`).join('\n')}`
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
const versionAt = ref => JSON.parse(git('show', `${ref}:.claude-plugin/plugin.json`)).version

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ref = process.argv[2] ?? 'origin/main'
  const files = git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', `${ref}...HEAD`).split('\n').filter(Boolean)
  const [base, head] = [versionAt(ref), versionAt('HEAD')]
  const problem = problemOf({ files, base, head })
  if (problem) {
    console.error(problem)
    process.exit(1)
  }
  console.log(head === base ? `版本號維持 ${base}：沒有改到會安裝的程式。` : `版本號 ${base} → ${head}`)
}
