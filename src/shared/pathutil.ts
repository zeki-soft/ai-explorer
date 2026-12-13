// KAN-89 メインとレンダラー共用のパス処理。レンダラーで node:path を使えないため POSIX 処理も実装する。win 接頭辞は互換性のため残す。

/** Windows だけが逆斜線も区切りとする。process がなければブラウザー情報から判定する。 */
function detectWindows(): boolean {
  if (typeof process !== 'undefined' && typeof process.platform === 'string') {
    return process.platform === 'win32'
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  return !/Macintosh|Mac OS X|Linux|X11|CrOS/i.test(ua)
}

export const isWindows: boolean = detectWindows()

/** Windows のドライブ名または UNC のサーバーと共有名を比較キーにする。POSIX は volume.ts で判定する。 */
export function driveKey(p: string): string {
  const s = p.replace(/^\\\\\?\\/, '') // 長いパスの接頭辞を除く。
  const unc = /^\\\\([^\\]+)\\([^\\]+)/.exec(s)
  if (unc) return `\\\\${unc[1]}\\${unc[2]}`.toLowerCase()
  return s.slice(0, 2).toLowerCase()
}

/** Windows ではディスクにアクセスせず文字列だけで比較する。 */
export function sameDrive(a: string, b: string): boolean {
  return driveKey(a) === driveKey(b)
}

// 連続する区切りやルートも node:path の POSIX 実装と同じ扱いにする。
function posixBasename(p: string): string {
  let end = p.length
  while (end > 0 && p.charCodeAt(end - 1) === 47) end-- // 末尾の区切りを除く。
  return p.slice(p.lastIndexOf('/', end - 1) + 1, end)
}

function posixDirname(p: string): string {
  let end = p.length
  while (end > 1 && p.charCodeAt(end - 1) === 47) end-- // 末尾の区切りを除く。
  const i = p.lastIndexOf('/', end - 1)
  if (i < 0) return '.'
  if (i === 0) return '/'
  if (i === 1 && p.charCodeAt(0) === 47) return '//' // POSIX の先頭の二重スラッシュを保持する。
  return p.slice(0, i)
}

export function winBasename(p: string): string {
  if (!isWindows) return posixBasename(p)
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] ?? p
}

export function winDirname(p: string): string {
  if (!isWindows) return posixDirname(p)
  const trimmed = p.replace(/[\\/]+$/, '')
  const i = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  return i <= 0 ? trimmed : trimmed.slice(0, i)
}

/** パンくずの表示名と移動先を生成する。POSIX のルート、UNC の先頭、ドライブ直下の区切りを落とすと相対パスになる。 */
export function crumbs(cwd: string): { label: string; path: string }[] {
  const sep = cwd.includes('\\') ? '\\' : '/'
  const parts = cwd.split(/[\\/]/).filter(Boolean)
  const lead = /^[\\/]{2}/.test(cwd) ? sep + sep : /^[\\/]/.test(cwd) ? sep : ''
  const out = lead === '/' ? [{ label: '/', path: '/' }] : []
  parts.forEach((seg, i) => {
    const path = lead + parts.slice(0, i + 1).join(sep)
    out.push({ label: seg + sep, path: /^[A-Za-z]:$/.test(seg) ? path + sep : path })
  })
  return out
}

function splitExt(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}

export function uniqueName(existing: string[], name: string): string {
  const set = new Set(existing)
  if (!set.has(name)) return name
  const [base, ext] = splitExt(name)
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})${ext}`
    if (!set.has(candidate)) return candidate
  }
}
