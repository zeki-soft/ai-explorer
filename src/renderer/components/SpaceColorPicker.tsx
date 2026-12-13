import { useRef, useState } from 'react'
import { useEscape } from '../useEscape'
import type { SpaceColor } from '../../shared/types'
import { decodeHexAlpha, encodeHexAlpha } from '../../shared/spacecolor'

/** KAN-85 スペースの色をライト・ダーク両テーマで設定する。 */
export function SpaceColorPicker({
  initial,
  onApply,
  onCancel,
}: {
  /** 既存のカスタム色があれば初期値に使う。 */
  initial: { light: string; dark: string } | undefined
  onApply: (color: SpaceColor) => void
  onCancel: () => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  useEscape(onCancel, boxRef)
  const [light, setLight] = useState(decodeHexAlpha(initial?.light))
  const [dark, setDark] = useState(decodeHexAlpha(initial?.dark))

  const apply = () =>
    onApply({
      light: encodeHexAlpha(light.hex, light.alpha),
      dark: encodeHexAlpha(dark.hex, dark.alpha),
    })

  const rows = [
    { key: 'light', label: 'ライト', v: light, set: setLight },
    { key: 'dark', label: 'ダーク', v: dark, set: setDark },
  ] as const

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        className="modal colorpicker"
        role="dialog"
        aria-modal="true"
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
      >
        <p>ワークスペースのカスタムカラー</p>
        {rows.map((row) => (
          <div className="colorpicker-row" key={row.key}>
            <span className="colorpicker-label">{row.label}</span>
            <input
              type="color"
              value={row.v.hex}
              onChange={(e) => row.set({ ...row.v, hex: e.target.value })}
            />
            <input
              type="range"
              className="colorpicker-alpha"
              min={0}
              max={1}
              step={0.01}
              value={row.v.alpha}
              onChange={(e) => row.set({ ...row.v, alpha: Number(e.target.value) })}
            />
          </div>
        ))}
        {/* 両方のプレビューを同時に確認できるようにする。 */}
        <div className="colorpicker-compare">
          {rows.map((row) => (
            <span
              key={row.key}
              className="colorpicker-preview"
              title={row.label}
              style={{ background: encodeHexAlpha(row.v.hex, row.v.alpha) }}
            />
          ))}
        </div>
        <div className="modal-actions">
          <button autoFocus onClick={onCancel}>キャンセル</button>
          <button className="primary" onClick={apply}>適用</button>
        </div>
      </div>
    </div>
  )
}
