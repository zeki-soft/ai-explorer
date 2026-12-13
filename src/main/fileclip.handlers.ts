import { ipcMain } from 'electron'
import { CH } from '../shared/ipc'
import { readFileClipboard, writeFileClipboard } from './fileclip'

/** 一度に共有できるパスの上限。不正に大きな入力で PowerShell を詰まらせない。 */
const MAX_PATHS = 10_000

export function registerFileClipHandlers(): void {
  ipcMain.handle(CH.clipboardWriteFiles, async (_e, paths: unknown, cut: unknown) => {
    if (!Array.isArray(paths) || paths.length > MAX_PATHS) return false
    if (!paths.every((p) => typeof p === 'string' && p !== '' && !/[\r\n]/.test(p))) return false
    return writeFileClipboard(paths as string[], cut === true)
  })
  ipcMain.handle(CH.clipboardReadFiles, () => readFileClipboard())
}
