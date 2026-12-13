import type { CSSProperties } from 'react'
import type { GridCell, GridLayout } from '../shared/types'
import { cellKey, inBounds, occupies, type CellKey, type Side } from './gridlayout'

/** ドロップ処理から同じ定義を参照できるよう再公開する。 */
export type { Side, CellKey }

/** KAN-46 分割時の表示領域を計算する。未分割時は従来の全面表示を使う。 */

/** 境界を二重に描かないための区切り幅。 */
export const SEAM_PX = 1

/** KAN-56 ペインのタブ列の高さ。CSS の --panestrip-h と揃える。 */
export const STRIP_PX = 30

/** 各軸の比率は合計が区画数になるよう正規化し、不正値でペインが消えないようにする。 */
export function normalizeFractions(fractions: readonly number[] | undefined, count: number): number[] {
  const n = Math.max(1, Math.floor(count))
  if (!fractions || fractions.length !== n || fractions.some((f) => !Number.isFinite(f) || f <= 0))
    return Array(n).fill(1)
  const sum = fractions.reduce((a, b) => a + b, 0)
  return fractions.map((f) => (f * n) / sum)
}

/** 表示精度を保ちながら小数第4位に丸める。 */
export function gridTemplate(fractions: readonly number[] | undefined, count: number): string {
  return normalizeFractions(fractions, count)
    .map((f) => `${Math.round(f * 1e4) / 1e4}fr`)
    .join(' ')
}

/** 0始まりのセル座標を1始まりの CSS グリッドに変換する。 */
export function cellArea(cell: GridCell): CSSProperties {
  return {
    gridColumn: `${cell.col + 1} / span ${Math.max(1, cell.colSpan)}`,
    gridRow: `${cell.row + 1} / span ${Math.max(1, cell.rowSpan)}`,
  }
}

/** 境界の左または上にある区画の添字。 */
export interface Divider {
  axis: 'col' | 'row'
  index: number
  start: number
  end: number
}

/** 結合セルで分断される境界も区間ごとに識別する。 */
export function dividerId(d: Divider): string {
  return `${d.axis}${d.index}-${d.start}`
}

/** 実際にペインを隔てている部分だけに区切りを置く。 */
export function dividers(layout: GridLayout): Divider[] {
  const out: Divider[] = []
  for (const axis of ['col', 'row'] as const) {
    const along = axis === 'col' ? layout.cols : layout.rows
    const across = axis === 'col' ? layout.rows : layout.cols
    for (let index = 0; index < along - 1; index++) {
      const line = index + 1
      let start = -1
      for (let k = 0; k <= across; k++) {
        const usable = k < across && isSeamAt(layout.cells, axis, line, k)
        if (usable && start < 0) start = k
        else if (!usable && start >= 0) {
          out.push({ axis, index, start, end: k })
          start = -1
        }
      }
    }
  }
  return out
}

/** 直交軸の位置 k で境界になっているかを調べる。 */
function isSeamAt(cells: readonly GridCell[], axis: 'col' | 'row', line: number, k: number): boolean {
  let borders = false
  for (const c of cells) {
    const near = axis === 'col' ? c.col : c.row
    const nearSpan = axis === 'col' ? c.colSpan : c.rowSpan
    const far = axis === 'col' ? c.row : c.col
    const farSpan = axis === 'col' ? c.rowSpan : c.colSpan
    if (k < far || k >= far + farSpan) continue // このセルは位置 k を含まない。
    if (near < line && line < near + nearSpan) return false // 線をまたいでいる。
    if (near === line || near + nearSpan === line) borders = true
  }
  return borders
}

/** 区切りの操作範囲をグリッド座標で表す。 */
export function dividerArea(d: Divider): CSSProperties {
  const seam = `${d.index + 2} / span 1`
  const run = `${d.start + 1} / ${d.end + 1}`
  return d.axis === 'col'
    ? { gridColumn: seam, gridRow: run }
    : { gridRow: seam, gridColumn: run }
}

/** ペインを再び広げられるよう短辺に下限を設ける。 */
export const MIN_PANE_PX = 80

/** 境界を動かした後の比率を計算する。隣接するペインの最小寸法を守る。 */
export function resizeFractions(
  fractions: readonly number[] | undefined,
  count: number,
  index: number,
  deltaPx: number,
  extentPx: number,
  minPx: number = MIN_PANE_PX,
): number[] {
  const f = normalizeFractions(fractions, count)
  if (index < 0 || index >= f.length - 1) return f
  if (!Number.isFinite(deltaPx) || !(extentPx > 0)) return f

  // 正規化済みなので比率の合計は要素数に等しい。
  const pxPerFr = extentPx / f.length
  const minFr = Math.max(1, Number.isFinite(minPx) ? minPx : MIN_PANE_PX) / pxPerFr
  const pair = f[index] + f[index + 1]
  if (pair < 2 * minFr) return f

  const d = Math.max(minFr - f[index], Math.min(f[index + 1] - minFr, deltaPx / pxPerFr))
  const next = [...f]
  next[index] = f[index] + d
  next[index + 1] = f[index + 1] - d
  return next
}

/** 分割の描画に必要な配置一式。 */
export interface GridPlacement {
  split: boolean
  /** 既存の親要素に適用する。未分割時は通常の配置を保つ。 */
  container: CSSProperties
  /** 各セルの選択タブをタブ列の下に配置する。 */
  panes: Record<string, CSSProperties>
  /** 各ペインのタブ列用の配置。未分割では不要。 */
  strips: Record<CellKey, CSSProperties>
  dividers: Divider[]
  /** ドラッグ用の正規化済み寸法。 */
  cols: number[]
  rows: number[]
  /** 不正な入力を除いた表示対象のセル。 */
  cells: GridCell[]
}

const EMPTY: GridPlacement = {
  split: false, container: {}, panes: {}, strips: {}, dividers: [], cols: [1], rows: [1], cells: [],
}

/** レイアウトと寸法を検証して描画用に変換する。空のセルは省く。 */
export function gridPlacement(
  layout: GridLayout | null | undefined,
  colFractions?: readonly number[],
  rowFractions?: readonly number[],
): GridPlacement {
  if (!layout) return EMPTY

  const seenTab = new Set<string>()
  const seenCell = new Set<CellKey>()
  const taken = new Set<string>()
  const cells: GridCell[] = []
  for (const c of layout.cells) {
    if (seenCell.has(cellKey(c)) || !Array.isArray(c.tabIds) || !inBounds(layout, c)) continue
    const tabIds = c.tabIds.filter((id) => id && !seenTab.has(id))
    if (!tabIds.length) continue
    const keys = occupies(c)
    if (keys.some((k) => taken.has(k))) continue
    for (const id of tabIds) seenTab.add(id)
    seenCell.add(cellKey(c))
    for (const k of keys) taken.add(k)
    cells.push({
      ...c,
      tabIds,
      activeTabId: tabIds.includes(c.activeTabId) ? c.activeTabId : tabIds[0],
    })
  }
  if (!cells.length) return EMPTY

  const clean: GridLayout = { cols: layout.cols, rows: layout.rows, cells }
  const panes: Record<string, CSSProperties> = {}
  const strips: Record<CellKey, CSSProperties> = {}
  for (const c of cells) {
    // KAN-23 タブ列と本体で領域を共有し、端末の再マウントを避ける。
    panes[c.activeTabId] = { ...cellArea(c), top: STRIP_PX }
    strips[cellKey(c)] = cellArea(c)
  }

  return {
    split: true,
    container: {
      display: 'grid',
      gridTemplateColumns: gridTemplate(colFractions, layout.cols),
      gridTemplateRows: gridTemplate(rowFractions, layout.rows),
      // 親の背景を隙間から見せて境界を一度だけ描く。
      gap: `${SEAM_PX}px`,
      background: 'var(--line)',
    },
    panes,
    strips,
    dividers: dividers(clean),
    cols: normalizeFractions(colFractions, layout.cols),
    rows: normalizeFractions(rowFractions, layout.rows),
    cells,
  }
}

/** KAN-56 ペイン移動中のドロップ位置判定。 */

/** 親要素を基準に測定したピクセル座標。 */
export interface Box { left: number; top: number; width: number; height: number }
/** タブ列を除いたペインの本体領域。 */
export interface PaneBox extends Box { cell: CellKey }
export interface SeamBox extends Box { axis: 'col' | 'row'; index: number; start: number; end: number }

export type DropZone =
  | { kind: 'none' }
  | { kind: 'centre'; cell: CellKey; box: Box }
  | { kind: 'edge'; cell: CellKey; side: Side; box: Box }
  | { kind: 'seam'; axis: 'col' | 'row'; index: number; start: number; end: number; box: Box }

/** 辺ごとの分割領域の割合。 */
export const EDGE_FRACTION = 0.25

/** 分割後に最小寸法を保てない方向では端へのドロップを無効にする。 */
export const MIN_SPLIT_PX = 2 * MIN_PANE_PX + SEAM_PX

/** 細い境界でも操作できるよう判定範囲を広げる。 */
export const SEAM_HIT_PX = 12

const contains = (b: Box, x: number, y: number) =>
  x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height

/** 境界の両側へ均等に判定範囲を広げる。 */
function grabBand(s: SeamBox): Box {
  if (s.axis === 'col') {
    const width = Math.max(s.width, SEAM_HIT_PX)
    return { left: s.left + s.width / 2 - width / 2, top: s.top, width, height: s.height }
  }
  const height = Math.max(s.height, SEAM_HIT_PX)
  return { left: s.left, top: s.top + s.height / 2 - height / 2, width: s.width, height }
}

/** 分割の予告表示用に指定側の半分を返す。 */
function half(b: Box, side: Side): Box {
  const { left, top, width, height } = b
  if (side === 'left') return { left, top, width: width / 2, height }
  if (side === 'right') return { left: left + width / 2, top, width: width / 2, height }
  if (side === 'top') return { left, top, width, height: height / 2 }
  return { left, top: top + height / 2, width, height: height / 2 }
}

/** ポインターの位置から境界、端、中央などのドロップ先を決める。 */
export function dropZone(
  panes: readonly PaneBox[],
  seams: readonly SeamBox[],
  x: number,
  y: number,
): DropZone {
  for (const s of seams) {
    const box = grabBand(s)
    if (contains(box, x, y))
      return { kind: 'seam', axis: s.axis, index: s.index, start: s.start, end: s.end, box }
  }

  const p = panes.find((b) => contains(b, x, y))
  if (!p || !(p.width > 0) || !(p.height > 0)) return { kind: 'none' }
  const whole: Box = { left: p.left, top: p.top, width: p.width, height: p.height }

  const d: [Side, number][] = [
    ['left', (x - p.left) / p.width],
    ['right', 1 - (x - p.left) / p.width],
    ['top', (y - p.top) / p.height],
    ['bottom', 1 - (y - p.top) / p.height],
  ]
  // 同距離の場合は配列の先頭を優先する。
  const [side, m] = d.reduce((best, e) => (e[1] < best[1] ? e : best))
  const horiz = side === 'left' || side === 'right'
  if (m >= EDGE_FRACTION || (horiz ? p.width : p.height) < MIN_SPLIT_PX)
    return { kind: 'centre', cell: p.cell, box: whole }
  return { kind: 'edge', cell: p.cell, side, box: half(whole, side) }
}

/** 領域を一意に識別し、表示の重複更新を避ける。 */
export function zoneId(z: DropZone): string {
  if (z.kind === 'centre') return `centre:${z.cell}`
  if (z.kind === 'edge') return `edge:${z.cell}:${z.side}`
  if (z.kind === 'seam') return `seam:${dividerId(z)}`
  return 'none'
}
