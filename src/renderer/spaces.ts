/** KAN-45 スペース操作の純粋関数。React と IPC には依存しない。 */

import { reorder } from '../shared/tabreorder'
import type { SpaceColor } from '../shared/types'

/** KAN-43 スペースの操作に必要な最小限の型。 */
export type Spaced = {
  id: string
  name: string
  tabIds: string[]
  activeTabId?: string
  /** KAN-57 未指定は固定なし。 */
  pinned?: boolean
  /** KAN-84 未指定は色なし。 */
  color?: SpaceColor
}

/** 新しい空のスペースを作る。 */
function blank<T extends Spaced>(name: string): T {
  return { id: crypto.randomUUID(), name, tabIds: [], layout: null } as unknown as T
}

function stripActiveTab<T extends Spaced>(s: T): T {
  const { activeTabId: _drop, ...rest } = s
  return rest as T
}

function replaceAt<T>(list: readonly T[], index: number, value: T): T[] {
  const next = [...list]
  next[index] = value
  return next
}

/** 所属から対象タブを除き、選択位置と重複を修正する。 */
function withoutTab<T extends Spaced>(s: T, tabId: string): T {
  const pos = s.tabIds.indexOf(tabId)
  if (pos === -1) return s
  const tabIds = s.tabIds.filter((id) => id !== tabId)
  const nextActive = s.activeTabId === tabId ? (tabIds[pos] ?? tabIds[pos - 1]) : s.activeTabId
  return nextActive === undefined ? stripActiveTab({ ...s, tabIds }) : { ...s, tabIds, activeTabId: nextActive }
}

/** 空のスペースを末尾に追加し、新しい ID も返す。 */
export function createSpace<T extends Spaced>(spaces: readonly T[], name: string): { spaces: T[]; id: string } {
  const created = blank<T>(name)
  return { spaces: [...spaces, created], id: created.id }
}

/** 未知の ID なら同じ参照を返す。 */
export function renameSpace<T extends Spaced>(spaces: readonly T[], spaceId: string, name: string): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  return replaceAt(spaces, i, { ...spaces[i], name })
}

/** KAN-57 スペースの固定を切り替える。保護対象はスペースの削除のみ。 */
export function setSpacePinned<T extends Spaced>(spaces: readonly T[], spaceId: string, pinned: boolean): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  if (!!spaces[i].pinned === pinned) return spaces as T[]
  if (!pinned) {
    const { pinned: _drop, ...rest } = spaces[i]
    return replaceAt(spaces, i, rest as T)
  }
  return replaceAt(spaces, i, { ...spaces[i], pinned: true })
}

/** KAN-84 スペースの色を設定または解除する。未知の ID なら変更しない。 */
export function setSpaceColor<T extends Spaced>(
  spaces: readonly T[],
  spaceId: string,
  color: SpaceColor | undefined,
): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  if (color === undefined) {
    const { color: _drop, ...rest } = spaces[i]
    return replaceAt(spaces, i, rest as T)
  }
  return replaceAt(spaces, i, { ...spaces[i], color })
}

/** KAN-81 固定済みを先に、それぞれ元の順序で並べる。 */
export function orderSpaces<T extends Spaced>(spaces: readonly T[]): T[] {
  return [...spaces.filter((s) => s.pinned), ...spaces.filter((s) => !s.pinned)]
}

/** KAN-57 スペースを削除し、終了対象のタブ ID を呼び出し元に返す。 */
export function deleteSpace<T extends Spaced>(
  spaces: readonly T[],
  activeSpaceId: string,
  spaceId: string,
):
  | { ok: true; spaces: T[]; activeSpaceId: string; closedTabIds: string[] }
  | { ok: false; reason: 'NO_SUCH_SPACE' | 'PINNED' | 'LAST_SPACE' } {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return { ok: false, reason: 'NO_SUCH_SPACE' }
  if (spaces[i].pinned) return { ok: false, reason: 'PINNED' }
  if (spaces.length <= 1) return { ok: false, reason: 'LAST_SPACE' }

  const closedTabIds = [...spaces[i].tabIds]
  const next = spaces.filter((_, k) => k !== i)
  const nextActiveSpaceId =
    spaceId === activeSpaceId
      ? (next[i] ?? next[i - 1]).id
      : next.some((s) => s.id === activeSpaceId)
        ? activeSpaceId
        : next[0].id
  return { ok: true, spaces: next, activeSpaceId: nextActiveSpaceId, closedTabIds }
}

/** 切り替え先と前回の選択タブを解決する。 */
export function switchSpace<T extends Spaced>(
  spaces: readonly T[],
  activeSpaceId: string,
  targetId: string,
): { activeSpaceId: string; tabIds: string[]; activeTabId?: string } {
  const s =
    spaces.find((x) => x.id === targetId) ?? spaces.find((x) => x.id === activeSpaceId) ?? spaces[0] ?? null
  if (s === null) return { activeSpaceId, tabIds: [] }
  return { activeSpaceId: s.id, tabIds: [...s.tabIds], activeTabId: s.activeTabId }
}

/** 所属するタブだけをそのスペースの選択対象として記録する。 */
export function setActiveTab<T extends Spaced>(spaces: readonly T[], spaceId: string, tabId: string): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  if (!spaces[i].tabIds.includes(tabId)) return spaces as T[]
  if (spaces[i].activeTabId === tabId) return spaces as T[]
  return replaceAt(spaces, i, { ...spaces[i], activeTabId: tabId })
}

/** 他のスペースから外して指定先の末尾に追加する。 */
export function addTabToSpace<T extends Spaced>(spaces: readonly T[], spaceId: string, tabId: string): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  if (spaces[i].tabIds.includes(tabId)) return spaces as T[]

  const evicted = spaces.map((s, k) => (k === i ? s : withoutTab(s, tabId)))
  const target = evicted[i]
  return replaceAt(evicted, i, {
    ...target,
    tabIds: [...target.tabIds, tabId],
    activeTabId: target.activeTabId ?? tabId,
  })
}

/** 指定した所属からタブを外す。別スペースへの移動は追加処理に任せる。 */
export function removeTabFromSpace<T extends Spaced>(spaces: readonly T[], spaceId: string, tabId: string): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  const next = withoutTab(spaces[i], tabId)
  if (next === spaces[i]) return spaces as T[]
  return replaceAt(spaces, i, next)
}

/** 同じスペース内で挿入位置にタブを移す。 */
export function reorderInSpace<T extends Spaced>(
  spaces: readonly T[],
  spaceId: string,
  from: number,
  insert: number,
): T[] {
  const i = spaces.findIndex((s) => s.id === spaceId)
  if (i === -1) return spaces as T[]
  const { tabIds } = spaces[i]
  if (from < 0 || from >= tabIds.length) return spaces as T[]
  const clamped = Math.max(0, Math.min(insert, tabIds.length - 1))
  if (clamped === from) return spaces as T[]
  return replaceAt(spaces, i, { ...spaces[i], tabIds: reorder(tabIds, from, clamped) })
}
