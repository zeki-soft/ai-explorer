import { Icon } from './Icon'
import { useLayoutEffect, useRef } from 'react';
import { useEscape } from '../useEscape';

export type MenuItem =
  | { separator: true }
  /** KAN-66 子項目を持つ場合はホバーで開く。空のサブメニューは呼び出し元で省く。 */
  | { label: string; items: MenuItem[] }
  /** 色選択用に名前の前に見本を表示する。 */
  | { label: string; onClick: () => void; disabled?: boolean; swatch?: string };

/** メニュー項目を再帰描画する。親の内側に置くことで子に移動してもホバーが続く。 */
function Items({ items, onClose }: { items: MenuItem[]; onClose: () => void }) {
  return (
    <>
      {items.map((it, i) =>
        'separator' in it ? (
          <li key={i} className="ctx-sep" aria-hidden />
        ) : 'items' in it ? (
          <li key={i} className="ctx-item ctx-sub">
            {it.label}
            <span className="ctx-caret" aria-hidden><Icon name="right" size={12} /></span>
            <ul className="ctx-menu">
              <Items items={it.items} onClose={onClose} />
            </ul>
          </li>
        ) : (
          <li
            key={i}
            className={it.disabled ? 'ctx-item disabled' : 'ctx-item'}
            onClick={() => { if (!it.disabled) { it.onClick(); onClose(); } }}
          >
            {it.swatch && <span className="ctx-swatch" style={{ background: it.swatch }} />}
            {it.label}
          </li>
        )
      )}
    </>
  );
}

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const menuRef = useRef<HTMLUListElement>(null);
  useEscape(onClose, menuRef);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    // 画面の右端・下端で開いた場合も全項目が見えるようにする。
    const left = Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4));
    const top = Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.classList.toggle('open-up', top + menu.offsetHeight > window.innerHeight - 180);
    menu.classList.toggle('open-left', left > 190 && left + menu.offsetWidth + 190 > window.innerWidth);
  }, [x, y, items]);

  return (
    <div className="ctx-backdrop" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <ul ref={menuRef} className="ctx-menu" onClick={(e) => e.stopPropagation()}>
        <Items items={items} onClose={onClose} />
      </ul>
    </div>
  );
}
