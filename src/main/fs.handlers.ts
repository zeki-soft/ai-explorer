import { ipcMain, app } from 'electron'
import { access } from 'node:fs/promises'
import { CH } from '../shared/ipc'
import { listDir } from './fs'
import { readShellIcons } from './shellicons'
import { readCloudStatus } from './cloudstatus'
import { sameVolume } from './volume'
import { listDistros, listDrives, listShares, listSubdirs } from './drives'

export function registerFsHandlers(): void {
  ipcMain.handle(CH.fsList, (_e, path: string) => listDir(path))
  ipcMain.handle(CH.fsIcons, (_e, items: unknown) => readShellIcons(items))
  ipcMain.handle(CH.fsCloudStatus, (_e, path: unknown) => readCloudStatus(path))
  ipcMain.handle(CH.fsPlaces, () => {
    const places: Record<string, string> = {}
    for (const key of ['home', 'desktop', 'downloads', 'documents', 'pictures', 'music', 'videos'] as const) {
      try { places[key] = app.getPath(key) } catch { /* OS が提供しない場所は省く。 */ }
    }
    return places
  })
  ipcMain.handle(CH.navDrives, () => listDrives())
  ipcMain.handle(CH.navDistros, () => listDistros())
  ipcMain.handle(CH.navShares, (_e, server: string) => typeof server === 'string' ? listShares(server) : [])
  ipcMain.handle(CH.navSubdirs, (_e, path: string) => typeof path === 'string' && path ? listSubdirs(path) : [])
  ipcMain.handle(CH.fsHome, () => app.getPath('home'))
  // KAN-24 アドレスバー用。存在しないパスも到達できないパスも false とする。
  ipcMain.handle(CH.fsExists, async (_e, path: string) => {
    if (typeof path !== 'string' || !path) return false
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  })
  // KAN-89 ドロップ時の移動・コピー判定。POSIX では st_dev が必要。不正な引数ならコピー側に倒す。
  ipcMain.handle(CH.sameVolume, async (_e, a: string, b: string) => {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
    return sameVolume(a, b)
  })
}
