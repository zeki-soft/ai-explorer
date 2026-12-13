import { ipcMain } from 'electron'
import { CH } from '../shared/ipc'
import { getSettings, setSettings } from './settings'
import type { Settings } from '../shared/types'

/** KAN-42 設定の反映が終わるまで onChange の完了を待つ。 */
export function registerSettingsHandlers(onChange: () => void | Promise<void> = () => {}) {
  ipcMain.handle(CH.settingsGet, () => getSettings())
  ipcMain.handle(CH.settingsSet, async (_e, patch: Partial<Settings>) => {
    const merged = setSettings(patch)
    await onChange()
    return merged
  })
}
