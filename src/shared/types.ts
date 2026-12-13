import type { ColumnWidths } from './columns'

export interface DirEntry {
  name: string
  path: string // 絶対パス
  isDirectory: boolean
  modifiedMs?: number
  size?: number
  hidden: boolean // ドットファイルまたは既知の Windows 管理用項目
  isSymlink: boolean // ジャンクション、シンボリックリンク、再解析ポイント
}

export interface RecentFolder {
  path: string // 絶対パス
  name: string // 末尾の名前
  lastOpened: number // エポックからのミリ秒
}

export interface ClaudeSession {
  id: string // 拡張子を除いた JSONL ファイル名に対応するセッション UUID
  folderPath: string // セッションの作業フォルダーの絶対パス
  title: string // 最初の入力の先頭80文字。なければ「無題」。
  updated: number // 最新行の時刻をミリ秒で表す。なければファイルの更新日時。
}

export type TabView = 'files' | 'terminal' | 'viewer'
export type TerminalKind = 'claude' | 'codex' | 'antigravity' | 'shell'

export interface TrashRecord {
  original: string // 削除元の絶対パス
  staged: string // 同じドライブ上の一時保管先の絶対パス
  name: string // 表示用の名前
}

/** ごみ箱に移せなかった項目はディスクに残して再試行する。複数ボリュームにまたがる場合は volume が null。 */
/** #8 エクスプローラーなど他のアプリと共有するファイルのクリップボード。 */
export interface FileClip {
  paths: string[]
  cut: boolean
}

export interface TrashWarn {
  count: number
  volume: string | null
}

export type FileMode = 'explorer' | 'developer'

export interface Settings {
  ideCommand: string // フォルダーを引数に起動するコマンド。例は code。
  mode: FileMode // 既定の explorer は危険な操作を制限し、developer は制限を緩める。
  /** KAN-47 起点タブのグループに新しいタブも加える。既定は有効。 */
  groupWithSource: boolean
  /** KAN-42 エージェント制御の有効設定。無効化時は MCP サーバーを停止し、新しいセッションに接続設定を渡さない。 */
  agentControl: boolean
  /** KAN-64 エージェントが確認なしで開ける同時セッション数。超過時は利用者に確認する。 */
  agentFreeSessions: number
  /** KAN-83 スペース切り替え4操作の上書き設定。重複した割り当ては認めない。 */
  spaceKeybinds?: {
    switchUnpinned?: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }
    switchPinned?: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }
    cycleNext?: { mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }; key: string }
    cyclePrev?: { mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }; key: string }
  }
  /** KAN-77 入力待ちになったときに短い合成音を鳴らす。既定は無効。 */
  notifySound: boolean
  /** KAN-79 同じ状態変化でデスクトップ通知を表示する。既定は無効。 */
  notifyDesktop: boolean
  /** KAN-80 入力待ちになったタブへの自動切り替え。既定は無効。 */
  autoSwitchOnInput: boolean
  /** #9 利用者が調整したファイル一覧の列幅。未調整の間はキー自体を省略する。 */
  columnWidths?: ColumnWidths
  /** KAN-79 初回案内に未回答の間はキー自体を省略する。 */
  notifSetupSeen?: true
}

/** 確認不要枠として選べる値を限定する。 */
export const AGENT_FREE_SESSION_CHOICES = [0, 4, 8, 16] as const

/** KAN-64 既存の動作を保つ既定値。 */
export const DEFAULT_AGENT_FREE_SESSIONS = 8

/** 変更操作の結果。例外では失われる拒否理由や確認要求を判別可能な型で渡す。 */
export type OpResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'DENIED'; reason: string }
  | { ok: false; code: 'NEEDS_CONFIRM'; reason: string; typed: boolean }
  | { ok: false; code: 'ERROR'; reason: string }

/** フォルダーを読めない場合も例外の代わりに理由を返す。 */
export type ListResult = { ok: true; entries: DirEntry[] } | { ok: false; reason: string }

/** 閲覧用ファイルまたは差分の本文。バイナリやサイズ超過はエラーと区別する。 */
export type ReadResult =
  | { ok: true; content: string; truncated: boolean; lines: number }
  | { ok: false; reason: string; kind: 'binary' | 'toolarge' | 'error' }

export interface GitFileStatus {
  path: string // 絶対パス
  status: 'modified' | 'added' | 'deleted' | 'untracked' | 'renamed'
}

/** 作業ツリーの状態。リポジトリ外や Git 未導入は通常の空状態として扱う。 */
export type GitStatusResult =
  | { ok: true; repoRoot: string; files: GitFileStatus[] }
  | { ok: false; reason: string; kind: 'notrepo' | 'nogit' | 'error' }

export type PtyStatus = 'running' | 'waiting' | 'stopped'

/**
 * #15 エージェントのタブの状態。
 * ready は起動してまだ何も報告がない状態、idle は待機を報告したか完了から時間がたった状態。
 * failed はターンの中断か失敗。
 * exited と crashed はプロセスの正常終了と異常終了。
 */
export type AgentState =
  | 'ready' | 'working' | 'awaiting-input' | 'done' | 'idle'
  | 'failed' | 'exited' | 'crashed'

// 検索

/** 一致した1件。名前検索では行、列、プレビューを省く。 */
export interface SearchHit {
  path: string // 絶対パス
  name: string // 表示用の名前
  isDirectory: boolean
  line?: number // 1始まりの行番号
  column?: number // ripgrep が返す行内のバイト位置。1始まり。
  preview?: string // 余白を除き長さを制限した一致行
}

export interface SearchQuery {
  root: string // 検索の起点
  query: string
  content: boolean // false は名前検索、true は内容検索。
  regex: boolean // false は文字列をそのまま検索する。
  caseSensitive: boolean // false は大文字小文字を区別しない。
  /** 開発者モードでは除外対象も検索する。通常は ripgrep の既定の除外規則を使う。 */
  includeIgnored: boolean
}

/** 検索終了の理由。中止はエラーとして表示しない。 */
// スペース、タブグループ、分割表示

/** タブグループはディスク上のフォルダーとは独立した分類。 */
export interface TabGroup {
  id: string
  name: string
  color: string // GROUP_COLORS の配色から選ぶ。
  collapsed: boolean
}

/** KAN-56 分割表示の1ペイン。自身のタブ列と選択状態を持つ。 */
export interface GridCell {
  /** ペイン内の表示順。空になったらセル自体を統合する。 */
  tabIds: string[]
  /** そのペインで表示する所属タブの ID。フォーカスは別途導出する。 */
  activeTabId: string
  col: number // 0始まり
  row: number
  colSpan: number
  rowSpan: number
}

export interface GridLayout {
  cols: number
  rows: number
  /** 2セル未満は未分割として null に統一する。 */
  cells: GridCell[]
}

/** 最上位の切り替え単位。layout が null なら単一ペイン。 */
export interface Space {
  id: string
  name: string
  /** KAN-56 所属タブの順序。分割を解除してもこの順で表示する。 */
  tabIds: string[]
  // KAN-45 スペースから外れたタブは配置からも除く。
  layout: GridLayout | null
  /** 境界調整で決まる行・列ごとの比率。区画数が変わったときは再利用しない。 */
  colFractions?: number[]
  rowFractions?: number[]
  /** 最後にフォーカスされた所属タブの ID。 */
  activeTabId?: string
  /** KAN-57 固定中はスペースを削除できない。中のタブ操作は制限しない。 */
  pinned?: boolean
  /** KAN-84 テーマ別のスペース色。未指定時は背景を変更しない。 */
  color?: SpaceColor
}

/** KAN-84 既定色とカスタム色を共通の描画処理に渡す。 */
export type SpaceColor = string | { light: string; dark: string }

/** 再起動用のタブ情報。端末 ID は保存せず、会話 ID を使って再開する。 */
export interface PersistedTab {
  id: string
  view: TabView
  cwd: string
  title: string
  renamed?: boolean
  groupId?: string
  /** KAN-53 未固定はキーを省略する。固定とグループ所属は両立しない。 */
  pinned?: boolean
  terminalKind?: TerminalKind
  resumeSessionId?: string
  filePath?: string
  viewerMode?: 'file' | 'diff'
  /** KAN-41 起動元の記録。再起動でエージェントに再帰起動の権限を与えない。 */
  agentSpawned?: true
}

export interface Workspace {
  version: 1
  spaces: Space[]
  groups: TabGroup[]
  tabs: PersistedTab[]
  activeSpaceId: string
}

export type SearchDone =
  | { ok: true; count: number; truncated: boolean }
  | { ok: false; reason: string; kind: 'cancelled' | 'norg' | 'badpattern' | 'error' }

// KAN-39 制御チャネル

/** listTabs で公開するタブ情報。端末の状態はまだ不明な場合もある。 */
export interface ControlTab {
  id: string
  ptyId?: string
  view: TabView
  cwd: string
  title: string
  terminalKind?: TerminalKind
  status?: PtyStatus
  /** KAN-64 利用者が直接開いたタブとエージェントが起動したタブを区別する。 */
  agentSpawned?: true
}

/** 許可された4操作。誤操作を防ぐため対象を明示する。 */
export type ControlOp =
  | { op: 'listTabs'; args?: undefined }
  | { op: 'closeTab'; args: { tabId: string } }
  | { op: 'openViewerTab'; args: { filePath: string; mode?: 'file' | 'diff' } }
  | { op: 'openClaudeSession'; args: { cwd: string; resumeId?: string } }

/** 応答を照合する要求 ID と実行期限を操作に付ける。 */
export type ControlRequest = ControlOp & { id: string; deadline: number }

/** KAN-40 4操作共通の戻り値。必要に応じて操作別の型に分ける。 */
export type ControlResult = ControlTab[] | null

/** 要求 ID ごとに応答は1回だけ。 */
export type ControlReply =
  | { id: string; ok: true; result: ControlResult }
  | { id: string; ok: false; error: string }

// KAN-41 エージェントの起動確認

/** 指定パスでの起動を利用者に尋ねる。期限を過ぎた確認は表示し続けない。 */
export interface SpawnConfirmRequest {
  token: string
  path: string
  expiresAt: number
}

// #12 ナビゲーションに出すドライブとフォルダー。
export type DriveKind = 'fixed' | 'removable' | 'network' | 'cdrom'

export interface DriveInfo {
  root: string // 例: C:\
  label: string // ボリューム名。無ければ空。
  kind: DriveKind
  remote?: string // ネットワークドライブの接続先 (\\server\share)。
}

export interface NavFolder {
  name: string
  path: string
}
