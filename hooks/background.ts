import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Background } from '../types'
import { once } from './once'

// 主對話回完後還在執行的工作。`isWorking` 只看主對話，所以要另外記。
// 子代理有清單可以查；背景指令沒有，只能從開始和結束的事件記下來。

const background = atom({ plugin: 'session-usage', key: 'background' } as const, null)

/** 工作結束後主對話通常會立刻接手。晚一點才算結束，小動物才不會中途睡著、動畫又從頭播放。 */
const SETTLE_MS = 1_000

/** 子代理不看這裡：閒置的隊友也會列為執行中，要以代理清單的狀態為準。 */
const COMMANDS = ['shell', 'monitor', 'workflow']

type Task = { id: string; type: string }

const isSame = (a: Background, b: Background) =>
  a.sessionId === b.sessionId && a.isAgentRunning === b.isAgentRunning && a.commands.join() === b.commands.join()

/** 沒有改變時保留原本的值，才不會重畫。換了 session 就不沿用舊的。 */
async function change($: EngineInterface, next: (held: Background) => Background) {
  const sessionId = await $.session.id()
  await update($, background, held => {
    const from = held?.sessionId === sessionId ? held : { sessionId, commands: [], isAgentRunning: false }
    const to = next(from)
    return held && isSame(held, to) ? held : to
  })
}

const looking = once()
/** 重新查詢有沒有子代理在執行。舊版沒有代理清單時當作沒有。 */
export function lookAtAgents($: EngineInterface): Promise<void> {
  return looking(() => lookOnce($))
}
async function lookOnce($: EngineInterface) {
  const agents = await $.agent.list().catch(() => [])
  const isAgentRunning = agents.some(a => a.status === 'running' || a.status === 'pending')
  await change($, held => ({ ...held, isAgentRunning }))
}

/** 主對話的回合結束時，Claude Code 會附上還在執行的工作，以這份為準。舊版沒有這項資料。 */
export async function keepCommands($: EngineInterface, tasks: readonly Task[] | undefined) {
  if (!tasks) return
  const commands = tasks.filter(t => COMMANDS.includes(t.type)).map(t => t.id)
  await change($, held => ({ ...held, commands }))
}

/** Bash 轉到背景執行。中斷的回合沒有上面那份資料，所以開始時就要記下來。 */
export async function addCommand($: EngineInterface, id: string) {
  await change($, held => ({ ...held, commands: [...held.commands.filter(c => c !== id), id] }))
}

async function finish($: EngineInterface, id: string | undefined) {
  if (id) await change($, held => ({ ...held, commands: held.commands.filter(c => c !== id) }))
  await lookAtAgents($)
}
export function finishSoon($: EngineInterface, id?: string) {
  $.clock.after(SETTLE_MS, () => void finish($, id))
}

/** 通知裡已經結束的工作 ID。執行途中的進度通知沒有 `<status>`。 */
export function endedOf(text: string): string | undefined {
  if (!text.startsWith('<task-notification>')) return undefined
  const head = text.split('<result>')[0]!
  return /<status>/.test(head) ? /<task-id>([^<]+)<\/task-id>/.exec(head)?.[1]?.trim() : undefined
}

/** 畫面用：這個 session 有沒有背景工作在執行。 */
export async function isBusy($: EngineInterface, sessionId: string): Promise<boolean> {
  const held = await read($, background)
  return held?.sessionId === sessionId && (held.isAgentRunning || held.commands.length > 0)
}
