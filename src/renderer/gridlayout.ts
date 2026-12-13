import type { GridCell, GridLayout } from '../shared/types'

/** KAN-56 セルはタブ列と選択中のタブを持つ一つのペイン。 */

/** 既存セルのどちら側に追加するか。 */
export type Side = 'left' | 'right' | 'top' | 'bottom'

/** 列と行で決まるセルの一意な起点。 */
export type CellKey = string

export function cellKey(c: { col: number; row: number }): CellKey {
  return `${c.col},${c.row}`
}

export function cellAt(layout: GridLayout, key: CellKey): GridCell | null {
  return layout.cells.find((c) => cellKey(c) === key) ?? null
}

/** 指定タブを持つ唯一のセル。 */
export function cellOf(layout: GridLayout, tabId: string): GridCell | null {
  return layout.cells.find((c) => c.tabIds.includes(tabId)) ?? null
}

/** 行、列の順を標準の読み順とする。 */
export function readingOrder(layout: GridLayout): GridCell[] {
  return byReading(layout.cells)
}

function byReading(cells: readonly GridCell[]): GridCell[] {
  return [...cells].sort((a, b) => a.row - b.row || a.col - b.col)
}

/** 読み順にタブ ID を連結してスペースの並びを作る。 */
export function layoutTabIds(layout: GridLayout): string[] {
  return readingOrder(layout).flatMap((c) => c.tabIds)
}

/** セルが覆う全座標を列挙して重なりを検出する。 */
export function occupies(cell: GridCell): string[] {
  const keys: string[] = []
  for (let r = cell.row; r < cell.row + cell.rowSpan; r++)
    for (let c = cell.col; c < cell.col + cell.colSpan; c++) keys.push(`${c},${r}`)
  return keys
}

/** 移動前の自分自身は衝突判定から除外できる。 */
export function overlaps(layout: GridLayout, cell: GridCell, ignore?: CellKey): boolean {
  const taken = new Set(layout.cells.filter((c) => cellKey(c) !== ignore).flatMap(occupies))
  return occupies(cell).some((k) => taken.has(k))
}

export function inBounds(layout: GridLayout, cell: GridCell): boolean {
  if (cell.colSpan < 1 || cell.rowSpan < 1) return false
  if (cell.col < 0 || cell.row < 0) return false
  return cell.col + cell.colSpan <= layout.cols && cell.row + cell.rowSpan <= layout.rows
}

/** 同じ起点のセルを置き換えて追加する。 */
export function place(layout: GridLayout, cell: GridCell): GridLayout {
  const key = cellKey(cell)
  if (!cell.tabIds.length || new Set(cell.tabIds).size !== cell.tabIds.length) return layout
  if (!inBounds(layout, cell) || overlaps(layout, cell, key)) return layout
  const claimed = new Set(
    layout.cells.filter((c) => cellKey(c) !== key).flatMap((c) => c.tabIds),
  )
  if (cell.tabIds.some((id) => claimed.has(id))) return layout
  const norm =
    cell.tabIds.includes(cell.activeTabId) ? cell : { ...cell, activeTabId: cell.tabIds[0] }
  return { ...layout, cells: [...layout.cells.filter((c) => cellKey(c) !== key), norm] }
}

export function findFree(
  layout: GridLayout,
  colSpan: number,
  rowSpan: number,
): { col: number; row: number } | null {
  for (let row = 0; row < layout.rows; row++)
    for (let col = 0; col < layout.cols; col++) {
      const probe: GridCell = { tabIds: [], activeTabId: '', col, row, colSpan, rowSpan }
      if (inBounds(layout, probe) && !overlaps(layout, probe)) return { col, row }
    }
  return null
}

/** 指定軸で使用中の位置を昇順に返す。 */
function occupiedTracks(cells: readonly GridCell[], axis: 'col' | 'row'): number[] {
  const used = new Set<number>()
  for (const c of cells) {
    const start = axis === 'col' ? c.col : c.row
    const span = axis === 'col' ? c.colSpan : c.rowSpan
    for (let i = 0; i < span; i++) used.add(start + i)
  }
  return [...used].sort((a, b) => a - b)
}

/** 未使用の行と列を除いて座標を詰める。 */
export function compact(layout: GridLayout): GridLayout {
  if (!layout.cells.length) return { cols: 1, rows: 1, cells: [] }
  const cols = occupiedTracks(layout.cells, 'col')
  const rows = occupiedTracks(layout.cells, 'row')
  const at = (keep: number[], v: number) => keep.filter((k) => k < v).length
  const cells = layout.cells.map((c) => ({ ...c, col: at(cols, c.col), row: at(rows, c.row) }))
  return { cols: Math.max(1, cols.length), rows: Math.max(1, rows.length), cells }
}

/** 指定位置の手前に行または列を追加する。 */
function insertTrack(
  layout: GridLayout,
  axis: 'col' | 'row',
  at: number,
  start: number,
  end: number,
): GridLayout {
  const col = axis === 'col'
  const near = (c: GridCell) => (col ? c.col : c.row)
  const nearSpan = (c: GridCell) => (col ? c.colSpan : c.rowSpan)
  const far = (c: GridCell) => (col ? c.row : c.col)
  const farSpan = (c: GridCell) => (col ? c.rowSpan : c.colSpan)
  const grow = (c: GridCell) => (col ? { ...c, colSpan: c.colSpan + 1 } : { ...c, rowSpan: c.rowSpan + 1 })
  const shift = (c: GridCell) => (col ? { ...c, col: c.col + 1 } : { ...c, row: c.row + 1 })
  // 追加した領域を別のセルが吸収するか判定する。
  const ender = (c: GridCell) =>
    layout.cells.some(
      (o) =>
        o !== c &&
        near(o) + nearSpan(o) === at &&
        far(o) < far(c) + farSpan(c) &&
        far(o) + farSpan(o) > far(c),
    )

  const cells = layout.cells.map((c) => {
    const inRun = far(c) >= start && far(c) + farSpan(c) <= end
    if (near(c) + nearSpan(c) < at) return c // 境界より前に収まる。
    if (near(c) + nearSpan(c) === at) return inRun ? c : grow(c) // 境界で終わる。
    if (near(c) < at) return grow(c) // 境界をまたぐため広げる。
    if (near(c) === at && !inRun && !ender(c)) return grow(c) // 左側へ広げる。
    return shift(c)
  })
  return col
    ? { ...layout, cols: layout.cols + 1, cells }
    : { ...layout, rows: layout.rows + 1, cells }
}

/** 指定軸の境界に新しい行または列を挿入する。 */
function insertAt(
  layout: GridLayout,
  axis: 'col' | 'row',
  at: number,
  tabIds: readonly string[],
  activeTabId: string,
  start: number,
  end: number,
): GridLayout {
  const along = axis === 'col' ? layout.cols : layout.rows
  const across = axis === 'col' ? layout.rows : layout.cols
  if (!tabIds.length || end <= start || start < 0 || end > across || at < 0 || at > along)
    return layout
  const ids = [...tabIds]
  const grown = insertTrack(layout, axis, at, start, end)
  const next = place(
    grown,
    axis === 'col'
      ? { tabIds: ids, activeTabId, col: at, row: start, colSpan: 1, rowSpan: end - start }
      : { tabIds: ids, activeTabId, col: start, row: at, colSpan: end - start, rowSpan: 1 },
  )
  return next === grown ? layout : next
}

/** 空いた領域を片側の隣接セルで過不足なく埋める。 */
function absorb(
  cells: readonly GridCell[],
  hole: GridCell,
): { cells: GridCell[]; receiver: GridCell } | null {
  for (const side of ['left', 'right', 'up', 'down'] as const) {
    const horiz = side === 'left' || side === 'right'
    const near = horiz ? hole.col : hole.row
    const nearSpan = horiz ? hole.colSpan : hole.rowSpan
    const far = horiz ? hole.row : hole.col
    const farSpan = horiz ? hole.rowSpan : hole.colSpan
    const back = side === 'left' || side === 'up'
    const edge = back ? near : near + nearSpan

    const grow = cells.filter((c) => {
      const cn = horiz ? c.col : c.row
      const cs = horiz ? c.colSpan : c.rowSpan
      const cf = horiz ? c.row : c.col
      const cfs = horiz ? c.rowSpan : c.colSpan
      return (back ? cn + cs === edge : cn === edge) && cf >= far && cf + cfs <= far + farSpan
    })
    if (!grow.length) continue
    if (grow.reduce((n, c) => n + (horiz ? c.rowSpan : c.colSpan), 0) !== farSpan) continue

    const set = new Set(grow)
    return {
      cells: cells.map((c) => {
        if (!set.has(c)) return c
        if (side === 'left') return { ...c, colSpan: c.colSpan + nearSpan }
        if (side === 'right') return { ...c, col: hole.col, colSpan: c.colSpan + nearSpan }
        if (side === 'up') return { ...c, rowSpan: c.rowSpan + nearSpan }
        return { ...c, row: hole.row, rowSpan: c.rowSpan + nearSpan }
      }),
      receiver: byReading(grow)[0],
    }
  }
  return null
}

/** セルの領域を譲って残りの座標を詰める。 */
function vacateCell(layout: GridLayout, key: CellKey): { layout: GridLayout; receiver: string } {
  const hole = cellAt(layout, key)
  const rest = layout.cells.filter((c) => c !== hole)
  if (!hole || !rest.length) return { layout, receiver: '' }
  const taken = absorb(rest, hole)
  const receiver = (taken?.receiver ?? byReading(rest)[0]).tabIds[0] ?? ''
  return { layout: compact({ ...layout, cells: taken?.cells ?? rest }), receiver }
}

/** セルからタブを外し、選択対象を補正する。 */
function withoutTab(c: GridCell, tabId: string): GridCell {
  const i = c.tabIds.indexOf(tabId)
  if (i < 0) return c
  const tabIds = c.tabIds.filter((id) => id !== tabId)
  return {
    ...c,
    tabIds,
    activeTabId: c.activeTabId === tabId ? (tabIds[Math.min(i, tabIds.length - 1)] ?? '') : c.activeTabId,
  }
}

/** 再配置に備えて対象タブをグリッドから取り除く。 */
function pullTab(layout: GridLayout, tabId: string): GridLayout {
  const c = cellOf(layout, tabId)
  if (!c) return layout
  if (c.tabIds.length > 1)
    return { ...layout, cells: layout.cells.map((x) => (x === c ? withoutTab(x, tabId) : x)) }
  return vacateCell(layout, cellKey(c)).layout
}

// タブ列の操作

/** 並びを変えず指定タブを表示する。 */
export function showTab(layout: GridLayout, tabId: string): GridLayout {
  const c = cellOf(layout, tabId)
  if (!c || c.activeTabId === tabId) return layout
  return { ...layout, cells: layout.cells.map((x) => (x === c ? { ...x, activeTabId: tabId } : x)) }
}

/** KAN-56 対象タブを指定セルの指定位置へ移す。 */
export function moveTab(
  layout: GridLayout,
  tabId: string,
  key: CellKey,
  insert?: number,
): GridLayout {
  if (!tabId) return layout
  const dest = cellAt(layout, key)
  if (!dest) return layout
  const src = cellOf(layout, tabId)
  const same = !!src && cellKey(src) === key
  if (same && src.tabIds.length === 1) return layout

  const anchorId = dest.tabIds.find((id) => id !== tabId)
  if (!anchorId) return layout // 唯一のタブを同じ場所には移せない。
  const base = pullTab(layout, tabId)
  const target = cellOf(base, anchorId)
  if (!target) return layout

  const ids = [...target.tabIds]
  ids.splice(Math.max(0, Math.min(insert ?? ids.length, ids.length)), 0, tabId)
  const activeTabId = same ? target.activeTabId : tabId
  return { ...base, cells: base.cells.map((c) => (c === target ? { ...c, tabIds: ids, activeTabId } : c)) }
}

/** 選択を維持したままタブ列の順序を置き換える。 */
export function setCellTabs(
  layout: GridLayout,
  key: CellKey,
  tabIds: readonly string[],
): GridLayout {
  const c = cellAt(layout, key)
  if (!c || tabIds.length !== c.tabIds.length) return layout
  const have = new Set(c.tabIds)
  if (new Set(tabIds).size !== tabIds.length || tabIds.some((id) => !have.has(id))) return layout
  return { ...layout, cells: layout.cells.map((x) => (x === c ? { ...x, tabIds: [...tabIds] } : x)) }
}

/** 閉じたタブを除き、空セルを整理する。 */
export function removeTab(layout: GridLayout, tabId: string): GridLayout | null {
  const c = cellOf(layout, tabId)
  if (!c) return layout
  if (c.tabIds.length > 1)
    return { ...layout, cells: layout.cells.map((x) => (x === c ? withoutTab(x, tabId) : x)) }
  if (layout.cells.length - 1 < 2) return null
  return vacateCell(layout, cellKey(c)).layout
}

/** ペインを閉じてもタブは統合先に残す。 */
export function closeCell(layout: GridLayout, key: CellKey): GridLayout | null {
  const hole = cellAt(layout, key)
  if (!hole) return layout
  if (layout.cells.length - 1 < 2) return null
  const { layout: next, receiver } = vacateCell(layout, key)
  const r = receiver ? cellOf(next, receiver) : null
  if (!r) return next
  return {
    ...next,
    cells: next.cells.map((c) => (c === r ? { ...c, tabIds: [...c.tabIds, ...hole.tabIds] } : c)),
  }
}

// セルと矩形の操作

const axisOf = (side: Side) => (side === 'left' || side === 'right' ? 'col' : 'row')

/** 指定方向へ追加するための境界位置。 */
function lineFor(t: GridCell, side: Side): number {
  return side === 'left' ? t.col
    : side === 'right' ? t.col + t.colSpan
    : side === 'top' ? t.row
    : t.row + t.rowSpan
}

/** セルを指定方向に分け、タブを新しいセルへ移す。 */
export function splitCell(
  layout: GridLayout,
  key: CellKey,
  tabId: string,
  side: Side,
): GridLayout {
  const t0 = cellAt(layout, key)
  if (!t0 || !tabId) return layout
  // 移動元の整理で座標が変わるため、移動先に残るタブを目印にする。
  const anchorId = t0.tabIds.find((id) => id !== tabId)
  if (!anchorId) return layout
  const base = pullTab(layout, tabId)
  const t = cellOf(base, anchorId)
  if (!t) return layout
  const at = lineFor(t, side)
  const next =
    axisOf(side) === 'col'
      ? insertAt(base, 'col', at, [tabId], tabId, t.row, t.row + t.rowSpan)
      : insertAt(base, 'row', at, [tabId], tabId, t.col, t.col + t.colSpan)
  return next === base ? layout : next
}

/** 指定タブ用に全幅または全高の領域を作る。 */
export function insertAtSeam(
  layout: GridLayout,
  tabId: string,
  axis: 'col' | 'row',
  index: number,
  start: number,
  end: number,
): GridLayout {
  const c = cellOf(layout, tabId)
  if (c && c.tabIds.length === 1) return layout
  const base = pullTab(layout, tabId)
  const next = insertAt(base, axis, index + 1, [tabId], tabId, start, end)
  return next === base ? layout : next
}

/** セル同士の矩形を交換する。 */
export function swapCells(layout: GridLayout, a: CellKey, b: CellKey): GridLayout {
  if (a === b) return layout
  const ca = cellAt(layout, a)
  const cb = cellAt(layout, b)
  if (!ca || !cb) return layout
  const rect = (c: GridCell) => ({ col: c.col, row: c.row, colSpan: c.colSpan, rowSpan: c.rowSpan })
  const ra = rect(ca)
  const rb = rect(cb)
  return {
    ...layout,
    cells: layout.cells.map((c) => (c === ca ? { ...ca, ...rb } : c === cb ? { ...cb, ...ra } : c)),
  }
}

/** タブをまとめてセルを移す。移動先はタブ ID で追跡する。 */
export function moveCellBeside(
  layout: GridLayout,
  key: CellKey,
  target: CellKey,
  side: Side,
): GridLayout {
  if (key === target) return layout
  const src = cellAt(layout, key)
  const t0 = cellAt(layout, target)
  if (!src || !t0) return layout
  const anchorId = t0.tabIds[0]
  const { layout: base } = vacateCell(layout, key)
  if (base === layout) return layout
  const t = cellOf(base, anchorId)
  if (!t) return layout
  const at = lineFor(t, side)
  const next =
    axisOf(side) === 'col'
      ? insertAt(base, 'col', at, src.tabIds, src.activeTabId, t.row, t.row + t.rowSpan)
      : insertAt(base, 'row', at, src.tabIds, src.activeTabId, t.col, t.col + t.colSpan)
  return next === base ? layout : next
}

/** 指定方向で辺を共有するセルを求める。 */
export function neighbour(layout: GridLayout, key: CellKey, dir: Side): CellKey | null {
  const c = cellAt(layout, key)
  if (!c) return null
  const horiz = dir === 'left' || dir === 'right'
  const back = dir === 'left' || dir === 'top'
  const near = horiz ? c.col : c.row
  const line = back ? near : near + (horiz ? c.colSpan : c.rowSpan)
  const far = horiz ? c.row : c.col
  const farSpan = horiz ? c.rowSpan : c.colSpan
  const hit = layout.cells
    .filter((o) => {
      if (o === c) return false
      const on = horiz ? o.col : o.row
      const os = horiz ? o.colSpan : o.rowSpan
      const of = horiz ? o.row : o.col
      const ofs = horiz ? o.rowSpan : o.colSpan
      // 辺の一部が重なる場合も隣接とみなす。
      return (back ? on + os === line : on === line) && of < far + farSpan && of + ofs > far
    })
    .sort((a, b) => (horiz ? a.row - b.row : a.col - b.col))[0]
  return hit ? cellKey(hit) : null
}

/** KAN-56 空の行や列を作らず指定個数のペインを配置できるか調べる。 */
export function canReflow(count: number, cols: number, rows: number): boolean {
  if (count < 1 || cols < 1 || rows < 1) return false
  return cols <= count && rows <= Math.ceil(count / cols)
}

/** 既存セルを指定した行列に敷き詰める。 */
export function reflow(layout: GridLayout, cols: number, rows: number): GridLayout | null {
  const src = readingOrder(layout)
  const n = src.length
  if (!canReflow(n, cols, rows)) return null

  const m = cols * rows
  const chunks: GridCell[][] = []
  if (m >= n) for (const c of src) chunks.push([c])
  else {
    const extra = n % m
    const base = Math.floor(n / m)
    for (let k = 0, i = 0; k < m; k++) {
      const take = base + (k < extra ? 1 : 0)
      chunks.push(src.slice(i, i + take))
      i += take
    }
  }

  let out: GridLayout = { cols, rows, cells: [] }
  for (const chunk of chunks) {
    const free = findFree(out, 1, 1)
    if (!free) break // 分割数は総マス数以下なので到達しない。
    out = place(out, {
      tabIds: chunk.flatMap((c) => c.tabIds),
      activeTabId: chunk[0].activeTabId,
      ...free,
      colSpan: 1,
      rowSpan: 1,
    })
  }
  const cells = out.cells.map((c) =>
    out.cells.some((o) => o.row === c.row && o.col > c.col) ? c : { ...c, colSpan: cols - c.col },
  )
  return compact({ ...out, cells })
}

/** すべてのタブを持つ単一セル。分割開始時の基準となる。 */
export function single(tabIds: readonly string[], activeTabId: string): GridLayout {
  const ids = [...tabIds]
  if (!ids.length) return { cols: 1, rows: 1, cells: [] }
  return {
    cols: 1,
    rows: 1,
    cells: [
      {
        tabIds: ids,
        activeTabId: ids.includes(activeTabId) ? activeTabId : ids[0],
        col: 0,
        row: 0,
        colSpan: 1,
        rowSpan: 1,
      },
    ],
  }
}
