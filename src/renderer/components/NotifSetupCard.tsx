import { useState } from 'react'

/**
 * KAN-79. The ONE screen a user ever sees this feature introduced on — not a
 * bare "Allow notifications?" prompt. Dan's own framing: a naked yes/no
 * "teaches them nothing and they will decline it out of habit", so this card
 * states what the feature does (always-on, not a choice) before it asks
 * anything, then collects the three real choices with their stated defaults.
 *
 * Writes the SAME three `Settings` keys the Notifications section in
 * SettingsModal edits (`notifySound`, `notifyDesktop`, `autoSwitchOnInput`) —
 * this is a first-run VIEW of that section, not a second store for the same
 * three switches. `autoSwitchOnInput`'s actual auto-switch BEHAVIOUR belongs
 * to KAN-80; this card only collects the choice, same as the Settings section
 * does.
 *
 * Reuses the plain .modal shell (no fourth dialog chrome) but is deliberately
 * NOT backdrop-dismissible like SettingsModal/ConfirmDialog: this is the one
 * place the user learns the feature exists at all, so an accidental outside
 * click must not skip it unread. `notifyDesktop` starts CHECKED here
 * specifically — unlike the Settings section, which always mirrors whatever
 * is actually saved (default `false`) — because the ticket marks this row
 * "ask here" rather than "off" like the other two: the card is proposing an
 * answer to a question nobody has answered yet, not reporting one already on
 * disk. See the `notifyDesktop` doc comment in shared/types.ts.
 */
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
          Claude Explorer は、すべてのスペースで開いているすべての Claude セッションを監視します。
          セッションが許可を求めたり、処理を終えてあなたを待っていたりすると、タブ・スペース・
          スペースメニューに印を付けます — 見ていないスペースで止まっているセッションが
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
          <span>デスクトップ通知 — Claude Explorer がアクティブなウィンドウでないときもシステム通知を表示します。</span>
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
