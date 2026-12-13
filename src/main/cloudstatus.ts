import { execFile } from 'node:child_process'
import type { CloudFolderStatus, CloudItemStatus } from '../shared/cloudstatus'

// Cloud Files の属性だけを列挙し、ファイルの内容は開かない。
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class CloudStatusReader {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct FindData {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint SizeHigh, SizeLow, ReparseTag, Reserved;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string ShortName;
    }

    public struct Item {
        public string Name;
        public uint Attributes, State;
    }

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int CfGetSyncRootInfoByPath(string path, int infoClass, out long info, uint length, out uint returned);
    [DllImport("cldapi.dll")]
    private static extern uint CfGetPlaceholderStateFromFindData(ref FindData data);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindFirstFile(string path, out FindData data);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool FindNextFile(IntPtr handle, out FindData data);
    [DllImport("kernel32.dll")]
    private static extern bool FindClose(IntPtr handle);

    public static bool IsSyncFolder(string path) {
        long id;
        uint returned;
        return CfGetSyncRootInfoByPath(path, 0, out id, 8, out returned) == 0;
    }

    public static IEnumerable<Item> Items(string path) {
        FindData data;
        var handle = FindFirstFile(path.TrimEnd('\\') + "\\*", out data);
        if (handle == new IntPtr(-1)) yield break;
        try {
            do {
                if (data.Name == "." || data.Name == "..") continue;
                yield return new Item { Name = data.Name, Attributes = data.Attributes,
                    State = CfGetPlaceholderStateFromFindData(ref data) };
            } while (FindNextFile(handle, out data));
        } finally { FindClose(handle); }
    }
}
'@
$dir = $env:AI_EXPLORER_CLOUD_DIR
if (-not [CloudStatusReader]::IsSyncFolder($dir)) { exit }
[Console]::WriteLine('cloud')
$entries = @([CloudStatusReader]::Items($dir))
# プロバイダーの応答が遅い場合も、まずファイル属性から分かる状態を返す。
foreach ($entry in $entries) {
    $name = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($entry.Name))
    [Console]::WriteLine("$name $($entry.Attributes) $($entry.State) 0 0")
}
try {
    $shell = New-Object -ComObject Shell.Application
    $folder = $shell.Namespace($dir)
} catch { }
if (-not $folder) { exit }
foreach ($entry in $entries) {
    $transfer = 0
    $shared = 0
    try {
        $item = $folder.ParseName($entry.Name)
        if ($item) {
            $transfer = [uint32]$item.ExtendedProperty('System.SyncTransferStatus')
            $sharing = @($item.ExtendedProperty('System.StorageProviderShareStatuses'))
            if ($sharing -contains 'Shared' -or $sharing -contains 'Public' -or $sharing -contains 'Group') {
                $shared = 1
            }
        }
    } catch { }
    if ($transfer -or $shared) {
        $name = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($entry.Name))
        [Console]::WriteLine("$name $($entry.Attributes) $($entry.State) $transfer $shared")
    }
}
`
const encodedScript = Buffer.from(script, 'utf16le').toString('base64')

export function resolveCloudStatus(attributes: number, state: number, transfer: number, shared: boolean): CloudItemStatus {
  const item: CloudItemStatus = shared ? { shared } : {}
  // SYNC_TRANSFER_STATUS は同期プロバイダーが報告する状態を優先する。
  if (transfer & 0x10) item.status = 'error'
  else if (transfer & 0x08) item.status = 'paused'
  else if (transfer & 0x24) item.status = 'syncing'
  else if (transfer & 0x03) item.status = 'pending'
  else if (state !== 0xffffffff && (state & 0x01)) {
    // CF_PLACEHOLDER_STATE_IN_SYNC / PARTIALLY_ON_DISK
    if (!(state & 0x08)) item.status = 'pending'
    // FILE_ATTRIBUTE_OFFLINE / RECALL_ON_OPEN / RECALL_ON_DATA_ACCESS
    else if ((state & 0x20) || (attributes & 0x441000)) item.status = 'online'
    else item.status = attributes & 0x80000 ? 'pinned' : 'local'
  }
  return item
}

export function readCloudStatus(path: unknown): Promise<CloudFolderStatus | null> {
  if (typeof path !== 'string' || path.includes('\0')) return Promise.resolve(null)
  const dir = path.replace(/\//g, '\\')
  if (!/^(?:\\\\\?\\)?[A-Za-z]:\\/.test(dir)) return Promise.resolve(null)
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', encodedScript], {
      env: { ...process.env, AI_EXPLORER_CLOUD_DIR: dir },
      windowsHide: true,
      timeout: 6000,
      maxBuffer: 4 * 1024 * 1024,
    }, (_error, stdout) => {
      const [heading, ...lines] = stdout.split(/\r?\n/)
      if (heading !== 'cloud') return resolve(null)
      const items = new Map<string, CloudItemStatus>()
      for (const line of lines) {
        const match = /^([A-Za-z0-9+/=]+) (\d+) (\d+) (\d+) ([01])$/.exec(line)
        if (!match) continue
        const [, name, attrs, state, transfer, shared] = match
        const item = resolveCloudStatus(Number(attrs), Number(state), Number(transfer), shared === '1')
        if (item.status || item.shared) items.set(Buffer.from(name, 'base64').toString('utf8'), item)
      }
      resolve([...items])
    })
  })
}
