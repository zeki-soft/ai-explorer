import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable } from 'node:stream'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { winBasename } from '../shared/pathutil'
import type { SearchDone, SearchHit, SearchQuery } from '../shared/types'

/** 検索件数の上限。超過時は truncated を返す。 */
export const MAX_HITS = 2000

/** 大量の一致で IPC が詰まらないようまとめて送る。 */
const BATCH_SIZE = 50
const BATCH_MS = 100

/** 同梱の ripgrep の絶対パス。なければ null。 */
export function resolveRg(): string | null {
  // KAN-90 ripgrep 1.18 では OS とアーキテクチャ別の追加パッケージに実行ファイルがある。
  const plat = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux'
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg'
  const pkg = (arch: string) => `node_modules/@vscode/ripgrep-${plat}-${arch}/bin/${exe}`
  // 実際にインストールされた両アーキテクチャの候補を調べる。
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, exe)]
    : [
        join(app.getAppPath(), pkg('x64')),
        join(app.getAppPath(), pkg('arm64')),
        join(__dirname, '../../', pkg('x64')),
      ]
  return candidates.find((p) => existsSync(p)) ?? null
}

/** 起動時にバージョンを一度取得し、初回検索の遅延を減らす。 */
export function warmRg(): void {
  const rg = resolveRg()
  if (!rg) return
  try {
    const c = spawn(rg, ['--version'], { windowsHide: true, stdio: 'ignore' })
    c.on('error', () => {})
    c.unref()
  } catch { /* 準備に失敗しても起動は続ける。 */ }
}

/** 検索条件を ripgrep の引数へ変換する。 */
export function buildArgs(q: SearchQuery): string[] {
  const args: string[] = []
  if (q.content) {
    // JSON 出力には行番号とバイト単位の列が含まれる。
    args.push('--json')
    if (!q.regex) args.push('--fixed-strings')
    if (!q.caseSensitive) args.push('--ignore-case')
  } else {
    // 名前検索では内容を読まずパスだけを列挙する。
    args.push('--files')
  }
  // 隠しファイルの対象範囲を表示モードに合わせる。
  if (q.includeIgnored) args.push('-uu')
  if (q.content) args.push('--', q.query, q.root)
  else args.push('--', q.root)
  return args
}

/** ファイル名に対して部分一致で検索する。 */
export function nameMatches(path: string, query: string, caseSensitive: boolean): boolean {
  const base = winBasename(path)
  return caseSensitive ? base.includes(query) : base.toLowerCase().includes(query.toLowerCase())
}

/** 途中で分割された行は次のデータまで保留し、完全な行だけを取り出す。 */
export function makeLineSplitter(onLine: (line: string) => void): {
  push: (chunk: string) => void
  flush: () => void
} {
  let rest = ''
  return {
    push(chunk) {
      rest += chunk
      let nl: number
      while ((nl = rest.indexOf('\n')) !== -1) {
        const line = rest.slice(0, nl).replace(/\r$/, '')
        rest = rest.slice(nl + 1)
        if (line) onLine(line)
      }
    },
    flush() {
      const line = rest.replace(/\r$/, '')
      rest = ''
      if (line) onLine(line)
    },
  }
}

/** JSON イベントのうち使用する項目。 */
interface RgMatch {
  type: string
  data?: {
    path?: { text?: string }
    line_number?: number
    lines?: { text?: string }
    submatches?: { start: number }[]
  }
}

/** 検索結果の行だけを変換し、対象外のイベントは null とする。 */
export function hitFromJsonLine(line: string): SearchHit | null {
  let msg: RgMatch
  try {
    msg = JSON.parse(line)
  } catch {
    return null
  }
  if (msg.type !== 'match') return null
  const path = msg.data?.path?.text
  if (!path) return null
  const text = msg.data?.lines?.text ?? ''
  return {
    path,
    name: winBasename(path),
    isDirectory: false,
    line: msg.data?.line_number,
    column: msg.data?.submatches?.[0] ? msg.data.submatches[0].start + 1 : undefined,
    // 極端に長い行はプレビュー用に短縮する。
    preview: text.replace(/\r?\n$/, '').trimEnd().slice(0, 300),
  }
}

export interface RunningSearch {
  cancel: () => void
}

/** 検索結果は順次まとめて送り、中止をエラーとして表示しない。 */
export function runSearch(
  q: SearchQuery,
  onHits: (hits: SearchHit[]) => void,
  onDone: (done: SearchDone) => void,
): RunningSearch {
  const rg = resolveRg()
  if (!rg) {
    onDone({ ok: false, reason: '同梱の ripgrep が見つかりません', kind: 'norg' })
    return { cancel: () => {} }
  }
  if (!q.query.trim()) {
    onDone({ ok: true, count: 0, truncated: false })
    return { cancel: () => {} }
  }

  // 標準入力は無視するため null。
  let child: ChildProcessByStdio<null, Readable, Readable>
  try {
    // シェルを通さずに起動し、標準入力待ちで停止するのを避ける。
    child = spawn(rg, buildArgs(q), {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (e) {
    onDone({ ok: false, reason: e instanceof Error ? e.message : '検索を開始できませんでした', kind: 'error' })
    return { cancel: () => {} }
  }

  let count = 0
  let truncated = false
  let settled = false
  let cancelled = false
  let pending: SearchHit[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (pending.length) {
      onHits(pending)
      pending = []
    }
  }
  const emit = (hit: SearchHit) => {
    if (truncated) return
    pending.push(hit)
    count++
    if (count >= MAX_HITS) {
      truncated = true
      flush()
      kill()
      return
    }
    if (pending.length >= BATCH_SIZE) flush()
    else if (!timer) timer = setTimeout(flush, BATCH_MS)
  }
  const settle = (done: SearchDone) => {
    if (settled) return
    settled = true
    flush()
    onDone(done)
  }
  const kill = () => {
    // 大規模な検索も中止時はすぐに止める。
    try { child.kill('SIGKILL') } catch { /* 既に終了済み */ }
  }

  const splitter = makeLineSplitter((line) => {
    if (q.content) {
      const hit = hitFromJsonLine(line)
      if (hit) emit(hit)
    } else if (nameMatches(line, q.query, q.caseSensitive)) {
      emit({ path: line, name: winBasename(line), isDirectory: false })
    }
  })

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => splitter.push(chunk))

  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => { stderr += chunk.slice(0, 2000) })

  child.on('error', (e) =>
    settle({ ok: false, reason: e.message, kind: 'error' }))

  child.on('close', (code) => {
    splitter.flush()
    if (cancelled) return settle({ ok: false, reason: 'Superseded', kind: 'cancelled' })
    if (truncated) return settle({ ok: true, count, truncated: true })
    // 終了コード1は一致なしの正常終了。正規表現の誤りなどとは区別する。
    if (code === 0 || code === 1) return settle({ ok: true, count, truncated: false })
    const bad = /regex parse error|error parsing/i.test(stderr)
    settle({
      ok: false,
      reason: stderr.trim().split('\n').slice(-1)[0] || `ripgrep が終了しました (${code})`,
      kind: bad ? 'badpattern' : 'error',
    })
  })

  return {
    cancel: () => {
      cancelled = true
      kill()
    },
  }
}
