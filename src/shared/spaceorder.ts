/** KAN-81 固定済みを先に、それぞれ元の順序で並べる。画面の一覧とジャンプリストで共有する。 */
export function orderSpaces<T extends { pinned?: boolean }>(spaces: readonly T[]): T[] {
  return [...spaces.filter((s) => s.pinned), ...spaces.filter((s) => !s.pinned)]
}
