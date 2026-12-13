import { ipcMain, shell } from 'electron'
import { rm } from 'node:fs/promises'
import { CH } from '../shared/ipc'
import type { OpResult, TrashRecord } from '../shared/types'
import { trashItems, restoreAndUntrack } from './trash'
import { classify, gate } from './policy'
import { blocked } from './fsmutate.handlers'
import { getSettings } from './settings'
import { humanizeFsError } from './fs'

export function registerTrashHandlers() {
  ipcMain.handle(
    CH.fsDelete,
    async (
      _e,
      paths: string[],
      opts?: { permanent?: boolean; confirm?: string },
    ): Promise<OpResult<TrashRecord[]>> => {
      const op = opts?.permanent ? 'permanentDelete' : 'delete'
      const v = await gate(op, paths, getSettings().mode, opts?.confirm)
      if (v) return blocked(v)
      try {
        if (opts?.permanent) {
          // 完全削除は一時保管と取り消しを経由しない。
          for (const p of paths) {
            try {
              await shell.trashItem(p)
            } catch {
              await rm(p, { recursive: true, force: true })
            }
          }
          return { ok: true, value: [] }
        }
        return { ok: true, value: await trashItems(paths) }
      } catch (err) {
        return { ok: false, code: 'ERROR', reason: humanizeFsError(err) }
      }
    },
  )
  ipcMain.handle(
    CH.fsRestore,
    async (_e, records: TrashRecord[], confirm?: string): Promise<OpResult<void>> => {
      // 復元も呼び出し元指定のパスへの移動なので判定が必要。正規の取り消しは許可する。
      const paths = records.flatMap((r) =>
        classify(r.staged) === 'trash' ? [r.original] : [r.original, r.staged],
      )
      const v = await gate('move', paths, getSettings().mode, confirm)
      if (v) return blocked(v)
      try {
        await restoreAndUntrack(records)
        return { ok: true, value: undefined }
      } catch (err) {
        return { ok: false, code: 'ERROR', reason: humanizeFsError(err) }
      }
    },
  )
}
