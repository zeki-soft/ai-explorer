/**
 * #14 Antigravity CLI（agy）は起動時に会話 ID を指定できないため、端末ごとにログの出力先を
 * 分け、agy がログに書く会話 ID を読み取ってタブの再開（agy --conversation）に使う。
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const SCAN_MS = 2000
/** 会話を始めたとき、再開したとき、/resume などで切り替えたときに出る行。 */
const STREAMING = /Streaming conversation ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi

export const antigravityDataDir = (): string => join(homedir(), '.gemini', 'antigravity-cli')

/** 削除済みの会話を指定すると agy はエラーで終了するため、起動前に確かめる。 */
export function hasConversation(id: string, dir = antigravityDataDir()): boolean {
  return existsSync(join(dir, 'conversations', `${id}.db`))
}

/** 端末ごとのログの出力先。agy 自身のログの場所には書かない。 */
export function antigravityLogPath(ptyId: string, dir = join(tmpdir(), 'ai-explorer', 'agy')): string {
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // 作れなければ agy の起動エラーとして端末に表示される。
  }
  return join(dir, `${ptyId}.log`)
}

const CANCELLED = /Cancelling in-progress response for conversation ([0-9a-f-]{36})/gi

/** #15 ログの断片で、指定した会話の応答が中断されたか。 */
export function wasCancelled(text: string, conversationId: string): boolean {
  for (const m of text.matchAll(CANCELLED)) if (m[1].toLowerCase() === conversationId) return true
  return false
}

/** ログの断片から、最後に開いた会話の ID を返す。 */
export function lastConversationId(text: string): string | undefined {
  let id: string | undefined
  for (const m of text.matchAll(STREAMING)) id = m[1].toLowerCase()
  return id
}

const RETRY_REMOVE_MS = 5000
/** アプリの終了時はタブのログを消せないため、次に起動したときに消す。 */
const STALE_LOG_MS = 60 * 60 * 1000

function removeLog(file: string): boolean {
  try {
    rmSync(file, { force: true })
    return true
  } catch {
    return false // 消せなくても一時フォルダーなので支障はない。
  }
}

/** 監視していない古いログを消す。別のアプリで動いている agy のログは更新が続くため残る。 */
export function sweepStaleLogs(dir: string, keep: ReadonlySet<string>, now = Date.now()): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    const file = join(dir, name)
    if (!name.endsWith('.log') || keep.has(file)) continue
    try {
      if (now - statSync(file).mtimeMs > STALE_LOG_MS) removeLog(file)
    } catch {
      // 調べている間に消えたものは対象外。
    }
  }
}

type Watched = { file: string; offset: number; rest: string; current?: string }

export class AntigravityLogWatcher {
  private watched = new Map<string, Watched>()
  private timer: ReturnType<typeof setInterval> | null = null
  private swept = new Set<string>()

  constructor(
    private onFound: (ptyId: string, sessionId: string) => void,
    private onCancelled: (ptyId: string) => void = () => {},
  ) {}

  /** current は再開した会話の ID。同じ ID は通知しない。 */
  add(ptyId: string, file: string, current?: string): void {
    this.watched.set(ptyId, { file, offset: 0, rest: '', current })
    this.timer ??= setInterval(() => this.scan(), SCAN_MS)
    const dir = dirname(file)
    if (!this.swept.has(dir)) {
      this.swept.add(dir)
      sweepStaleLogs(dir, new Set([...this.watched.values()].map((w) => w.file)))
    }
  }

  /** 終了した端末のログは残さない。 */
  remove(ptyId: string): void {
    const w = this.watched.get(ptyId)
    if (!w) return
    this.watched.delete(ptyId)
    if (!removeLog(w.file)) {
      // タブを閉じた直後は agy がまだログを開いているため、終了を待ってもう一度消す。
      setTimeout(() => removeLog(w.file), RETRY_REMOVE_MS).unref?.()
    }
    if (!this.watched.size) this.dispose()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  scan(): void {
    for (const [ptyId, w] of this.watched) {
      const text = this.readNew(w)
      if (!text) continue
      // 行の途中で読み終えた分は、次の回に続きと合わせて調べる。
      const cut = text.lastIndexOf('\n') + 1
      w.rest = text.slice(cut)
      const lines = text.slice(0, cut)
      const id = lastConversationId(lines)
      if (id && id !== w.current) {
        w.current = id
        this.onFound(ptyId, id)
      }
      if (w.current && wasCancelled(lines, w.current)) this.onCancelled(ptyId)
    }
  }

  private readNew(w: Watched): string {
    let fd: number
    try {
      fd = openSync(w.file, 'r')
    } catch {
      return '' // agy がまだログを作っていない。
    }
    try {
      const chunks: Buffer[] = []
      for (;;) {
        const b = Buffer.alloc(64 * 1024)
        const n = readSync(fd, b, 0, b.length, w.offset)
        if (!n) break
        w.offset += n
        chunks.push(b.subarray(0, n))
      }
      return chunks.length ? w.rest + Buffer.concat(chunks).toString('utf8') : ''
    } catch {
      return ''
    } finally {
      closeSync(fd)
    }
  }
}
