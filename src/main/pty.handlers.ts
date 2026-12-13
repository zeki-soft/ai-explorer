import { ipcMain, BrowserWindow } from 'electron';
import { CH } from '../shared/ipc';
import { PtyManager } from './pty';
import { agentSpawnedTabCount } from './workspace';
import type { AgentState } from '../shared/types';

// KAN-41 MCP から稼働中のセッションを参照できるようモジュールで保持する。
const mgr = new PtyManager();

/** KAN-41 上限の対象になるエージェントセッション数。終了済みと閉じたタブの扱いに注意する。 */
export const agentSessionCount = (): number => Math.max(mgr.agentSessions(), agentSpawnedTabCount());

/** KAN-73 ウィンドウが閉じてもセッションが残り得るため状態を共有する。 */
let window: () => BrowserWindow | null = () => null;

/** KAN-73 報告されたセッションを端末に対応付けてレンダラーへ通知する。 */
export function deliverClaudeState(sessionId: string, state: AgentState, promptPty?: string): boolean {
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

  mgr.onInterrupted = (id) => send(CH.claudeState, id, 'failed');

  type SpawnOpts = Parameters<PtyManager['spawn']>[0];
  // agentSpawned はここでは転送のみ。制約は spawn で適用する。
  ipcMain.handle(CH.ptySpawn, (_e, opts: SpawnOpts) => {
    const id = mgr.spawn(opts, (i, d) => send(CH.ptyData, i, d), (i, code) => send(CH.ptyExit, i, code),
      (i, sessionId) => send(CH.claudeSession, i, sessionId));
    // #15 状態を追える端末は、最初の通知が届くまで待機として表示する。
    if (mgr.hooked(id)) send(CH.claudeState, id, 'ready');
    return id;
  });
  ipcMain.on(CH.ptyWrite, (_e, id: string, data: string) => mgr.write(id, data));
  ipcMain.on(CH.ptyResize, (_e, id: string, cols: number, rows: number) => mgr.resize(id, cols, rows));
  ipcMain.on(CH.ptyKill, (_e, id: string) => mgr.kill(id));
  // KAN-100 閉じる前にシェルが処理中か問い合わせる。
  ipcMain.handle(CH.ptyBusy, (_e, ids: string[]) => mgr.busy(Array.isArray(ids) ? ids : []));
}
