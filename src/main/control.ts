import { randomUUID } from 'node:crypto'
import type { ControlOp, ControlReply, ControlRequest, ControlResult } from '../shared/types'

/** KAN-39 メインからレンダラーへの要求と応答を ID で対応付ける。 */

/** KAN-40 ウィンドウ消失や時間切れと、操作自体の失敗を区別する。 */
export type ControlErrorCode = 'no-window' | 'timeout' | 'renderer'

export class ControlError extends Error {
  constructor(readonly code: ControlErrorCode, message: string) {
    super(message)
    this.name = 'ControlError'
  }
}

/** 再読み込み中など応答が返らない場合に備える。通常の起動処理には十分な時間を確保する。 */
export const CONTROL_TIMEOUT_MS = 15000

/** タイマーを登録し解除関数を返す。テスト時には差し替え可能。 */
export type Cancel = () => void

export interface ControlChannelOpts {
  /** 送信できなければ期限を待たずに失敗させる。 */
  send: (req: ControlRequest) => void
  timeoutMs?: number
  newId?: () => string
  schedule?: (fn: () => void, ms: number) => Cancel
}

export interface ControlChannel {
  /** 成功時には操作結果を返し、通信失敗時には ControlError で拒否する。 */
  request: (op: ControlOp) => Promise<ControlResult>
  /** 処理中の ID に対応しない応答は無視する。 */
  settle: (reply: ControlReply | undefined) => void
  /** 成否にかかわらず処理後に残っていないことを確認するための件数。 */
  readonly inFlight: number
}

type Pending = {
  resolve: (r: ControlResult) => void
  reject: (e: ControlError) => void
  cancel: Cancel
}

const defaultSchedule = (fn: () => void, ms: number): Cancel => {
  const t = setTimeout(fn, ms)
  return () => clearTimeout(t)
}

/** 単一ウィンドウを前提に要求 ID だけをキーにする。 */
export function createControlChannel(opts: ControlChannelOpts): ControlChannel {
  const timeoutMs = opts.timeoutMs ?? CONTROL_TIMEOUT_MS
  const newId = opts.newId ?? randomUUID
  const schedule = opts.schedule ?? defaultSchedule
  const pending = new Map<string, Pending>()

  /** 最初に取得した処理が完了を担当する。タイマーもここで一度だけ解除する。 */
  const take = (id: string): Pending | null => {
    const p = pending.get(id)
    if (!p) return null
    pending.delete(id)
    p.cancel()
    return p
  }

  return {
    request: (op) =>
      new Promise<ControlResult>((resolve, reject) => {
        const id = newId()
        const cancel = schedule(() => {
          pending.delete(id)
          reject(new ControlError('timeout', `control: ${op.op} timed out`))
        }, timeoutMs)
        // 同期応答も取りこぼさないよう送信前に登録する。
        pending.set(id, { resolve, reject, cancel })
        try {
          // 期限切れ後に操作が遅れて実行されないよう、同じ期限をレンダラーに渡す。
          opts.send({ ...op, id, deadline: Date.now() + timeoutMs } as ControlRequest)
        } catch (e) {
          take(id)?.reject(
            e instanceof ControlError ? e : new ControlError('no-window', `control: ${String(e)}`),
          )
        }
      }),

    settle: (reply) => {
      if (!reply || typeof reply.id !== 'string') return
      const p = take(reply.id)
      if (!p) return // 重複または期限切れの応答は無視する。
      if (reply.ok) p.resolve(reply.result)
      else p.reject(new ControlError('renderer', reply.error || 'control: renderer error'))
    },

    get inFlight() {
      return pending.size
    },
  }
}
