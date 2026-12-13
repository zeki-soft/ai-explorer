// #15 Antigravity の状態の変換と、中断の検出。
import { describe, expect, it } from 'vitest'
import { wasCancelled } from '../src/main/antigravity'
import { stateFromOsc } from '../src/renderer/claudestate'

describe('stateFromOsc', () => {
  it.each([
    ['working', 'working'],
    ['blocked', 'awaiting-input'],
    ['done', 'done'],
    ['error', 'failed'],
    ['idle', 'idle'],
  ])('%s → %s', (state, expected) => {
    expect(stateFromOsc(`state=${state}:app=antigravity`, 'antigravity')).toBe(expected)
    expect(stateFromOsc(`state=${state}:app=codex`, 'codex')).toBe(expected)
  })

  it('質問への回答待ちを入力待ちにする', () => {
    expect(stateFromOsc('app=antigravity:state=blocked:kind=question', 'antigravity'))
      .toBe('awaiting-input')
  })

  it('ほかのアプリの通知や未対応の状態は無視する', () => {
    expect(stateFromOsc('state=working:app=codex', 'antigravity')).toBeUndefined()
    expect(stateFromOsc('state=clear:app=antigravity', 'antigravity')).toBeUndefined()
    expect(stateFromOsc('?', 'antigravity')).toBeUndefined()
  })
})

describe('中断の検出', () => {
  const id = 'fb5955e1-026d-4012-83b8-ecf25eadefa1'
  const line = `I1213 18:30:57.853730 6874 conversation_manager.go:2992] Cancelling in-progress response for conversation ${id}\n`

  it('表示中の会話の中断だけを見つける', () => {
    expect(wasCancelled(line, id)).toBe(true)
    expect(wasCancelled(line, '00000000-0000-0000-0000-000000000000')).toBe(false)
    expect(wasCancelled(`Streaming conversation ${id}\n`, id)).toBe(false)
  })
})
