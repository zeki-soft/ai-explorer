import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { isWindows } from '../shared/pathutil'
import { getSettings } from './settings'

// KAN-90 Windows ではコマンド名から実行可能ファイルを解決し、シェルを経由せずに起動する。
const POSIX_EXTRA_BIN = ['/opt/homebrew/bin', '/usr/local/bin']
function resolveIde(cmd: string): string {
  if (isAbsolute(cmd)) return cmd
  const dirs = (process.env.PATH || '').split(delimiter)
  if (!isWindows) dirs.push(...POSIX_EXTRA_BIN, join(homedir(), '.local', 'bin'))
  for (const dir of dirs) {
    if (!dir) continue
    for (const ext of isWindows ? ['.exe', '.cmd', '.bat', ''] : ['']) {
      const full = join(dir, cmd + ext)
      if (existsSync(full)) return full
    }
  }
  return cmd // 最後は libuv の PATH 検索に任せる。
}

// 設定を実行ファイル名と引数に分け、シェルのコマンド文字列に連結しない。
function splitCommand(s: string): string[] {
  // 先頭が引用符付きなら閉じ引用符までが実行ファイル名。
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1)
    if (end > 0) return [s.slice(1, end), ...(s.slice(end + 1).match(/\S+/g) ?? [])]
  }
  // 空白を含むパスがそのまま存在する場合は分割しない。
  if (existsSync(s)) return [s]
  return s.match(/\S+/g) ?? []
}

// 指定したフォルダーを作業ディレクトリとして IDE を起動する。
export function openInIde(folder: string): void {
  // code -n などの起動オプションを保持し、先頭のコマンドだけを解決する。
  const [cmd = 'code', ...flags] = splitCommand((getSettings().ideCommand || 'code').trim())
  const exe = resolveIde(cmd)
  const batch = /\.(cmd|bat)$/i.test(exe)
  const file = batch ? process.env.COMSPEC || 'cmd.exe' : exe
  const args = batch ? ['/c', exe, ...flags, '.'] : [...flags, '.']
  const child = spawn(file, args, { cwd: folder, detached: true, stdio: 'ignore' })
  // 未導入時の ENOENT でメインプロセスが落ちないようにする。
  child.on('error', (err) => console.error('openInIde:', exe, err.message))
  child.unref()
}
