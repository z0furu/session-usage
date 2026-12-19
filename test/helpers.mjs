import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { stopServer } from '../server/launch.mjs'

/** 暫存的 Claude 設定資料夾。測試結束後先停止在裡面啟動的本機程式，再刪除資料夾。 */
export async function tempConfig(t) {
  const dir = await mkdtemp(join(tmpdir(), 'session-meter-'))
  t.after(async () => {
    await stopServer({ configDir: dir })
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}
