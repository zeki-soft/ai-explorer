import type { ShellIconRequest } from './shellicons'
import type { CloudFolderStatus } from './cloudstatus'
import type {
  RecentFolder,
  ClaudeSession,
  TrashRecord,
  Settings,
  OpResult,
  ListResult,
  DriveInfo,
  NavFolder,
  ReadResult,
  GitStatusResult,
  SearchHit,
  SearchQuery,
  SearchDone,
  Workspace,
  TrashWarn,
  ControlRequest,
  ControlReply,
  SpawnConfirmRequest,
  AgentState,
  FileClip,
} from './types'

export const CH = {
  fsList: 'fs:list',
  fsHome: 'fs:home',
  fsPlaces: 'fs:places',
  fsIcons: 'fs:icons',
  fsCloudStatus: 'fs:cloud-status',
  showMenu: 'menu:show',
  recentsList: 'recents:list',
  recentsAdd: 'recents:add',
  sessionsList: 'sessions:list',
  externalOpen: 'external:open',
  ptySpawn: 'pty:spawn',
  ptyWrite: 'pty:write',
  ptyResize: 'pty:resize',
  ptyKill: 'pty:kill',
  // KAN-100 シェルの前景処理を確認する。状態不明を待機中と誤認すると作業が失われる。
  ptyBusy: 'pty:busy',
  ptyData: 'pty:data', // メインからレンダラーへ通知
  ptyExit: 'pty:exit', // メインからレンダラーへ通知
  // ファイル操作
  fsRename: 'fs:rename',
  fsMkdir: 'fs:mkdir',
  fsNewFile: 'fs:newFile',
  fsCopy: 'fs:copy', // 重複名を解消した移動先パスを返す。
  fsMove: 'fs:move', // 最終的な保存先を返す。
  fsDelete: 'fs:delete', // 一時削除の記録を返す。
  fsRestore: 'fs:restore', // 一時削除の記録から復元する。
  trashWarn: 'trash:warn', // 起動時または終了時にごみ箱へ移せなかったことを通知する。
  fsExists: 'fs:exists',
  openPath: 'shell:openPath',
  revealPath: 'shell:reveal',
  showProperties: 'shell:properties', // #17 Windows 標準のプロパティ画面
  recentsRemove: 'recents:remove',
  ideOpen: 'ide:open',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  menuCommand: 'menu:command', // ファイル・設定メニューの操作を通知する。
  cliReady: 'cli:ready',
  // KAN-55 最近のセッションの起動は、外部の引数が届く一般コマンドから分離する。
  menuSession: 'menu:session', // 最近開いた項目の選択を通知する。
  // 読み取り専用のビューアーと差分
  fsRead: 'fs:read',
  gitStatus: 'git:status',
  gitDiff: 'git:diff',
  // 検索は結果を順次配信し、走査中も中止できるようにする。
  searchStart: 'search:start',
  searchCancel: 'search:cancel',
  searchHits: 'search:hits', // 検索結果をまとめて通知する。
  searchDone: 'search:done', // 検索完了の通知
  // スペース、タブグループ、分割配置をまとめて保存し、失われたタブへの参照を除く。
  workspaceGet: 'workspace:get',
  workspaceSet: 'workspace:set',
  // KAN-39 メインからレンダラーへ要求して応答を受け取る制御チャネル。
  controlRequest: 'control:request', // メインからレンダラーへ通知
  controlReply: 'control:reply',
  // KAN-41 利用者に起動を確認するための独立したチャネル。
  spawnConfirm: 'spawn:confirm', // メインからレンダラーへ通知
  spawnConfirmAnswer: 'spawn:confirm-answer',
  // KAN-73 フックで報告された Claude の状態。端末終了も反映して古い状態を残さない。
  claudeState: 'claude:state', // メインからレンダラーへ通知
  claudeSession: 'claude:session',
  // KAN-79 通知のクリック時はウィンドウの復帰をメイン側に依頼する。
  notifyFocusWindow: 'notify:focus-window',
  // KAN-78 入力待ちの有無だけを受け、OS ごとの通知表示に反映する。
  setAttention: 'app:attention',
  // KAN-89 2つのパスのボリュームが同じかを読み取り専用で照合する。
  sameVolume: 'path:sameVolume',
  // #8 ファイルのコピー・切り取り・貼り付けを他のアプリと共有する。
  clipboardWriteFiles: 'clipboard:writeFiles',
  clipboardReadFiles: 'clipboard:readFiles',
  // #12 ナビゲーションの PC・ネットワーク・Linux。
  navDrives: 'nav:drives',
  navDistros: 'nav:distros',
  navShares: 'nav:shares',
  navSubdirs: 'nav:subdirs',
  navChanged: 'nav:changed',
} as const

// レンダラーからメインへ呼び出す API 定義
export interface Api {
  fsList(path: string): Promise<ListResult>
  fsHome(): Promise<string>
  fsPlaces(): Promise<Record<string, string>>
  fsIcons(items: ShellIconRequest[]): Promise<(string | null)[]>
  fsCloudStatus(path: string): Promise<CloudFolderStatus | null>
  /** #12 取得できないときは null。呼び出し側は直前の一覧を残す。 */
  navDrives(): Promise<DriveInfo[] | null>
  navDistros(): Promise<string[] | null>
  navShares(server: string): Promise<NavFolder[]>
  navSubdirs(path: string): Promise<NavFolder[]>
  onNavChanged(cb: () => void): () => void
  showMenu(): void
  recentsList(): Promise<RecentFolder[]>
  recentsAdd(path: string): Promise<void>
  sessionsList(path: string): Promise<ClaudeSession[]>
  externalOpen(path: string): Promise<void>
  // sessionId は新しい会話の指定、resumeId は既存の会話の再開。併用不可。
  ptySpawn(opts: {
    path: string; resumeId?: string; shell?: boolean; sessionId?: string
    /** KAN-41 エージェントから起動した記録を再起動後も残し、再帰起動を防ぐ。 */
    agentSpawned?: boolean
    /** #13 Claude の代わりに Codex を起動する。 */
    codex?: boolean
    /** #14 Claude の代わりに Antigravity CLI（agy）を起動する。 */
    antigravity?: boolean
  }): Promise<string> // 端末 ID を返す。
  ptyWrite(ptyId: string, data: string): void
  ptyResize(ptyId: string, cols: number, rows: number): void
  ptyKill(ptyId: string): void
  /** KAN-100 指定シェルが前景処理を実行中かを返す。未回答は不明として扱う。 */
  ptyBusy(ptyIds: readonly string[]): Promise<Record<string, boolean>>
  onPtyData(cb: (ptyId: string, data: string) => void): () => void // 購読解除関数を返す。
  onPtyExit(cb: (ptyId: string, code: number) => void): () => void
  // 変更操作は事前判定を受け、確認後の再試行では入力語を渡す。
  fsRename(from: string, to: string, confirm?: string): Promise<OpResult<void>>
  fsMkdir(path: string, confirm?: string): Promise<OpResult<string>> // 重複名解消後の新規フォルダーのパス
  fsNewFile(path: string, confirm?: string): Promise<OpResult<string>> // 重複名解消後の新規ファイルのパス
  fsCopy(src: string, destDir: string, confirm?: string): Promise<OpResult<string>> // 確定したパス
  fsMove(src: string, destDir: string, confirm?: string): Promise<OpResult<string>> // 確定したパス
  fsDelete(
    paths: string[],
    opts?: { permanent?: boolean; confirm?: string },
  ): Promise<OpResult<TrashRecord[]>>
  // 復元も指定パスへの移動を伴うため他の変更操作と同じ判定を通す。
  fsRestore(records: TrashRecord[], confirm?: string): Promise<OpResult<void>>
  // 一時保管した項目をごみ箱に移せなかった場合に通知する。
  onTrashWarn(cb: (warn: TrashWarn) => void): () => void
  fsExists(path: string): Promise<boolean>
  openPath(path: string): Promise<void>
  revealPath(path: string): Promise<void>
  /** #17 複数指定はまとめた1つの画面。開けなければ false。 */
  showProperties(paths: string[]): Promise<boolean>
  recentsRemove(path: string): Promise<void>
  ideOpen(path: string): Promise<void>
  settingsGet(): Promise<Settings>
  settingsSet(patch: Partial<Settings>): Promise<Settings> // 統合した設定を返す。
  clipboardReadText(): string // プリロードで直接クリップボードを同期参照する。
  // KAN-60 画像の有無だけを調べ、画素は渡さない。
  clipboardHasImage(): boolean
  // KAN-62 貼り付け先を判断するため同期的に確認する。
  clipboardWriteText(text: string): void
  // KAN-62 エクスプローラーのファイルコピーを上書きしないよう同期確認する。
  clipboardHasFileDrop(): boolean
  // 外部起動時は arg にパスが入る。メニューのクリックでは未指定。
  onMenuCommand(cb: (cmd: string, arg?: string) => void): () => void
  cliReady(): void
  // KAN-55 通常のメニューコマンド。セッション起動は専用チャネルを使う。
  onMenuSession(cb: (path: string, resumeId?: string) => void): () => void
  // ビューアーと差分は読み取り専用。バイナリや Git 未導入なども型で区別する。
  fsRead(path: string): Promise<ReadResult>
  gitStatus(dir: string): Promise<GitStatusResult> // リポジトリ内の任意のディレクトリ
  gitDiff(path: string): Promise<ReadResult> // 単一ファイルの統一差分をテキストで返す。
  // 検索は読み取り専用。同じウィンドウの前の検索を中止する。
  searchStart(q: SearchQuery): Promise<string> // 検索 ID を返す。
  searchCancel(searchId: string): void
  onSearchHits(cb: (searchId: string, hits: SearchHit[]) => void): () => void
  onSearchDone(cb: (searchId: string, done: SearchDone) => void): () => void
  // 初回起動時も有効な空のワークスペースを返す。
  workspaceGet(): Promise<Workspace>
  workspaceSet(w: Workspace): Promise<void>
  // KAN-39 メインが要求しレンダラーが答える制御チャネル。
  onControlRequest(cb: (req: ControlRequest) => void): () => void
  /** 要求 ID ごとに一度だけ返信する。重複や期限切れの応答はメイン側で無視する。 */
  controlReply(reply: ControlReply): void
  // KAN-41 エージェントの起動確認
  /** 指定パスでの Claude Code 起動を利用者に確認する。 */
  onSpawnConfirm(cb: (req: SpawnConfirmRequest) => void): () => void
  /** 回答を一方向に送る。無応答のまま期限切れになるのを避ける。 */
  spawnConfirmAnswer(token: string, allow: boolean): void
  // KAN-73 セッション状態
  /** Claude Code のフックと、Antigravity のログが報告した状態を受け取る。 */
  onClaudeState(cb: (ptyId: string, state: AgentState) => void): () => void
  onClaudeSession(cb: (ptyId: string, sessionId: string) => void): () => void
  // KAN-79 デスクトップ通知のクリック
  /** ウィンドウの復帰を依頼する。返信を待つ必要はない。 */
  notifyFocusWindow(): void
  // KAN-78 タスクバーとデスクトップの未読表示
  /** 集約した真偽値だけを一方向に送る。 */
  setAttention(needsAttention: boolean): void
  // KAN-89 OS 共通のボリューム判定
  /** Ctrl なしのドロップは同一ボリュームなら移動、異なる場合や判定不能時はコピー。 */
  sameVolume(a: string, b: string): Promise<boolean>
  // #8 成功すれば true。Windows 以外と失敗時は false。空の一覧はクリップボードを空にする。
  clipboardWriteFiles(paths: string[], cut: boolean): Promise<boolean>
  // #8 Windows 以外と失敗時は null。ファイルがなければ空の一覧。
  clipboardReadFiles(): Promise<FileClip | null>
}
