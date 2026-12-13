import { app } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import type { GridCell, GridLayout, PersistedTab, Space, Workspace } from '../shared/types'
// KAN-43 グループの妥当性判定はタブ列と共有する。
import { normalize } from '../shared/groups'
import { sanitizeSpaceColor } from '../shared/spacecolor'

const file = () => join(app.getPath('userData'), 'workspace.json')

/** 初回起動も有効な空のワークスペースとして扱う。 */
export function emptyWorkspace(): Workspace {
  const id = 'space-default'
  return {
    version: 1,
    spaces: [{ id, name: 'メイン', tabIds: [], layout: null }],
    groups: [],
    tabs: [],
    activeSpaceId: id,
  }
}

/** 指定下限以上の有限な整数だけを許可し、CSS に不正な座標を渡さない。 */
function int(v: unknown, min: number): number | null {
  const n = typeof v === 'number' ? Math.trunc(v) : NaN
  return Number.isFinite(n) && n >= min ? n : null
}

/** 半開区間の矩形の重なりを判定する。レンダラーには依存しない。 */
function rectsOverlap(a: GridCell, b: GridCell): boolean {
  return (
    a.col < b.col + b.colSpan &&
    b.col < a.col + a.colSpan &&
    a.row < b.row + b.rowSpan &&
    b.row < a.row + a.rowSpan
  )
}

/** KAN-56 旧形式を移行し、ペインごとのタブ構成を修復する。 */
function migrateLayout(
  raw: unknown,
  memberIds: readonly string[],
  activeTabId: string | undefined,
): GridLayout | null {
  const l = raw as (Partial<GridLayout> & { cells?: unknown }) | null
  if (!l || typeof l !== 'object' || !Array.isArray(l.cells)) return null
  const cols = int(l.cols, 1)
  const rows = int(l.rows, 1)
  // 行列数が不正なレイアウトは破棄する。
  if (cols === null || rows === null) return null

  const members = new Set(memberIds)
  const seen = new Set<string>()
  const cells: GridCell[] = []
  for (const entry of l.cells as unknown[]) {
    const c = entry as (Partial<GridCell> & { tabId?: unknown }) | null
    if (!c || typeof c !== 'object') continue

    // 両形式がある場合は新しい tabIds を優先する。
    const claimed = Array.isArray(c.tabIds) ? c.tabIds : typeof c.tabId === 'string' ? [c.tabId] : []
    // 存在しないタブと重複したタブを一度に除く。
    const tabIds = claimed.filter(
      (id): id is string => typeof id === 'string' && members.has(id) && !seen.has(id),
    )
    if (!tabIds.length) continue

    const col = int(c.col, 0)
    const row = int(c.row, 0)
    if (col === null || row === null) continue
    const cell: GridCell = {
      tabIds,
      activeTabId:
        typeof c.activeTabId === 'string' && tabIds.includes(c.activeTabId)
          ? c.activeTabId
          : tabIds[0],
      col,
      row,
      // 不正なスパンは通常の1マスとみなす。
      colSpan: int(c.colSpan, 1) ?? 1,
      rowSpan: int(c.rowSpan, 1) ?? 1,
    }
    if (col + cell.colSpan > cols || row + cell.rowSpan > rows) continue
    if (cells.some((o) => rectsOverlap(o, cell))) continue

    for (const id of tabIds) seen.add(id)
    cells.push(cell)
  }
  if (cells.length < 2) return null

  // 行、列の順でセルを並べる。
  cells.sort((a, b) => a.row - b.row || a.col - b.col)

  // 旧形式で所属先のないタブを既存ペインに割り当てる。
  const orphans = memberIds.filter((id) => !seen.has(id))
  if (orphans.length) {
    const recv =
      cells.find((c) => activeTabId !== undefined && c.tabIds.includes(activeTabId)) ?? cells[0]
    const rank = new Map(memberIds.map((id, i) => [id, i] as const))
    recv.tabIds = [...recv.tabIds, ...orphans].sort((a, b) => rank.get(a)! - rank.get(b)!)
  }
  return { cols, rows, cells }
}

/** KAN-45 構造上成立しないデータを除き、タブ列を読み順で再構築する。 */
export function sanitize(raw: unknown): Workspace {
  const w = raw as Partial<Workspace> | null
  if (!w || typeof w !== 'object' || w.version !== 1) return emptyWorkspace()
  if (!Array.isArray(w.tabs) || !Array.isArray(w.spaces) || !Array.isArray(w.groups)) {
    return emptyWorkspace()
  }

  const groups = w.groups.filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string')

  // KAN-53 グループの所属と順序は normalize で一括修復する。
  const tabs = normalize(
    w.tabs.filter((t) => t && typeof t.id === 'string' && typeof t.cwd === 'string'),
    groups,
  )
  const byId = new Map(tabs.map((t) => [t.id, t] as const))

  // 第1段階。スペース ID とタブの所属は最初の出現を優先する。
  const claimed = new Set<string>()
  const seenSpaceIds = new Set<string>()
  const kept: Space[] = []
  const members: PersistedTab[][] = []
  for (const s of w.spaces) {
    if (!s || typeof s.id !== 'string' || seenSpaceIds.has(s.id)) continue
    seenSpaceIds.add(s.id)
    const mine: PersistedTab[] = []
    for (const id of Array.isArray(s.tabIds) ? s.tabIds : []) {
      const tab = byId.get(id)
      if (!tab || claimed.has(id)) continue
      claimed.add(id)
      mine.push(tab)
    }
    kept.push(s)
    members.push(mine)
  }
  if (!kept.length) {
    kept.push(emptyWorkspace().spaces[0])
    members.push([])
  }

  // 第2段階。選択中のスペースを確定し、未所属のタブを引き取る。
  const activeIdx = Math.max(
    0,
    kept.findIndex((s) => s.id === w.activeSpaceId),
  )
  members[activeIdx].push(...tabs.filter((t) => !claimed.has(t.id)))

  const spaces = kept.map((s, i) => {
    const memberIds = members[i].map((t) => t.id)
    const layout = migrateLayout(s.layout, memberIds, s.activeTabId)

    // KAN-45 実際に描画するタブ列ごとに順序を正規化する。
    const order = (ids: readonly string[]) =>
      normalize(
        ids.map((id) => byId.get(id)!),
        groups,
      ).map((t) => t.id)

    // 分割の有無にかかわらず所属は tabIds で決める。
    let tabIds: string[]
    if (layout) {
      for (const c of layout.cells) c.tabIds = order(c.tabIds)
      tabIds = layout.cells.flatMap((c) => c.tabIds)
    } else {
      tabIds = order(memberIds)
    }

    return {
      ...s,
      tabIds,
      // 選択タブが存在しなければ先頭に戻す。
      activeTabId: s.activeTabId && tabIds.includes(s.activeTabId) ? s.activeTabId : undefined,
      // KAN-57 不正な値を引き継がず、未設定時はキーを増やさない。
      pinned: s.pinned === true ? true : undefined,
      // 手動編集された色も検証してからスタイルに渡す。
      color: sanitizeSpaceColor(s.color),
      layout,
    }
  })

  return { version: 1, spaces, groups, tabs, activeSpaceId: kept[activeIdx].id }
}

export function getWorkspace(): Workspace {
  try {
    if (!existsSync(file())) return emptyWorkspace()
    return sanitize(JSON.parse(readFileSync(file(), 'utf8')))
  } catch {
    return emptyWorkspace()
  }
}

/** KAN-64 最後に保存されたワークスペースの対象タブ数を最新の内容から数える。 */
export function agentSpawnedTabCount(): number {
  return getWorkspace().tabs.filter((t) => t.agentSpawned === true).length
}

/** 書き込んだ内容（修復後）を返す。 */
export function setWorkspace(w: Workspace): Workspace {
  // 書き込み中の異常終了に備え一時ファイルから置き換える。
  const target = file()
  const tmp = `${target}.tmp`
  const saved = sanitize(w)
  writeFileSync(tmp, JSON.stringify(saved, null, 2), 'utf8')
  renameSync(tmp, target)
  return saved
}
