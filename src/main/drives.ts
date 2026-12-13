// #12 ナビゲーションに出すドライブ、WSL、共有、フォルダーを調べる。
import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { DriveInfo, DriveKind, NavFolder } from '../shared/types'
import { isHidden } from './fs'

const run = promisify(execFile)
const TIMEOUT_MS = 10_000

// Win32_LogicalDisk の DriveType。それ以外はローカルディスクとして扱う。
const KINDS: Record<number, DriveKind> = { 2: 'removable', 4: 'network', 5: 'cdrom' }

export function parseDrives(json: string): DriveInfo[] | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  const drives: DriveInfo[] = []
  for (const d of (Array.isArray(raw) ? raw : [raw]) as Record<string, unknown>[]) {
    if (typeof d?.DeviceID !== 'string') continue
    const drive: DriveInfo = {
      root: d.DeviceID + '\\',
      label: typeof d.VolumeName === 'string' ? d.VolumeName : '',
      kind: KINDS[d.DriveType as number] ?? 'fixed',
    }
    if (typeof d.ProviderName === 'string' && d.ProviderName) drive.remote = d.ProviderName
    drives.push(drive)
  }
  // 起動ドライブは必ずあるので、0件は取得の失敗とみなす。
  return drives.length ? drives : null
}

export function parseDistros(regOutput: string): string[] {
  return [...regOutput.matchAll(/^\s*DistributionName\s+REG_SZ\s+(.+?)\s*$/gm)].map(m => m[1])
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })

export async function listSubdirs(path: string): Promise<NavFolder[]> {
  const raw = await readdir(path, { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(raw.filter(e => !isHidden(e.name)).map(async (e) => {
    const full = join(path, e.name)
    // リンクとジャンクションは参照先がフォルダーのものだけ出す。
    const isDirectory = e.isSymbolicLink()
      ? await stat(full).then(s => s.isDirectory(), () => false)
      : e.isDirectory()
    return isDirectory ? { name: e.name, path: full } : null
  }))
  return found.filter(f => f !== null).sort((a, b) => collator.compare(a.name, b.name))
}

/** 応答しないドライブがあってもアプリが止まらないよう、別プロセスで調べる。 */
async function powershell(script: string, env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`,
  ], { timeout: TIMEOUT_MS, windowsHide: true, env: { ...process.env, ...env } })
  return stdout
}

/** 失敗や時間切れは null。呼び出し側は直前の一覧を残す。 */
export async function listDrives(): Promise<DriveInfo[] | null> {
  try {
    return parseDrives(await powershell(
      'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,VolumeName,ProviderName | ConvertTo-Json -Compress',
    ))
  } catch {
    return null
  }
}

export async function listDistros(): Promise<string[] | null> {
  try {
    const { stdout } = await run('reg.exe', [
      'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s', '/v', 'DistributionName',
    ], { timeout: TIMEOUT_MS, windowsHide: true })
    return parseDistros(stdout)
  } catch (err) {
    // 終了コード 1 はキーが無い (WSL 未導入)。時間切れなどは null にする。
    return (err as { code?: unknown }).code === 1 ? [] : null
  }
}

export async function listShares(server: string): Promise<NavFolder[]> {
  if (!/^[^\\/]+$/.test(server)) return []
  try {
    // net view の出力は表示言語で変わるためシェルから取る。名前は引用符の解釈を避けて環境変数で渡す。
    const out = await powershell(
      "(New-Object -ComObject Shell.Application).NameSpace('\\\\' + $env:CE_SERVER).Items() | Where-Object IsFolder | ForEach-Object Path",
      { CE_SERVER: server },
    )
    return out.split(/\r?\n/).filter(p => p.startsWith('\\\\'))
      .map(path => ({ name: path.slice(path.lastIndexOf('\\') + 1), path }))
      .sort((a, b) => collator.compare(a.name, b.name))
  } catch {
    return []
  }
}
