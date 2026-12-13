import { useEffect, useState } from 'react'
import type { RecentFolder } from '../../shared/types'
import type { IconName } from './Icon'
import { ShellIcon } from './ShellIcon'
import { NavTree } from './NavTree'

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
  const link = (path: string, label: string, icon: IconName) => (
    <button key={icon + path} title={path} aria-current={dir === path ? 'location' : undefined}
      onClick={() => onNavigate(path)}>
      <ShellIcon path={path} directory fallback={icon} location={icon === 'home' ? 'home' : undefined} /><span>{label}</span>
    </button>
  )

  return (
    <nav className="places" aria-label="ナビゲーション">
      {shortcuts.map(([icon, label]) => {
        const path = places[icon === 'file' ? 'documents' : icon]
        return path && link(path, label, icon)
      })}
      {recent.length > 0 && <>
        <hr /><h2>最近使ったフォルダー</h2>
        {recent.slice(0, 8).map(r => link(r.path, r.name || r.path, 'folder'))}
      </>}
      <hr />
      <NavTree dir={dir} onNavigate={onNavigate} />
    </nav>
  )
}
