import { useEffect, useState } from 'react'
import { AGENT_FREE_SESSION_CHOICES, DEFAULT_AGENT_FREE_SESSIONS } from '../../shared/types'
import {
  DEFAULT_SPACE_KEYBINDS, findSpaceBindingConflict, formatMods, knownAppShortcut, resolveSpaceKeybinds,
  type KeyBinding, type Mods, type SpaceAction, type SpaceKeybinds,
} from '../keys'

const ACTION_LABEL: Record<SpaceAction, string> = {
  switchUnpinned: 'スペースに切り替え',
  switchPinned: 'ピン留めしたスペースに切り替え',
  cycleNext: '次のスペース',
  cyclePrev: '前のスペース',
}

const CYCLE_ACTIONS: SpaceAction[] = ['cycleNext', 'cyclePrev']

// KAN-91: this used to be a SECOND, hand-written copy of keys.ts's own
// `formatMods` (same four literals, same order) — exactly the drift risk
// `formatMods`'s own doc warns about, and the reason this settings panel
// would have kept printing "Ctrl+Shift" on a Mac even after every other
// accelerator label in the app switched to ⌘/⇧. Importing the shared one
// fixes both: no second implementation to fall out of sync, and this panel's
// keybind display now renders Apple's symbols on macOS for free.

/** `e.key` for a letter is already lower-case unless Shift was held; upper-
 *  casing single characters here (not multi-char names like "Tab") keeps the
 *  displayed label readable either way without storing a second copy of it. */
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
  // KAN-77/79. Mirrors whatever is actually saved (default false for all
  // three, settings.ts's DEFAULTS) — unlike NotifSetupCard, which pre-selects
  // notifyDesktop true as a first-run SUGGESTION, this section always shows
  // the real persisted value, same as every other field in this file.
  const [notifySound, setNotifySound] = useState(false)
  const [notifyDesktop, setNotifyDesktop] = useState(false)
  const [autoSwitchOnInput, setAutoSwitchOnInput] = useState(false)
  // KAN-83. Which of the four space actions is mid-capture, or `null` — the
  // "capture a keystroke" input the ticket asks for instead of a free-text
  // field that invites five spellings of "Ctrl+Shift+1". `keybindMsg` is the
  // one inline banner both the REFUSE path (duplicate — acceptance #5) and
  // the WARN-but-allow path (known app shortcut) share; only the refuse path
  // also stops recording without saving.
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

  // The capture listener itself. CAPTURE phase and window-level (not a local
  // onKeyDown) for the same reason App.tsx's grid-picker shortcut is: this
  // modal is not the only thing on `window` with a keydown listener, and
  // capturing first is what stops, say, a half-typed Ctrl+W rebind from also
  // closing the tab underneath the modal. Only live while `recording` is set,
  // so it costs nothing the rest of the time and is gone entirely once the
  // modal closes.
  useEffect(() => {
    if (!recording) return
    const h = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') { setRecording(null); return }
      // Modifier keys pressed alone (still building the chord) are not a
      // completed capture — wait for the real key.
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      const hasModifier = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey
      if (!hasModifier) {
        // No `isTypingTarget`/`isTextBox` guard on the space-action window
        // listeners this feeds (KAN-59 deliberately takes Ctrl+1..9 even over
        // a terminal) — an unmodified key would therefore fire on ordinary
        // typing everywhere, not just pick an unusual chord. Refused here,
        // not just normalized quietly, so the user sees why nothing happened.
        setKeybindMsg('修飾キー (Ctrl、Shift、Alt のいずれか) も一緒に押してください。')
        return
      }
      // Sparse — only the modifiers actually held — matching every other
      // `Mods` value in this codebase (`DEFAULT_SPACE_KEYBINDS`'s `{ ctrl:
      // true }`, never `{ ctrl: true, shift: false, alt: false, meta: false
      // }`). `modsMatch`/`modsEqual` treat absent the same as `false` either
      // way, so this is a storage-shape nicety, not a correctness fix.
      const mods: Mods = {}
      if (e.ctrlKey) mods.ctrl = true
      if (e.shiftKey) mods.shift = true
      if (e.altKey) mods.alt = true
      if (e.metaKey) mods.meta = true
      const isCycle = CYCLE_ACTIONS.includes(recording)
      if (!isCycle && !/^Digit[1-9]$/.test(e.code)) {
        setKeybindMsg('修飾キーと一緒に数字キー (1-9) を押してください — 数字は常にスペースの選択に使われます。')
        return
      }
      const candidate: Mods | KeyBinding = isCycle ? { mods, key: e.key } : mods
      const conflict = findSpaceBindingConflict(recording, candidate, keybinds)
      if (conflict) {
        // REFUSE (acceptance #5): unlike the known-shortcut warning below,
        // this one does not save — two space actions firing on the same
        // press is not "the user may genuinely want it", it is ambiguous.
        setKeybindMsg(`その組み合わせはすでに「${ACTION_LABEL[conflict]}」に割り当てられています。別の組み合わせを選んでください。`)
        setRecording(null)
        return
      }
      const known = isCycle ? knownAppShortcut(candidate as KeyBinding) : null
      setKeybinds((k) => ({ ...k, [recording]: candidate }))
      // WARN but allow: saved regardless, because the user may genuinely
      // want the collision (ticket's words) — a switch action's digit can
      // never reach here, since it can never coincide with a letter shortcut.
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
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>設定</h2>
        <label className="settings-field">
          <span>IDE コマンド</span>
          <input
            value={ideCommand}
            placeholder="code"
            disabled={!loaded}
            autoFocus
            onChange={(e) => setIdeCommand(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onClose() }}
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
          <span>Claude セッションに Claude Explorer の操作を許可する</span>
        </label>
        {/* What KAN-41 actually shipped — the four tools, and the two things
            they are not. Do not soften "next time one starts": toggling off
            does not reach into a session that is already running.

            The subject of the second sentence is THESE TOOLS, never "a Claude
            session": Claude Code in a tab obviously can read and change files —
            that is its job — so a sentence whose subject is the session and
            whose predicate is "cannot read or change your files" is false, and
            false in the direction that makes leaving this on look safer than it
            is. What this switch grants is the four tools and nothing else. */}
        <p className="settings-hint">
          タブ内の Claude セッションは、タブ一覧の取得、タブを閉じる (そこで実行中の処理は終了します)、
          git 差分タブを開く、そして{' '}<em>あなたが承認した場合に限り</em>新しい Claude セッションの開始、
          ができるようになります。できるのはこの 4 つだけです: いずれもファイルを読んだり変更したりせず、
          ターミナルに入力することもできません。このスイッチが許可するのはこれらだけで、セッション自身の
          ツールは別の話です。保存するとすぐにサーバーが起動または停止します。変更は次に起動したセッション
          から反映され、すでに実行中のセッションは起動時の設定のままです。
        </p>
        {/* KAN-64. A select, not a number input: the decision is "ask every
            time / a few / the default / a lot", and a free text box invites a
            500 nobody meant. Disabled with the switch above rather than hidden
            — a control that vanishes reads as a bug, and this one genuinely
            does nothing while the whole surface is off. */}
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
          この数を超えると、Claude Explorer は新しいセッションごとに確認します — 拒否はしないので、
          承認し続けることができます。セッションが開いたタブは閉じるまでカウントされます。ただし、
          Claude がすでに終了しているタブは、新しいセッションのために枠が必要になると自動で閉じられます。
        </p>
        {/* KAN-83. The first sectioned area in this file — previously a flat
            field list — so KAN-77's Notifications section has a pattern to
            follow: an <h3 class="settings-section"> heading, then ordinary
            .settings-field rows underneath. Nothing fancier than that. */}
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
          「変更」をクリックしてから、新しい組み合わせを押してください。スペースの切り替えには常に
          数字キー (1-9) を使い、変更できるのは修飾キーだけです。Esc で何も変更せずにキャンセルします。
        </p>
        {keybindMsg && <p className="settings-hint keybind-warning">{keybindMsg}</p>}
        {/* KAN-77/79. Follows the exact section pattern KAN-83 established
            above (an <h3 class="settings-section"> heading, then ordinary
            rows) rather than inventing a second one. The first-run card
            (NotifSetupCard.tsx) writes these SAME three keys — this section
            is not a second source of truth for them, just the place to change
            a choice made there (or never made at all). */}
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
          <span>Claude Explorer がアクティブなウィンドウでないときもデスクトップ通知を表示する</span>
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
          入力が必要なセッションは、これら 3 つの設定に関係なく、タブ・スペース・スペースメニューに
          印が付きます — これらの設定で制御するのは、サウンド、Windows のトースト通知、そして
          そのセッションへ自動で切り替えるかどうかだけです。
        </p>
        <div className="modal-actions">
          <button onClick={onClose}>キャンセル</button>
          {/* Saving before settingsGet resolves would write the initial state
              back over the real one — clobbering a custom ideCommand with
              'code' and re-enabling groupWithSource for anyone who turned it
              off. Enter-to-save is already safe (the input is disabled). */}
          <button className="primary" onClick={save} disabled={!loaded}>保存</button>
        </div>
      </div>
    </div>
  )
}
