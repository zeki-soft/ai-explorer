import type { RefObject } from 'react';
import { COLUMN_KEYS, MIN_COLUMN_WIDTHS, freezeWidths, resizeColumn, type ColumnKey, type ColumnWidths } from '../../shared/columns';
import { previewColumnWidths, saveColumnWidths, useColumnWidths } from '../columns';
import { Icon } from './Icon';

export type SortKey = 'name' | 'status' | 'modifiedMs' | 'type' | 'size';

const COLUMNS: Record<ColumnKey, { sortKey: SortKey; label: string; className: string }> = {
  name: { sortKey: 'name', label: '名前', className: '' },
  status: { sortKey: 'status', label: '状態', className: 'cloud-status' },
  modified: { sortKey: 'modifiedMs', label: '更新日時', className: 'modified' },
  type: { sortKey: 'type', label: '種類', className: 'file-type' },
  size: { sortKey: 'size', label: 'サイズ', className: 'size' },
};

/** 並べ替えていない列にも矢印の分（12px と余白 5px）を確保し、並べ替え後に見出しが欠けないようにする。 */
const SORT_ICON_SPACE = 17;

/** #9 列見出し。右の境界はドラッグで幅を変え、ダブルクリックで左側の列を内容に合わせる。 */
export function ColumnHeader({ sort, onSort, headerRef, listRef, showStatus }: {
  sort: { key: SortKey; descending: boolean };
  onSort: (key: SortKey) => void;
  headerRef: RefObject<HTMLDivElement | null>;
  listRef: RefObject<HTMLUListElement | null>;
  showStatus: boolean;
}) {
  const widths = useColumnWidths();

  const measure = () => Object.fromEntries(COLUMN_KEYS.map((k) =>
    [k, headerRef.current?.querySelector(`[data-col="${k}"]`)?.getBoundingClientRect().width ?? 0],
  )) as ColumnWidths;

  const startResize = (key: ColumnKey) => (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const base = freezeWidths(widths, measure());
    const startWidth = base[key] ?? MIN_COLUMN_WIDTHS[key];
    // 動かさずに離した場合（ダブルクリックを含む）は何も変えない。
    let next: ColumnWidths | undefined;
    const move = (ev: PointerEvent) => {
      if (!next && ev.clientX === startX) return;
      next = resizeColumn(base, key, startWidth + ev.clientX - startX);
      previewColumnWidths(next);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => {
      handle.removeEventListener('pointermove', move);
      if (next) saveColumnWidths(next);
    }, { once: true });
  };

  const fit = (key: ColumnKey) => {
    const button = headerRef.current?.querySelector<HTMLElement>(`[data-col="${key}"] button`);
    if (!button) return;
    const cells = [button, ...(listRef.current?.querySelectorAll<HTMLElement>(`.entry > [data-col="${key}"]`) ?? [])];
    // 省略されない幅を一時的に指定して測る。指定と測定を分けて再レイアウトを1回にする。
    for (const c of cells) c.style.width = 'max-content';
    const natural = cells.map((c) => c.getBoundingClientRect().width);
    for (const c of cells) c.style.width = '';
    if (sort.key !== COLUMNS[key].sortKey) natural[0] += SORT_ICON_SPACE;
    saveColumnWidths(resizeColumn(freezeWidths(widths, measure()), key, Math.ceil(Math.max(...natural))));
  };

  return (
    <div
      ref={headerRef}
      className="columns"
      // フォーカス移動で見出しだけがスクロールしても、一覧と列がずれないようにする。
      onScroll={(ev) => { if (listRef.current) listRef.current.scrollLeft = ev.currentTarget.scrollLeft; }}
    >
      {COLUMN_KEYS.filter(key => key !== 'status' || showStatus).map((key) => {
        const { sortKey, label, className } = COLUMNS[key];
        const active = sort.key === sortKey;
        return (
          <div key={key} data-col={key} className={className ? `col ${className}` : 'col'}>
            <button className={active && !sort.descending ? 'ascending' : undefined}
              aria-label={active ? label + (sort.descending ? '、降順' : '、昇順') : label}
              onClick={() => onSort(sortKey)}>
              {label}{active && <Icon name="down" size={12} />}
            </button>
            <span className="col-resizer" aria-hidden="true"
              onPointerDown={startResize(key)} onDoubleClick={() => fit(key)} />
          </div>
        );
      })}
    </div>
  );
}
