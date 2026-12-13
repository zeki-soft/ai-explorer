import { useEffect, useState } from 'react'
import type { ClaudeState } from '../shared/types'

/** KAN-74 端末の出力量ではなくフックが通知した状態を使う。 */

type Event = { id: string; kind: 'state'; state: ClaudeState } | { id: string; kind: 'exit' }

/** 変化がなければ同じマップを返し、終了状態もここで扱う。 */
export function applyClaudeEvent(prev: Map<string, ClaudeState>, ev: Event): Map<string, ClaudeState> {
  if (prev.get(ev.id) === 'stopped') return prev // 終了後は変更しない。
  const next: ClaudeState = ev.kind === 'exit' ? 'stopped' : ev.state
  if (next === prev.get(ev.id)) return prev
  const m = new Map(prev)
  m.set(ev.id, next)
  return m
}

/** KAN-74 端末 ID ごとの状態。未登録は不明として扱う。 */
export function useClaudeState(): Map<string, ClaudeState> {
  const [map, setMap] = useState<Map<string, ClaudeState>>(new Map())

  useEffect(() => {
    const offState = window.api.onClaudeState((id, state) =>
      setMap((m) => applyClaudeEvent(m, { id, kind: 'state', state })),
    )
    // 端末終了後に処理中の表示を残さない。
    const offExit = window.api.onPtyExit((id) => setMap((m) => applyClaudeEvent(m, { id, kind: 'exit' })))
    return () => {
      offState()
      offExit()
    }
  }, [])

  return map
}
