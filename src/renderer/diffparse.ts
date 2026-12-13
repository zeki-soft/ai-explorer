import { winDirname } from '../shared/pathutil'
import type { GitFileStatus } from '../shared/types'

/** 統一差分の解析と一覧の状態記号を扱う。 */

export type DiffLineKind = 'ctx' | 'add' | 'del'

export interface DiffLine {
  kind: DiffLineKind
  text: string // 行頭の差分記号を除いた本文
  oldNo?: number // 変更前の行番号（1始まり）
  newNo?: number // 変更後の行番号（1始まり）
  noNewline?: boolean // 直後に末尾改行なしの印がある。
}

export interface DiffHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  heading: string // 見出し末尾の関数名など
  lines: DiffLine[]
}

export interface ParsedDiff {
  hunks: DiffHunk[]
  added: number
  removed: number
  binary: boolean
}

// 行数が省略された場合は1行とする。
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

/** 統一差分を区間に分け、新旧の実際の行番号を割り当てる。 */
export function parseUnifiedDiff(text: string): ParsedDiff {
  const hunks: DiffHunk[] = []
  let added = 0
  let removed = 0
  let binary = false
  let hunk: DiffHunk | null = null
  let oldNo = 0
  let newNo = 0
  let oldLeft = 0
  let newLeft = 0

  for (const raw of text.split(/\r?\n/)) {
    const m = HUNK.exec(raw)
    if (m) {
      hunk = {
        oldStart: +m[1],
        oldCount: m[2] === undefined ? 1 : +m[2],
        newStart: +m[3],
        newCount: m[4] === undefined ? 1 : +m[4],
        heading: m[5] ?? '',
        lines: [],
      }
      hunks.push(hunk)
      oldNo = hunk.oldStart
      newNo = hunk.newStart
      oldLeft = hunk.oldCount
      newLeft = hunk.newCount
      continue
    }
    if (!hunk) {
      if (raw.startsWith('Binary files') || raw.startsWith('GIT binary patch')) binary = true
      continue
    }
    // 直前の行への注記なので行番号を消費しない。
    if (raw.startsWith('\\')) {
      const last = hunk.lines[hunk.lines.length - 1]
      if (last) last.noNewline = true
      continue
    }
    if (oldLeft <= 0 && newLeft <= 0) {
      hunk = null
      continue
    }
    const c = raw[0]
    if (c === '+') {
      hunk.lines.push({ kind: 'add', text: raw.slice(1), newNo })
      newNo++
      newLeft--
      added++
    } else if (c === '-') {
      hunk.lines.push({ kind: 'del', text: raw.slice(1), oldNo })
      oldNo++
      oldLeft--
      removed++
    } else {
      // 空の共通行で先頭の空白が省かれる場合もある。
      hunk.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo, newNo })
      oldNo++
      newNo++
      oldLeft--
      newLeft--
    }
  }

  return { hunks, added, removed, binary }
}

/** 配下に変更を含むフォルダー。 */
export type GutterMark = GitFileStatus['status'] | 'contains'

/** Windows の大文字小文字と区切りの違いを吸収する。 */
export function markKey(p: string): string {
  return p.replace(/[\\/]+$/, '').toLowerCase()
}

/** 当該ファイルと祖先のフォルダーに別々の記号を割り当てる。 */
export function gutterMarks(files: GitFileStatus[]): Map<string, GutterMark> {
  const marks = new Map<string, GutterMark>()
  for (const f of files) marks.set(markKey(f.path), f.status)
  for (const f of files) {
    let d = winDirname(markKey(f.path))
    // ドライブルートでは親が自身になるため比較して止める。
    for (let prev = ''; d && d !== prev; prev = d, d = winDirname(d)) {
      if (marks.has(d)) break // 処理済みなら祖先も登録済み。
      marks.set(d, 'contains')
    }
  }
  return marks
}
