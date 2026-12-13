/** #9 ファイル一覧の列幅。全ペインで共通の値を px で持つ。 */
export type ColumnKey = 'name' | 'status' | 'modified' | 'type' | 'size'
export type ColumnWidths = Record<Exclude<ColumnKey, 'status'>, number> & { status?: number }

const FILE_COLUMNS = ['name', 'modified', 'type', 'size'] as const
export const COLUMN_KEYS: readonly ColumnKey[] = ['name', 'status', 'modified', 'type', 'size']
/** 列が見えなくなるまで縮められないようにする下限。 */
export const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = { name: 120, status: 60, modified: 60, type: 60, size: 60 }
const MAX_COLUMN_WIDTH = 4000
/** 一度も測れていない列の幅。index.css の初期値に合わせる。 */
const DEFAULT_WIDTHS: Record<ColumnKey, number> = { name: 300, status: 80, modified: 152, type: 150, size: 96 }

const clamp = (key: ColumnKey, px: number) =>
  Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTHS[key], px)))

const build = (width: (key: ColumnKey) => number, includeStatus: boolean): ColumnWidths =>
  Object.fromEntries((includeStatus ? COLUMN_KEYS : FILE_COLUMNS).map((k) => [k, width(k)])) as ColumnWidths

/**
 * 幅を変える前に全列を固定する。名前の列が残り幅を吸収したままだと、
 * ドラッグしている境界とは反対側が動いてしまう。幅 0 は狭いペインで隠れている列。
 */
export function freezeWidths(
  saved: ColumnWidths | undefined,
  measured: Partial<ColumnWidths>,
): ColumnWidths {
  return build((k) => Math.round(measured[k] || saved?.[k] || DEFAULT_WIDTHS[k]), !!(measured.status || saved?.status))
}

export function resizeColumn(widths: ColumnWidths, key: ColumnKey, px: number): ColumnWidths {
  return { ...widths, [key]: clamp(key, px) }
}

/** 未調整のときは何も指定せず、スタイルシートの初期値を使う。 */
export function columnVars(widths: ColumnWidths | undefined): Record<string, string> {
  return widths ? Object.fromEntries(COLUMN_KEYS.filter(k => widths[k] !== undefined)
    .map(k => [`--col-${k}`, `${widths[k]}px`])) : {}
}

/** 既存の4列の保存値を引き継ぎ、状態列の幅は保存されている場合に読み込む。 */
export function normalizeColumnWidths(raw: unknown): ColumnWidths | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const o = raw as Record<string, unknown>
  if (!FILE_COLUMNS.every((k) => Number.isFinite(o[k]))) return undefined
  return build((k) => clamp(k, o[k] as number), Number.isFinite(o.status))
}
