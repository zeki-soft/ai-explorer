/** KAN-57 閉じたとき失われる作業を判定する。シェルの未送信文字列は検出できない。 */

import type { AgentState, PtyStatus, TabView, TerminalKind } from '../shared/types'

export type CloseRisk = 'none' | 'claude' | 'codex' | 'antigravity' | 'shell'

/** 中断して失うターンがない状態。 */
const RESTING: ReadonlySet<AgentState> = new Set(['done', 'idle', 'failed', 'exited', 'crashed'])

/** 判定に必要なタブ情報だけを受け取る。 */
export type Closeable = {
  view: TabView
  terminalKind?: TerminalKind
  ptyId?: string
  pinned?: boolean
}

/** KAN-73 状態マップのキーにはタブ ID ではなく端末 ID を使う。 */
export function closeRisk(
  t: Closeable,
  status: ReadonlyMap<string, PtyStatus>,
  claudeState: ReadonlyMap<string, AgentState> = new Map(),
  busy: ReadonlyMap<string, boolean> = new Map(),
): CloseRisk {
  if (t.view !== 'terminal' || !t.ptyId) return 'none'
  if (status.get(t.ptyId) === 'stopped') return 'none'
  if (t.terminalKind === 'shell') return busy.get(t.ptyId) === false ? 'none' : 'shell'
  if (t.terminalKind === 'codex' || t.terminalKind === 'antigravity') return t.terminalKind
  const state = claudeState.get(t.ptyId)
  return state && RESTING.has(state) ? 'none' : 'claude'
}

/** 進行中の作業を種類別に数える。該当なしなら空文字。 */
const phraseOf = (risks: readonly CloseRisk[]): string => {
  const c = risks.filter((r) => r === 'claude').length
  const x = risks.filter((r) => r === 'codex').length
  const a = risks.filter((r) => r === 'antigravity').length
  const s = risks.filter((r) => r === 'shell').length
  const parts: string[] = []
  if (c) parts.push(`${c} 個は Claude セッションが実行中`)
  if (x) parts.push(`${x} 個は Codex セッションが実行中`)
  if (a) parts.push(`${a} 個は Antigravity セッションが実行中`)
  if (s) parts.push(`${s} 個はターミナルが動作中`)
  return parts.join('、')
}

/** まとめて閉じる場合の確認文。リスクがなければ確認不要。 */
export function closeReason(risks: readonly CloseRisk[]): string | null {
  const live = risks.filter((r) => r !== 'none')
  if (!live.length) return null
  if (risks.length === 1 && (live[0] === 'codex' || live[0] === 'antigravity'))
    return `この ${live[0] === 'codex' ? 'Codex' : 'Antigravity'} セッションはまだ実行中です。タブを閉じると現在の処理が中断され、スクロールバックは保存されません。`
  if (risks.length === 1)
    return live[0] === 'claude'
      ? 'この Claude セッションはまだ実行中です。タブを閉じると現在のターンが中断され、スクロールバックは保存されません。'
      : 'このターミナルはまだ動作中です。タブを閉じると終了し、このシェルの内容はどこにも保存されません。'
  return `${risks.length} 個のタブを閉じますか? ${phraseOf(risks)}です — その作業はどこにも保存されません。`
}

/** KAN-66 スペース間移動で確認が必要な場合だけ理由を返す。 */
export function moveTabReason(grouped: boolean): string | null {
  return grouped
    ? 'このタブは現在のグループから外され、そのワークスペースに移動されます。'
    : null
}

/** KAN-57 スペース削除時は固定タブと進行中の作業も明示する。 */
export function deleteSpaceReason(
  name: string, tabCount: number, risks: readonly CloseRisk[], pinnedCount: number,
): string {
  const base = `«${name}» を削除し、その ${tabCount} 個のタブを閉じますか?`
  const p = phraseOf(risks)
  const clauses = [
    ...(p ? [`${p}で、その作業はどこにも保存されません。`] : []),
    ...(pinnedCount > 0
      ? [`${pinnedCount} 個がピン留めされています — ワークスペースを削除すると、それらも閉じられます。`]
      : []),
  ]
  return clauses.length ? `${base} ${clauses.join(' ')}` : base
}
