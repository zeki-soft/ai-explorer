import { app, BrowserWindow, nativeTheme } from 'electron'
import { join } from 'path'
import { existsSync, writeFileSync } from 'node:fs'
import { registerFsHandlers } from './fs.handlers'
import { registerFileClipHandlers } from './fileclip.handlers'
import { registerRecentsHandlers } from './recents.handlers'
import { registerSessionsHandlers } from './sessions.handlers'
import { registerExternalHandlers } from './external.handlers'
import { registerPtyHandlers } from './pty.handlers'
import { registerFsMutateHandlers } from './fsmutate.handlers'
import { registerTrashHandlers } from './trash.handlers'
import { registerOpenHandlers } from './open.handlers'
import { registerSettingsHandlers } from './settings.handlers'
import { registerIdeHandlers } from './ide.handlers'
import { registerFileReadHandlers } from './fileread.handlers'
import { registerGitHandlers } from './git.handlers'
import { buildMenu, buildMenuThrottled } from './menu'
import { initUpdater } from './updater'
import { registerSearchHandlers } from './search.handlers'
import { registerWorkspaceHandlers } from './workspace.handlers'
import { getWorkspace } from './workspace'
import { appDetails, createTaskUpdater, type LaunchTarget } from './jumplist'
import { registerControlHandlers } from './control.handlers'
import { registerSpawnConfirmHandlers } from './spawnconfirm.handlers'
import { registerNotifyHandlers } from './notify.handlers'
import { registerBadgeHandlers } from './badge.handlers'
import { startMcpServer, stopMcpServer, answerSpawnConfirm } from './mcp'
import { setMcpInjection, stripInheritedAppSecrets } from './pty'
import { hookSettings } from './claudestate'
import { getSettings } from './settings'
import { flushAll, sweep, takePendingTrashWarn } from './trash'
import { parseCliArgs, resolveCliIntent, type CliIntent, type CliTarget } from './cli'
import { CH } from '../shared/ipc'

// KAN-67 外部端末などからも機密情報が継承されないよう、起動時に環境変数を整理する。
stripInheritedAppSecrets()

// 製品名変更前の設定とワークスペースを引き継ぐ。明示されたプロファイルは優先する。
const appData = app.getPath('appData')
const oldProfile = join(appData, 'Claude Explorer')
const defaultProfile = join(appData, 'AI Explorer')
if (!app.commandLine.hasSwitch('user-data-dir') && app.getPath('userData') === defaultProfile
  && !existsSync(defaultProfile) && existsSync(oldProfile)) {
  app.setPath('userData', oldProfile)
}

// KAN-79 Windows の通知をスタートメニューのショートカットに関連付ける。
const APP_ID = 'com.danma.claude-explorer'
app.setAppUserModelId(APP_ID)

let mainWindow: BrowserWindow | null = null
let flushed = false
let stopSearch: () => void = () => {}
// KAN-32 起動時のごみ箱整理はウィンドウ作成前なので、警告を読み込み完了まで保持する。
let windowReady = false

function sendPendingTrashWarn(): void {
  if (!windowReady) return
  const warn = takePendingTrashWarn()
  if (warn) mainWindow?.webContents.send(CH.trashWarn, warn)
}

// コマンドラインやエクスプローラーから受け取った操作を保留する。
let pendingCli: CliTarget | null = null

// 起動引数はレンダラーの購読とワークスペースの復元が完了するまで送らない。
let cliReady = false

// 購読とパス解決の両方が完了した時点で一度だけ送る。
function sendPendingCli(): void {
  if (!mainWindow || !cliReady || !pendingCli) return
  const arg = pendingCli.cmd === 'switch-workspace' ? pendingCli.id : pendingCli.path
  mainWindow.webContents.send(CH.menuCommand, pendingCli.cmd, arg)
  pendingCli = null
}

/** KAN-65 起動引数をウィンドウへ転送する。パスの解決は非同期。 */
let cliChain: Promise<unknown> = Promise.resolve()
function handleCli(intent: CliIntent | null): void {
  cliChain = cliChain
    .then(async () => {
      const target = await resolveCliIntent(intent)
      if (!target) return
      pendingCli = target
      sendPendingCli()
    })
    .catch((err) => console.error('cli: failed to resolve', err))
}

/** KAN-40 MCP サーバーを起動し、接続設定を PtyManager に渡す。 */
async function applyAgentControl(): Promise<void> {
  if (!getSettings().agentControl) {
    stopMcpServer()
    setMcpInjection(null)
    return
  }
  try {
    const { port, token } = await startMcpServer()
    const configPath = join(app.getPath('userData'), 'mcp-agent-control.json')
    writeFileSync(
      configPath,
      JSON.stringify({
        mcpServers: {
          explorer: {
            type: 'http',
            url: `http://127.0.0.1:${port}/mcp`,
            headers: { Authorization: 'Bearer ${CLAUDE_EXPLORER_MCP_TOKEN}' },
          },
        },
      }),
    )
    // KAN-73 セッション状態のフック設定も MCP 設定と同じ場所に書き出す。
    const settingsPath = join(app.getPath('userData'), 'claude-hooks.json')
    writeFileSync(settingsPath, JSON.stringify(hookSettings(port)))
    setMcpInjection({ configPath, token, settingsPath })
  } catch (err) {
    console.error('agent control disabled:', err)
  }
}

const iconPath = app.isPackaged
  ? join(process.resourcesPath, 'icon.png')
  : join(__dirname, '../../img/icon.png')

// #22 タスクバーの名前とアイコン、右クリックメニューの起動先。
const launchTarget: LaunchTarget = {
  execPath: process.execPath,
  appRoot: app.isPackaged ? null : join(__dirname, '../..'),
  iconPath: app.isPackaged
    ? join(process.resourcesPath, 'icon.ico')
    : join(__dirname, '../../img/icon.ico'),
}
// プロファイル指定の起動（テストハーネスなど）は、一時的なワークスペースを一覧に残さない。
const updateTasks = app.commandLine.hasSwitch('user-data-dir')
  ? () => {}
  : createTaskUpdater(launchTarget, (tasks) => app.setUserTasks(tasks))

// 二重起動時は既存インスタンスへ起動引数を転送する。
if (!app.requestSingleInstanceLock({ argv: process.argv, cwd: process.cwd() })) app.exit(0)
const initialCli = parseCliArgs(process.argv, process.cwd())

app.on('second-instance', (_e, _argv, workingDirectory, data) => {
  // 別プロセスから届いた JSON は起動引数と同様に形式を検証する。
  const d = (data ?? {}) as { argv?: unknown; cwd?: unknown }
  const argv = Array.isArray(d.argv) ? d.argv.filter((a): a is string => typeof a === 'string') : []
  const cwd = typeof d.cwd === 'string' ? d.cwd : workingDirectory
  // ネットワークパスの解決を待たずにウィンドウを復元する。
  handleCli(parseCliArgs(argv, cwd))
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

function captionColors() {
  return { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#ffffff' : '#1a1a1a' }
}

function createWindow(): void {
  cliReady = false
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
    ...(process.platform === 'win32' && {
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...captionColors(), height: 40 },
      autoHideMenuBar: true,
    }),
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // プリロードからメイン経由で node-pty を利用する。
    },
  })

  if (process.platform === 'win32') {
    // タスクバーのボタンが現れる前に設定する。
    mainWindow.setAppDetails(appDetails(APP_ID, launchTarget))
    const updateCaption = () => mainWindow?.setTitleBarOverlay(captionColors())
    nativeTheme.on('updated', updateCaption)
    mainWindow.once('closed', () => nativeTheme.off('updated', updateCaption))
    // #12 USB などの抜き差し (WM_DEVICECHANGE) は短時間に続けて届くため、まとめて知らせる。
    let timer: ReturnType<typeof setTimeout> | undefined
    mainWindow.hookWindowMessage(0x0219, () => {
      clearTimeout(timer)
      timer = setTimeout(() => mainWindow?.webContents.send(CH.navChanged), 1000)
    })
  }
  mainWindow.on('ready-to-show', () => mainWindow?.show())
  // 終了時の書き出し中に破棄済みウィンドウを参照しないよう解除する。
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) cliReady = false
  })
  // KAN-78 Windows のタスクバーの点滅はフォーカス復帰時に明示的に止める。
  mainWindow.on('focus', () => { if (process.platform === 'win32') mainWindow?.flashFrame(false) })
  // 終了処理中の再起動で破棄済みウィンドウを操作しない。終了待ち自体は残る。
  mainWindow.webContents.once('did-finish-load', () => {
    windowReady = true
    sendPendingTrashWarn()
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  // 今回の取り消し対象と混ざらないよう、前回終了時に残った一時削除項目を先にごみ箱へ送る。
  void sweep().then(sendPendingTrashWarn)
  registerFsHandlers()
  registerFileClipHandlers()
  registerRecentsHandlers()
  registerSessionsHandlers()
  registerExternalHandlers()
  registerPtyHandlers(() => mainWindow)
  registerFsMutateHandlers()
  registerTrashHandlers()
  registerOpenHandlers()
  // KAN-42 設定変更の完了前にサーバーの停止または起動を待つ。
  registerSettingsHandlers(applyAgentControl)
  registerIdeHandlers()
  registerFileReadHandlers()
  // KAN-30 Git の状態と差分を取得するハンドラーを登録する。
  registerGitHandlers()
  stopSearch = registerSearchHandlers(() => mainWindow)
  registerWorkspaceHandlers({
    initialSpaceId: initialCli?.cmd === 'workspace' ? initialCli.id : undefined,
    onSaved: (w) => updateTasks(w.spaces),
    onRestored: (sender) => {
      if (sender !== mainWindow?.webContents) return
      cliReady = true
      sendPendingCli()
    },
  })
  updateTasks(getWorkspace().spaces)
  registerControlHandlers(() => mainWindow)
  // KAN-41 エージェントからの起動要求は専用チャネルで利用者に確認する。
  registerSpawnConfirmHandlers(() => mainWindow, answerSpawnConfirm)
  // KAN-79 通知のクリック時にウィンドウへフォーカスを戻す。
  registerNotifyHandlers(() => mainWindow)
  // KAN-78 レンダラーで集約された入力待ちの有無を OS に反映する。
  registerBadgeHandlers(() => mainWindow)
  // KAN-55 最近開いたフォルダーのセッションを非同期で列挙する。
  void buildMenu()
  // フォーカス復帰時に更新する。頻繁な切り替えはまとめる。
  app.on('browser-window-focus', () => buildMenuThrottled())
  // KAN-65 到達不能なパスで起動が遅れないよう、解決を待たない。
  if (initialCli?.cmd !== 'workspace') handleCli(initialCli)
  await applyAgentControl()
  createWindow()
  initUpdater()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// 終了前に一時削除中の項目をごみ箱へ移す。
app.on('will-quit', (e) => {
  stopSearch() // 検索元のウィンドウが閉じたら ripgrep も終了する。
  stopMcpServer() // ループバックサーバーも同様に終了する。
                  // will-quit は2回発火するため、早期終了の判定より前に処理する。
  if (flushed) return
  e.preventDefault()
  flushed = true
  flushAll().finally(() => app.quit())
})
