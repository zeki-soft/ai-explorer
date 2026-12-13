import { ipcMain, BrowserWindow } from 'electron'
import { CH } from '../shared/ipc'

/** KAN-79 通知のクリック時にメインウィンドウを前面へ戻す。 */
export function registerNotifyHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.on(CH.notifyFocusWindow, () => {
    const win = getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}
