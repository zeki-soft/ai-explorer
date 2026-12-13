import { useState } from 'react'

/** KAN-79 初回の通知設定案内。回答の有無も設定に記録する。 */
export function NotifSetupCard({
  onDone,
}: {
  onDone(choices: { notifySound: boolean; notifyDesktop: boolean; autoSwitchOnInput: boolean }): void
}) {
  const [notifySound, setNotifySound] = useState(false)
  const [notifyDesktop, setNotifyDesktop] = useState(true)
  const [autoSwitchOnInput, setAutoSwitchOnInput] = useState(false)

  return (
    <div className="modal-backdrop">
      <div className="modal notif-setup" onClick={(e) => e.stopPropagation()}>
        <h2>セッション通知</h2>
        <p>
          AI Explorer は、すべてのワークスペースで開いているすべての Claude セッションを監視します。
          セッションが許可を求めたり、処理を終えてあなたを待っていたりすると、タブ・ワークスペース・
          ワークスペースメニューに印を付けます — 見ていないワークスペースで止まっているセッションが
          気付かれないまま放置されることはありません。
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={notifySound}
            onChange={(e) => setNotifySound(e.target.checked)}
          />
          <span>サウンドを鳴らす — セッションが応答を必要としたときに短いチャイムを鳴らします。</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={notifyDesktop}
            onChange={(e) => setNotifyDesktop(e.target.checked)}
          />
          <span>デスクトップ通知 — AI Explorer がアクティブなウィンドウでないときもシステム通知を表示します。</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={autoSwitchOnInput}
            onChange={(e) => setAutoSwitchOnInput(e.target.checked)}
          />
          <span>入力が必要なセッションへ移動する — 表示中の画面が切り替わります。必要な場合のみオンにしてください。</span>
        </label>
        <p className="settings-hint">これらはすべて、後から 設定 &rsaquo; 通知 で変更できます。</p>
        <div className="modal-actions">
          <button
            className="primary"
            autoFocus
            onClick={() => onDone({ notifySound, notifyDesktop, autoSwitchOnInput })}
          >
            はじめる
          </button>
        </div>
      </div>
    </div>
  )
}
