import { BrowserWindow, ipcMain, Menu } from 'electron'
import { CH } from '../shared/ipc'
import { openPath, revealPath } from './open'
export function registerOpenHandlers() {
  ipcMain.on(CH.showMenu, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) Menu.getApplicationMenu()?.popup({ window })
  })
  ipcMain.handle(CH.openPath, (_e, p: string) => openPath(p))
  ipcMain.handle(CH.revealPath, (_e, p: string) => { revealPath(p) })
}
