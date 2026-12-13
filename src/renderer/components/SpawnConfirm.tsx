import { useEffect } from 'react'
import type { SpawnConfirmRequest } from '../../shared/types'
import { isMac } from '../keys'

/** KAN-41 エージェントの起動を利用者に確認する。承認用の情報は内部で処理する。 */
export function SpawnConfirm({
  request,
  onAnswer,
}: {
  request: SpawnConfirmRequest
  onAnswer(allow: boolean): void
}) {
  // 失効したトークンで回答できないよう期限に合わせて閉じる。
  useEffect(() => {
    const ms = request.expiresAt - Date.now()
    if (ms <= 0) { onAnswer(false); return }
    const t = setTimeout(() => onAnswer(false), ms)
    return () => clearTimeout(t)
  }, [request.token])

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onAnswer(false) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [request.token])

  return (
    <div className="modal-backdrop" onClick={() => onAnswer(false)}>
      <div className="modal spawn-modal" onClick={(e) => e.stopPropagation()}>
        <p>Claude Explorer で実行中のエージェントが、次のフォルダーで新しい <b>Claude Code</b> セッションを開始しようとしています:</p>
        <code className="spawn-path">{request.path}</code>
        <p className="spawn-warn">
          あなたの権限と、そのフォルダーの CLAUDE.md・フック・設定で実行されます —
          そこで自分で Claude Code を起動した場合と同じです。
        </p>
        {/* 確認不要枠を超えた場合にだけ表示する。 */}
        <p className="settings-hint">
          Claude が自動で開けるセッション数の上限に達したため、確認を求めています。
          <b>設定 &rsaquo; 環境設定…</b> ({isMac() ? '⌘,' : 'Ctrl+,'}) で変更できます: 値を増やすと確認の頻度が減り、
          0 にすると毎回確認されます。
        </p>
        <div className="modal-actions">
          <button autoFocus onClick={() => onAnswer(false)}>拒否</button>
          <button className="primary" onClick={() => onAnswer(true)}>許可</button>
        </div>
      </div>
    </div>
  )
}
