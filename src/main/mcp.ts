import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { app } from 'electron'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { control } from './control.handlers'
import { ControlError } from './control'
import { isAuthorized } from './mcpauth'
import { canonicalizeAsync } from './policy'
import { HOOK_PATH, PTY_HEADER, stateFromHook } from './claudestate'
import { agentSessionCount, deliverClaudeState } from './pty.handlers'
import { getSettings } from './settings'
import { promptSpawnConfirm } from './spawnconfirm.handlers'
import { createSpawnGuard } from './spawnguard'
import type { ControlOp, ControlResult, ControlTab } from '../shared/types'

/** KAN-40 アプリ内の MCP サーバー。接続設定と環境変数は pty.ts で起動時に渡す。 */

/** モデルに伝わるのはツールの説明だけ。 */
const LIST_TABS_DESCRIPTION =
  'List the tabs currently open in Claude Explorer, the file manager hosting this ' +
  'session. Returns a JSON array of tab objects: id, view ("files" | "terminal" | ' +
  '"viewer"), cwd (absolute Windows path), title, and — for a terminal tab — ptyId, ' +
  'terminalKind ("claude" | "shell"), status ("running" | "waiting" | "stopped") and ' +
  'agentSpawned (true only for a tab open_claude_session opened). A terminal tab has ' +
  'no status until its process emits something, so a missing status does NOT mean it ' +
  'has stopped. Tab ids exist nowhere else, so call this to obtain one. Safe to call ' +
  'again at any time: it only reads, and the list changes as the user opens and ' +
  'closes tabs.'

const CLOSE_TAB_DESCRIPTION =
  'Close one tab in Claude Explorer, the file manager hosting this session. `tabId` ' +
  'is an `id` from list_tabs — no other id works, and ids do not survive a restart. ' +
  'Closing a terminal tab ENDS the process in it: a Claude session there is ' +
  'terminated. Returns {"ok":true}; call list_tabs to see the result. On a timeout ' +
  'the tab may or may not have closed — call list_tabs, do not call this again ' +
  'blindly.'

const OPEN_VIEWER_TAB_DESCRIPTION =
  'Open a read-only tab in Claude Explorer showing the GIT DIFF of one file — the ' +
  'same output as `git diff` for that path. `path` is an ABSOLUTE Windows path to a ' +
  'file (e.g. C:\\Users\\me\\repo\\src\\index.ts) inside a git repository; an ' +
  'unchanged file opens an empty diff. If the file is NOT inside a git repository ' +
  'the call still returns {"ok":true} and the tab shows git\'s own error instead of a ' +
  'diff — so {"ok":true} means the tab was opened, not that a diff was produced. ' +
  'This only shows the USER something: it returns no file contents to you and changes ' +
  'nothing on disk. The new tab appears in list_tabs.'

/** KAN-64 設定変更を即時反映するため、要求ごとに最新の上限で説明を組み立てる。 */
const openClaudeSessionDescription = (free: number): string =>
  'Start a NEW Claude Code session in a new terminal tab of Claude Explorer, in the ' +
  'folder `path` (an ABSOLUTE Windows path, e.g. C:\\Users\\me\\repo). It runs with ' +
  "the user's own permissions and that folder's CLAUDE.md, hooks and settings — " +
  'treat it as the user launching Claude Code there themselves. ' +
  'WHETHER IT ASKS THE USER FIRST DEPENDS ON HOW MANY SESSIONS THIS TOOL ALREADY HAS ' +
  'OPEN, against a number the user sets in Claude Explorer under Settings > ' +
  `Preferences…, currently ${free}. ` +
  (free === 0
    ? 'It is 0, so this tool ASKS EVERY TIME. Nothing you have open, and nothing that ' +
      'has since exited, changes that: no count makes a session free here, and no tab ' +
      'is ever closed on your behalf to make room. '
    : `While fewer than ${free} are open, this call starts the session immediately and ` +
      'returns {"started":true} — no token, no prompt, nothing for the user to answer. ' +
      `Once ${free} are open, it asks. `) +
  'WHEN IT ASKS, it takes two calls: call it with `path` alone and it returns ' +
  '{"needsConfirm":true,"token":…,"path":…,"expiresAt":…} while Claude Explorer asks ' +
  'the user to Allow or Deny that exact folder. Then call it AGAIN with the same ' +
  '`path` and that `token`. If that call returns needsConfirm again, the user has not ' +
  'answered yet — call again with the same token. On success it returns ' +
  '{"started":true}. A token works once, only for the path it was issued for, and ' +
  'expires after two minutes. THE NUMBER IS A THROTTLE, NOT A LIMIT: there is no ' +
  'count at which this tool stops working, and an approval always starts the session, ' +
  'however many are already open. ' +
  'IF THE USER DENIES, STOP: this tool then refuses for a short cooldown and the ' +
  'refusal tells you how many seconds. Do not retry to wait it out — only ask again ' +
  'if the user themselves asks you to. ' +
  'The new session has NO Claude Explorer tools: it cannot open tabs or start ' +
  'further sessions. ' +
  // 上限が有効な場合だけ件数を案内する。
  (free === 0
    ? ''
    : 'A session counts for as long as its TAB stays open in Claude ' +
      'Explorer — including one restored from before Claude Explorer last restarted that ' +
      'has not been reactivated yet. The process ending does not free the slot by itself, ' +
      'but you do not have to close those tabs: when a new session would otherwise need ' +
      'the user to be asked, Claude Explorer first closes the tabs THIS TOOL opened whose ' +
      'Claude process has already exited, and if that brings the count back under the ' +
      'number your session starts with no prompt after all. Tabs whose session is still ' +
      'running, and every tab the user opened themselves, are never closed for you — ' +
      'close_tab is the only way those go. ') +
  'If Claude Code has never run in that folder, the new tab will show ' +
  'Claude\'s "do you trust this folder" prompt until the user answers it. Call ' +
  'list_tabs to find the tab that was created.'

const token = randomBytes(32).toString('hex')

let http: Server | null = null
let port = 0

/** KAN-64 このツールが開いた終了済みタブを閉じ、同時実行枠を空ける。 */
async function reapDeadAgentTabs(): Promise<number | null> {
  const rows = await control({ op: 'listTabs' }).catch(() => null)
  if (!Array.isArray(rows)) return null // ウィンドウ消失または応答なし
  const mine = (rows as ControlTab[]).filter((t) => t.agentSpawned)
  let closed = 0
  for (const t of mine) {
    if (t.status !== 'stopped') continue
    // 固定タブなどで拒否されても次を試す。成功した分だけ空きとして数える。
    const ok = await control({ op: 'closeTab', args: { tabId: t.id } }).then(
      () => true,
      () => false,
    )
    if (ok) closed++
  }
  // 再取得で解放した枠を二重に計算しないよう、同じ取得結果を使う。
  return mine.length - closed
}

/** KAN-41 確認状態はリクエストごとの接続より長く維持する。 */
const guard = createSpawnGuard({
  liveCount: agentSessionCount,
  prompt: promptSpawnConfirm,
  // KAN-64 利用者が変更した上限を要求ごとに読む。
  allowance: () => getSettings().agentFreeSessions,
  reap: reapDeadAgentTabs,
})

/** レンダラーからの回答。依存が循環しないよう index.ts で接続する。 */
export const answerSpawnConfirm = (t: string, allow: boolean): void => guard.answer(t, allow)

/** 制御エラーを利用者向けの説明に変換する。時間切れ時の再実行で二重起動しないよう注意。 */
async function runControl(op: ControlOp, what: string): Promise<ControlResult> {
  try {
    return await control(op)
  } catch (e) {
    if (e instanceof ControlError && e.code === 'timeout') {
      throw new Error(
        `Claude Explorer's window did not answer in time. ${what} may or may not have ` +
          'happened — call list_tabs to find out. Do NOT call this again blindly.',
      )
    }
    if (e instanceof ControlError && e.code === 'no-window') {
      throw new Error('Claude Explorer has no open window, so nothing was done.')
    }
    // 存在しないタブや期限切れなど、レンダラーが返した理由を使う。
    throw e instanceof Error ? e : new Error(String(e))
  }
}

/** 確認画面に渡す前にパスの形式を検証する。 */
async function absolutePath(p: string): Promise<string> {
  if (!/^[a-zA-Z]:[\\/]|^\\\\[^\\]/.test(p)) {
    throw new Error(`path must be an absolute Windows path (e.g. C:\\Users\\me\\repo), got: ${p}`)
  }
  return canonicalizeAsync(p)
}

/** 到達できないパスでも他の処理を止めないよう、すべて非同期で行う。 */
async function existingPath(p: string, want: 'file' | 'folder'): Promise<string> {
  const full = await absolutePath(p)
  const st = await stat(full).catch(() => null)
  if (!st) throw new Error(`no such path: ${full}`)
  if (st.isDirectory() !== (want === 'folder')) {
    throw new Error(`${full} is a ${st.isDirectory() ? 'folder' : 'file'}; this tool needs a ${want}`)
  }
  return full
}

const asText = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
})

export function startMcpServer(): Promise<{ port: number; token: string }> {
  // KAN-42 設定変更で繰り返し停止されても安全にする。
  if (http) return Promise.resolve({ port, token })
  const srv = createServer((req, res) => {
    // SDK に渡す前にすべての要求を認証する。
    if (!isAuthorized(req.headers.authorization, token)) {
      res.writeHead(401).end()
      return
    }
    // KAN-73 状態通知も認証後に処理し、MCP の応答とは分ける。
    if (req.url === HOOK_PATH) {
      hookRequest(req, res)
      return
    }
    serve(req, res).catch(() => {
      // 応答開始後の二重書き込みと未処理の例外を防ぐ。
      if (!res.headersSent) res.writeHead(500)
      if (!res.writableEnded) res.end()
    })
  })
  http = srv
  return new Promise((resolve, reject) => {
    // 待ち受け開始後のエラーも受け取るため on を使う。
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      port = typeof addr === 'object' && addr ? addr.port : 0
      resolve({ port, token })
    })
  })
}

export function stopMcpServer(): void {
  http?.close()
  http = null
}

/** KAN-73 認証済みのフック通知を1件処理する。本文サイズに上限を設ける。 */
const MAX_HOOK_BODY = 4 * 1024 * 1024
function hookRequest(req: IncomingMessage, res: ServerResponse): void {
  let body = ''
  let over = false
  req.on('data', (chunk) => {
    if (over) return
    if (body.length + chunk.length > MAX_HOOK_BODY) {
      over = true
      body = ''
      return
    }
    body += chunk
  })
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    if (over) return
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return
    }
    const t = stateFromHook(parsed)
    if (!t) return
    const ptyId = req.headers[PTY_HEADER]
    const prompt = (parsed as Record<string, unknown>).hook_event_name === 'UserPromptSubmit'
    deliverClaudeState(t.sessionId, t.state, prompt && typeof ptyId === 'string' ? ptyId : undefined)
  })
}

async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // サーバーからの配信がないので要求ごとに接続を作る。
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    // 認証に加え、ブラウザーからの要求も制限する。
    enableDnsRebindingProtection: true,
    // ループバックのホスト名は完全一致で判定する。
    allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
  })
  const server = new McpServer({ name: 'claude-explorer', version: app.getVersion() })
  // 入力エラーは SDK がツールのエラー応答に変換する。
  server.registerTool('list_tabs', { description: LIST_TABS_DESCRIPTION }, async () => ({
    // 一覧は読み取り専用なので時間切れ後も再試行できる。
    content: [{ type: 'text' as const, text: JSON.stringify(await control({ op: 'listTabs' })) }],
  }))

  server.registerTool(
    'close_tab',
    { description: CLOSE_TAB_DESCRIPTION, inputSchema: { tabId: z.string() } },
    async ({ tabId }) => {
      // 意図しないタブを操作しないよう ID は必須とする。
      await runControl({ op: 'closeTab', args: { tabId } }, 'The tab')
      return asText({ ok: true })
    },
  )

  server.registerTool(
    'open_viewer_tab',
    { description: OPEN_VIEWER_TAB_DESCRIPTION, inputSchema: { path: z.string() } },
    async ({ path }) => {
      // ファイルを直接開くモードは公開しない。
      const filePath = await existingPath(path, 'file')
      await runControl({ op: 'openViewerTab', args: { filePath, mode: 'diff' } }, 'The tab')
      return asText({ ok: true })
    },
  )

  server.registerTool(
    'open_claude_session',
    {
      description: openClaudeSessionDescription(getSettings().agentFreeSessions),
      inputSchema: { path: z.string(), token: z.string().optional() },
    },
    async ({ path, token: confirmToken }) => {
      // 不正なパスで確認やトークン発行を行わないよう先に検証する。
      const cwd = await existingPath(path, 'folder')
      // 新規セッション専用。既存の会話を再開する ID は受け取らない。
      const decision = await guard.request(cwd, confirmToken, async (p) => {
        await runControl({ op: 'openClaudeSession', args: { cwd: p } }, 'The session')
      })
      if (decision.kind === 'refused') throw new Error(decision.reason)
      return asText(
        decision.kind === 'spawned'
          ? { started: true, path: cwd }
          : {
              needsConfirm: true,
              token: decision.token,
              path: decision.path,
              expiresAt: decision.expiresAt,
            },
      )
    },
  )
  // 応答後の非同期終了処理も例外を捕捉する。
  res.on('close', () => { transport.close().catch(() => {}) })
  await server.connect(transport)
  await transport.handleRequest(req, res)
}
