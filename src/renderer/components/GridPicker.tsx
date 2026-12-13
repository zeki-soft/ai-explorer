import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { canReflow, type Side } from '../gridlayout';
import { primaryMod } from '../keys';

/** KAN-56 選べる行列数の上限。 */
const MAX = 5;

/** KAN-91 矢印だけなら範囲変更、Ctrl と矢印ならペイン移動。 */
const DIRS: Record<string, Side> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom',
};

export interface GridPickerProps {
  /** 現在のペイン数。配置可能かの判定を共有する。 */
  count: number;
  /** コンテンツ領域の中央に配置するための矩形。 */
  anchor: DOMRect | null;
  onApply: (cols: number, rows: number) => void;
  /** 修飾キーと矢印による交換は押すたびに確定する。 */
  onMovePane: (dir: Side) => void;
  onClose: () => void;
}

/** KAN-56 格子状の配置を選ぶ。確定するまでは配置を変えない。 */
export function GridPicker({ count, anchor, onApply, onMovePane, onClose }: GridPickerProps) {
  /** 現在の個数で構成できる最初の候補。 */
  const first = () => {
    for (let r = 1; r <= MAX; r++)
      for (let c = 1; c <= MAX; c++) if (canReflow(count, c, r)) return { c, r };
    return null;
  };
  const [sel, setSel] = useState<{ c: number; r: number } | null>(first);
  const rootRef = useRef<HTMLDivElement>(null);
  // キー操作をこの要素で受けるため明示的にフォーカスする。
  useEffect(() => { rootRef.current?.focus(); }, []);

  /** 選択不可なら強調位置を変えない。 */
  const pick = (c: number, r: number) => { if (canReflow(count, c, r)) setSel({ c, r }); };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // 背後のショートカットにキーを渡さない。
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (sel) onApply(sel.c, sel.r);
      return;
    }
    const dir = DIRS[e.key];
    if (!dir) return;
    e.preventDefault();
    if (primaryMod(e)) { onMovePane(dir); return; } // macOS は Cmd、それ以外は Ctrl。
    const c = (sel?.c ?? 1) + (dir === 'right' ? 1 : dir === 'left' ? -1 : 0);
    const r = (sel?.r ?? 1) + (dir === 'bottom' ? 1 : dir === 'top' ? -1 : 0);
    if (c >= 1 && c <= MAX && r >= 1 && r <= MAX) pick(c, r);
  };

  const size = sel ? `${sel.c}x${sel.r}` : '';
  const style = anchor
    ? { left: anchor.left + anchor.width / 2, top: anchor.top + anchor.height / 2 }
    : { left: '50%', top: '50%' };

  return (
    <div
      className="gridpick"
      data-size={size}
      style={style}
      ref={rootRef}
      role="dialog"
      aria-label="ペインの配置"
      // フォーカスが外れたら閉じる。
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onClose(); }}
    >
      <div className="gridpick-grid">
        {Array.from({ length: MAX * MAX }, (_, i) => {
          const c = (i % MAX) + 1;
          const r = Math.floor(i / MAX) + 1;
          const ok = canReflow(count, c, r);
          const on = sel !== null && c <= sel.c && r <= sel.r;
          return (
            <button
              key={i}
              type="button"
              className={`gridpick-cell${on ? ' on' : ''}${ok ? '' : ' invalid'}`}
              data-cell={`${c - 1},${r - 1}`}
              aria-disabled={!ok}
              aria-label={`${c} × ${r}`}
              // クリック前に閉じないようパネルにフォーカスを残す。
              onPointerDown={(e) => e.preventDefault()}
              onPointerEnter={() => pick(c, r)}
              onClick={() => { if (ok) onApply(c, r); }}
            />
          );
        })}
      </div>
      <div className="gridpick-size" data-size={size}>
        {sel ? `${sel.c} × ${sel.r}` : '—'}
      </div>
    </div>
  );
}
