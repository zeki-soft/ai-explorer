import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexSessionWatcher, hasRollout, parseRolloutHead } from '../src/main/codex'

const ID_A = '01a26d93-07af-7443-9180-d4bd144cd122'
const ID_B = '01a26d93-07af-7443-9180-d4bd144cd123'
const CWD = 'C:\\work\\proj'

const roots: string[] = []
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }) })

const newRoot = () => {
  const r = mkdtempSync(join(tmpdir(), 'codex-sessions-'))
  roots.push(r)
  return r
}
const head = (id: string, at: number, over: object = {}) => JSON.stringify({
  type: 'session_meta',
  payload: { id, cwd: CWD, timestamp: new Date(at).toISOString(), originator: 'codex-tui', thread_source: 'user', ...over },
})
/** rest が null なら、改行まで書き終わっていないファイルにする。 */
const write = (root: string, at: number, id: string, line: string, rest: string | null = '\n{}\n') => {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  const dir = join(root, String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate()))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `rollout-x-${id}.jsonl`), rest === null ? line : line + rest)
}

describe('parseRolloutHead', () => {
  it('reads a TUI session', () => {
    expect(parseRolloutHead(head(ID_A, 1000))).toEqual({ id: ID_A, cwd: CWD, startedAt: 1000 })
  })
  it('ignores other apps, subagents and broken lines', () => {
    expect(parseRolloutHead(head(ID_A, 1000, { originator: 'orca_desktop' }))).toBeNull()
    expect(parseRolloutHead(head(ID_A, 1000, { thread_source: 'guardian_review' }))).toBeNull()
    expect(parseRolloutHead(head('nope', 1000))).toBeNull()
    expect(parseRolloutHead('{"type":"session_meta"')).toBeNull()
  })
})

describe('hasRollout', () => {
  it('finds a session by id', () => {
    const root = newRoot()
    write(root, Date.now(), ID_A, head(ID_A, Date.now()))
    expect(hasRollout(ID_A, root)).toBe(true)
    expect(hasRollout(ID_B, root)).toBe(false)
    expect(hasRollout(ID_A, join(root, 'missing'))).toBe(false)
  })
})

describe('CodexSessionWatcher', () => {
  const setup = () => {
    const root = newRoot()
    const found: [string, string][] = []
    const w = new CodexSessionWatcher((pty, id) => found.push([pty, id]), root)
    return { root, found, w }
  }

  it('gives each session to the terminal started just before it, in the same folder', () => {
    const { root, found, w } = setup()
    const t = Date.now()
    w.add('p1', CWD, t)
    w.add('p2', CWD, t + 10_000)
    write(root, t, ID_A, head(ID_A, t + 1000))
    write(root, t, ID_B, head(ID_B, t + 11_000))
    w.scan()
    expect(found.sort()).toEqual([['p1', ID_A], ['p2', ID_B]])
    w.dispose()
  })

  it('does not take another folder or an older session', () => {
    const { root, found, w } = setup()
    const t = Date.now()
    w.add('p1', CWD, t)
    write(root, t, ID_A, head(ID_A, t - 60_000))
    write(root, t, ID_B, head(ID_B, t + 1000, { cwd: 'C:\\other' }))
    w.scan()
    expect(found).toEqual([])
    w.dispose()
  })

  it('compares folders ignoring case and trailing separators, and retries half-written files', () => {
    const { root, found, w } = setup()
    const t = Date.now()
    w.add('p1', 'c:/work/proj/', t)
    write(root, t, ID_A, '{"type":"session_meta"', null)
    w.scan()
    write(root, t, ID_A, head(ID_A, t + 1000))
    w.scan()
    expect(found).toEqual([['p1', ID_A]])
    w.dispose()
  })

  it('forgets a removed terminal', () => {
    const { root, found, w } = setup()
    const t = Date.now()
    w.add('p1', CWD, t)
    w.remove('p1')
    write(root, t, ID_A, head(ID_A, t + 1000))
    w.scan()
    expect(found).toEqual([])
    w.dispose()
  })
})
