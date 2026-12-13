import { applyClick, emptySelection, type Selection } from './selection'

/** #8 ファイル一覧で選択を動かすキー。 */
export type NavKey = 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown'

const NAV_KEYS = new Set<string>(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

export function isNavKey(key: string): key is NavKey {
  return NAV_KEYS.has(key)
}

/** #8 エクスプローラーと同じく、移動先を選び、Shift 付きは起点からの範囲を選ぶ。 */
export function applyKeyMove(sel: Selection, key: NavKey, count: number, pageSize: number, shift: boolean): Selection {
  if (count <= 0) return sel
  const from = sel.focus ?? sel.anchor
  const page = Math.max(1, pageSize)
  let target: number
  if (from == null) target = key === 'End' ? count - 1 : 0
  else if (key === 'ArrowUp') target = from - 1
  else if (key === 'ArrowDown') target = from + 1
  else if (key === 'Home') target = 0
  else if (key === 'End') target = count - 1
  else if (key === 'PageUp') target = from - page
  else target = from + page
  target = Math.min(count - 1, Math.max(0, target))
  return shift
    ? applyClick(sel, target, { ctrl: false, shift: true })
    : applyClick(emptySelection(), target, { ctrl: false, shift: false })
}

/** #8 頭文字ジャンプの入力途中の文字列。 */
export interface TypeAhead { buffer: string; at: number }

/** 入力の間隔がこれより空くと新しく探し直す。 */
export const TYPE_AHEAD_MS = 1000

export function nextTypeAhead(prev: TypeAhead | null, char: string, now: number): TypeAhead {
  const fresh = !prev || now - prev.at > TYPE_AHEAD_MS
  return { buffer: fresh ? char : prev.buffer + char, at: now }
}

/** #8 名前が入力で始まる項目を探す。1文字（同じ文字の連打を含む）は次の候補へ進み、複数文字は現在の項目も候補にする。 */
export function typeAheadMatch(names: readonly string[], current: number | null, buffer: string): number | null {
  const n = names.length
  if (!n || !buffer) return null
  let q = buffer.toLocaleLowerCase()
  const chars = [...q]
  const repeated = chars.every((c) => c === chars[0])
  if (repeated) q = chars[0]
  const start = repeated ? (current ?? -1) + 1 : (current ?? 0)
  for (let i = 0; i < n; i++) {
    const idx = (((start + i) % n) + n) % n
    if (names[idx].toLocaleLowerCase().startsWith(q)) return idx
  }
  return null
}
