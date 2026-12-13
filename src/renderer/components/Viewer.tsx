import { useEffect, useMemo, useState } from 'react'
import type { ReadResult } from '../../shared/types'
import { HIGHLIGHT_MAX_CHARS, highlightToHtml, langForPath } from '../highlight'

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }

/** 初回表示も Shiki と同じ行構造で生成する。文字列は要素の内容としてエスケープする。 */
function plainHtml(code: string): string {
  const lines = code
    .split('\n')
    .map((l) => `<span class="line">${l.replace(/[&<>]/g, (c) => ESC[c])}</span>`)
    .join('\n')
  return `<pre class="shiki"><code>${lines}</code></pre>`
}

/** まずプレーンテキストを表示し、強調結果が届いたら置き換える。 */
export function Viewer({ filePath, mode = 'file' }: { filePath: string; mode?: 'file' | 'diff' }) {
  const [res, setRes] = useState<ReadResult | null>(null)
  const [lit, setLit] = useState<string | null>(null)

  useEffect(() => {
    let dead = false
    setRes(null)
    setLit(null)
    const req = mode === 'diff' ? window.api.gitDiff(filePath) : window.api.fsRead(filePath)
    // 取得に失敗した場合も理由を表示する。
    req
      .catch((e): ReadResult => ({ ok: false, kind: 'error', reason: String(e) }))
      .then((r) => { if (!dead) setRes(r) })
    return () => { dead = true }
  }, [filePath, mode])

  useEffect(() => {
    if (!res?.ok || !res.content) return
    // 差分は専用の表示処理に任せる。
    const lang = mode === 'diff' ? null : langForPath(filePath)
    if (!lang || res.content.length > HIGHLIGHT_MAX_CHARS) return
    let dead = false
    highlightToHtml(res.content, lang).then((h) => { if (!dead && h) setLit(h) })
    return () => { dead = true }
  }, [res, filePath, mode])

  // 大きなファイルを再描画のたびにエスケープし直さない。
  const plain = useMemo(() => (res?.ok ? plainHtml(res.content) : ''), [res])

  if (!res) return <div className="viewer-note">読み込み中…</div>

  if (!res.ok) {
    return (
      <div className="viewer-note">
        <p>{res.kind === 'binary' ? 'このファイルはバイナリのため、表示できるテキストがありません。' : res.reason}</p>
        {res.kind !== 'error' && (
          <button className="viewer-open" onClick={() => window.api.openPath(filePath)}>
            既定のアプリで開く
          </button>
        )}
      </div>
    )
  }

  if (!res.content) return <div className="viewer-note">このファイルは空です。</div>

  return (
    <div className="viewer">
      {res.truncated && (
        <p className="viewer-banner">
          長いファイルのため、先頭 {res.lines.toLocaleString()} 行を表示しています。
        </p>
      )}
      <div className="viewer-code" dangerouslySetInnerHTML={{ __html: lit ?? plain }} />
    </div>
  )
}
