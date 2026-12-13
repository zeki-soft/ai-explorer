import { ipcMain, type BrowserWindow } from 'electron'
import { CH } from '../shared/ipc'
import { applyAttention } from './badge'

/** KAN-78 レンダラーが集約した通知状態を渡す。循環参照を避けるためウィンドウは外から取得する。 */
export function registerBadgeHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.on(CH.setAttention, (_e, needsAttention: boolean) => {
    const win = getWindow()
    if (win) applyAttention(win, needsAttention)
  })
}
