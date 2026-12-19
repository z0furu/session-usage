/** 同時處理 `items`，最多 `limit` 個一起執行，避免開太多檔案。 */
export async function eachOf(items, work, limit = 32) {
  const queue = items[Symbol.iterator]()
  const worker = async () => {
    for (const item of queue) await work(item)
  }
  await Promise.all(Array.from({ length: limit }, worker))
}
