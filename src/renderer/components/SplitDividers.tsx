import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import {
  SEAM_PX, dividerArea, dividerId, gridTemplate, resizeFractions,
  type Divider, type GridPlacement,
} from '../splitgrid';

/** 矢印キー1回分の移動量。 */
const KEY_STEP_PX = 16;

export interface SplitDividersProps {
  /** 分割時だけ区切りを描画する。 */
  placement: GridPlacement;
  /** ピクセルを比率に変換するための親要素。 */
  containerRef: RefObject<HTMLElement | null>;
  /** ドラッグ終了時に変更がある場合だけ一度保存する。 */
  onResize?: (cols: number[], rows: number[]) => void;
}

/** KAN-23 分割グリッドの境界をドラッグできるようにする。 */
export function SplitDividers({ placement, containerRef, onResize }: SplitDividersProps) {
  const drag = useRef<{
    d: Divider; start: number; extent: number;
    base: number[]; next: number[]; cols: number; rows: number; el: HTMLElement;
  } | null>(null);

  // #8 ドラッグ中の Esc は、大きさを変えずに中止する。
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const g = drag.current;
      if (!g || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = null;
      g.el.classList.remove('dragging');
      const node = containerRef.current;
      if (node) node.style[g.d.axis === 'col' ? 'gridTemplateColumns' : 'gridTemplateRows'] = gridTemplate(g.base, g.base.length);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [containerRef]);

  /** 区切りの幅を引いた領域を比率計算に使う。 */
  const trackExtent = (axis: 'col' | 'row') => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return 0;
    const n = (axis === 'col' ? placement.cols : placement.rows).length;
    return (axis === 'col' ? box.width : box.height) - (n - 1) * SEAM_PX;
  };

  /** ドラッグ中にペインが閉じた場合も最新の状態を参照する。 */
  const stale = (g: NonNullable<typeof drag.current>) =>
    g.cols !== placement.cols.length || g.rows !== placement.rows.length
    || !placement.dividers.some((d) => d.axis === g.d.axis && d.index === g.d.index && d.start === g.d.start);

  /** 変更があった場合だけ両軸の値を渡す。 */
  const commit = (axis: 'col' | 'row', next: number[], base: number[]) => {
    if (next.every((v, i) => Math.abs(v - base[i]) < 1e-9)) return;
    onResize?.(axis === 'col' ? next : placement.cols, axis === 'col' ? placement.rows : next);
  };

  const onDown = (d: Divider) => (e: ReactPointerEvent<HTMLDivElement>) => {
    const extent = trackExtent(d.axis);
    if (!extent) return;
    e.preventDefault(); // サイズ変更中の文字選択と標準ドラッグを防ぐ。
    // ポインターを捕捉して要素外でも追跡する。
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.classList.add('dragging');
    const base = d.axis === 'col' ? placement.cols : placement.rows;
    drag.current = {
      d, extent, base, next: base, el: e.currentTarget,
      start: d.axis === 'col' ? e.clientX : e.clientY,
      cols: placement.cols.length, rows: placement.rows.length,
    };
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = drag.current;
    const node = containerRef.current;
    if (!g || !node) return;
    if (stale(g)) { drag.current = null; e.currentTarget.classList.remove('dragging'); return; }
    const horiz = g.d.axis === 'col';
    // 開始位置からの差分を使い、元の位置で寸法も戻るようにする。
    const delta = (horiz ? e.clientX : e.clientY) - g.start;
    g.next = resizeFractions(g.base, g.base.length, g.d.index, delta, g.extent);
    // ドラッグ中は再描画を避けて DOM を直接更新する。
    node.style[horiz ? 'gridTemplateColumns' : 'gridTemplateRows'] = gridTemplate(g.next, g.next.length);
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = drag.current;
    drag.current = null;
    e.currentTarget.classList.remove('dragging');
    if (!g || stale(g)) return;
    commit(g.d.axis, g.next, g.base);
  };

  const onKeyDown = (d: Divider) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const horiz = d.axis === 'col';
    const back = e.key === (horiz ? 'ArrowLeft' : 'ArrowUp');
    const fwd = e.key === (horiz ? 'ArrowRight' : 'ArrowDown');
    if (!back && !fwd) return;
    e.preventDefault();
    const base = horiz ? placement.cols : placement.rows;
    commit(d.axis, resizeFractions(base, base.length, d.index, fwd ? KEY_STEP_PX : -KEY_STEP_PX, trackExtent(d.axis)), base);
  };

  if (!placement.split) return null;

  return (
    <>
      {placement.dividers.map((d) => {
        const track = d.axis === 'col' ? placement.cols : placement.rows;
        const pair = track[d.index] + track[d.index + 1];
        return (
          <div
            key={dividerId(d)}
            className={`split-divider ${d.axis}`}
            style={dividerArea(d)}
            data-divider={dividerId(d)}
            // 列の境界は縦、行の境界は横の区切りとなる。
            role="separator"
            aria-orientation={d.axis === 'col' ? 'vertical' : 'horizontal'}
            aria-label={d.axis === 'col' ? '列のサイズを変更' : '行のサイズを変更'}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((track[d.index] / pair) * 100)}
            tabIndex={0}
            onPointerDown={onDown(d)}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onKeyDown={onKeyDown(d)}
          />
        );
      })}
    </>
  );
}
