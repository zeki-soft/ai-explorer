import { execFile } from 'node:child_process'
import { absoluteShellPath, SHELL_ICON_BATCH, SHELL_LOCATIONS, type ShellLocation } from '../shared/shellicons'

// シェル拡張やドライブの応答を別プロセスで待つ。
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class ExplorerIcon {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct FileInfo {
        public IntPtr Icon;
        public int Index;
        public uint Attributes;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string Type;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SHGetFileInfo(string path, uint attrs, out FileInfo info, uint size, uint flags);
    [DllImport("shell32.dll", EntryPoint = "SHGetFileInfoW")]
    private static extern IntPtr SHGetFileInfo(IntPtr pidl, uint attrs, out FileInfo info, uint size, uint flags);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHParseDisplayName(string name, IntPtr binding, out IntPtr pidl, uint mask, out uint attrs);
    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr icon);
    [DllImport("shell32.dll", EntryPoint = "#660")]
    public static extern bool FileIconInit(bool restoreCache);

    public static string Read(string kind, string value) {
        const uint Icon = 0x100, Pidl = 8, UseFileAttributes = 16, Normal = 128;
        const uint AddOverlays = 0x20, OverlayIndex = 0x40;
        uint size = (uint)Marshal.SizeOf(typeof(FileInfo));
        FileInfo info;
        if (kind == "location") {
            IntPtr pidl;
            uint attrs;
            if (SHParseDisplayName(value, IntPtr.Zero, out pidl, 0, out attrs) != 0) return null;
            try { SHGetFileInfo(pidl, 0, out info, size, Icon | Pidl); }
            finally { Marshal.FreeCoTaskMem(pidl); }
        } else if (kind == "extension") {
            SHGetFileInfo("file" + value, Normal, out info, size, Icon | UseFileAttributes);
        } else {
            SHGetFileInfo(value, 0, out info, size, Icon | AddOverlays | OverlayIndex);
        }

        if (info.Icon == IntPtr.Zero) return null;
        try {
            // 拡張子の共通画像がある場合は、オーバーレイ付きの画像だけ返す。
            if (kind == "overlay" && (info.Index & 0xFF000000) == 0) return null;
            using (var icon = System.Drawing.Icon.FromHandle(info.Icon))
            using (var bitmap = icon.ToBitmap())
            using (var stream = new MemoryStream()) {
                bitmap.Save(stream, ImageFormat.Png);
                return Convert.ToBase64String(stream.ToArray());
            }
        } finally { DestroyIcon(info.Icon); }
    }
}
'@
$inputItems = (ConvertFrom-Json ([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())))).items
if ($inputItems.kind -contains 'path' -or $inputItems.kind -contains 'overlay') {
    [void][ExplorerIcon]::FileIconInit($true)
}
for ($i = 0; $i -lt $inputItems.Count; $i++) {
    try {
        $item = $inputItems[$i]
        $png = [ExplorerIcon]::Read($item.kind, $item.value)
        if ($png) { [Console]::WriteLine("$i $png") }
    } catch { }
}
`
const encoded = Buffer.from(script, 'utf16le').toString('base64')

function shellInput(item: unknown): { kind: string; value: string } | null {
  if (!item || typeof item !== 'object' || !('kind' in item) || !('value' in item)) return null
  const { kind, value } = item
  if (typeof value !== 'string' || value.includes('\0')) return null
  if (kind === 'location' && Object.hasOwn(SHELL_LOCATIONS, value)) {
    return { kind, value: SHELL_LOCATIONS[value as ShellLocation] }
  }
  if (kind === 'extension' && /^(?:\.[^\\/:*?"<>|]{1,255})?$/.test(value)) return { kind, value }
  if ((kind === 'path' || kind === 'overlay') && value.length <= 32767 && absoluteShellPath.test(value)) return { kind, value }
  return null
}

export function readShellIcons(items: unknown): Promise<(string | null)[]> {
  if (!Array.isArray(items) || !items.length || items.length > SHELL_ICON_BATCH) return Promise.resolve([])
  const input = items.map(shellInput)
  const images = Array<string | null>(items.length).fill(null)
  if (!input.some(Boolean)) return Promise.resolve(images)
  return new Promise(resolve => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', encoded], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 2 * 1024 * 1024,
    }, (_error, stdout) => {
      // タイムアウトまでに取得できたアイコンは表示する。
      for (const line of stdout.split(/\r?\n/)) {
        const match = /^(\d+) (iVBORw0KGgo[A-Za-z0-9+/=]+)$/.exec(line)
        if (match && Number(match[1]) < images.length) images[Number(match[1])] = 'data:image/png;base64,' + match[2]
      }
      resolve(images)
    })
    child.stdin?.on('error', () => { /* 終了時の結果は execFile のコールバックで受け取る。 */ })
    child.stdin?.end(Buffer.from(JSON.stringify({ items: input }), 'utf16le').toString('base64'))
  })
}
