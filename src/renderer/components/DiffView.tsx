import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ReadResult } from '../../shared/types'
import { winBasename } from '../../shared/pathutil'
import { parseUnifiedDiff } from '../diffparse'

/** 作業ツリーの差分を閲覧する。行番号には元ファイルと変更後の実際の位置を使う。 */
export function DiffView({ filePath }: { filePath: string }) {
  const [res, setRes] = useState<ReadResult | null>(null)

  useEffect(() => {
    let dead = false
    setRes(null)
    // 取得できない場合は空白の代わりに理由を表示する。
    window.api
      .gitDiff(filePath)
      .catch((e): ReadResult => ({ ok: false, kind: 'error', reason: String(e) }))
      .then((r) => { if (!dead) setRes(r) })
    return () => { dead = true }
  }, [filePath])

  const diff = useMemo(() => (res?.ok ? parseUnifiedDiff(res.content) : null), [res])

  if (!res) return <div className="viewer-note">変更を読み込み中…</div>

  if (!res.ok) {
    return (
      <div className="viewer-note">
        <p>{res.reason}</p>
      </div>
    )
  }

  if (!diff || diff.binary) {
    return <div className="viewer-note"><p>このファイルは変更されていますが、バイナリのため行ごとに表示できる内容はありません。</p></div>
  }

  if (!diff.hunks.length) {
    return (
      <div className="viewer-note">
        <p>このファイルには作業ツリーの変更がありません。</p>
        <button className="viewer-open" onClick={() => window.api.openPath(filePath)}>
          既定のアプリで開く
        </button>
      </div>
    )
  }

  return (
    <div className="viewer">
      <div className="diff-head">
        <span className="diff-file">{winBasename(filePath)}</span>
        <span className="diff-stat add">+{diff.added}</span>
        <span className="diff-stat del">−{diff.removed}</span>
        <span className="diff-hunks">
          {diff.hunks.length} 件の変更
        </span>
      </div>
      {res.truncated && (
        <p className="viewer-banner">
          長い差分のため、先頭 {res.lines.toLocaleString()} 行を表示しています。
        </p>
      )}
      {/* 表示上限内の差分を1行ずつ描画する。 */}
      <div className="viewer-code diff-body">
        <div className="diff-rows">
          {diff.hunks.map((h, hi) => (
            <Fragment key={hi}>
              <div className="drow hunk">
                <span className="dn" />
                <span className="dn" />
                <span className="dt">
                  @@ -{h.oldStart},{h.oldCount} +{h.newStart},{h.newCount} @@ {h.heading}
                </span>
              </div>
              {h.lines.map((l, li) => (
                <Fragment key={li}>
                  <div className={`drow ${l.kind}`}>
                    <span className="dn">{l.oldNo ?? ''}</span>
                    <span className="dn">{l.newNo ?? ''}</span>
                    <span className="dt">
                      {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}
                      {l.text}
                    </span>
                  </div>
                  {l.noNewline && (
                    <div className="drow meta">
                      <span className="dn" />
                      <span className="dn" />
                      <span className="dt">\ No newline at end of file</span>
                    </div>
                  )}
                </Fragment>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  )
}
