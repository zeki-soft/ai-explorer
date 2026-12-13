import { useSyncExternalStore } from 'react';
import type { ColumnWidths } from '../shared/columns';

// #9 列幅はペインやフォルダーによらず共通のため、全ペインで1つの値を共有する。
let current: ColumnWidths | undefined;
let requested = false;
const listeners = new Set<() => void>();

/** ドラッグ中の表示だけを更新し、保存はしない。 */
export function previewColumnWidths(next: ColumnWidths) {
  current = next;
  listeners.forEach((f) => f());
}

export function saveColumnWidths(next: ColumnWidths) {
  previewColumnWidths(next);
  void window.api.settingsSet({ columnWidths: next });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!requested) {
    requested = true;
    void window.api.settingsGet().then((s) => {
      // 読み込みより先に利用者が幅を変えていた場合は、その値を残す。
      if (!current && s.columnWidths) previewColumnWidths(s.columnWidths);
    });
  }
  return () => { listeners.delete(listener); };
}

export const useColumnWidths = () => useSyncExternalStore(subscribe, () => current);
