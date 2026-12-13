/** KAN-59 ウィンドウ単位のショートカットで入力欄のキーを奪わないための共通判定。 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const tag = (target as HTMLElement | null)?.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA'
}

/** KAN-59 アドレス欄などアプリ自身の入力欄と端末を区別する。 */
export function isTextBox(target: EventTarget | null): boolean {
  return (target as HTMLElement | null)?.tagName === 'INPUT'
}

/** KAN-83 指定した修飾キーの組と完全一致するか調べる。 */
export interface Mods {
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  meta?: boolean
}

/** KAN-91 主修飾キーの OS 差をここで吸収する。 */
export function isMac(): boolean {
  // レンダラーでは process が使えない場合がある。pathutil.ts と判定を揃える。
  if (typeof process !== 'undefined' && typeof process.platform === 'string') {
    return process.platform === 'darwin'
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  return /Macintosh|Mac OS X/i.test(ua)
}

/** Windows と Linux は Ctrl、macOS は Cmd。 */
export function primaryMod(e: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return isMac() ? e.metaKey : e.ctrlKey
}

/** 主修飾キー以外も含めて完全一致を判定する。 */
export function primaryMods(extra?: Partial<Mods>): Mods {
  return isMac() ? { meta: true, ...extra } : { ctrl: true, ...extra }
}

/** KAN-95 メニューに表示する修飾キーを OS に合わせて整形する。 */
export function formatMods(mods: Mods): string {
  if (isMac()) {
    const parts: string[] = []
    if (mods.ctrl) parts.push('⌃')
    if (mods.alt) parts.push('⌥')
    if (mods.shift) parts.push('⇧')
    if (mods.meta) parts.push('⌘')
    return parts.join('+')
  }
  const parts: string[] = []
  if (mods.ctrl) parts.push('Ctrl')
  if (mods.shift) parts.push('Shift')
  if (mods.alt) parts.push('Alt')
  if (mods.meta) parts.push('Meta')
  return parts.join('+')
}

/** KAN-91 指定されていない修飾キーはすべて離れている必要がある。 */
export function modsMatch(e: KeyboardEvent, mods: Mods): boolean {
  return (
    e.ctrlKey === !!mods.ctrl &&
    e.shiftKey === !!mods.shift &&
    e.altKey === !!mods.alt &&
    e.metaKey === !!mods.meta
  )
}

/** KAN-83 設定同士にも同じ一致条件を使う。 */
function modsEqual(a: Mods, b: Mods): boolean {
  return !!a.ctrl === !!b.ctrl && !!a.shift === !!b.shift && !!a.alt === !!b.alt && !!a.meta === !!b.meta
}

/** KAN-83 順送りと逆送りには主キーと修飾キーの組を割り当てる。 */
export interface KeyBinding {
  mods: Mods
  key: string
}

/** KAN-83 カスタマイズ可能な4種類のスペース操作。 */
export interface SpaceKeybinds {
  switchUnpinned: Mods
  switchPinned: Mods
  cycleNext: KeyBinding
  cyclePrev: KeyBinding
}

/** KAN-83 既定の割り当て。macOS のシステム操作との衝突を避ける。
 *  #8 Ctrl+1〜9 と Ctrl+Tab はエクスプローラーと同じくタブの操作に使うため、スペースは Alt+1〜9 と Ctrl+PageUp / PageDown にする。 */
export const DEFAULT_SPACE_KEYBINDS: SpaceKeybinds = {
  switchUnpinned: { alt: true },
  switchPinned: primaryMods({ shift: true }),
  cycleNext: { mods: { ctrl: true }, key: 'PageDown' },
  cyclePrev: { mods: { ctrl: true }, key: 'PageUp' },
}

/** #8 以前の既定値。設定を保存すると既定値も書き込まれるため、これと同じ値は新しい既定値に読み替える。 */
const LEGACY_DEFAULTS = {
  switchUnpinned: primaryMods(),
  cycleNext: { mods: { ctrl: true }, key: 'Tab' } as KeyBinding,
  cyclePrev: { mods: { ctrl: true, shift: true }, key: 'Tab' } as KeyBinding,
}
const sameBinding = (a: KeyBinding, b: KeyBinding) => modsEqual(a.mods, b.mods) && a.key === b.key

export type SpaceAction = keyof SpaceKeybinds

/** 省略された設定を既定値で補う。 */
export function resolveSpaceKeybinds(stored?: Partial<SpaceKeybinds>): SpaceKeybinds {
  const unpinned = stored?.switchUnpinned
  const next = stored?.cycleNext
  const prev = stored?.cyclePrev
  return {
    switchUnpinned: unpinned && !modsEqual(unpinned, LEGACY_DEFAULTS.switchUnpinned)
      ? unpinned : DEFAULT_SPACE_KEYBINDS.switchUnpinned,
    switchPinned: stored?.switchPinned ?? DEFAULT_SPACE_KEYBINDS.switchPinned,
    cycleNext: next && !sameBinding(next, LEGACY_DEFAULTS.cycleNext) ? next : DEFAULT_SPACE_KEYBINDS.cycleNext,
    cyclePrev: prev && !sameBinding(prev, LEGACY_DEFAULTS.cyclePrev) ? prev : DEFAULT_SPACE_KEYBINDS.cyclePrev,
  }
}

/** #8 数字キーの割り当てがタブの切り替え（Ctrl+1〜9）と重なるか。重なる場合は警告して保存は許可する。 */
export function knownDigitShortcut(mods: Mods): string | null {
  return modsEqual(mods, primaryMods()) ? `1〜9番目のタブ (${formatMods(primaryMods())}+1..9)` : null
}

/** KAN-83 他のスペース操作と重複する割り当てを拒否する。 */
export function findSpaceBindingConflict(
  action: SpaceAction,
  candidate: Mods | KeyBinding,
  current: SpaceKeybinds,
): SpaceAction | null {
  const isKeyBinding = (v: Mods | KeyBinding): v is KeyBinding => 'key' in v
  const keyDomain = (v: Mods | KeyBinding): string | null => (isKeyBinding(v) ? v.key.toLowerCase() : null)
  const domainsCollide = (a: string | null, b: string | null): boolean => {
    if (a === null && b === null) return true
    if (a === null) return /^[1-9]$/.test(b!)
    if (b === null) return /^[1-9]$/.test(a)
    return a === b
  }
  const cMods = isKeyBinding(candidate) ? candidate.mods : candidate
  const cKey = keyDomain(candidate)
  for (const other of Object.keys(current) as SpaceAction[]) {
    if (other === action) continue
    const b = current[other]
    if (modsEqual(cMods, isKeyBinding(b) ? b.mods : b) && domainsCollide(cKey, keyDomain(b))) return other
  }
  return null
}

/** KAN-83 既存ショートカットとの競合は警告するが保存できる。 */
export function knownAppShortcut(binding: KeyBinding): string | null {
  const KNOWN: { mods: Mods; key: string; label: string }[] = [
    { mods: primaryMods(), key: 't', label: `新しいタブ (${formatMods(primaryMods())}+T)` },
    { mods: primaryMods(), key: 'w', label: `タブを閉じる (${formatMods(primaryMods())}+W)` },
    {
      mods: primaryMods({ shift: true }),
      key: 'g',
      label: `分割グリッドの選択 (${formatMods(primaryMods({ shift: true }))}+G)`,
    },
    {
      mods: primaryMods({ shift: true }),
      key: 'd',
      label: `開発者モードの切り替え (${formatMods(primaryMods({ shift: true }))}+D)`,
    },
    { mods: primaryMods(), key: 'f', label: `検索 (${formatMods(primaryMods())}+F)` },
    // #8 エクスプローラーと同じファイル一覧のキー。
    { mods: primaryMods(), key: 'e', label: `検索 (${formatMods(primaryMods())}+E)` },
    { mods: primaryMods(), key: 'l', label: `アドレス欄へ移動 (${formatMods(primaryMods())}+L)` },
    { mods: { alt: true }, key: 'd', label: `アドレス欄へ移動 (${formatMods({ alt: true })}+D)` },
    { mods: primaryMods(), key: 'd', label: `削除 (${formatMods(primaryMods())}+D)` },
    { mods: { alt: true }, key: 'enter', label: `プロパティ (${formatMods({ alt: true })}+Enter)` },
    // 比較時に入力を小文字にするため、名前付きのキーも小文字で持つ。
    { mods: { ctrl: true }, key: 'tab', label: `次のタブ (${formatMods({ ctrl: true })}+Tab)` },
    { mods: { ctrl: true, shift: true }, key: 'tab', label: `前のタブ (${formatMods({ ctrl: true, shift: true })}+Tab)` },
    {
      mods: primaryMods({ shift: true }),
      key: 'c',
      label: `パスのコピー (${formatMods(primaryMods({ shift: true }))}+C)`,
    },
    {
      mods: primaryMods({ shift: true }),
      key: 'n',
      label: `新しいフォルダー (${formatMods(primaryMods({ shift: true }))}+N)`,
    },
  ]
  const hit = KNOWN.find((k) => modsEqual(k.mods, binding.mods) && k.key === binding.key.toLowerCase())
  return hit?.label ?? null
}

/** KAN-82 数字キーで選ぶ未固定スペースの添字を0始まりで返す。 */
export function spaceIndex(e: KeyboardEvent, mods: Mods = DEFAULT_SPACE_KEYBINDS.switchUnpinned): number | null {
  if (!modsMatch(e, mods)) return null
  const n = Number(e.key)
  return Number.isInteger(n) && n >= 1 && n <= 9 ? n - 1 : null
}

/** KAN-82 固定済みのスペースだけを数えた添字を返す。 */
export function pinnedSpaceIndex(e: KeyboardEvent, mods: Mods = DEFAULT_SPACE_KEYBINDS.switchPinned): number | null {
  if (!modsMatch(e, mods)) return null
  const m = /^Digit([1-9])$/.exec(e.code)
  return m ? Number(m[1]) - 1 : null
}

/** #8 Ctrl+1〜9（macOS は Cmd）で選ぶタブの添字を0始まりで返す。Shift 付きの数字にも対応するため e.code を読む。 */
export function tabIndexKey(e: KeyboardEvent): number | null {
  if (!modsMatch(e, primaryMods())) return null
  const m = /^Digit([1-9])$/.exec(e.code)
  return m ? Number(m[1]) - 1 : null
}

/** KAN-82 順送りと逆送りの割り当てを別々に判定する。 */
export function spaceCycle(
  e: KeyboardEvent,
  next: KeyBinding = DEFAULT_SPACE_KEYBINDS.cycleNext,
  prev: KeyBinding = DEFAULT_SPACE_KEYBINDS.cyclePrev,
): 1 | -1 | null {
  if (e.key === next.key && modsMatch(e, next.mods)) return 1
  if (e.key === prev.key && modsMatch(e, prev.mods)) return -1
  return null
}
