import { spawn } from 'node:child_process'
import { clipboard } from 'electron'
import type { FileClip } from '../shared/types'

/** Electron はファイル一覧を扱えないため、.NET のクリップボードを PowerShell から使う。 */
const PRELUDE = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '[Console]::InputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms',
].join('\n')

/** 標準入力の1行目が "cut" または "copy"、2行目以降がパス。エクスプローラーと同じ形式で書き込む。 */
export const WRITE_SCRIPT = `${PRELUDE}
$lines = [Console]::In.ReadToEnd() -split "\`r?\`n" | Where-Object { $_ -ne '' }
$cut = $lines[0] -eq 'cut'
$paths = @($lines | Select-Object -Skip 1)
$list = New-Object System.Collections.Specialized.StringCollection
foreach ($p in $paths) { [void]$list.Add($p) }
$data = New-Object System.Windows.Forms.DataObject
$data.SetFileDropList($list)
$data.SetText(($paths -join "\`r\`n"))
$effect = if ($cut) { 2 } else { 5 }
$data.SetData('Preferred DropEffect', (New-Object System.IO.MemoryStream(,[BitConverter]::GetBytes([int]$effect))))
[System.Windows.Forms.Clipboard]::SetDataObject($data, $true)
`

/** ファイル一覧と、切り取りかどうか（Preferred DropEffect の移動ビット）を JSON で返す。 */
export const READ_SCRIPT = `${PRELUDE}
$d = [System.Windows.Forms.Clipboard]::GetDataObject()
$files = @()
$effect = 5
if ($d -ne $null -and $d.GetDataPresent([System.Windows.Forms.DataFormats]::FileDrop)) {
  $files = [string[]]$d.GetData([System.Windows.Forms.DataFormats]::FileDrop)
}
if ($files.Count -gt 0 -and $d.GetDataPresent('Preferred DropEffect')) {
  $s = $d.GetData('Preferred DropEffect')
  if ($s -is [System.IO.MemoryStream]) { $b = $s.ToArray(); if ($b.Length -ge 4) { $effect = [BitConverter]::ToInt32($b, 0) } }
}
[Console]::Out.Write((@{ paths = $files; cut = (($effect -band 2) -ne 0) } | ConvertTo-Json -Compress))
`

/** 読み取り結果を検証する。形式が違えば null。 */
export function parseReadOutput(stdout: string): FileClip | null {
  try {
    const v = JSON.parse(stdout.trim()) as { paths?: unknown; cut?: unknown }
    const raw = typeof v.paths === 'string' ? [v.paths] : v.paths
    if (!Array.isArray(raw) || !raw.every((p) => typeof p === 'string')) return null
    return { paths: raw as string[], cut: v.cut === true }
  } catch {
    return null
  }
}

/** 書き込みスクリプトに渡す標準入力。 */
export function writeInput(paths: readonly string[], cut: boolean): string {
  return [cut ? 'cut' : 'copy', ...paths].join('\n')
}

const TIMEOUT_MS = 10_000

function runPowerShell(script: string, input: string): Promise<string | null> {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
        '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    } catch {
      resolve(null)
      return
    }
    let out = ''
    const timer = setTimeout(() => { child.kill(); resolve(null) }, TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => { out += c })
    child.on('error', () => { clearTimeout(timer); resolve(null) })
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? out : null) })
    child.stdin.end(input, 'utf8')
  })
}

// 書き込みの直後に貼り付けても古い内容を読まないよう、順番に実行する。
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

/** 成功すれば true。Windows 以外と失敗時は false を返し、呼び出し側はアプリ内だけで扱う。空の一覧はクリップボードを空にする。 */
export function writeFileClipboard(paths: readonly string[], cut: boolean): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  if (!paths.length) return serial(async () => { clipboard.clear(); return true })
  return serial(async () => (await runPowerShell(WRITE_SCRIPT, writeInput(paths, cut))) !== null)
}

/** Windows 以外と失敗時は null。ファイルがなければ空の一覧。 */
export function readFileClipboard(): Promise<FileClip | null> {
  if (process.platform !== 'win32') return Promise.resolve(null)
  return serial(async () => {
    const out = await runPowerShell(READ_SCRIPT, '')
    return out === null ? null : parseReadOutput(out)
  })
}
