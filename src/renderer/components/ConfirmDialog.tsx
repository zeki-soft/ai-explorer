import { useRef, useState } from 'react'
import { useEscape } from '../useEscape'
import { CONFIRM_WORD, type ConfirmRequest } from '../opresult'

/** KAN-57 ファイル操作とタブ操作の共通確認ダイアログ。 */
export function ConfirmDialog({
  request,
  onClose,
}: {
  request: ConfirmRequest
  onClose(): void
}) {
  const [typed, setTyped] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)
  useEscape(onClose, boxRef)
  const ready = !request.typed || typed === CONFIRM_WORD
  // 同期・非同期どちらの処理でも完了してから閉じる。
  const go = () => { if (ready) void Promise.resolve(request.confirm(typed)).finally(onClose) }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
      >
        <p>{request.reason}</p>
        {request.typed && (
          <label className="settings-field">
            <span>続行するには {CONFIRM_WORD} と入力してください</span>
            <input
              autoFocus
              value={typed}
              placeholder={CONFIRM_WORD}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }}
            />
          </label>
        )}
        <div className="modal-actions">
          {/* 誤操作を防ぐため初期フォーカスはキャンセルに置く。 */}
          <button autoFocus={!request.typed} onClick={onClose}>キャンセル</button>
          <button className="danger" disabled={!ready} onClick={go}>
            {request.confirmLabel ?? '続行'}
          </button>
        </div>
      </div>
    </div>
  )
}
