import { describe, it, expect } from 'vitest'
import { applyClaudeEvent } from '../src/renderer/claudestate'

// Deliberately parallel to test/ptystatus.test.ts, the file this one is
// modeled on (see the module doc in src/renderer/claudestate.ts).
describe('applyClaudeEvent', () => {
  it('records a reported state', () => {
    const m = applyClaudeEvent(new Map(), { id: 'a', kind: 'state', source: 'ipc', state: 'working' })
    expect(m.get('a')).toBe('working')
  })

  it('every reported state overwrites the previous one', () => {
    let m = applyClaudeEvent(new Map(), { id: 'a', kind: 'state', source: 'ipc', state: 'working' })
    m = applyClaudeEvent(m, { id: 'a', kind: 'state', source: 'ipc', state: 'awaiting-input' })
    expect(m.get('a')).toBe('awaiting-input')
    m = applyClaudeEvent(m, { id: 'a', kind: 'state', source: 'ipc', state: 'done' })
    expect(m.get('a')).toBe('done')
  })

  // The fold-in this whole module exists for: `CH.claudeState` never carries
  // 'exited' (a dead process cannot POST its own death — see the CH.claudeState
  // comment in shared/ipc.ts), so this is the ONLY path that ever reaches it.
  it('an exit reaches stopped even with no prior state at all', () => {
    // The agentSpawned / no-hooks / disableAllHooks case (design doc §2.7): a
    // Claude tab that never got a single hook event still has to become
    // 'exited' the moment its process actually exits, or it sits on "unknown"
    // forever instead of "definitely dead".
    const m = applyClaudeEvent(new Map(), { id: 'a', kind: 'exit' })
    expect(m.get('a')).toBe('exited')
  })

  it('marks stopped on exit and a later state cannot revive it', () => {
    let m = applyClaudeEvent(new Map(), { id: 'a', kind: 'state', source: 'ipc', state: 'working' })
    m = applyClaudeEvent(m, { id: 'a', kind: 'exit' })
    expect(m.get('a')).toBe('exited')
    // A late hook racing the exit (or replaying) must not un-kill the tab.
    m = applyClaudeEvent(m, { id: 'a', kind: 'state', source: 'ipc', state: 'working' })
    expect(m.get('a')).toBe('exited')
  })

  it('returns the same Map reference when nothing changes, so a consumer skips re-render', () => {
    const m1 = applyClaudeEvent(new Map(), { id: 'a', kind: 'state', source: 'ipc', state: 'working' })
    const m2 = applyClaudeEvent(m1, { id: 'a', kind: 'state', source: 'ipc', state: 'working' })
    expect(m2).toBe(m1)
  })

  it('a second pty is unaffected by the first', () => {
    let m = applyClaudeEvent(new Map(), { id: 'a', kind: 'state', source: 'ipc', state: 'awaiting-input' })
    m = applyClaudeEvent(m, { id: 'b', kind: 'exit' })
    expect(m.get('a')).toBe('awaiting-input')
    expect(m.get('b')).toBe('exited')
  })
})

describe('#15 Orca のタブの状態', () => {
  type Ev = Parameters<typeof applyClaudeEvent>[1]
  const run = (...evs: Omit<Ev, 'id'>[]) =>
    evs.reduce((m, ev) => applyClaudeEvent(m, { id: 'a', ...ev } as Ev), new Map()).get('a')
  const state = (s: string) => ({ kind: 'state', source: 'ipc', state: s }) as Omit<Ev, 'id'>

  it('異常終了は正常終了と区別する', () => {
    expect(run({ kind: 'exit', code: 0 } as Omit<Ev, 'id'>)).toBe('exited')
    expect(run({ kind: 'exit', code: 1 } as Omit<Ev, 'id'>)).toBe('crashed')
  })

  it('起動直後の ready は、すでに届いた状態を上書きしない', () => {
    expect(run(state('ready'))).toBe('ready')
    expect(run(state('working'), state('ready'))).toBe('working')
  })

  it('待機の通知は、処理中のままなら完了にし、失敗の表示は残す', () => {
    expect(run(state('working'), state('idle'))).toBe('done')
    expect(run(state('failed'), state('idle'))).toBe('failed')
    expect(run(state('done'), state('idle'))).toBe('done')
    expect(run(state('ready'), state('idle'))).toBe('idle')
  })

  it('OSC の待機は、会話の開始時に確認を終えただけでも届く', () => {
    expect(run(state('awaiting-input'), { kind: 'state', source: 'codex', state: 'idle' } as Omit<Ev, 'id'>)).toBe('idle')
  })

  it('処理中の Codex が完了を通知せず待機に戻った場合は中断として表示する', () => {
    expect(run(state('working'), { kind: 'state', source: 'codex', state: 'idle' } as Omit<Ev, 'id'>)).toBe('failed')
  })

  it('時間がたつと完了と失敗は待機になり、処理中は変わらない', () => {
    expect(run(state('done'), { kind: 'expire' })).toBe('idle')
    expect(run(state('failed'), { kind: 'expire' })).toBe('idle')
    expect(run(state('working'), { kind: 'expire' })).toBe('working')
  })
})
