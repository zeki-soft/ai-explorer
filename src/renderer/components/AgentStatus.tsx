import type { AgentState } from '../../shared/types'

/** #15 Orca のタブと同じ状態の記号。形と色は Orca の画面に合わせる。 */

const LABELS: Record<AgentState, string> = {
  working: '処理中',
  'awaiting-input': '入力待ち',
  done: '完了',
  ready: '待機',
  idle: '待機',
  exited: '終了',
  failed: '中断・失敗',
  crashed: '異常終了',
}

export function AgentStatus({ state }: { state: AgentState }) {
  return (
    <span className={`tab-status ${state}`} role="img" aria-label={LABELS[state]} title={LABELS[state]}>
      {state === 'awaiting-input' && (
        // Lucide の message-circle-question-mark（ISC）
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
      )}
    </span>
  )
}
