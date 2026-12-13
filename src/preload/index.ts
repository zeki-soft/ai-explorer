import { contextBridge, ipcRenderer, clipboard } from 'electron';
import { CH } from '../shared/ipc';
import type { Api } from '../shared/ipc';
import type {
  SearchHit, SearchDone, TrashWarn, ControlRequest, SpawnConfirmRequest, ClaudeState,
} from '../shared/types';

const api: Api = {
  fsList: (p) => ipcRenderer.invoke(CH.fsList, p),
  fsPlaces: () => ipcRenderer.invoke(CH.fsPlaces),
  fsIcons: (items) => ipcRenderer.invoke(CH.fsIcons, items),
  fsCloudStatus: (p) => ipcRenderer.invoke(CH.fsCloudStatus, p),
  navDrives: () => ipcRenderer.invoke(CH.navDrives),
  navDistros: () => ipcRenderer.invoke(CH.navDistros),
  navShares: (s) => ipcRenderer.invoke(CH.navShares, s),
  navSubdirs: (p) => ipcRenderer.invoke(CH.navSubdirs, p),
  onNavChanged: (cb) => {
    const h = () => cb();
    ipcRenderer.on(CH.navChanged, h);
    return () => ipcRenderer.off(CH.navChanged, h);
  },
  showMenu: () => ipcRenderer.send(CH.showMenu),
  fsHome: () => ipcRenderer.invoke(CH.fsHome),
  recentsList: () => ipcRenderer.invoke(CH.recentsList),
  recentsAdd: (p) => ipcRenderer.invoke(CH.recentsAdd, p),
  sessionsList: (p) => ipcRenderer.invoke(CH.sessionsList, p),
  externalOpen: (p) => ipcRenderer.invoke(CH.externalOpen, p),
  ptySpawn: (o) => ipcRenderer.invoke(CH.ptySpawn, o),
  ptyWrite: (id, d) => ipcRenderer.send(CH.ptyWrite, id, d),
  ptyResize: (id, c, r) => ipcRenderer.send(CH.ptyResize, id, c, r),
  ptyKill: (id) => ipcRenderer.send(CH.ptyKill, id),
  // KAN-100 閉じる判定は応答が必要なので invoke を使う。
  ptyBusy: (ids) => ipcRenderer.invoke(CH.ptyBusy, ids),
  onPtyData: (cb) => {
    const h = (_e: unknown, id: string, d: string) => cb(id, d);
    ipcRenderer.on(CH.ptyData, h);
    return () => ipcRenderer.off(CH.ptyData, h);
  },
  onPtyExit: (cb) => {
    const h = (_e: unknown, id: string, c: number) => cb(id, c);
    ipcRenderer.on(CH.ptyExit, h);
    return () => ipcRenderer.off(CH.ptyExit, h);
  },
  // ファイル操作
  fsRename: (from, to, confirm) => ipcRenderer.invoke(CH.fsRename, from, to, confirm),
  fsMkdir: (p, confirm) => ipcRenderer.invoke(CH.fsMkdir, p, confirm),
  fsNewFile: (p, confirm) => ipcRenderer.invoke(CH.fsNewFile, p, confirm),
  fsCopy: (src, dst, confirm) => ipcRenderer.invoke(CH.fsCopy, src, dst, confirm),
  fsMove: (src, dst, confirm) => ipcRenderer.invoke(CH.fsMove, src, dst, confirm),
  fsDelete: (paths, opts) => ipcRenderer.invoke(CH.fsDelete, paths, opts),
  fsRestore: (records, confirm) => ipcRenderer.invoke(CH.fsRestore, records, confirm),
  onTrashWarn: (cb) => {
    const h = (_e: unknown, warn: TrashWarn) => cb(warn);
    ipcRenderer.on(CH.trashWarn, h);
    return () => ipcRenderer.off(CH.trashWarn, h);
  },
  fsExists: (p) => ipcRenderer.invoke(CH.fsExists, p),
  openPath: (p) => ipcRenderer.invoke(CH.openPath, p),
  revealPath: (p) => ipcRenderer.invoke(CH.revealPath, p),
  showProperties: (paths) => ipcRenderer.invoke(CH.showProperties, paths),
  recentsRemove: (p) => ipcRenderer.invoke(CH.recentsRemove, p),
  ideOpen: (p) => ipcRenderer.invoke(CH.ideOpen, p),
  settingsGet: () => ipcRenderer.invoke(CH.settingsGet),
  settingsSet: (patch) => ipcRenderer.invoke(CH.settingsSet, patch),
  clipboardReadText: () => clipboard.readText(),
  clipboardHasImage: () => !clipboard.readImage().isEmpty(),
  clipboardWriteText: (t) => clipboard.writeText(t),
  // KAN-62 Windows のファイル貼り付け形式を調べ、既存のファイルコピーを保護する。
  clipboardHasFileDrop: () => clipboard.availableFormats().some((f) => /uri-list|hdrop|filename/i.test(f)),
  onMenuCommand: (cb) => {
    const h = (_e: unknown, cmd: string, arg?: string) => cb(cmd, arg);
    ipcRenderer.on(CH.menuCommand, h);
    return () => ipcRenderer.off(CH.menuCommand, h);
  },
  cliReady: () => ipcRenderer.send(CH.cliReady),
  onMenuSession: (cb) => {
    const h = (_e: unknown, path: string, resumeId?: string) => cb(path, resumeId);
    ipcRenderer.on(CH.menuSession, h);
    return () => ipcRenderer.off(CH.menuSession, h);
  },
  // 閲覧専用のファイルと差分
  fsRead: (p) => ipcRenderer.invoke(CH.fsRead, p),
  gitStatus: (dir) => ipcRenderer.invoke(CH.gitStatus, dir),
  gitDiff: (p) => ipcRenderer.invoke(CH.gitDiff, p),
  // 検索
  searchStart: (q) => ipcRenderer.invoke(CH.searchStart, q),
  searchCancel: (id) => ipcRenderer.send(CH.searchCancel, id),
  onSearchHits: (cb) => {
    const h = (_e: unknown, id: string, hits: SearchHit[]) => cb(id, hits);
    ipcRenderer.on(CH.searchHits, h);
    return () => ipcRenderer.off(CH.searchHits, h);
  },
  onSearchDone: (cb) => {
    const h = (_e: unknown, id: string, done: SearchDone) => cb(id, done);
    ipcRenderer.on(CH.searchDone, h);
    return () => ipcRenderer.off(CH.searchDone, h);
  },
  // ワークスペース
  workspaceGet: () => ipcRenderer.invoke(CH.workspaceGet),
  workspaceSet: (w) => ipcRenderer.invoke(CH.workspaceSet, w),
  // KAN-39 操作チャネル
  onControlRequest: (cb) => {
    const h = (_e: unknown, req: ControlRequest) => cb(req);
    ipcRenderer.on(CH.controlRequest, h);
    return () => ipcRenderer.off(CH.controlRequest, h);
  },
  controlReply: (reply) => ipcRenderer.send(CH.controlReply, reply),
  // KAN-41 エージェントの起動確認
  onSpawnConfirm: (cb) => {
    const h = (_e: unknown, req: SpawnConfirmRequest) => cb(req);
    ipcRenderer.on(CH.spawnConfirm, h);
    return () => ipcRenderer.off(CH.spawnConfirm, h);
  },
  spawnConfirmAnswer: (token, allow) => ipcRenderer.send(CH.spawnConfirmAnswer, token, allow),
  onClaudeSession: (cb) => {
    const h = (_e: unknown, ptyId: string, sessionId: string) => cb(ptyId, sessionId);
    ipcRenderer.on(CH.claudeSession, h);
    return () => ipcRenderer.off(CH.claudeSession, h);
  },
  // KAN-73 セッション状態
  onClaudeState: (cb) => {
    const h = (_e: unknown, ptyId: string, state: ClaudeState) => cb(ptyId, state);
    ipcRenderer.on(CH.claudeState, h);
    return () => ipcRenderer.off(CH.claudeState, h);
  },
  // KAN-79 通知のクリック
  notifyFocusWindow: () => ipcRenderer.send(CH.notifyFocusWindow),
  // KAN-78 デスクトップとタスクバーの未読表示
  setAttention: (needsAttention) => ipcRenderer.send(CH.setAttention, needsAttention),
  // KAN-89 ボリューム判定
  sameVolume: (a, b) => ipcRenderer.invoke(CH.sameVolume, a, b),
  clipboardWriteFiles: (paths, cut) => ipcRenderer.invoke(CH.clipboardWriteFiles, paths, cut),
  clipboardReadFiles: () => ipcRenderer.invoke(CH.clipboardReadFiles),
};

contextBridge.exposeInMainWorld('api', api);
