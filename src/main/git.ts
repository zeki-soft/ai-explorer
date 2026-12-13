import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GitFileStatus, GitStatusResult, ReadResult } from '../shared/types'
import { humanizeFsError } from './fs'
// KAN-19 差分にもビューアーと同じ表示上限を適用する。
import { MAX_BYTES, MAX_CHARS, MAX_LINES } from './fileread'

const exec = promisify(execFile)

/** KAN-68 到達できない共有でメイン処理を止めないよう非同期で確認する。 */
const exists = (dir: string) => access(dir).then(() => true, () => false)

/** KAN-15 パスにシェルの特殊文字が含まれても解釈されないよう、execFile に引数配列を渡す。 */
function git(cwd: string, args: string[]) {
  return exec('git', args, { cwd, maxBuffer: MAX_BYTES, windowsHide: true, encoding: 'utf8' })
}

/** Git 未導入とリポジトリ外は通常の空状態として扱う。 */
function classify(err: unknown): { kind: 'notrepo' | 'nogit' | 'error'; reason: string } {
  const e = err as (NodeJS.ErrnoException & { stderr?: string }) | undefined
  if (e?.code === 'ENOENT') return { kind: 'nogit', reason: 'Git がインストールされていません' }
  if (e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return { kind: 'error', reason: '出力が多すぎて表示できません' }
  const stderr = (e?.stderr || '').trim()
  if (/not a git repository/i.test(stderr))
    return { kind: 'notrepo', reason: 'Git リポジトリではありません' }
  return { kind: 'error', reason: stderr.split('\n')[0] || humanizeFsError(err) }
}

function mapStatus(xy: string): GitFileStatus['status'] {
  if (xy === '??') return 'untracked'
  if (xy.includes('R')) return 'renamed'
  if (xy.includes('D')) return 'deleted'
  if (xy.includes('A') || xy.includes('C')) return 'added'
  return 'modified'
}

/** git status --porcelain=v1 -z の XY とパスを読む。空白や非 ASCII 文字を保持する。 */
export function parseStatusZ(out: string, root: string): GitFileStatus[] {
  const fields = out.split('\0')
  const files: GitFileStatus[] = []
  for (let i = 0; i < fields.length; i++) {
    const rec = fields[i]
    if (!rec || rec.length < 4) continue // 末尾の NUL の後の空欄
    const xy = rec.slice(0, 2)
    // 改名とコピーでは元パスが次の欄に入るため読み飛ばす。
    if (xy.includes('R') || xy.includes('C')) i++
    files.push({ path: join(root, rec.slice(3)), status: mapStatus(xy) })
  }
  return files
}

/** 指定ディレクトリを含むリポジトリの作業ツリーの状態。 */
export async function gitStatus(dir: string): Promise<GitStatusResult> {
  // cwd が消えた場合の ENOENT と Git 未導入を区別する。
  if (!(await exists(dir)))
    return { ok: false, kind: 'error', reason: humanizeFsError({ code: 'ENOENT' }) }
  try {
    const top = await git(dir, ['rev-parse', '--show-toplevel'])
    // Git が返す区切り文字を実行環境に合わせる。
    const repoRoot = resolve(top.stdout.trim())
    const { stdout } = await git(dir, ['status', '--porcelain=v1', '-z'])
    return { ok: true, repoRoot, files: parseStatusZ(stdout, repoRoot) }
  } catch (err) {
    const { kind, reason } = classify(err)
    return { ok: false, kind, reason }
  }
}

/** HEAD と作業ツリーの差分を取得する。ステージ済みの変更も含める。 */
export async function gitDiff(path: string): Promise<ReadResult> {
  try {
    const dir = dirname(path)
    if (!(await exists(dir)))
      return { ok: false, kind: 'error', reason: humanizeFsError({ code: 'ENOENT' }) }
    // -- だけではワイルドカードが効くため --literal-pathspecs で名前をそのまま渡す。
    const args = ['--literal-pathspecs', 'diff', 'HEAD', '--', basename(path)]
    let stdout: string
    try {
      ;({ stdout } = await git(dir, args))
    } catch (headErr) {
      // 初回コミット前は HEAD がないため、作業ツリーの差分に切り替える。
      if (!/unknown revision|bad revision|ambiguous argument/i.test(String(headErr)))
        throw headErr
      ;({ stdout } = await git(dir, ['--literal-pathspecs', 'diff', '--', basename(path)]))
    }
    // 文字数と行数の制限は readTextFile と共通。利用箇所が増えたら共通化する。
    let content = stdout
    let truncated = false
    if (content.length > MAX_CHARS) {
      content = content.slice(0, MAX_CHARS)
      truncated = true
    }
    const parts = content.split('\n')
    if (parts.length > MAX_LINES) {
      content = parts.slice(0, MAX_LINES).join('\n')
      truncated = true
    }
    const lines = content === '' ? 0 : Math.min(parts.length, MAX_LINES)
    return { ok: true, content, truncated, lines }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      return { ok: false, kind: 'toolarge', reason: 'この差分は大きすぎて表示できません' }
    return { ok: false, kind: 'error', reason: classify(err).reason }
  }
}
