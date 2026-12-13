import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { canonicalizeAsync, resolveOne } from './policy'

export type CliIntent =
  | { cmd: 'open' | 'new-session'; path: string }
  | { cmd: 'workspace'; id: string }

/** レンダラーへはフォルダーとファイルを開く操作と、ワークスペースの切り替えだけを渡す。 */
export type CliTarget =
  | { cmd: 'open-path' | 'open-file'; path: string }
  | { cmd: 'switch-workspace'; id: string }

/** 開発時と配布時で argv の先頭が違うため対象のフラグを走査する。 */
export function parseCliArgs(argv: string[], cwd: string): CliIntent | null {
  for (let i = 0; i < argv.length; i++) {
    const cmd = argv[i] === '--open' ? 'open'
      : argv[i] === '--new-session' ? 'new-session'
      : argv[i] === '--workspace' ? 'workspace'
      : null
    if (!cmd) continue
    // 最初のフラグを優先する。パスの指定漏れを現在のディレクトリで補わない。
    const raw = argv[i + 1]
    if (!raw || raw.startsWith('-')) return null
    // #22 ジャンプリストからの指定はパスではなく ID なので解決しない。
    return cmd === 'workspace' ? { cmd, id: raw } : { cmd, path: resolve(cwd, raw) }
  }
  return null
}

/** KAN-65 ディスク上の種類を非同期で判定し、開けない場合は null を返す。 */
export async function resolveCliIntent(i: CliIntent | null): Promise<CliTarget | null> {
  if (!i) return null
  // 存在しない ID はレンダラー側で無視する。
  if (i.cmd === 'workspace') return { cmd: 'switch-workspace', id: i.id }
  // 短いファイル名、ジャンクション、UNC などを正規化する。
  const path = await canonicalizeAsync(i.path)
  let dir: boolean
  try {
    // 応答しない共有へのアクセスが集中しないよう、存在確認にも同じ制限を適用する。
    dir = (await resolveOne(() => stat(path))).isDirectory()
  } catch {
    // 消失したパスや読めないパスではタブもダイアログも開かない。
    console.error('cli: ignoring unreachable path', path)
    return null
  }
  // --new-session はフォルダーを開くところまで。外部の引数だけで Claude を起動させず、利用者の操作を待つ。
  if (i.cmd === 'new-session') {
    // ファイル指定を親フォルダーへの要求に読み替えない。
    if (!dir) {
      console.error('cli: --new-session needs a folder', path)
      return null
    }
    return { cmd: 'open-path', path }
  }
  return { cmd: dir ? 'open-path' : 'open-file', path }
}

// 現状の動作は --open と同じだが、セッション開始の意図は区別しておく。
