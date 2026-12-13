import type { AgentState, Settings } from '../shared/types'

/** KAN-77 通知の判定をフレームワークから独立させる。 */

/** 入力待ちに入った瞬間だけ通知する。 */
export function enteredAwaitingInput(prev: AgentState | undefined, next: AgentState): boolean {
  return next === 'awaiting-input' && prev !== 'awaiting-input'
}

const CHIME_COOLDOWN_MS = 400

/** KAN-77 短時間に集中する通知をまとめる判定。 */
export function chimeAllowed(now: number, lastChimeAt: number, cooldownMs = CHIME_COOLDOWN_MS): boolean {
  return now - lastChimeAt >= cooldownMs
}

let lastChimeAt = -Infinity

/** KAN-77 音声ファイルに依存せず通知音を合成する。 */
export function playChime(now: number = Date.now()): void {
  if (!chimeAllowed(now, lastChimeAt)) return
  lastChimeAt = now
  try {
    const ctx = new AudioContext()
    const gain = ctx.createGain()
    gain.connect(ctx.destination)
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.26)
    for (const [freq, startOffset] of [[880, 0], [1320, 0.09]] as const) {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = freq
      osc.connect(gain)
      const t0 = ctx.currentTime + startOffset
      osc.start(t0)
      osc.stop(t0 + 0.12)
    }
    setTimeout(() => void ctx.close(), 300)
  } catch {
    // 再生できなくてもセッション処理は続ける。
  }
}

/** KAN-77 状態更新ごとに通知音の要否を判定する。 */
export function notifyIfEnteredAwaitingInput(
  prev: AgentState | undefined,
  next: AgentState,
  muted: boolean,
  chime: () => void = playChime,
): void {
  if (muted) return
  if (!enteredAwaitingInput(prev, next)) return
  chime()
}

/** KAN-79 デスクトップ通知を抑止する条件を一か所にまとめる。 */
export function shouldToast(opts: {
  notifyDesktop: boolean
  appFocused: boolean
  tabVisible: boolean
}): boolean {
  if (!opts.notifyDesktop) return false
  return !(opts.appFocused && opts.tabVisible)
}

/** 通知音の設定と重複しないようデスクトップ通知は無音にする。 */
export function showToast(opts: { agent: string; spaceName: string; folder: string; onClick: () => void }): void {
  const n = new Notification(`${opts.agent} が入力を待っています`, {
    body: `${opts.spaceName} — ${opts.folder}`,
    silent: true,
  })
  n.onclick = () => opts.onClick()
}

/** KAN-79 通知設定の初回案内を一度だけ表示するための判定。 */
export function needsNotifSetup(settings: Pick<Settings, 'notifSetupSeen'>): boolean {
  return !settings.notifSetupSeen
}
