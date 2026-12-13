import { ipcMain, BrowserWindow } from 'electron'
import { CH } from '../shared/ipc'
import type { SpawnConfirmRequest } from '../shared/types'

/** KAN-41 起動確認チャネルの Electron 依存部分。 */

let getWin: () => BrowserWindow | null = () => null

export function registerSpawnConfirmHandlers(
  getWindow: () => BrowserWindow | null,
  onAnswer: (token: string, allow: boolean) => void,
): void {
  getWin = getWindow
  ipcMain.on(CH.spawnConfirmAnswer, (_e, token: string, allow: boolean) => onAnswer(token, allow))
}

/** 確認を表示できない場合は false を返す。 */
export function promptSpawnConfirm(req: SpawnConfirmRequest): boolean {
  const win = getWin()
  if (!win || win.isDestroyed()) return false
  win.webContents.send(CH.spawnConfirm, req)
  return true
}
