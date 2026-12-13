/**
 * #13 Codex は起動時に会話 ID を指定できないため、起動後に Codex が作る会話ファイルから
 * ID を調べて、タブの再開（codex resume）に使う。
 */
import { closeSync, openSync, readdirSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** デスクトップアプリなど、ほかのクライアントが同じ場所に作った会話は対象にしない。 */
const TUI_ORIGINATOR = /^codex[-_](tui|cli)/
/** 端末の起動時刻と会話の開始時刻を比べるときの誤差。 */
const CLOCK_SLACK_MS = 1000
const SCAN_MS = 3000
const DAY_MS = 24 * 60 * 60 * 1000

export const codexSessionsRoot = (): string =>
  join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')

export interface CodexSession { id: string; cwd: string; startedAt: number }

/** 会話ファイルの1行目を読み取る。対象外や壊れた行は null。 */
export function parseRolloutHead(line: string): CodexSession | null {
  let p: Record<string, unknown>
  try {
    const row = JSON.parse(line)
    if (row?.type !== 'session_meta' || !row.payload) return null
    p = row.payload
  } catch {
    return null
  }
  const { id, cwd, timestamp, originator, thread_source } = p
  if (typeof id !== 'string' || !SESSION_ID.test(id) || typeof cwd !== 'string') return null
  if (typeof originator !== 'string' || !TUI_ORIGINATOR.test(originator)) return null
  if (thread_source !== undefined && thread_source !== 'user') return null
  const startedAt = Date.parse(String(timestamp))
  return Number.isNaN(startedAt) ? null : { id, cwd, startedAt }
}

export function hasRollout(id: string, root = codexSessionsRoot()): boolean {
  try {
    return readdirSync(root, { recursive: true }).some((f) => String(f).endsWith(`${id}.jsonl`))
  } catch {
    return false
  }
}

/** 1行目は指示文を含んで長いため、改行まで読み足す。書きかけなら null。 */
function firstLine(file: string): string | null {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return null
  }
  try {
    const chunks: Buffer[] = []
    for (let i = 0; i < 32; i++) {
      const b = Buffer.alloc(64 * 1024)
      const n = readSync(fd, b, 0, b.length, null)
      if (!n) return null
      const end = b.subarray(0, n).indexOf(10)
      chunks.push(b.subarray(0, end === -1 ? n : end))
      if (end !== -1) return Buffer.concat(chunks).toString('utf8')
    }
    return null
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

const folderKey = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

export class CodexSessionWatcher {
  /** 会話 ID がまだ分からない端末。 */
  private pending = new Map<string, { cwd: string; spawnedAt: number }>()
  private seen = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private onFound: (ptyId: string, sessionId: string) => void,
    private root?: string,
  ) {}

  add(ptyId: string, cwd: string, spawnedAt = Date.now()): void {
    this.pending.set(ptyId, { cwd: folderKey(cwd), spawnedAt })
    this.timer ??= setInterval(() => this.scan(), SCAN_MS)
  }

  remove(ptyId: string): void {
    this.pending.delete(ptyId)
    if (!this.pending.size) this.dispose()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** 会話ファイルは開始日のフォルダーに作られるため、起動した日から今日までを調べる。 */
  private dayDirs(): string[] {
    const root = this.root ?? codexSessionsRoot()
    const from = Math.min(...[...this.pending.values()].map((p) => p.spawnedAt))
    const dirs = new Set<string>()
    const two = (n: number) => String(n).padStart(2, '0')
    for (let t = from; ; t += DAY_MS) {
      const d = new Date(Math.min(t, Date.now()))
      dirs.add(join(root, String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate())))
      if (t >= Date.now()) return [...dirs]
    }
  }

  scan(): void {
    if (!this.pending.size) return
    const found: CodexSession[] = []
    for (const dir of this.dayDirs()) {
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        continue
      }
      for (const name of names) {
        const file = join(dir, name)
        if (!name.endsWith('.jsonl') || this.seen.has(file)) continue
        const line = firstLine(file)
        if (line === null) continue // 書きかけは次の回に読み直す。
        this.seen.add(file)
        const s = parseRolloutHead(line)
        if (s) found.push(s)
      }
    }
    for (const s of found.sort((a, b) => a.startedAt - b.startedAt)) {
      // 同じフォルダーでは、会話の開始直前に起動した端末に割り当てる。
      let best: [string, number] | undefined
      for (const [ptyId, p] of this.pending) {
        if (p.cwd !== folderKey(s.cwd) || p.spawnedAt > s.startedAt + CLOCK_SLACK_MS) continue
        if (!best || p.spawnedAt > best[1]) best = [ptyId, p.spawnedAt]
      }
      if (!best) continue
      this.onFound(best[0], s.id)
      this.remove(best[0])
    }
  }
}
