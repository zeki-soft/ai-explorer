import type { FileClip } from '../shared/types'

/** #8 アプリの切り取り・コピーが、まだ OS のクリップボードに残っているかを調べる。Windows のパスは大文字小文字を区別しない。 */
export function clipStillOnOs(local: { mode: 'cut' | 'copy'; paths: string[] }, os: FileClip): boolean {
  if (os.cut !== (local.mode === 'cut') || os.paths.length !== local.paths.length) return false
  const mine = new Set(local.paths.map((p) => p.toLowerCase()))
  return os.paths.every((p) => mine.has(p.toLowerCase()))
}

/** #8 一覧で半透明に表示する切り取り中の項目。コピーのときは何も返さない。 */
export function cutPathSet(clip: { mode: 'cut' | 'copy'; paths: string[] } | null): Set<string> | null {
  return clip?.mode === 'cut' && clip.paths.length ? new Set(clip.paths) : null
}
