import { ipcMain, BrowserWindow } from 'electron';
import { CH } from '../shared/ipc';
import { PtyManager } from './pty';
import { agentSpawnedTabCount } from './workspace';
import type { ClaudeState } from '../shared/types';

// KAN-41 MCP から稼働中のセッションを参照できるようモジュールで保持する。
const mgr = new PtyManager();

/** KAN-41 上限の対象になるエージェントセッション数。終了済みと閉じたタブの扱いに注意する。 */
export const agentSessionCount = (): number => Math.max(mgr.agentSessions(), agentSpawnedTabCount());

/** KAN-73 ウィンドウが閉じてもセッションが残り得るため状態を共有する。 */
let window: () => BrowserWindow | null = () => null;

/** KAN-73 報告されたセッションを端末に対応付けてレンダラーへ通知する。 */
export function deliverClaudeState(sessionId: string, state: ClaudeState, promptPty?: string): boolean {
  let ptyId = mgr.ptyForSession(sessionId);
  if (promptPty && promptPty !== ptyId) {
    if (!mgr.changeSession(promptPty, sessionId)) return false;
    window()?.webContents.send(CH.claudeSession, promptPty, sessionId);
    ptyId = promptPty;
  }
  if (!ptyId) return false;
  window()?.webContents.send(CH.claudeState, ptyId, state);
  return true;
}

export function registerPtyHandlers(getWindow: () => BrowserWindow | null) {
  window = getWindow;
  const send = (ch: string, ...args: unknown[]) => getWindow()?.webContents.send(ch, ...args);

  ipcMain.handle(CH.ptySpawn, (_e, opts: {
    path: string; resumeId?: string; shell?: boolean; sessionId?: string; codex?: boolean; antigravity?: boolean
    agentSpawned?: boolean // ここでは転送のみ。制約は spawn で適用する。
  }) =>
    mgr.spawn(opts, (id, d) => send(CH.ptyData, id, d), (id, code) => send(CH.ptyExit, id, code),
      (id, sessionId) => send(CH.claudeSession, id, sessionId)));
  ipcMain.on(CH.ptyWrite, (_e, id: string, data: string) => mgr.write(id, data));
  ipcMain.on(CH.ptyResize, (_e, id: string, cols: number, rows: number) => mgr.resize(id, cols, rows));
  ipcMain.on(CH.ptyKill, (_e, id: string) => mgr.kill(id));
  // KAN-100 閉じる前にシェルが処理中か問い合わせる。
  ipcMain.handle(CH.ptyBusy, (_e, ids: string[]) => mgr.busy(Array.isArray(ids) ? ids : []));
}
