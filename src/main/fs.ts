import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DirEntry, ListResult } from '../shared/types'

// 隠し属性の取得にはネイティブ依存が必要なため、名前で判定する。
const NOISE = new Set([
  '$recycle.bin',
  'system volume information',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'desktop.ini',
  'thumbs.db',
  '.claude-explorer-trash',
])

export function isHidden(name: string): boolean {
  return name.startsWith('.') || NOISE.has(name.toLowerCase())
}

export function humanizeFsError(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return 'アクセスが拒否されました'
    case 'ENOENT':
      return 'すでに存在しません'
    case 'EBUSY':
      return '別のプログラムが使用中です'
    case 'ENOTDIR':
      return 'フォルダーではありません'
    default:
      return code ? `このフォルダーを読み込めませんでした (${code})` : 'このフォルダーを読み込めませんでした'
  }
}

export async function listDir(path: string): Promise<ListResult> {
  let raw
  try {
    raw = await readdir(path, { withFileTypes: true })
  } catch (err) {
    return { ok: false, reason: humanizeFsError(err) }
  }

  // 大きなディレクトリでも、属性取得で他のファイル操作を待たせないようにする。
  const entries: DirEntry[] = []
  const batchSize = 32
  for (let i = 0; i < raw.length; i += batchSize) {
    const batch = await Promise.all(raw.slice(i, i + batchSize).map(async (e): Promise<DirEntry> => {
      const full = join(path, e.name)
      const isSymlink = e.isSymbolicLink()
      // 権限不足やリンク切れでも、名前と取得できた属性は一覧に残す。
      const info = await stat(full).catch(() => undefined)
      const isDirectory = info?.isDirectory() ?? e.isDirectory()
      return {
        name: e.name, path: full, isDirectory, isSymlink, hidden: isHidden(e.name),
        modifiedMs: info?.mtimeMs, size: info?.isFile() ? info.size : undefined,
      }
    }))
    entries.push(...batch)
  }

  return { ok: true, entries }
}
