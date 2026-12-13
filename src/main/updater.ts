import { app, dialog } from 'electron'
import { autoUpdater } from 'electron-updater'

// 配布版のみ起動時に GitHub Releases を確認し、ダウンロード後に通知する。
export function initUpdater(): void {
  if (!app.isPackaged) return

  // KAN-92 macOS 版は自動更新を無効にする。更新には署名と ZIP 配布が必要。
  if (process.platform === 'darwin') return

  autoUpdater.autoDownload = true

  // オフラインや取得制限では通知せず記録だけ残す。
  autoUpdater.on('error', (err) => console.error('[updater]', err.message))

  autoUpdater.on('update-downloaded', (info) => {
    const choice = dialog.showMessageBoxSync({
      type: 'info',
      title: 'アップデートの準備完了',
      message: `Claude Explorer ${info.version} をダウンロードしました。`,
      detail: '今すぐ再起動してアップデートを適用するか、次回終了時にインストールされます。',
      buttons: ['今すぐ再起動', '後で'],
      defaultId: 0,
      cancelId: 1,
    })
    if (choice === 0) autoUpdater.quitAndInstall()
    // 後回しにすると次回終了時にインストールされる。
  })

  autoUpdater.checkForUpdates().catch(() => {}) // エラーは記録済み。
}
