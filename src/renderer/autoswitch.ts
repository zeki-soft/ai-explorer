import type { ClaudeState, Settings } from '../shared/types'
import { enteredAwaitingInput } from './notify'

/** KAN-80 自動切り替えの判定を副作用から分離する。 */

/** キー入力後に切り替えを抑える時間。 */
export const TYPING_SUPPRESS_MS = 1500

/** 端末内部の非表示入力欄も入力中の判定対象にする。 */
export function isTypingActive(
  onTypingSurface: boolean,
  lastInputAt: number,
  now: number,
  windowMs = TYPING_SUPPRESS_MS,
): boolean {
  return onTypingSurface && now - lastInputAt < windowMs
}

/** 自動切り替えに必要な現在のタブ情報。 */
export interface AutoSwitchFocus {
  /** 文字入力中の抑止条件。 */
  typingActive: boolean
  /** 表示中の Claude の状態。報告がなければ未定義。 */
  activeState: ClaudeState | undefined
}

/** KAN-80 切り替え条件を一括判定し、状態変化による往復を避ける。 */
export function shouldAutoSwitch(
  state: { prev: ClaudeState | undefined; next: ClaudeState },
  settings: Pick<Settings, 'autoSwitchOnInput'>,
  focus: AutoSwitchFocus,
): boolean {
  if (!settings.autoSwitchOnInput) return false
  if (!enteredAwaitingInput(state.prev, state.next)) return false
  if (focus.typingActive) return false
  if (focus.activeState === 'awaiting-input') return false
  return true
}
