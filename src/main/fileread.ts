import { readFile, stat } from 'node:fs/promises'
import { humanizeFsError } from './fs'
import type { ReadResult } from '../shared/types'

export const MAX_BYTES = 5 * 1024 * 1024 // デコードするバイト数の上限
export const MAX_LINES = 20_000
export const MAX_CHARS = 2_000_000 // 圧縮された長い1行にも上限を設ける。

/** 閲覧専用。読み込めない理由は例外にせず型付きの結果で返す。 */
export async function readTextFile(path: string): Promise<ReadResult> {
  let buf: Buffer
  try {
    const st = await stat(path)
    if (st.isDirectory()) return { ok: false, kind: 'error', reason: 'ファイルではありません' }
    if (st.size > MAX_BYTES) {
      return {
        ok: false,
        kind: 'toolarge',
        reason: `プレビューするには大きすぎます (${(st.size / 1024 / 1024).toFixed(1)} MB)`,
      }
    }
    // サイズ確認済みなので一括で読み、デコード前にバイナリか判定する。
    buf = await readFile(path)
  } catch (err) {
    return { ok: false, kind: 'error', reason: humanizeFsError(err) }
  }

  if (buf.subarray(0, 8192).includes(0)) {
    return { ok: false, kind: 'binary', reason: 'バイナリファイル' }
  }

  const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  let content = buf.toString('utf8', bom ? 3 : 0)

  let truncated = false
  if (content.length > MAX_CHARS) {
    content = content.slice(0, MAX_CHARS)
    truncated = true
  }
  const parts = content.split('\n')
  if (parts.length > MAX_LINES) {
    content = parts.slice(0, MAX_LINES).join('\n')
    truncated = true
  }
  return { ok: true, content, truncated, lines: Math.min(parts.length, MAX_LINES) }
}
