import { ipcMain, type WebContents } from 'electron'
import { CH } from '../shared/ipc'
import { getWorkspace, setWorkspace } from './workspace'
import type { Workspace } from '../shared/types'

export function registerWorkspaceHandlers(options: {
  initialSpaceId?: string
  onSaved: (w: Workspace) => void
  onRestored: (sender: WebContents) => void
}): void {
  const { onSaved, onRestored } = options
  let initialSpaceId = options.initialSpaceId
  ipcMain.handle(CH.workspaceGet, () => {
    const w = getWorkspace()
    const requested = initialSpaceId
    initialSpaceId = undefined
    // 起動時は、指定先を最初から復元して前回のワークスペースの端末を起動させない。
    if (requested && w.spaces.some((s) => s.id === requested)) {
      return { ...w, activeSpaceId: requested }
    }
    return w
  })
  ipcMain.handle(CH.workspaceSet, (_e, w: Workspace) => { onSaved(setWorkspace(w)) })
  ipcMain.on(CH.cliReady, (e) => onRestored(e.sender))
}
