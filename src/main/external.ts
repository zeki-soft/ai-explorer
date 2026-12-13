import { spawn } from 'node:child_process';
import { dialog } from 'electron';

// 起動先のシェルの PATH に claude がある前提。
export function openExternalTerminal(path: string): void {
  if (process.platform === 'win32') return openWindows(path);
  if (process.platform === 'darwin') return openMac(path);
  return openLinux(path);
}

// Windows（0.9.0 と同じ）

function openWindows(path: string): void {
  // Windows Terminal の -d で開始位置を指定し、終了後も PowerShell を残す。
  try {
    const wt = spawn('wt.exe', ['-d', path, 'powershell', '-NoExit', '-Command', 'claude'], {
      detached: true, stdio: 'ignore',
    });
    wt.on('error', () => fallback(path));
    wt.unref();
  } catch {
    fallback(path);
  }
}

function fallback(path: string): void {
  const ps = spawn('powershell', ['-NoExit', '-Command', `Set-Location -LiteralPath '${path.replace(/'/g, "''")}'; claude`], {
    detached: true, stdio: 'ignore', shell: false,
  });
  ps.unref();
}

// macOS での起動

/** フォルダー名は AppleScript とシェルの両方で解釈される。各段階で一度だけエスケープする。 */
export function appleScriptLiteral(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function openMac(path: string): void {
  // 標準の Terminal.app で実行して前面に出す。
  const script = [
    'tell application "Terminal"',
    `  do script "cd " & quoted form of ${appleScriptLiteral(path)} & " && claude"`,
    '  activate',
    'end tell',
  ].join('\n');
  try {
    const p = spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' });
    p.on('error', (err) => explain(`ターミナルを開けませんでした: ${err.message}`));
    p.unref();
  } catch (err) {
    explain(`ターミナルを開けませんでした: ${(err as Error).message}`);
  }
}

// Linux での起動

/** 共通の端末指定方法がないため、候補を順番に試す。 */
const RUN = 'claude; exec bash'; // 実行後もウィンドウを残す。

const LINUX_TERMINALS: { cmd: string; args: (path: string) => string[] }[] = [
  { cmd: 'gnome-terminal', args: (p) => [`--working-directory=${p}`, '--', 'bash', '-c', RUN] },
  { cmd: 'konsole', args: (p) => ['--workdir', p, '-e', 'bash', '-c', RUN] },
  { cmd: 'xfce4-terminal', args: (p) => [`--working-directory=${p}`, '-x', 'bash', '-c', RUN] },
  { cmd: 'xterm', args: () => ['-e', 'bash', '-c', RUN] },
];

function openLinux(path: string, i = 0): void {
  const t = LINUX_TERMINALS[i];
  if (!t) {
    return explain(
      '対応するターミナルエミュレーターが見つかりませんでした。Claude Explorer は ' +
        LINUX_TERMINALS.map((x) => x.cmd).join(', ') +
        ' を探します。いずれかをインストールするか、自分でターミナルを開いて claude を実行してください。',
    );
  }
  try {
    const p = spawn(t.cmd, t.args(path), { cwd: path, detached: true, stdio: 'ignore' });
    // 未インストール時の ENOENT は非同期で届く。事前検索せず、ここで次の候補に進む。
    p.on('error', () => openLinux(path, i + 1));
    p.unref();
  } catch {
    openLinux(path, i + 1);
  }
}

// 起動失敗時の処理

/** KAN-70 端末を起動できなければ理由を通知する。メインプロセスを待たせない。 */
function explain(message: string): void {
  console.error('[external]', message);
  void dialog
    .showMessageBox({ type: 'error', title: 'ターミナルで開く', message })
    .catch(() => {});
}
