import { useEffect, useRef, type RefObject } from 'react'

/**
 * #8 Esc でメニューやダイアログを取り消す。フォーカスがどこにあっても効くようにウィンドウで受け、
 * 背後の端末には渡さない（端末に届くと Claude の作業が中断する）。
 * onEscape が null の間は何もしない。別のスペースに隠れている要素は反応しない。
 */
export function useEscape(onEscape: (() => void) | null, ref: RefObject<HTMLElement | null>): void {
  const latest = useRef(onEscape)
  latest.current = onEscape
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // 日本語入力の変換を取り消す Esc は、入力側に任せる。
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      if (!latest.current || !ref.current?.getClientRects().length) return
      e.preventDefault()
      e.stopPropagation()
      latest.current()
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [ref])
}
