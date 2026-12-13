import * as pty from 'node-pty'
import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, delimiter, basename } from 'node:path'
import { homedir } from 'node:os'
import { isWindows } from '../shared/pathutil'
import { CodexSessionWatcher, hasRollout } from './codex'
import { AntigravityLogWatcher, antigravityLogPath, hasConversation } from './antigravity'

type Handle = {
  proc: pty.IPty
  agentSpawned?: boolean
  sessionId?: string
  /** #15 状態を通知するフックを渡して起動した端末。 */
  hooked?: boolean
  /** KAN-100 通常のシェル端末に限り実行ファイル名を記録する。 */
  shellFile?: string
}

/** KAN-90 Windows の node-pty は PATH を検索しないため既知の場所も含めて解決する。 */
function resolveCli(command: string): string {
  const exts = isWindows ? ['.exe', '.cmd', '.bat', ''] : ['']
  const dirs = (process.env.PATH || '').split(delimiter)
  dirs.push(join(homedir(), '.local', 'bin')) // Claude Code の標準インストール先
  // #14 Antigravity CLI の標準インストール先。インストール直後は PATH に反映されていないことがある。
  if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, 'agy', 'bin'))
  // launchd の PATH にないユーザー用コマンドの場所
  if (!isWindows) dirs.push('/opt/homebrew/bin', '/usr/local/bin')
  for (const dir of dirs) {
    if (!dir) continue
    for (const ext of exts) {
      const full = join(dir, `${command}${ext}`)
      if (existsSync(full)) return full
    }
  }
  return command // 見つからなければ元の起動エラーを返す。
}

const CLAUDE = resolveCli('claude')
const CODEX = resolveCli('codex')
const AGY = resolveCli('agy')

/** #13 親の Codex が設定した実行状態を子に継承させない。 */
const INHERITED_CODEX_VARS = [
  'CODEX_THREAD_ID',
  'CODEX_SANDBOX',
  'CODEX_SANDBOX_NETWORK_DISABLED',
  'CODEX_INTERNAL_ORIGINATOR_OVERRIDE',
]

/** #14 親の Antigravity が設定した会話と接続先を子に継承させない。 */
const INHERITED_ANTIGRAVITY_VARS = [
  'ANTIGRAVITY_CONVERSATION_ID',
  'ANTIGRAVITY_PROJECT_ID',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_CSRF_TOKEN',
]

/** KAN-90 cmd と bat はコマンドプロセッサーを介して実行する。 */
function cliCommand(cli: string, args: string[]): { file: string; args: string[] | string } {
  return /\.(cmd|bat)$/i.test(cli)
    ? { file: process.env.COMSPEC || 'cmd.exe', args: batchCommandLine(cli, args) }
    : { file: cli, args }
}

/** 親が非対話端末でも、実際に描画する xterm.js の色数を伝える。 */
function agentEnv(): Record<string, string> {
  const env = launchEnv()
  delete env.NO_COLOR
  delete env.FORCE_COLOR
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  return env
}

/** KAN-90 通常の端末で起動するシェル。環境ごとに既定値を選ぶ。 */
function shellCommand(): { file: string; args: string[] } {
  if (isWindows) return { file: 'powershell.exe', args: ['-NoLogo'] }
  const file = process.env.SHELL || '/bin/bash'
  return { file, args: process.platform === 'darwin' ? ['-l'] : [] }
}

/** 起動引数に入る外部由来の値は、復元時も含めて検証する。 */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** KAN-40 起動前の拒否と実際の起動失敗を区別する。 */
export class PtyArgError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PtyArgError'
  }
}

/** KAN-67 親の Claude Code が設定した入れ子判定用の環境変数を子に継承させない。 */
const INHERITED_SESSION_VARS = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_BRIDGE_SESSION_ID',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_PID',
  'CLAUDE_EXPLORER_MCP_TOKEN',
  'CLAUDE_EXPLORER_PTY_ID',
]

/** KAN-67 起動時に継承したアプリ固有の値を指定環境から削除する。既定では process.env を直接変更する。 */
export function stripInheritedAppSecrets(env: NodeJS.ProcessEnv = process.env): void {
  delete env.CLAUDE_EXPLORER_MCP_TOKEN
  delete env.CLAUDE_EXPLORER_PTY_ID
}

export function launchEnv(
  base: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue
    if (INHERITED_SESSION_VARS.includes(k)) continue
    env[k] = v
  }
  return env
}

/** KAN-40 MCP の起動後に index.ts から設定する。 */
let mcp: { configPath: string; token: string; settingsPath: string } | null = null

export function setMcpInjection(
  v: { configPath: string; token: string; settingsPath: string } | null,
): void {
  mcp = v
}

/** cmd.exe の /c 以降は独自の解釈を受けるため通常の引数と扱いが異なる。 */
const CMD_SAFE_BARE = /^[\w.:\\/=-]+$/
function batchCommandLine(shim: string, args: string[]): string {
  const tail = args.map((a) => (CMD_SAFE_BARE.test(a) ? a : `"${a}"`)).join(' ')
  return `/c ""${shim}"${tail ? ` ${tail}` : ''}"`
}

/** KAN-100 シェルが前景コマンドを実行中か判定する。判定できなければ不明のまま返す。 */
const BUSY_TIMEOUT_MS = 1000

/** ファイル探索が必要なため初回だけ遅延解決する。 */
let agentPath: string | null | undefined
function consoleListAgent(): string | null {
  if (agentPath === undefined) {
    try {
      agentPath = require.resolve('node-pty/lib/conpty_console_list_agent.js')
    } catch {
      agentPath = null // 判定不能時は警告する。
    }
  }
  return agentPath
}

/** 補助プロセス自身を除いたコンソールの接続プロセスを調べる。 */
function consoleProcessList(shellPid: number): Promise<number[] | undefined> {
  const agentFile = consoleListAgent()
  if (!agentFile) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    let agent: ChildProcess
    try {
      // Electron 外でも Node として動くようにする。
      agent = fork(agentFile, [String(shellPid)], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      })
    } catch {
      resolve(undefined)
      return
    }
    let settled = false
    const done = (v: number[] | undefined) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // 応答を諦めた場合だけ補助プロセスを終了する。
      if (v === undefined) { try { agent.kill() } catch { /* 既に終了済み */ } }
      resolve(v)
    }
    // 応答が遅いだけで待機中と誤判定しないよう、期限切れは不明とする。
    const timer = setTimeout(() => done(undefined), BUSY_TIMEOUT_MS)
    agent.on('message', (m: { consoleProcessList?: number[] }) =>
      done(Array.isArray(m?.consoleProcessList)
        ? m.consoleProcessList.filter((p) => p !== agent.pid)
        : undefined))
    agent.on('error', () => done(undefined))
    // 正常時は応答後に発火する。未解決なら応答前に終了したことを示す。
    agent.on('exit', () => done(undefined))
  })
}

/** KAN-100 POSIX では node-pty のプロセス名をシェル名と照合する。 */
function posixBusy(h: Handle): boolean | undefined {
  let fg: string
  try {
    fg = h.proc.process
  } catch {
    return undefined
  }
  if (!fg || !h.shellFile) return undefined
  const name = (s: string) => basename(s).replace(/^-/, '')
  return name(fg) !== name(h.shellFile)
}

export class PtyManager {
  private handles = new Map<string, Handle>()
  /** KAN-73 Claude のセッション ID と端末 ID を対応付け、終了した端末には通知しない。 */
  private sessions = new Map<string, string>()
  /** #13 #14 Codex と Antigravity の会話 ID は起動後に分かるため、分かった時点で通知する。 */
  private onAgentSession: (ptyId: string, sessionId: string) => void = () => {}
  private codexWatcher = new CodexSessionWatcher((id, sessionId) => this.onAgentSession(id, sessionId))
  /** #14 Antigravity の会話 ID もログから分かった時点で通知する。会話を切り替えたときも通知する。 */
  private antigravityWatcher = new AntigravityLogWatcher(
    (id, sessionId) => this.onAgentSession(id, sessionId),
    (id) => this.onInterrupted(id),
  )
  /** #15 Antigravity が端末に通知しない中断を、ログから検出して通知する。 */
  onInterrupted: (ptyId: string) => void = () => {}

  spawn(
    opts: {
      path: string; resumeId?: string; shell?: boolean; sessionId?: string
      /** #13 Claude の代わりに Codex を起動する。 */
      codex?: boolean
      /** #14 Claude の代わりに Antigravity CLI（agy）を起動する。 */
      antigravity?: boolean
      /** KAN-41 エージェントから要求された起動であることを記録し、再帰起動を防ぐ。 */
      agentSpawned?: boolean
    },
    onData: (id: string, d: string) => void,
    onExit: (id: string, code: number) => void,
    onAgentSession?: (ptyId: string, sessionId: string) => void,
  ): string {
    // シェルの分岐より前に引数を検証する。
    for (const key of ['resumeId', 'sessionId'] as const) {
      const v = opts[key]
      if (v !== undefined && !SESSION_ID.test(v))
        throw new PtyArgError(`pty: ${key} is not a session id`)
    }

    const id = randomUUID()

    // Claude を起動しない対話シェル。
    if (opts.shell) {
      let proc: pty.IPty
      const sh = shellCommand()
      try {
        proc = pty.spawn(sh.file, sh.args, {
          name: 'xterm-color', cwd: opts.path, cols: 80, rows: 24,
          env: launchEnv(),
        })
      } catch (err) {
        const msg = `\r\n\x1b[31mFailed to launch shell: ${(err as Error).message}\x1b[0m\r\n`
        queueMicrotask(() => { onData(id, msg); onExit(id, 1) })
        return id
      }
      proc.onData((d) => onData(id, d))
      proc.onExit(({ exitCode }) => { onExit(id, exitCode); this.handles.delete(id) })
      // KAN-100 処理中か判定するシェルだけに shellFile を設定する。
      this.handles.set(id, { proc, shellFile: sh.file })
      return id
    }

    if (opts.codex) {
      if (onAgentSession) this.onAgentSession = onAgentSession
      return this.spawnCodex(id, opts.path, opts.resumeId, onData, onExit)
    }
    if (opts.antigravity) {
      if (onAgentSession) this.onAgentSession = onAgentSession
      return this.spawnAntigravity(id, opts.path, opts.resumeId, onData, onExit)
    }

    // resumeId は会話の再開用、sessionId は新規作成時に指定する ID。
    const claudeArgs = opts.resumeId
      ? ['--resume', opts.resumeId]
      : opts.sessionId
        ? ['--session-id', opts.sessionId]
        : []
    // KAN-41 エージェントが起動した子には同じ制御権限を渡さない。
    const agentControl = opts.agentSpawned ? null : mcp
    if (agentControl) {
      claudeArgs.push('--mcp-config', agentControl.configPath)
      claudeArgs.push('--settings', agentControl.settingsPath)
    } else if (opts.agentSpawned) claudeArgs.push('--strict-mcp-config')
    const { file, args } = cliCommand(CLAUDE, claudeArgs)
    const env = agentEnv()

    let proc: pty.IPty
    try {
      proc = pty.spawn(file, args, {
        name: env.TERM,
        cwd: opts.path,
        cols: 80,
        rows: 24,
        // 自分が動作している端末を識別できるよう、今回発行した ID を渡す。
        env: {
          ...env,
          ...(agentControl
            ? { CLAUDE_EXPLORER_MCP_TOKEN: agentControl.token, CLAUDE_EXPLORER_PTY_ID: id }
            : {}),
        },
      })
    } catch (err) {
      // 起動失敗は端末内に表示する。
      const msg = `\r\n\x1b[31mFailed to launch Claude: ${(err as Error).message}\x1b[0m\r\nTried: ${CLAUDE}\r\n`
      queueMicrotask(() => {
        onData(id, msg)
        onExit(id, 1)
      })
      return id
    }

    // KAN-73 再開時もフックが報告する ID で登録する。
    const sessionId = opts.resumeId ?? opts.sessionId
    proc.onData((d) => onData(id, d))
    proc.onExit(({ exitCode }) => {
      onExit(id, exitCode)
      this.forget(id)
    })
    this.handles.set(id, {
      proc, agentSpawned: opts.agentSpawned, sessionId, hooked: !!agentControl,
    })
    if (sessionId) this.sessions.set(sessionId, id)
    return id
  }

  private spawnCodex(
    id: string, path: string, resumeId: string | undefined,
    onData: (id: string, d: string) => void,
    onExit: (id: string, code: number) => void,
  ): string {
    // 会話が削除されていた場合は、エラーにせず新しい会話を始める。
    const resume = resumeId && hasRollout(resumeId) ? resumeId : undefined
    const { file, args } = cliCommand(CODEX, resume ? ['resume', resume] : [])
    const env = agentEnv()
    for (const k of INHERITED_CODEX_VARS) delete env[k]

    let proc: pty.IPty
    try {
      proc = pty.spawn(file, args, { name: env.TERM, cwd: path, cols: 80, rows: 24, env })
    } catch (err) {
      const msg = `\r\n\x1b[31mFailed to launch Codex: ${(err as Error).message}\x1b[0m\r\nTried: ${CODEX}\r\n`
      queueMicrotask(() => { onData(id, msg); onExit(id, 1) })
      return id
    }
    proc.onData((d) => onData(id, d))
    proc.onExit(({ exitCode }) => {
      onExit(id, exitCode)
      this.forget(id)
    })
    this.handles.set(id, { proc })
    if (!resume) this.codexWatcher.add(id, path)
    return id
  }

  private spawnAntigravity(
    id: string, path: string, resumeId: string | undefined,
    onData: (id: string, d: string) => void,
    onExit: (id: string, code: number) => void,
  ): string {
    // 会話が削除されていた場合は、エラーにせず新しい会話を始める。
    const resume = resumeId && hasConversation(resumeId) ? resumeId : undefined
    const log = antigravityLogPath(id)
    const agyArgs = ['--log-file', log]
    if (resume) agyArgs.push('--conversation', resume)
    const { file, args } = cliCommand(AGY, agyArgs)
    const env = agentEnv()
    for (const k of INHERITED_ANTIGRAVITY_VARS) delete env[k]
    // #15 xterm は OSC 7501 を読めるので、CLI の端末検出を省略する。
    if (env.AGY_CLI_OSC7501?.toLowerCase() !== 'off') {
      env.AGY_CLI_OSC7501 = 'on'
      env.AGY_CLI_OSC7501_MESSAGES = 'brief'
    }

    let proc: pty.IPty
    try {
      proc = pty.spawn(file, args, { name: env.TERM, cwd: path, cols: 80, rows: 24, env })
    } catch (err) {
      const msg = `\r\n\x1b[31mFailed to launch Antigravity: ${(err as Error).message}\x1b[0m\r\nTried: ${AGY}\r\n`
      queueMicrotask(() => { onData(id, msg); onExit(id, 1) })
      return id
    }
    proc.onData((d) => onData(id, d))
    proc.onExit(({ exitCode }) => {
      onExit(id, exitCode)
      this.forget(id)
    })
    this.handles.set(id, { proc })
    this.antigravityWatcher.add(id, log, resume)
    return id
  }

  private forget(id: string) {
    this.codexWatcher.remove(id)
    this.antigravityWatcher.remove(id)
    const session = this.handles.get(id)?.sessionId
    if (session && this.sessions.get(session) === id) this.sessions.delete(session)
    this.handles.delete(id)
  }

  /** /clear 後も同じ Claude 端末に限って追跡を更新する。他タブの ID は奪わない。 */
  changeSession(id: string, sessionId: string): boolean {
    const handle = this.handles.get(id)
    if (!handle?.sessionId || handle.agentSpawned || !SESSION_ID.test(sessionId)
      || this.sessions.get(handle.sessionId) !== id || this.sessions.has(sessionId)) return false
    this.sessions.delete(handle.sessionId)
    handle.sessionId = sessionId
    this.sessions.set(sessionId, id)
    return true
  }

  /** #15 状態を通知するフックを渡して起動したか。 */
  hooked(id: string): boolean {
    return this.handles.get(id)?.hooked === true
  }

  /** KAN-73 対象の Claude セッションを実行中の端末を返す。 */
  ptyForSession(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)
  }

  /** KAN-41 アプリ経由で起動した対象セッションを数える。通常のシェルは除く。 */
  agentSessions(): number {
    return [...this.handles.values()].filter((h) => h.agentSpawned).length
  }

  /** KAN-100 指定されたシェルの前景処理を調べる。判定不能な場合も閉じる前に確認する。 */
  async busy(ids: readonly string[]): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = {}
    await Promise.all(ids.map(async (id) => {
      const h = this.handles.get(id)
      if (!h?.shellFile) return
      const b = isWindows
        ? await consoleProcessList(h.proc.pid).then((list) =>
          list?.some((p) => p !== h.proc.pid))
        : posixBusy(h)
      if (b !== undefined) out[id] = b
    }))
    return out
  }

  write(id: string, data: string) {
    this.handles.get(id)?.proc.write(data)
  }
  /** KAN-70 端末の終了と書き込みが競合したときの例外を捕捉する。 */
  resize(id: string, cols: number, rows: number) {
    const h = this.handles.get(id)
    if (!h) return
    try {
      h.proc.resize(cols, rows)
    } catch (err) {
      // 終了直後の例外だけを無視し、その他は記録する。
      console.warn(`pty ${id}: resize failed`, (err as Error).message)
    }
  }
  kill(id: string) {
    const h = this.handles.get(id)
    h?.proc.kill()
    this.forget(id)
  }
}
