import type { OpResult } from '../shared/types'

// メイン側の実装に依存せず確認語を定義する。
export const CONFIRM_WORD = 'CONFIRM'

/** KAN-57 レンダラーで共通の確認要求。 */
export interface ConfirmRequest {
  /** 失われる内容を明示する質問。 */
  reason: string
  /** 確認語の入力が必要な操作だけ指定する。 */
  typed?: boolean
  /** 実行ボタンの表示名。既定は続行。 */
  confirmLabel?: string
  /** 入力語を渡して実行し、完了時に閉じる。入力不要なら空文字。 */
  confirm(word: string): void | Promise<void>
}

/** 操作結果に応じて成功、拒否、確認後の再試行を振り分ける。 */
export async function unwrap<T>(
  run: (confirm?: string) => Promise<OpResult<T>>,
  onMessage: (msg: string) => void,
  onConfirm: (req: ConfirmRequest) => void,
): Promise<T | undefined> {
  const r = await run()
  if (r.ok) return r.value
  if (r.code === 'NEEDS_CONFIRM') {
    onConfirm({
      reason: r.reason,
      typed: r.typed,
      confirm: async (confirm: string) => {
        const again = await run(confirm)
        if (!again.ok) onMessage(again.reason)
      },
    })
    return undefined
  }
  onMessage(r.reason)
  return undefined
}
