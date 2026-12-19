/** 同一時間只執行一次；執行途中又被呼叫，就在結束後再執行一次。 */
export function once(): (work: () => Promise<void>) => Promise<void> {
  let running: Promise<void> | undefined
  let isAskedAgain = false
  return work => {
    if (running) {
      isAskedAgain = true
      return running
    }
    running = (async () => {
      do {
        isAskedAgain = false
        await work().catch(() => undefined)
      } while (isAskedAgain)
    })().finally(() => {
      running = undefined
    })
    return running
  }
}
