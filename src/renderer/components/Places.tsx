import { useEffect, useState } from 'react'
import { crumbs } from '../../shared/pathutil'
import type { RecentFolder } from '../../shared/types'
import { Icon, type IconName } from './Icon'

const shortcuts: [IconName, string][] = [
  ['home', 'ホーム'], ['desktop', 'デスクトップ'], ['downloads', 'ダウンロード'],
  ['file', 'ドキュメント'], ['pictures', 'ピクチャ'], ['music', 'ミュージック'], ['videos', 'ビデオ'],
]

export function Places({ dir, onNavigate }: { dir: string; onNavigate(path: string): void }) {
  const [places, setPlaces] = useState<Record<string, string>>({})
  const [recent, setRecent] = useState<RecentFolder[]>([])
  useEffect(() => {
    void window.api.fsPlaces().then(setPlaces)
    void window.api.recentsList().then(setRecent)
  }, [])
  const segments = crumbs(dir)
  const root = segments[/^[\\/]{2}/.test(dir) ? 1 : 0]?.path
  const link = (path: string, label: string, icon: IconName) => (
    <button key={icon + path} title={path} aria-current={dir === path ? 'location' : undefined}
      onClick={() => onNavigate(path)}>
      <Icon name={icon} /><span>{label}</span>
    </button>
  )

  return (
    <nav className="places" aria-label="ナビゲーション">
      {shortcuts.map(([icon, label]) => {
        const path = places[icon === 'file' ? 'documents' : icon]
        return path && link(path, label, icon)
      })}
      {root && <><hr />{link(root, root, 'drive')}</>}
      {recent.length > 0 && <>
        <hr /><h2>最近使ったフォルダー</h2>
        {recent.slice(0, 8).map(r => link(r.path, r.name || r.path, 'folder'))}
      </>}
    </nav>
  )
}
