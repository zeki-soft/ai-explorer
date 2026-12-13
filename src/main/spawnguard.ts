import { randomBytes } from 'node:crypto'
import { DEFAULT_AGENT_FREE_SESSIONS } from '../shared/types'

/** KAN-41 open_claude_session の利用者確認。承認済みの要求だけを一度実行する。 */

/** 未回答の確認を受け付ける期限。 */
export const CONFIRM_TTL_MS = 120_000
/** 1回の引き換えで利用者の回答を待つ時間。 */
export const CONFIRM_WAIT_MS = 55_000
/** KAN-64 確認なしで開ける同時セッション数。 */
export const DEFAULT_FREE_AGENT_SESSIONS = DEFAULT_AGENT_FREE_SESSIONS
/** 拒否直後に繰り返し確認されるのを防ぐ期間。 */
export const DENY_COOLDOWN_MS = 10_000

export type SpawnDecision =
  | { kind: 'needsConfirm'; token: string; path: string; expiresAt: number }
  | { kind: 'spawned' }
  | { kind: 'refused'; reason: string }

/** タイマーを解除する関数を返す。 */
export type Cancel = () => void

export interface SpawnGuardOpts {
  /** KAN-64 現在上限に算入されるセッション数。 */
  liveCount: () => number
  /** 確認を表示できなければ保留せず拒否する。 */
  prompt: (p: { token: string; path: string; expiresAt: number }) => boolean
  /** KAN-64 確認不要の枠。要求のたびに最新値を読む。 */
  allowance?: () => number
  /** KAN-64 利用者に尋ねる前に終了済みタブを整理する。 */
  reap?: () => Promise<number | null>
  now?: () => number
  newToken?: () => string
  schedule?: (fn: () => void, ms: number) => Cancel
  ttlMs?: number
  waitMs?: number
  cooldownMs?: number
}

export interface SpawnGuard {
  /** KAN-64 ツール呼び出し1回分。トークンの有無で要求と引き換えを区別する。 */
  request(
    path: string,
    token: string | undefined,
    spawn: (path: string) => Promise<void>,
  ): Promise<SpawnDecision>
  /** 古い回答は無視する。承認は使用または期限切れまで保持する。 */
  answer(token: string, allow: boolean): void
  readonly pending: Readonly<{ token: string; path: string; expiresAt: number }> | null
  readonly inFlight: number
}

/** true は承認、false は拒否、null は未回答で期限切れ。 */
type Answer = boolean | null

type Pending = {
  token: string
  path: string
  expiresAt: number
  answered: Promise<Answer>
  settle: (a: Answer) => void
  cancel: Cancel
}

const defaultSchedule = (fn: () => void, ms: number): Cancel => {
  const t = setTimeout(fn, ms)
  return () => clearTimeout(t)
}

/** アプリ全体で同時に保留できる確認は1件のみ。 */
export function createSpawnGuard(opts: SpawnGuardOpts): SpawnGuard {
  const ttlMs = opts.ttlMs ?? CONFIRM_TTL_MS
  const waitMs = opts.waitMs ?? CONFIRM_WAIT_MS
  const allowance = opts.allowance ?? (() => DEFAULT_FREE_AGENT_SESSIONS)
  const cooldownMs = opts.cooldownMs ?? DENY_COOLDOWN_MS
  const now = opts.now ?? Date.now
  const newToken = opts.newToken ?? (() => randomBytes(32).toString('hex'))
  const schedule = opts.schedule ?? defaultSchedule

  let pending: Pending | null = null
  let inFlight = 0
  /** 拒否後の再要求を受け付ける時刻。 */
  let deniedUntil = 0

  /** 起動途中の分も差し引き、残りの枠を負数にしない。 */
  const room = (count: number): boolean =>
    count + inFlight < Math.max(0, Math.trunc(allowance()) || 0)

  /** 待機中にも状況が変わるため優先する拒否条件を再評価する。 */
  const blocked = (): SpawnDecision | null => {
    // 拒否で保留が解除されるため、再要求の制限を先に確認する。
    const wait = deniedUntil - now()
    if (wait > 0) {
      return {
        kind: 'refused',
        reason:
          `the user denied the last request to start a Claude session; do not ask again ` +
          `for ${Math.ceil(wait / 1000)}s, and only if they ask you to`,
      }
    }
    if (pending) {
      return {
        kind: 'refused',
        reason: `Claude Explorer is already asking the user about ${pending.path}; wait for that to be answered`,
      }
    }
    return null
  }

  /** KAN-64 確認不要の場合も起動中は枠を確保する。 */
  const freeSpawn = async (
    path: string,
    spawn: (path: string) => Promise<void>,
  ): Promise<SpawnDecision> => {
    inFlight++
    try {
      await spawn(path)
    } finally {
      inFlight--
    }
    return { kind: 'spawned' }
  }

  const mint = async (
    path: string,
    spawn: (path: string) => Promise<void>,
  ): Promise<SpawnDecision> => {
    const stop = blocked()
    if (stop) return stop
    // KAN-64 枠内なら確認を省略する。
    if (room(opts.liveCount())) return freeSpawn(path, spawn)
    // 枠が埋まったときだけ終了済みタブを整理する。
    if (allowance() > 0) {
      const left = await opts.reap?.()
      // 非同期処理中に別の確認や拒否が入る可能性がある。
      const stopAgain = blocked()
      if (stopAgain) return stopAgain
      // 解放済みの枠を再び数えないよう整理時の結果を使う。
      if (left !== null && left !== undefined && room(left)) return freeSpawn(path, spawn)
    }
    const token = newToken()
    const expiresAt = now() + ttlMs
    // 表示できない確認を記録しないよう先に表示する。
    if (!opts.prompt({ token, path, expiresAt })) {
      return { kind: 'refused', reason: 'Claude Explorer has no window to ask the user in' }
    }
    let settle!: (a: Answer) => void
    const answered = new Promise<Answer>((r) => {
      settle = r
    })
    const p: Pending = {
      token,
      path,
      expiresAt,
      answered,
      settle,
      cancel: schedule(() => {
        if (pending === p) pending = null
        settle(null)
      }, ttlMs),
    }
    pending = p
    return { kind: 'needsConfirm', token, path, expiresAt }
  }

  const redeem = async (
    path: string,
    token: string,
    spawn: (path: string) => Promise<void>,
  ): Promise<SpawnDecision> => {
    const p = pending
    if (!p || p.token !== token) {
      return {
        kind: 'refused',
        reason:
          'that confirmation token is unknown, already used, or expired; call this tool again with only `path` to ask the user afresh',
      }
    }
    // パスが違う要求では正しい承認を消費しない。
    if (p.path !== path) {
      return {
        kind: 'refused',
        reason: `that token was issued for ${p.path}, not ${path}`,
      }
    }

    let cancelWait: Cancel = () => {}
    const waited = new Promise<'wait'>((r) => {
      cancelWait = schedule(() => r('wait'), waitMs)
    })
    const answer = await Promise.race([p.answered, waited])
    cancelWait()

    if (answer === 'wait') {
      return { kind: 'needsConfirm', token: p.token, path: p.path, expiresAt: p.expiresAt }
    }
    if (answer === null) {
      return { kind: 'refused', reason: 'the user did not answer in time; ask again if still needed' }
    }
    if (answer === false) {
      return { kind: 'refused', reason: 'the user declined to start a Claude session there' }
    }

    // 二重起動を防ぐため保留を解除するまで同期的に処理する。
    if (pending !== p) {
      return { kind: 'refused', reason: 'that confirmation was already used' }
    }
    pending = null
    p.cancel()

    // KAN-64 承認済みなら確認不要枠の再判定は行わない。
    return freeSpawn(path, spawn)
  }

  return {
    request: (path, token, spawn) =>
      token === undefined ? mint(path, spawn) : redeem(path, token, spawn),

    answer: (token, allow) => {
      const p = pending
      if (!p || p.token !== token) return
      // 拒否時は直ちに枠を解放し、再要求を一時抑止する。
      if (!allow) {
        pending = null
        p.cancel()
        deniedUntil = now() + cooldownMs
      }
      p.settle(allow)
    },

    get pending() {
      return pending && { token: pending.token, path: pending.path, expiresAt: pending.expiresAt }
    },

    get inFlight() {
      return inFlight
    },
  }
}
