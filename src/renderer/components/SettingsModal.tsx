import { useEffect, useRef, useState } from 'react'
import { useEscape } from '../useEscape'
import { AGENT_FREE_SESSION_CHOICES, DEFAULT_AGENT_FREE_SESSIONS } from '../../shared/types'
import {
  DEFAULT_SPACE_KEYBINDS, findSpaceBindingConflict, formatMods, knownAppShortcut, knownDigitShortcut, resolveSpaceKeybinds,
  type KeyBinding, type Mods, type SpaceAction, type SpaceKeybinds,
} from '../keys'

const ACTION_LABEL: Record<SpaceAction, string> = {
  switchUnpinned: 'ワークスペースに切り替え',
  switchPinned: 'ピン留めしたワークスペースに切り替え',
  cycleNext: '下のワークスペース',
  cyclePrev: '上のワークスペース',
}

const CYCLE_ACTIONS: SpaceAction[] = ['cycleNext', 'cyclePrev']

// KAN-91 キー表示を共通化し、macOS の記号にも対応する。

/** 文字キーの大小と修飾状態を重複して保存しない。 */
const formatKey = (key: string): string => (key.length === 1 ? key.toUpperCase() : key)

const formatBinding = (action: SpaceAction, binds: SpaceKeybinds): string =>
  CYCLE_ACTIONS.includes(action)
    ? `${formatMods((binds[action] as KeyBinding).mods)}+${formatKey((binds[action] as KeyBinding).key)}`
    : `${formatMods(binds[action] as Mods)}+1..9`

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const [ideCommand, setIdeCommand] = useState('')
  const [groupWithSource, setGroupWithSource] = useState(true)
  const [agentControl, setAgentControl] = useState(true)
  const [agentFreeSessions, setAgentFreeSessions] = useState<number>(DEFAULT_AGENT_FREE_SESSIONS)
  const [keybinds, setKeybinds] = useState<SpaceKeybinds>(DEFAULT_SPACE_KEYBINDS)
  // KAN-77 保存された通知設定を編集用に保持する。
  const [notifySound, setNotifySound] = useState(false)
  const [notifyDesktop, setNotifyDesktop] = useState(false)
  const [autoSwitchOnInput, setAutoSwitchOnInput] = useState(false)
  // KAN-83 記録中の操作を保持し、取り消し時は保存しない。
  const [recording, setRecording] = useState<SpaceAction | null>(null)
  const [keybindMsg, setKeybindMsg] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    window.api.settingsGet().then((s) => {
      setIdeCommand(s.ideCommand)
      setGroupWithSource(s.groupWithSource)
      setAgentControl(s.agentControl)
      setAgentFreeSessions(s.agentFreeSessions)
      setKeybinds(resolveSpaceKeybinds(s.spaceKeybinds))
      setNotifySound(s.notifySound)
      setNotifyDesktop(s.notifyDesktop)
      setAutoSwitchOnInput(s.autoSwitchOnInput)
      setLoaded(true)
    })
  }, [])

  // #8 どこにフォーカスがあっても Esc で閉じる。キーの記録中の Esc は記録の取り消しに使う。
  const boxRef = useRef<HTMLDivElement>(null)
  useEscape(recording ? null : onClose, boxRef)

  // 記録中だけキャプチャ段階でキーを取得する。
  useEffect(() => {
    if (!recording) return
    const h = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') { setRecording(null); return }
      // 修飾キー単独では確定しない。
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      const hasModifier = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey
      if (!hasModifier) {
        // KAN-59 入力欄の状態にかかわらず記録中の判定結果を表示する。
        setKeybindMsg('修飾キー (Ctrl、Shift、Alt のいずれか) も一緒に押してください。')
        return
      }
      // 押された修飾キーだけを記録する。
      const mods: Mods = {}
      if (e.ctrlKey) mods.ctrl = true
      if (e.shiftKey) mods.shift = true
      if (e.altKey) mods.alt = true
      if (e.metaKey) mods.meta = true
      const isCycle = CYCLE_ACTIONS.includes(recording)
      if (!isCycle && !/^Digit[1-9]$/.test(e.code)) {
        setKeybindMsg('修飾キーと一緒に数字キー (1-9) を押してください — 数字は常にワークスペースの選択に使われます。')
        return
      }
      const candidate: Mods | KeyBinding = isCycle ? { mods, key: e.key } : mods
      const conflict = findSpaceBindingConflict(recording, candidate, keybinds)
      if (conflict) {
        // 同じ操作群で重複する割り当ては拒否する。
        setKeybindMsg(`その組み合わせはすでに「${ACTION_LABEL[conflict]}」に割り当てられています。別の組み合わせを選んでください。`)
        setRecording(null)
        return
      }
      const known = isCycle ? knownAppShortcut(candidate as KeyBinding) : knownDigitShortcut(candidate as Mods)
      setKeybinds((k) => ({ ...k, [recording]: candidate }))
      // 既存ショートカットとの競合は警告し、保存は許可する。
      setKeybindMsg(known ? `注意: その組み合わせは「${known}」にも使われています。` : null)
      setRecording(null)
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [recording, keybinds])

  const resetBinding = (action: SpaceAction) => {
    setKeybinds((k) => ({ ...k, [action]: DEFAULT_SPACE_KEYBINDS[action] }))
    setKeybindMsg(null)
    setRecording(null)
  }

  const save = async () => {
    await window.api.settingsSet({
      ideCommand: ideCommand.trim() || 'code',
      groupWithSource,
      agentControl,
      agentFreeSessions,
      spaceKeybinds: keybinds,
      notifySound,
      notifyDesktop,
      autoSwitchOnInput,
    })
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={boxRef} className="modal settings-modal" onClick={(e) => e.stopPropagation()}>
        <h2>設定</h2>
        <label className="settings-field">
          <span>IDE コマンド</span>
          <input
            value={ideCommand}
            placeholder="code"
            disabled={!loaded}
            autoFocus
            onChange={(e) => setIdeCommand(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') save() }}
          />
        </label>
        <p className="settings-hint">
          <code>&lt;コマンド&gt; &lt;フォルダー&gt;</code> の形式で起動します。例: <code>code</code> (VS Code)、{' '}
          <code>cursor</code>、<code>idea</code>、<code>subl</code>。
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            data-setting="groupWithSource"
            checked={groupWithSource}
            disabled={!loaded}
            onChange={(e) => setGroupWithSource(e.target.checked)}
          />
          <span>新しいタブを開いた元のタブとグループ化する</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            data-setting="agentControl"
            checked={agentControl}
            disabled={!loaded}
            onChange={(e) => setAgentControl(e.target.checked)}
          />
          <span>Claude セッションに AI Explorer の操作を許可する</span>
        </label>
        {/* エージェントに公開する4つの操作を明示する。 */}
        <p className="settings-hint">
          タブ内の Claude セッションは、タブ一覧の取得、タブを閉じる (そこで実行中の処理は終了します)、
          git 差分タブを開く、そして{' '}<em>あなたが承認した場合に限り</em>新しい Claude セッションの開始、
          ができるようになります。できるのはこの 4 つだけです: いずれもファイルを読んだり変更したりせず、
          ターミナルに入力することもできません。このスイッチが許可するのはこれらだけで、セッション自身の
          ツールは別の話です。保存するとすぐにサーバーが起動または停止します。変更は次に起動したセッション
          から反映され、すでに実行中のセッションは起動時の設定のままです。
        </p>
        {/* 確認不要枠は選択式。制御が無効な間は編集させない。 */}
        <label className="settings-field">
          <span>Claude が確認なしで開けるセッション数</span>
          <select
            data-setting="agentFreeSessions"
            value={agentFreeSessions}
            disabled={!loaded || !agentControl}
            onChange={(e) => setAgentFreeSessions(Number(e.target.value))}
          >
            {AGENT_FREE_SESSION_CHOICES.map((n) => (
              <option key={n} value={n}>{n === 0 ? '0 — 毎回確認する' : n}</option>
            ))}
          </select>
        </label>
        <p className="settings-hint">
          この数を超えると、AI Explorer は新しいセッションごとに確認します — 拒否はしないので、
          承認し続けることができます。セッションが開いたタブは閉じるまでカウントされます。ただし、
          Claude がすでに終了しているタブは、新しいセッションのために枠が必要になると自動で閉じられます。
        </p>
        {/* キー割り当ての設定欄。 */}
        <h3 className="settings-section">キー割り当て</h3>
        {(Object.keys(ACTION_LABEL) as SpaceAction[]).map((action) => (
          <div className="settings-field" key={action} data-keybind={action}>
            <span>{ACTION_LABEL[action]}</span>
            <div className="keybind-row">
              <code className="keybind-value">{formatBinding(action, keybinds)}</code>
              <button
                type="button"
                className={recording === action ? 'recording' : undefined}
                disabled={!loaded}
                onClick={() => { setKeybindMsg(null); setRecording(action) }}
              >
                {recording === action ? 'キーを押してください…' : '変更'}
              </button>
              <button type="button" disabled={!loaded} onClick={() => resetBinding(action)}>リセット</button>
            </div>
          </div>
        ))}
        <p className="settings-hint">
          「変更」をクリックしてから、新しい組み合わせを押してください。ワークスペースの切り替えには常に
          数字キー (1-9) を使い、変更できるのは修飾キーだけです。Esc で何も変更せずにキャンセルします。
        </p>
        {keybindMsg && <p className="settings-hint keybind-warning">{keybindMsg}</p>}
        {/* 通知の種類ごとに設定できるようにする。 */}
        <h3 className="settings-section">通知</h3>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            data-setting="notifySound"
            checked={notifySound}
            disabled={!loaded}
            onChange={(e) => setNotifySound(e.target.checked)}
          />
          <span>セッションが応答を必要としたときにサウンドを鳴らす</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            data-setting="notifyDesktop"
            checked={notifyDesktop}
            disabled={!loaded}
            onChange={(e) => setNotifyDesktop(e.target.checked)}
          />
          <span>AI Explorer がアクティブなウィンドウでないときもデスクトップ通知を表示する</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            data-setting="autoSwitchOnInput"
            checked={autoSwitchOnInput}
            disabled={!loaded}
            onChange={(e) => setAutoSwitchOnInput(e.target.checked)}
          />
          <span>入力が必要なセッションへ移動する</span>
        </label>
        <p className="settings-hint">
          入力が必要なセッションは、これら 3 つの設定に関係なく、タブ・ワークスペース・ワークスペースメニューに
          印が付きます — これらの設定で制御するのは、サウンド、Windows のトースト通知、そして
          そのセッションへ自動で切り替えるかどうかだけです。
        </p>
        <div className="modal-actions">
          <button onClick={onClose}>キャンセル</button>
          {/* 読み込み前の初期値で上書きしないよう保存を無効にする。 */}
          <button className="primary" onClick={save} disabled={!loaded}>保存</button>
        </div>
      </div>
    </div>
  )
}
