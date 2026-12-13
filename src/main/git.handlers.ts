import { ipcMain } from 'electron'
import { CH } from '../shared/ipc'
import { gitStatus, gitDiff } from './git'

// 読み取り専用。失敗は型付きの結果で返す。
export function registerGitHandlers(): void {
  ipcMain.handle(CH.gitStatus, (_e, dir: string) => gitStatus(dir))
  ipcMain.handle(CH.gitDiff, (_e, path: string) => gitDiff(path))
}
