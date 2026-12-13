import { BrowserWindow, ipcMain, Menu } from 'electron'
import { CH } from '../shared/ipc'
import { openPath, revealPath } from './open'
import { showProperties } from './properties'
export function registerOpenHandlers() {
  ipcMain.on(CH.showMenu, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) Menu.getApplicationMenu()?.popup({ window })
  })
  ipcMain.handle(CH.openPath, (_e, p: string) => openPath(p))
  ipcMain.handle(CH.revealPath, (_e, p: string) => { revealPath(p) })
  ipcMain.handle(CH.showProperties, (_e, paths: unknown) => showProperties(paths))
}
