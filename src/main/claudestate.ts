import type { ClaudeState } from '../shared/types'

/** KAN-73 注入する設定とフックの通知から Claude の処理中、入力待ち、完了を区別する。 */

/** 既存の MCP ループバックサーバーでフックの POST を受ける。認証処理も共有する。 */
export const HOOK_PATH = '/claude-state'

/** フックの Authorization ヘッダーに展開する環境変数名。 */
const TOKEN_VAR = 'CLAUDE_EXPLORER_MCP_TOKEN'
const PTY_VAR = 'CLAUDE_EXPLORER_PTY_ID'
export const PTY_HEADER = 'x-claude-explorer-pty'

/** KAN-65 単位は秒。フックは各ターンの途中で実行されるため、応答待ちは短く制限する。 */
const HOOK_TIMEOUT_S = 2

/** claude --settings に渡すファイルの内容。コマンドラインに JSON を直接埋め込まない。 */
export function hookSettings(port: number): object {
  const hook = {
    type: 'http',
    url: `http://127.0.0.1:${port}${HOOK_PATH}`,
    headers: { Authorization: `Bearer \${${TOKEN_VAR}}` },
    allowedEnvVars: [TOKEN_VAR],
    timeout: HOOK_TIMEOUT_S,
  }
  const on = [{ hooks: [hook] }]
  // /clear 後の最初のプロンプトを、同じ端末の新しい会話に対応付ける。
  const prompt = [{ hooks: [{
    ...hook,
    headers: { ...hook.headers, [PTY_HEADER]: '${' + PTY_VAR + '}' },
    allowedEnvVars: [TOKEN_VAR, PTY_VAR],
  }] }]
  return {
    hooks: {
      UserPromptSubmit: prompt, PreToolUse: on, PostToolUse: on, PostToolUseFailure: on,
      Notification: on, Stop: on, Interrupt: on,
    },
  }
}

/** ペイロードを状態遷移に変換する。未知の通知や状態に無関係な通知は null。 */
export function stateFromHook(body: unknown): { sessionId: string; state: ClaudeState } | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as Record<string, unknown>
  const sessionId = b.session_id
  if (typeof sessionId !== 'string' || sessionId === '') return null
  let state: ClaudeState | null = null
  switch (b.hook_event_name) {
    case 'UserPromptSubmit':
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure':
      state = 'working'
      break
    case 'Stop':
    case 'Interrupt':
      state = 'idle'
      break
    case 'Notification':
      state =
        b.notification_type === 'permission_prompt'
          ? 'awaiting-input'
          : b.notification_type === 'idle_prompt'
            ? 'idle'
            : null
      break
  }
  return state === null ? null : { sessionId, state }
}
