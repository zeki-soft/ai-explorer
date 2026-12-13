/** スペースメニューの判定処理を表示から分離する。 */

import type { ClaudeState, TerminalKind } from '../shared/types'
import { formatMods, type Mods } from './keys'

/** 入力待ち判定に必要な最小限のタブ情報。 */
export type ClaudeMember = { terminalKind?: TerminalKind; ptyId?: string }

/** KAN-76 所属タブのどれかが入力待ちかを判定する。 */
export function spaceNeedsInput(
  members: readonly ClaudeMember[],
  claudeState: ReadonlyMap<string, ClaudeState>,
): boolean {
  return members.some(
    (t) => t.terminalKind === 'claude' && t.ptyId !== undefined && claudeState.get(t.ptyId) === 'awaiting-input',
  )
}

/** KAN-82 未固定の先頭9件に区分内の番号を割り当てる。 */
export function acceleratorLabel(index: number, mods: Mods): string | null {
  if (index < 0 || index >= 9) return null
  return `${formatMods(mods)}+${index + 1}`
}

/** KAN-57 最後のスペースと固定スペースは削除できない。 */
export function canDeleteSpace(spaceCount: number, pinned?: boolean): boolean {
  return spaceCount > 1 && !pinned
}

/** 上下キーで移動する次の項目の位置。 */
export function nextFocusIndex(current: number, key: 'ArrowDown' | 'ArrowUp', count: number): number {
  if (count === 0) return -1
  if (current === -1) return key === 'ArrowDown' ? 0 : count - 1
  return key === 'ArrowDown' ? (current + 1) % count : (current - 1 + count) % count
}
