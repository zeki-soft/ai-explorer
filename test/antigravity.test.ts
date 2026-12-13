import { describe, it, expect, afterEach } from 'vitest'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AntigravityLogWatcher, antigravityLogPath, hasConversation, lastConversationId, sweepStaleLogs,
} from '../src/main/antigravity'

const ID_A = 'af4af1ae-44ba-4d7f-9a9d-310c48ac9533'
const ID_B = 'c8df2c7a-a2cb-4ee2-82c6-892d92e6ef79'
/** agy が実際にログへ書く行の形。 */
const streaming = (id: string) =>
  `I1213 17:28:51.376978       1 conversation_manager.go:1811] Streaming conversation ${id}\n`
const created = (id: string) =>
  `I1213 17:28:51.376440       1 server.go:1432] Created conversation ${id} (backend=BACKEND_TYPE_UNSPECIFIED)\n`

const dirs: string[] = []
const watchers: AntigravityLogWatcher[] = []
afterEach(() => {
  for (const w of watchers.splice(0)) w.dispose()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const newDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'agy-'))
  dirs.push(d)
  return d
}
const newWatcher = () => {
  const found: [string, string][] = []
  const w = new AntigravityLogWatcher((pty, id) => found.push([pty, id]))
  watchers.push(w)
  return { w, found }
}

describe('lastConversationId', () => {
  it('returns the conversation opened last', () => {
    expect(lastConversationId(created(ID_A) + streaming(ID_A) + streaming(ID_B))).toBe(ID_B)
  })
  it('ignores lines that only mention a conversation', () => {
    expect(lastConversationId(created(ID_A))).toBeUndefined()
    expect(lastConversationId('Streaming conversation not-an-id\n')).toBeUndefined()
  })
})

describe('hasConversation', () => {
  it('looks for the saved conversation database', () => {
    const d = newDir()
    mkdirSync(join(d, 'conversations'))
    writeFileSync(join(d, 'conversations', `${ID_A}.db`), '')
    expect(hasConversation(ID_A, d)).toBe(true)
    expect(hasConversation(ID_B, d)).toBe(false)
  })
})

describe('antigravityLogPath', () => {
  it('gives each terminal its own file in a folder that exists', () => {
    const d = join(newDir(), 'nested')
    const p = antigravityLogPath('pty-1', d)
    expect(p).toBe(join(d, 'pty-1.log'))
    expect(existsSync(d)).toBe(true)
  })
})

describe('AntigravityLogWatcher', () => {
  it('waits until agy creates the log, then reports the conversation once', () => {
    const log = join(newDir(), 'p1.log')
    const { w, found } = newWatcher()
    w.add('p1', log)
    w.scan()
    expect(found).toEqual([])
    writeFileSync(log, 'I1213 starting\n' + created(ID_A) + streaming(ID_A))
    w.scan()
    w.scan()
    expect(found).toEqual([['p1', ID_A]])
  })

  it('reports a switch to another conversation in the same terminal', () => {
    const log = join(newDir(), 'p1.log')
    const { w, found } = newWatcher()
    writeFileSync(log, streaming(ID_A))
    w.add('p1', log)
    w.scan()
    appendFileSync(log, streaming(ID_B))
    w.scan()
    expect(found).toEqual([['p1', ID_A], ['p1', ID_B]])
  })

  it('does not report the conversation it resumed', () => {
    const log = join(newDir(), 'p1.log')
    const { w, found } = newWatcher()
    writeFileSync(log, streaming(ID_A))
    w.add('p1', log, ID_A)
    w.scan()
    expect(found).toEqual([])
  })

  it('reads a line that was only half written on the previous scan', () => {
    const log = join(newDir(), 'p1.log')
    const { w, found } = newWatcher()
    const line = streaming(ID_A)
    writeFileSync(log, line.slice(0, 80))
    w.add('p1', log)
    w.scan()
    expect(found).toEqual([])
    appendFileSync(log, line.slice(80))
    w.scan()
    expect(found).toEqual([['p1', ID_A]])
  })

  it('keeps terminals apart and deletes the log of a closed one', () => {
    const d = newDir()
    const { w, found } = newWatcher()
    writeFileSync(join(d, 'p1.log'), streaming(ID_A))
    writeFileSync(join(d, 'p2.log'), streaming(ID_B))
    w.add('p1', join(d, 'p1.log'))
    w.add('p2', join(d, 'p2.log'))
    w.scan()
    expect(found).toEqual([['p1', ID_A], ['p2', ID_B]])
    w.remove('p1')
    expect(existsSync(join(d, 'p1.log'))).toBe(false)
    expect(existsSync(join(d, 'p2.log'))).toBe(true)
  })
})

describe('sweepStaleLogs', () => {
  it('deletes old logs left by a previous run and keeps the rest', () => {
    const d = newDir()
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000)
    for (const n of ['old.log', 'watched.log', 'old.txt']) {
      writeFileSync(join(d, n), '')
      utimesSync(join(d, n), old, old)
    }
    writeFileSync(join(d, 'fresh.log'), '')
    sweepStaleLogs(d, new Set([join(d, 'watched.log')]))
    expect(existsSync(join(d, 'old.log'))).toBe(false)
    expect(existsSync(join(d, 'watched.log'))).toBe(true)
    expect(existsSync(join(d, 'old.txt'))).toBe(true)
    expect(existsSync(join(d, 'fresh.log'))).toBe(true)
  })
})
