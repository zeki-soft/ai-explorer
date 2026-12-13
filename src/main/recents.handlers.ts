import { ipcMain } from 'electron';
import { CH } from '../shared/ipc';
import { listRecents, addRecent, removeRecent } from './recents';
import { buildMenu } from './menu';

// KAN-55 最近のフォルダー変更時にファイルメニューも更新する。
export function registerRecentsHandlers() {
  ipcMain.handle(CH.recentsList, () => listRecents());
  ipcMain.handle(CH.recentsAdd, (_e, path: string) => { addRecent(path); void buildMenu(); });
  ipcMain.handle(CH.recentsRemove, (_e, path: string) => { removeRecent(path); void buildMenu(); });
}
