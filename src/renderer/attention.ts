/** KAN-78 デスクトップとタスクバーに未読を表示する条件。 */

import type { ClaudeState } from '../shared/types'

/** KAN-56 タブの入力待ち表示と同じ判定に揃える。 */
export function attentionNeeded(
  states: ReadonlyMap<string, ClaudeState>,
  focused: boolean,
  visiblePtyId: string | null,
): boolean {
  for (const [ptyId, state] of states) {
    if (state !== 'awaiting-input') continue
    if (focused && ptyId === visiblePtyId) continue
    return true
  }
  return false
}
