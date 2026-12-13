import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { FileMode } from '../shared/types'
import { isWindows } from '../shared/pathutil'

export type Op = 'delete' | 'permanentDelete' | 'move' | 'copy' | 'rename' | 'mkdir' | 'newFile'
export type PathClass = 'system' | 'driveRoot' | 'trash' | 'normal'

export type Verdict =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'confirm'; reason: string; typed: boolean }

export const CONFIRM_WORD = 'CONFIRM'
export const TRASH_DIR_NAME = '.claude-explorer-trash'

/** KAN-89 実行環境に応じたパス区切り文字。 */
const SEP = isWindows ? '\\' : '/'

const WINDOWS_SYSTEM_ROOTS = [
  'C:\\Windows',
  'C:\\Program Files',
  'C:\\Program Files (x86)',
  'C:\\ProgramData',
]

/** KAN-90 macOS と Linux の保護対象を共通化し、ディストリビューションごとの差も考慮する。 */
const POSIX_SYSTEM_ROOTS = [
  '/System',
  '/Library',
  '/usr',
  '/bin',
  '/sbin',
  '/etc',
  '/private/etc',
  '/lib',
  '/boot',
]

export const DEFAULT_SYSTEM_ROOTS = isWindows ? WINDOWS_SYSTEM_ROOTS : POSIX_SYSTEM_ROOTS

/** 区切りと末尾を正規化し、比較用に小文字にする。 */
function norm(p: string): string {
  if (!isWindows) return p.replace(/\/+$/, '').toLowerCase() || '/'
  return p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

/** 親自身または配下かを、名前の部分一致を避けて判定する。 */
function isUnder(child: string, parent: string): boolean {
  const c = norm(child)
  const p = norm(parent)
  return c === p || c.startsWith(p + SEP)
}

/** POSIX のルートとマウント位置を判定する。 */
const POSIX_MOUNT_ROOT =
  /^\/(?:volumes|mnt|media)(?:\/[^/]+)?$|^\/(?:media|run\/media)\/[^/]+\/[^/]+$/

/** Windows のドライブ、共有、長いパス表記と POSIX のマウント先を扱う。 */
function isDriveRoot(n: string): boolean {
  if (!isWindows) return n === '/' || POSIX_MOUNT_ROOT.test(n)
  const s = n.replace(/^\\\\\?\\/, '').replace(/^unc\\/, '\\\\')
  return /^[a-z]:$/.test(s) || /^\\\\[^\\]+\\[^\\]+$/.test(s)
}

export function classify(p: string, roots: string[] = DEFAULT_SYSTEM_ROOTS): PathClass {
  const n = norm(p)
  // 一時ごみ箱は両モードで拒否するため最初に判定する。
  if (n.split(SEP).includes(TRASH_DIR_NAME)) return 'trash'
  if (isDriveRoot(n)) return 'driveRoot'
  for (const r of roots) if (isUnder(p, r)) return 'system'
  return 'normal'
}

/** 対象から祖先へさかのぼり、未解決の末尾を保持する。 */
function* ancestors(p: string): Generator<[string, string[]]> {
  const rest: string[] = []
  let cur = path.resolve(p)
  for (;;) {
    yield [cur, rest.slice()]
    const parent = path.dirname(cur)
    if (parent === cur) return
    rest.unshift(path.basename(cur))
    cur = parent
  }
}

const realpathNative = promisify(fs.realpath.native)

/** KAN-68 短縮名やリンクを解決して実際のパスを得る。判定は gateOne で行う。 */
async function resolveReal(p: string): Promise<string> {
  for (const [cur, rest] of ancestors(p)) {
    try {
      return path.join(await realpathNative(cur), ...rest)
    } catch {
      /* さらに親を調べる。 */
    }
  }
  return path.resolve(p)
}

/** パス解決を順番に実行し、応答のない共有がワーカーを占有するのを防ぐ。 */
export function oneAtATime(): <T>(fn: () => Promise<T>) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve()
  return (fn) => {
    const run = queue.then(fn)
    queue = run.then(
      () => {},
      () => {},
    )
    return run
  }
}
/** 外部から渡されたパスの解決に共通の待ち行列を使う。 */
export const resolveOne = oneAtATime()

/** アプリ外からの要求を同じ待ち行列に通す。 */
export async function canonicalizeAsync(p: string): Promise<string> {
  return resolveOne(() => resolveReal(p))
}

/** KAN-68 利用者のファイル操作は外部要求と別の待ち行列で処理する。 */
const gateOne = oneAtATime()
const resolveForWindow = (p: string) => gateOne(() => resolveReal(p))

export function check(
  op: Op,
  paths: string[],
  mode: FileMode,
  roots: string[] = DEFAULT_SYSTEM_ROOTS,
): Verdict {
  if (op === 'permanentDelete' && mode === 'explorer') {
    return {
      kind: 'deny',
      reason:
        '完全に削除する操作は開発者モード専用です。どうしても必要な場合は、ステータスバーでモードを切り替えてください。',
    }
  }

  for (const p of paths) {
    const cls = classify(p, roots)
    // 複数選択で拒否された項目を特定できるようパスを示す。
    if (cls === 'trash') {
      return {
        kind: 'deny',
        reason: `${p} は Claude Explorer 自身の元に戻す用の一時フォルダーです — 変更すると保留中の元に戻す操作が壊れます。`,
      }
    }
    if (cls === 'system' || cls === 'driveRoot') {
      const what = cls === 'system' ? 'システムフォルダー' : 'ドライブのルート'
      if (mode === 'explorer') {
        return {
          kind: 'deny',
          reason: `${what}: ${p}。どうしても必要な場合は、開発者モードに切り替えてください。`,
        }
      }
      return {
        kind: 'confirm',
        // 各 OS で使える表現にする。
        reason: `${what}: ${p} — システムが壊れる可能性があります。続行するには ${CONFIRM_WORD} と入力してください。`,
        typed: true,
      }
    }
  }

  if (op === 'permanentDelete') {
    return {
      kind: 'confirm',
      reason: `完全に削除するとごみ箱を経由せず、Ctrl+Z で元に戻せません。続行するには ${CONFIRM_WORD} と入力してください。`,
      typed: true,
    }
  }

  // 通常削除はごみ箱と取り消しで復元できるため追加確認しない。
  return { kind: 'allow' }
}

/** KAN-68 操作の共通判定。許可時は null。複数のパスは順に確認する。 */
export async function gate(
  op: Op,
  paths: string[],
  mode: FileMode,
  confirm?: string,
  roots: string[] = DEFAULT_SYSTEM_ROOTS,
  resolve: (p: string) => string | Promise<string> = resolveForWindow,
): Promise<Verdict | null> {
  const resolved: string[] = []
  for (const p of paths) resolved.push(await resolve(p))
  const v = check(op, resolved, mode, roots)
  if (v.kind === 'allow') return null
  if (v.kind === 'deny') return v
  // 確認要求にはすべて確認語の入力が必要。
  return confirm === CONFIRM_WORD ? null : v
}
