import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentState } from '../shared/types'

/** #15 Orca と同じく、完了と失敗の表示はこの時間がたつと待機に戻す。 */
export const STALE_MS = 30 * 60 * 1000
type Event =
  | { id: string; kind: 'state'; source: 'ipc' | 'codex' | 'antigravity'; state: AgentState }
  | { id: string; kind: 'exit'; code?: number }
  | { id: string; kind: 'expire' }

const busy = (s: AgentState | undefined): boolean => s === 'working' || s === 'awaiting-input'

/** #15 OSC 7501 の状態を、端末で起動したエージェントから受け取る。 */
export function stateFromOsc(data: string, kind: 'codex' | 'antigravity'): AgentState | undefined {
  const fields = data.split(':')
  if (!fields.includes(`app=${kind}`)) return undefined
  switch (fields.find((field) => field.startsWith('state='))) {
    case 'state=idle': return 'idle'
    case 'state=working': return 'working'
    case 'state=blocked': return 'awaiting-input'
    case 'state=done': return 'done'
    case 'state=error': return 'failed'
  }
}

function nextState(cur: AgentState | undefined, ev: Event): AgentState | undefined {
  if (cur === 'exited' || cur === 'crashed') return cur // 終了後は変更しない。
  switch (ev.kind) {
    case 'exit':
      return ev.code ? 'crashed' : 'exited'
    case 'expire':
      return cur === 'done' || cur === 'failed' ? 'idle' : cur
  }
  if (ev.state === 'ready') return cur ?? 'ready'
  if (ev.state === 'idle') {
    if (cur === 'done' || cur === 'failed') return cur
    // Codex は実行中のターンを Esc で中断すると、done を送らず idle に戻る。
    if (ev.source === 'codex' && cur === 'working') return 'failed'
    // Claude の idle_prompt は完了通知を受け取れなかった場合の回復にも使う。
    return ev.source === 'ipc' && busy(cur) ? 'done' : 'idle'
  }
  return ev.state
}

/** 変化がなければ同じマップを返し、終了状態もここで扱う。 */
export function applyClaudeEvent(prev: Map<string, AgentState>, ev: Event): Map<string, AgentState> {
  const cur = prev.get(ev.id)
  const next = nextState(cur, ev)
  if (next === undefined || next === cur) return prev
  const m = new Map(prev)
  m.set(ev.id, next)
  return m
}

/** KAN-74 端末 ID ごとの状態。未登録は状態を追えない端末。 */
export function useClaudeState() {
  const [map, setMap] = useState<Map<string, AgentState>>(new Map())
  const current = useRef(map)
  const expiry = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const dispatch = useCallback((event: Event) => {
    const next = applyClaudeEvent(current.current, event)
    if (next === current.current) return
    current.current = next
    setMap(next)

    const { id } = event
    const timers = expiry.current
    clearTimeout(timers.get(id))
    timers.delete(id)
    const state = next.get(id)
    if (state === 'done' || state === 'failed') {
      timers.set(id, setTimeout(() => dispatch({ id, kind: 'expire' }), STALE_MS))
    }
  }, [])
  const report = useCallback((id: string, state: AgentState, source: 'codex' | 'antigravity') => {
    dispatch({ id, kind: 'state', source, state })
  }, [dispatch])

  useEffect(() => {
    const timers = expiry.current
    const offState = window.api.onClaudeState((id, state) => dispatch({ id, kind: 'state', source: 'ipc', state }))
    // 端末終了後に処理中の表示を残さない。
    const offExit = window.api.onPtyExit((id, code) => dispatch({ id, kind: 'exit', code }))
    return () => {
      offState()
      offExit()
      timers.forEach(clearTimeout)
      timers.clear()
    }
  }, [dispatch])

  return [map, report] as const
}
