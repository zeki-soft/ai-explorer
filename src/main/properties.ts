// #17 Windows 標準の「プロパティ」画面を開く。
import { spawn } from 'node:child_process'
import { win32 } from 'node:path'

/**
 * Electron にはプロパティ画面を開く API がないため、PowerShell からシェルの関数を呼ぶ。
 * 画面はこのプロセスの持ち物なので、閉じられるまで終了しない。
 */
const SHELL_PROPERTIES = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public static class ShellProperties {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SHELLEXECUTEINFO {
    public int cbSize; public uint fMask; public IntPtr hwnd;
    public string lpVerb, lpFile, lpParameters, lpDirectory;
    public int nShow; public IntPtr hInstApp, lpIDList;
    public string lpClass; public IntPtr hkeyClass; public uint dwHotKey; public IntPtr hIcon, hProcess;
  }
  [ComImport, Guid("b63ea76d-1f85-456f-a19c-48159efa858b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemArray {
    void BindToHandler(IntPtr bc, ref Guid bhid, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object result);
  }
  delegate bool EnumProc(IntPtr hwnd, IntPtr l);

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ShellExecuteExW(ref SHELLEXECUTEINFO info);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHParseDisplayName(string name, IntPtr bc, out IntPtr pidl, uint sfgao, out uint psfgao);
  [DllImport("shell32.dll", PreserveSig = false)]
  static extern void SHCreateShellItemArrayFromIDLists(uint n, IntPtr[] pidls, [MarshalAs(UnmanagedType.IUnknown)] out object array);
  [DllImport("shell32.dll", PreserveSig = false)]
  static extern void SHMultiFileProperties([MarshalAs(UnmanagedType.IUnknown)] object dataObject, uint flags);
  [DllImport("shell32.dll")] static extern void SHSetInstanceExplorer(IntPtr unknown);
  [DllImport("shlwapi.dll", PreserveSig = false)] static extern void SHCreateThreadRef(IntPtr count, out IntPtr unknown);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

  public static void Run(string[] paths) {
    // 高 DPI の画面でぼやけないようにする。
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    // シェルが裏で処理している間はこのプロセスの参照を増やすので、それを見て終了を遅らせる。
    IntPtr refCount = Marshal.AllocHGlobal(4), reference;
    SHCreateThreadRef(refCount, out reference);
    SHSetInstanceExplorer(reference);

    if (paths.Length == 1) OpenOne(paths[0]); else OpenMany(paths);

    bool shown = false;
    int waited = 0, idle = 0;
    // 参照を増やさない処理（複数項目の属性変更など）もあるため、ウィンドウがない状態が5秒続いてから終了する。
    while (idle < 25) {
      Thread.CurrentThread.Join(200); // Sleep と違い、COM の呼び出しを受け付けながら待つ。
      var windows = VisibleWindows();
      if (shown) {
        idle = windows.Count == 0 && Marshal.ReadInt32(refCount) <= 1 ? idle + 1 : 0;
      } else if (windows.Count > 0) {
        shown = true;
        BringToFront(windows[0]);
        Console.Out.WriteLine("shown");
        Console.Out.Flush();
      } else if (++waited > 75) {
        return;
      }
    }
  }

  static void OpenOne(string path) {
    var info = new SHELLEXECUTEINFO();
    info.cbSize = Marshal.SizeOf(info);
    info.fMask = 0x0000000C | 0x00000100 | 0x00000400; // INVOKEIDLIST | NOASYNC | FLAG_NO_UI
    info.lpVerb = "properties";
    info.lpFile = path;
    info.nShow = 5;
    if (!ShellExecuteExW(ref info)) throw new System.ComponentModel.Win32Exception();
  }

  static void OpenMany(string[] paths) {
    var pidls = new IntPtr[paths.Length];
    for (int i = 0; i < paths.Length; i++) {
      uint attributes;
      SHParseDisplayName(paths[i], IntPtr.Zero, out pidls[i], 0, out attributes);
    }
    object array, data;
    SHCreateShellItemArrayFromIDLists((uint)pidls.Length, pidls, out array);
    var handler = new Guid("B8C0BD9F-ED24-455c-83E6-D5390C4FE8C4"); // BHID_DataObject
    var iid = new Guid("0000010e-0000-0000-C000-000000000046"); // IDataObject
    ((IShellItemArray)array).BindToHandler(IntPtr.Zero, ref handler, ref iid, out data);
    SHMultiFileProperties(data, 0);
  }

  static List<IntPtr> VisibleWindows() {
    var found = new List<IntPtr>();
    uint me = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
    EnumWindows(delegate(IntPtr hwnd, IntPtr l) {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid == me && IsWindowVisible(hwnd)) found.Add(hwnd);
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // アプリの背面に隠れないようにする。前面化が拒否されても、重なり順は最前面に移す。
  static void BringToFront(IntPtr hwnd) {
    SetForegroundWindow(hwnd);
    if (GetForegroundWindow() == hwnd) return;
    const uint keep = 0x0001 | 0x0002 | 0x0010; // NOSIZE | NOMOVE | NOACTIVATE
    SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, keep);
    SetWindowPos(hwnd, new IntPtr(-2), 0, 0, 0, 0, keep);
  }
}
`

/** パスはスクリプトに埋め込まず、標準入力で1行に1つ受け取る。 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::InputEncoding = [Text.Encoding]::UTF8
$paths = [string[]]@([Console]::In.ReadToEnd() -split "\`r?\`n" | Where-Object { $_ -ne '' })
Add-Type -TypeDefinition @'
${SHELL_PROPERTIES}
'@
[ShellProperties]::Run($paths)
`

/** 一度に指定できる項目の上限。 */
const MAX_PATHS = 10_000
/** 画面が出るまで待つ時間。C# のコンパイルを含む。 */
const TIMEOUT_MS = 20_000

function isValidTargets(paths: unknown): paths is string[] {
  return Array.isArray(paths) && paths.length > 0 && paths.length <= MAX_PATHS
    && paths.every((p) => typeof p === 'string' && win32.isAbsolute(p) && !/[\r\n\0]/.test(p))
}

/** 画面が出たら true。プロセスは画面が閉じられるまで残る。 */
function launch(input: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
        '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64'),
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    } catch {
      resolve(false)
      return
    }
    const done = (ok: boolean) => { clearTimeout(timer); resolve(ok) }
    const timer = setTimeout(() => { child.kill(); resolve(false) }, TIMEOUT_MS)
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => {
      out += c
      if (out.includes('shown')) done(true)
    })
    child.on('error', () => done(false))
    child.on('close', () => done(false))
    child.stdin.on('error', () => {}) // 起動直後に終了した場合は close で扱う。
    child.stdin.end(input, 'utf8')
  })
}

// キーの押しっぱなしや連打で同じ画面が重ならないよう、表示待ちの要求はまとめる。
const opening = new Map<string, Promise<boolean>>()

/** 1件はその項目、複数件はまとめたプロパティを表示する。開けなければ false。 */
export function showProperties(paths: unknown): Promise<boolean> {
  if (!isValidTargets(paths)) return Promise.resolve(false)
  const input = paths.join('\n')
  let pending = opening.get(input)
  if (!pending) {
    pending = launch(input).finally(() => opening.delete(input))
    opening.set(input, pending)
  }
  return pending
}
