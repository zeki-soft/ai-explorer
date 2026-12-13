import { Icon } from './Icon'
import { useEffect, useRef } from 'react'
import type { Space } from '../../shared/types'

/** KAN-101 長押し中のスペース切り替え候補を表示する。 */
export function SpaceSwitcher(props: {
  /** 切り替え順に整列済みなので並べ直さない。 */
  spaces: Space[]
  /** 強調行の ID。 */
  highlightId: string
}) {
  const activeRow = useRef<HTMLDivElement | null>(null)
  // 選択行が見切れた場合だけスクロールする。
  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [props.highlightId])

  return (
    <div className="spaceswitch" role="presentation">
      {props.spaces.map((s) => (
        <div
          key={s.id}
          ref={s.id === props.highlightId ? activeRow : undefined}
          className={s.id === props.highlightId ? 'spaceswitch-row is-active' : 'spaceswitch-row'}
          data-space-id={s.id}
        >
          <span className="spaceswitch-name">{s.name}</span>
          {/* 固定表示はスペースメニューと揃える。 */}
          {s.pinned && <span className="spaceswitch-pin" aria-hidden="true"><Icon name="pin" size={12} /></span>}
        </div>
      ))}
    </div>
  )
}
