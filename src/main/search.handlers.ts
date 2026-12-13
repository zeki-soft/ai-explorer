import { ipcMain, BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { CH } from '../shared/ipc'
import { runSearch, warmRg, type RunningSearch } from './search'
import type { SearchQuery } from '../shared/types'

export function registerSearchHandlers(getWindow: () => BrowserWindow | null) {
  const send = (ch: string, ...args: unknown[]) => getWindow()?.webContents.send(ch, ...args)

  // 初回のウイルス検査による遅延を検索前に済ませる。
  warmRg()

  // 同時に走らせる検索は1件。新しい要求で古い検索を中止する。
  let live: { id: string; run: RunningSearch } | null = null

  const stop = () => {
    live?.run.cancel()
    live = null
  }

  ipcMain.handle(CH.searchStart, (_e, q: SearchQuery) => {
    stop()
    const id = randomUUID()
    const run = runSearch(
      q,
      (hits) => { if (live?.id === id) send(CH.searchHits, id, hits) },
      (done) => {
        if (live?.id !== id) return // 置き換えられた検索の中止通知は不要。
        live = null
        send(CH.searchDone, id, done)
      },
    )
    live = { id, run }
    return id
  })

  ipcMain.on(CH.searchCancel, (_e, id: string) => {
    if (live?.id === id) stop()
  })

  // 再読み込み後にリスナーのない検索を残さない。
  return () => stop()
}
