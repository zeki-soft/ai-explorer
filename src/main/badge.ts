import { app, nativeImage, type BrowserWindow, type NativeImage } from 'electron'

/** KAN-78 入力待ちの有無を OS ごとの通知に反映する。 */
export function applyAttention(win: BrowserWindow, needsAttention: boolean): void {
  if (win.isDestroyed()) return
  switch (process.platform) {
    case 'win32':
      win.setOverlayIcon(
        needsAttention ? badgeIcon() : null,
        needsAttention ? 'A Claude session needs your input' : '',
      )
      // 入力待ちだけを通知対象とし、通常の処理中は点滅させない。
      win.flashFrame(needsAttention)
      break
    case 'darwin':
      // macOS では Dock のバッジを使う。
      app.setBadgeCount(needsAttention ? 1 : 0)
      if (needsAttention) app.dock?.bounce('critical') // 既にフォーカスがあるときは何もせず -1 を返す。
      break
    default:
      // Linux のバッジは Unity 向け。GNOME では何も起きない。
      app.setBadgeCount(needsAttention ? 1 : 0)
  }
}

/** タスクバーに重ねる直径16ピクセルの丸印を生成して再利用する。 */
let cachedIcon: NativeImage | null = null

const SIZE = 16
const ACCENT_R = 0x00
const ACCENT_G = 0x67
const ACCENT_B = 0xc0

function badgeIcon(): NativeImage {
  if (cachedIcon) return cachedIcon
  const buf = Buffer.alloc(SIZE * SIZE * 4) // 初期値は完全に透明
  const c = (SIZE - 1) / 2 // 一辺16ピクセルの中心
  const r2 = c * c // 四辺に接する半径
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if ((x - c) ** 2 + (y - c) ** 2 > r2) continue // 円の外側は透明のまま
      const i = (y * SIZE + x) * 4
      // Windows の nativeImage が受け取るビットマップは BGRA 順。
      buf[i] = ACCENT_B; buf[i + 1] = ACCENT_G; buf[i + 2] = ACCENT_R; buf[i + 3] = 0xff
    }
  }
  cachedIcon = nativeImage.createFromBuffer(buf, { width: SIZE, height: SIZE })
  return cachedIcon
}
