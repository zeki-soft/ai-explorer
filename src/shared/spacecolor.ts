/** KAN-84 スペースの色を扱う共通処理。 */
import type { SpaceColor } from './types'

// CSS の色または変数参照に使える文字を制限する。
const SAFE_COLOR = /^[#a-zA-Z0-9(),.\-\s%]{1,64}$/

function validColor(v: unknown): v is string {
  return typeof v === 'string' && SAFE_COLOR.test(v)
}

/** ディスク上の値を検証し、有効なスペース色だけを取り込む。 */
export function sanitizeSpaceColor(v: unknown): SpaceColor | undefined {
  if (validColor(v)) return v
  if (v && typeof v === 'object') {
    const o = v as { light?: unknown; dark?: unknown }
    if (validColor(o.light) && validColor(o.dark)) return { light: o.light, dark: o.dark }
  }
  return undefined
}

/** KAN-84 テーマ別の CSS 変数を返す。色がない場合は背景を変更しない。 */
export function spaceColorStyle(color: SpaceColor | undefined): Record<string, string> {
  if (color === undefined) return {}
  const light = typeof color === 'string' ? color : color.light
  const dark = typeof color === 'string' ? color : color.dark
  return { '--space-color-light': light, '--space-color-dark': dark }
}

/** 未指定時のカスタム色は不透明なブルーから始める。 */
const DEFAULT_HEX = '#0067C0'

/** KAN-85 色入力の16進数と透明度を CSS 色にまとめる。 */
export function encodeHexAlpha(hex: string, alpha: number): string {
  const n = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
  return `${hex}${n.toString(16).padStart(2, '0')}`
}

/** 再編集用に色と透明度に分け、解析できない場合は不透明とする。 */
export function decodeHexAlpha(v: string | undefined): { hex: string; alpha: number } {
  if (v && /^#[0-9a-fA-F]{8}$/.test(v)) {
    return { hex: v.slice(0, 7), alpha: parseInt(v.slice(7, 9), 16) / 255 }
  }
  if (v && /^#[0-9a-fA-F]{6}$/.test(v)) return { hex: v, alpha: 1 }
  return { hex: DEFAULT_HEX, alpha: 1 }
}
