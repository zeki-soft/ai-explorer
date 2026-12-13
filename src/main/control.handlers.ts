import { ipcMain, BrowserWindow } from 'electron'
import { CH } from '../shared/ipc'
import { ControlError, createControlChannel } from './control'
import type { ControlOp, ControlReply, ControlResult } from '../shared/types'

/** KAN-39 制御チャネルの Electron 依存部分。 */

let getWin: () => BrowserWindow | null = () => null

const channel = createControlChannel({
  send: (req) => {
    const win = getWin()
    // 送信直前にウィンドウが破棄される場合もある。
    if (!win || win.isDestroyed()) throw new ControlError('no-window', 'control: no window')
    win.webContents.send(CH.controlRequest, req)
  },
})

export function registerControlHandlers(getWindow: () => BrowserWindow | null): void {
  getWin = getWindow
  ipcMain.on(CH.controlReply, (_e, reply: ControlReply) => channel.settle(reply))
}

/** KAN-40 レンダラーに操作を1件依頼する。ウィンドウがない場合や応答期限を過ぎた場合は ControlError とする。 */
export function control(op: ControlOp): Promise<ControlResult> {
  return channel.request(op)
}
