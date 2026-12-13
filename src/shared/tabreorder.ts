// 項目を一つ移す。挿入位置は対象を取り出した後の添字。
export function reorder<T>(list: T[], from: number, insert: number): T[] {
  const a = [...list]
  const [moved] = a.splice(from, 1)
  a.splice(insert, 0, moved)
  return a
}
