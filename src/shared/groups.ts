import type { TabGroup } from './types'
import { reorder } from './tabreorder'

/** グループ操作に必要なタブ情報。 */
export type Grouped = { id: string; groupId?: string; pinned?: boolean }

/** テーマに応じて切り替わる CSS 変数名を色として保存する。 */
export const GROUP_COLORS = ['var(--clay)', 'var(--diff-add)', 'var(--clay-soft)'] as const

function stripGroupId<T extends Grouped>(t: T): T {
  const { groupId: _drop, ...rest } = t
  return rest as T
}

function stripPinned<T extends Grouped>(t: T): T {
  const { pinned: _drop, ...rest } = t
  return rest as T
}

/** 固定タブと通常タブの境界を返す。 */
function pinBoundary<T extends Grouped>(tabs: T[]): number {
  const i = tabs.findIndex((t) => !t.pinned)
  return i === -1 ? tabs.length : i
}

/** KAN-53 固定と解除を切り替え、固定時はグループから外す。 */
export function setPinned<T extends Grouped>(tabs: T[], tabId: string, pinned: boolean): T[] {
  const idx = tabs.findIndex((t) => t.id === tabId)
  if (idx === -1 || !!tabs[idx].pinned === pinned) return tabs

  const rest = [...tabs.slice(0, idx), ...tabs.slice(idx + 1)]
  const at = pinBoundary(rest)
  const moved = pinned ? { ...stripGroupId(tabs[idx]), pinned: true } : stripPinned(tabs[idx])
  return [...rest.slice(0, at), moved, ...rest.slice(at)]
}

/** 新しいグループを作る。色は省略できる。 */
export function newGroup(
  name: string,
  existingGroups: readonly TabGroup[] = [],
  color?: string,
): TabGroup {
  return {
    id: crypto.randomUUID(),
    name,
    color: color ?? GROUP_COLORS[existingGroups.length % GROUP_COLORS.length],
    collapsed: false,
  }
}

/** グループの範囲を終端を含まない区間で返す。 */
export function groupRun<T extends Grouped>(tabs: T[], groupId: string): { start: number; end: number } | null {
  let start = -1
  let end = -1
  for (let i = 0; i < tabs.length; i++) {
    if (tabs[i].groupId === groupId) {
      if (start === -1) start = i
      end = i
    }
  }
  return start === -1 ? null : { start, end: end + 1 }
}

/** KAN-53 タブを指定グループに所属させ、連続する位置へ移す。 */
export function addToGroup<T extends Grouped>(tabs: T[], tabId: string, groupId: string): T[] {
  const idx = tabs.findIndex((t) => t.id === tabId)
  if (idx === -1 || tabs[idx].pinned) return tabs

  const oldGroupId = tabs[idx].groupId
  const rest = [...tabs.slice(0, idx), ...tabs.slice(idx + 1)]
  const targetRun = groupRun(rest, groupId)

  let insertAt: number
  if (targetRun !== null) {
    insertAt = targetRun.end
  } else {
    const oldRun = oldGroupId !== undefined ? groupRun(rest, oldGroupId) : null
    insertAt = oldRun !== null && oldRun.start < idx && idx < oldRun.end ? oldRun.end : idx
  }

  const tagged = { ...tabs[idx], groupId }
  return [...rest.slice(0, insertAt), tagged, ...rest.slice(insertAt)]
}

/** 所属を解除してタブをグループの外に移す。 */
export function removeFromGroup<T extends Grouped>(tabs: T[], tabId: string): T[] {
  const idx = tabs.findIndex((t) => t.id === tabId)
  if (idx === -1) return tabs
  const groupId = tabs[idx].groupId
  if (groupId === undefined) return tabs

  const rest = [...tabs.slice(0, idx), ...tabs.slice(idx + 1)]
  const run = groupRun(rest, groupId)
  const insertAt = run === null ? idx : run.end
  const untagged = stripGroupId(tabs[idx])
  return [...rest.slice(0, insertAt), untagged, ...rest.slice(insertAt)]
}

function updateGroup(groups: TabGroup[], groupId: string, patch: (g: TabGroup) => TabGroup): TabGroup[] {
  const idx = groups.findIndex((g) => g.id === groupId)
  if (idx === -1) return groups
  const next = [...groups]
  next[idx] = patch(groups[idx])
  return next
}

export function renameGroup(groups: TabGroup[], groupId: string, name: string): TabGroup[] {
  return updateGroup(groups, groupId, (g) => ({ ...g, name }))
}

export function setCollapsed(groups: TabGroup[], groupId: string, collapsed: boolean): TabGroup[] {
  return updateGroup(groups, groupId, (g) => ({ ...g, collapsed }))
}

export function recolorGroup(groups: TabGroup[], groupId: string, color: string): TabGroup[] {
  return updateGroup(groups, groupId, (g) => ({ ...g, color }))
}

/** タブを残してグループだけを削除する。 */
export function deleteGroup<T extends Grouped>(
  groups: TabGroup[],
  tabs: T[],
  groupId: string,
): { groups: TabGroup[]; tabs: T[] } {
  if (!groups.some((g) => g.id === groupId)) return { groups, tabs }
  const nextGroups = groups.filter((g) => g.id !== groupId)
  const hasMembers = tabs.some((t) => t.groupId === groupId)
  const nextTabs = hasMembers ? tabs.map((t) => (t.groupId === groupId ? stripGroupId(t) : t)) : tabs
  return { groups: nextGroups, tabs: nextTabs }
}

/** タブ列の連続区間と所属グループの組。 */
export interface Segment<T extends Grouped> {
  group: TabGroup | null
  tabs: T[]
}

/** 表示用に連続区間へ分割する。順序の修復は normalize で行う。 */
export function segments<T extends Grouped>(tabs: T[], groups: TabGroup[]): Segment<T>[] {
  const byId = new Map(groups.map((g) => [g.id, g] as const))
  const result: Segment<T>[] = []
  for (const tab of tabs) {
    const group = tab.groupId !== undefined ? (byId.get(tab.groupId) ?? null) : null
    const current = result[result.length - 1]
    if (current && current.group === group) current.tabs.push(tab)
    else result.push({ group, tabs: [tab] })
  }
  return result
}

/** 固定タブを先頭に集め、同じグループのタブを連続させる。 */
export function normalize<T extends Grouped>(tabs: T[], groups: TabGroup[]): T[] {
  const validIds = new Set(groups.map((g) => g.id))
  const cleaned = tabs.map((t) =>
    t.groupId !== undefined && (t.pinned || !validIds.has(t.groupId)) ? stripGroupId(t) : t,
  )
  const partitioned = cleaned.some((t) => t.pinned)
    ? [...cleaned.filter((t) => t.pinned), ...cleaned.filter((t) => !t.pinned)]
    : cleaned

  const placed = new Set<string>()
  const result: T[] = []
  for (const tab of partitioned) {
    if (placed.has(tab.id)) continue
    result.push(tab)
    placed.add(tab.id)
    if (tab.groupId !== undefined) {
      for (const other of partitioned) {
        if (other.groupId === tab.groupId && !placed.has(other.id)) {
          result.push(other)
          placed.add(other.id)
        }
      }
    }
  }

  // 順序と要素が同じなら元の配列を返す。
  return result.length === tabs.length && result.every((t, i) => t === tabs[i]) ? tabs : result
}

/** KAN-52 グループをひとまとまりで取り出して指定位置に挿入する。 */
export function moveGroupRun<T extends Grouped>(tabs: T[], groupId: string, insert: number): T[] {
  const members = tabs.filter((t) => t.groupId === groupId)
  if (members.length === 0) return tabs
  const rest = tabs.filter((t) => t.groupId !== groupId)

  let at = Math.max(pinBoundary(rest), Math.min(insert, rest.length))
  for (const gid of new Set(rest.map((t) => t.groupId))) {
    if (gid === undefined) continue
    const run = groupRun(rest, gid)!
    if (run.start < at && at < run.end) {
      at = at - run.start < run.end - at ? run.start : run.end
      break
    }
  }
  return [...rest.slice(0, at), ...members, ...rest.slice(at)]
}

/** KAN-53 並べ替え後の位置に応じてグループ所属も変更する。 */
export function reorderWithGroups<T extends Grouped>(tabs: T[], from: number, insert: number): T[] {
  if (from < 0 || from >= tabs.length) return tabs

  const rest = [...tabs.slice(0, from), ...tabs.slice(from + 1)]
  // 移動対象を除いた配列の範囲内に挿入位置を収める。
  const boundary = pinBoundary(rest)
  const [lo, hi] = tabs[from].pinned ? [0, boundary] : [boundary, rest.length]
  const clampedInsert = Math.max(lo, Math.min(insert, hi))

  const candidateGroupIds = new Set<string>()
  if (!tabs[from].pinned) for (const t of rest) if (t.groupId !== undefined) candidateGroupIds.add(t.groupId)

  const touching = [...candidateGroupIds].filter((gid) => {
    const run = groupRun(rest, gid)
    return run !== null && run.start <= clampedInsert && clampedInsert <= run.end
  })
  const nextGroupId = touching.length === 1 ? touching[0] : undefined

  const moved = reorder(tabs, from, clampedInsert)
  const dragged = moved[clampedInsert]
  const patched =
    nextGroupId === undefined
      ? dragged.groupId === undefined
        ? dragged
        : stripGroupId(dragged)
      : { ...dragged, groupId: nextGroupId }

  return [...moved.slice(0, clampedInsert), patched, ...moved.slice(clampedInsert + 1)]
}
