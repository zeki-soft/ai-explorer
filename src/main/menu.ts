import { Menu, BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { CH } from '../shared/ipc'
import { listRecents } from './recents'
import { listSessions } from './sessions'
import type { ClaudeSession } from '../shared/types'

// レンダラーの状態が必要な操作はフォーカス中のウィンドウに送る。
function target(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
}

function send(cmd: string, path?: string) {
  target()?.webContents.send(CH.menuCommand, cmd, path)
}

/** 最近のセッションの起動はメニュー専用チャネルに限定する。外部の引数も届く menu:command 経由では起動させない。 */
function sendSession(path: string, resumeId?: string) {
  target()?.webContents.send(CH.menuSession, path, resumeId)
}

/** KAN-55 長いタイトルと同じ行に収めるため短い相対時刻を使う。 */
export function relTime(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000)
  if (s < 60) return 'たった今'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} 分前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 時間前`
  const d = Math.floor(h / 24)
  if (d === 1) return '昨日'
  if (d < 7) return `${d} 日前`
  return new Date(ms).toLocaleDateString()
}

/** Windows が & をアクセスキーとして解釈するため二重にする。 */
const amp = (s: string) => s.replace(/&/g, '&&')

const TITLE_MAX = 48
const ellipsize = (s: string, max = TITLE_MAX) =>
  s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`

/** 最近のフォルダーとその配下のセッション。 */
export interface FolderSessions {
  path: string
  sessions: ClaudeSession[]
}

/** メニュー操作を用途別に注入し、フォルダー操作から起動用チャネルを呼べないようにする。 */
export interface FileMenuActions {
  /** 起動引数からも届くナビゲーションとウィンドウ操作。 */
  command: (cmd: string, path?: string) => void
  /** Claude の起動はこのファイルからのみ送信する。 */
  session: (path: string, resumeId?: string) => void
}

/** データからファイルメニューを組み立てる。Windows ではサブメニューの親をクリックしても実行されないため、フォルダーを開く項目を子に置く。 */
export function fileSubmenu(
  folders: FolderSessions[],
  actions: FileMenuActions,
  now = Date.now(),
): MenuItemConstructorOptions[] {
  const recents: MenuItemConstructorOptions[] =
    folders.length === 0
      ? [{ label: '最近使ったフォルダーはありません', enabled: false }]
      : folders.map((f, i): MenuItemConstructorOptions => {
          const sessions: MenuItemConstructorOptions[] =
            f.sessions.length === 0
              ? [{ label: 'セッションはありません', enabled: false }]
              : f.sessions.map((s, j): MenuItemConstructorOptions => ({
                  id: `recent:${i}:session:${j}`,
                  label: amp(`${ellipsize(s.title)}   ${relTime(s.updated, now)}`),
                  click: () => actions.session(f.path, s.id),
                }))
          return {
            id: `recent:${i}`,
            label: amp(f.path),
            submenu: [
              { id: `recent:${i}:open`, label: 'フォルダーを開く', click: () => actions.command('open-path', f.path) },
              { id: `recent:${i}:new`, label: '+ 新しいセッション', click: () => actions.session(f.path) },
              { type: 'separator' },
              ...sessions,
            ],
          }
        })

  return [
    { id: 'file:new-tab', label: '新しいタブ', accelerator: 'CmdOrCtrl+T', click: () => actions.command('new-tab') },
    { id: 'file:close-tab', label: 'タブを閉じる', accelerator: 'CmdOrCtrl+W', click: () => actions.command('close-tab') },
    { type: 'separator' },
    { label: '最近使ったフォルダー', submenu: recents },
    { type: 'separator' },
    { role: 'quit', label: '終了' },
  ]
}

/**
 * #8 ウィンドウメニュー。Electron は role: 'close' に既定で CmdOrCtrl+W を割り当てるため、
 * そのままでは「タブを閉じる」と重なり、Ctrl+W でウィンドウごと閉じてアプリが終了する。
 * Windows と Linux では OS 標準の Alt+F4 を表示だけし、macOS では Cmd+Shift+W に移す。
 */
export function windowSubmenu(platform: NodeJS.Platform = process.platform): MenuItemConstructorOptions[] {
  const close: MenuItemConstructorOptions = platform === 'darwin'
    ? { role: 'close', label: '閉じる', accelerator: 'Cmd+Shift+W' }
    : { role: 'close', label: '閉じる', accelerator: 'Alt+F4', registerAccelerator: false }
  return [{ role: 'minimize', label: '最小化' }, { role: 'zoom', label: 'ズーム' }, close]
}

// 非同期の構築が前後しても新しいメニューを古い結果で上書きしない。
let generation = 0
let lastBuilt = 0

export async function buildMenu(): Promise<void> {
  const mine = ++generation
  // 表示件数はメニューだけで制限する。再開判定には全セッションが必要。
  const folders: FolderSessions[] = await Promise.all(
    listRecents().map(async (r) => ({ path: r.path, sessions: await listSessions(r.path, 20) })),
  )
  if (mine !== generation) return
  lastBuilt = Date.now()
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'ファイル',
      submenu: fileSubmenu(folders, { command: send, session: sendSession }),
    },
    {
      label: '編集',
      submenu: [
        { role: 'undo', label: '元に戻す' },
        { role: 'redo', label: 'やり直し' },
        { type: 'separator' },
        { role: 'cut', label: '切り取り' },
        { role: 'copy', label: 'コピー' },
        { role: 'paste', label: '貼り付け' },
        { role: 'selectAll', label: 'すべて選択' },
      ],
    },
    {
      label: '表示',
      submenu: [
        { role: 'reload', label: '再読み込み' },
        { role: 'forceReload', label: '強制再読み込み' },
        { role: 'toggleDevTools', label: '開発者ツールの切り替え' },
        { type: 'separator' },
        { role: 'resetZoom', label: '実際のサイズ' },
        { role: 'zoomIn', label: '拡大' },
        { role: 'zoomOut', label: '縮小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全画面表示の切り替え' },
      ],
    },
    {
      label: 'ウィンドウ',
      submenu: windowSubmenu(),
    },
    {
      label: '設定',
      submenu: [
        { label: '環境設定…', accelerator: 'CmdOrCtrl+,', click: () => send('open-settings') },
        { type: 'separator' },
        {
          label: '開発者モードの切り替え',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => send('toggle-mode'),
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

let pendingRebuild: ReturnType<typeof setTimeout> | null = null

/** フォーカス復帰時に再取得する。5秒以内の再要求も期間の最後にまとめて反映する。 */
export function buildMenuThrottled(): void {
  if (pendingRebuild) return
  const wait = 5000 - (Date.now() - lastBuilt)
  if (wait <= 0) { void buildMenu(); return }
  pendingRebuild = setTimeout(() => { pendingRebuild = null; void buildMenu() }, wait)
}
