// #12 エクスプローラーと同じ PC・ネットワーク・Linux のツリー。
import { Fragment, useSyncExternalStore, type ReactNode } from 'react'
import type { DriveInfo, DriveKind } from '../../shared/types'
import { createNavStore, distroPath, driveName, serversOf, type NavStore } from '../navstore'
import { Icon, type IconName } from './Icon'
import { ShellIcon } from './ShellIcon'

const DRIVE_ICON: Record<DriveKind, IconName> = {
  fixed: 'drive', removable: 'usb', network: 'netdrive', cdrom: 'disc',
}

let shared: NavStore | undefined

/** 最初の表示で取得を始め、以後は抜き差しとウィンドウへの復帰で更新する。 */
function navStore(): NavStore {
  if (!shared) {
    const store = shared = createNavStore(window.api)
    const refresh = () => void store.refresh()
    window.addEventListener('focus', refresh)
    window.api.onNavChanged(refresh)
    refresh()
  }
  return shared
}

interface Item {
  key: string
  label: string
  icon: IconName
  /** 名前のクリックで移動する先。無ければ開閉だけする。 */
  path?: string
  /** undefined はまだ読んでいないことを示す。 */
  children?: Item[]
}

export function NavTree({ dir, onNavigate }: { dir: string; onNavigate(path: string): void }) {
  const store = navStore()
  const state = useSyncExternalStore(store.subscribe, store.get)

  const folder = (path: string, label: string, icon: IconName): Item => ({
    key: path, path, label, icon,
    children: state.children.get(path)?.map(f => folder(f.path, f.name, 'folder')),
  })

  // ドライブ一覧が取れないときも、表示中のドライブへは戻れるようにする。
  const current = /^[A-Za-z]:\\/.exec(dir)?.[0]
  const drives: DriveInfo[] = state.drives.length || !current
    ? state.drives : [{ root: current, label: '', kind: 'fixed' }]

  const roots: Item[] = [
    { key: 'PC', label: 'PC', icon: 'pc', children: drives.map(d => folder(d.root, driveName(d), DRIVE_ICON[d.kind])) },
    {
      key: 'network', label: 'ネットワーク', icon: 'network',
      children: serversOf(state.drives).map(name => ({
        key: `\\\\${name}`, label: name, icon: 'pc',
        children: state.children.get(`\\\\${name}`)?.map(s => folder(s.path, s.name, 'netdrive')),
      })),
    },
  ]
  if (state.distros.length) {
    roots.push({
      key: 'linux', label: 'Linux', icon: 'linux',
      children: state.distros.map(name => folder(distroPath(name), name, 'linux')),
    })
  }

  const render = (item: Item, depth: number): ReactNode => {
    const open = state.open.has(item.key)
    return (
      <Fragment key={item.key}>
        <div className="tree-row" style={{ paddingLeft: depth * 12 }}>
          {item.children?.length === 0 ? <span className="tree-toggle" /> : (
            <button type="button" className="tree-toggle" aria-expanded={open}
              aria-label={`${item.label} を${open ? '閉じる' : '展開する'}`} onClick={() => store.toggle(item.key)}>
              <Icon name={open ? 'down' : 'right'} size={12} />
            </button>
          )}
          <button type="button" className="tree-item" title={item.path ?? item.label}
            aria-current={item.path === dir ? 'location' : undefined}
            onClick={() => item.path ? onNavigate(item.path) : store.toggle(item.key)}>
            <ShellIcon path={item.path ?? item.key} directory fallback={item.icon}
              location={item.key === 'PC' ? 'pc' : item.key === 'network' ? 'network' : item.key === 'linux' ? 'linux' : undefined} /><span>{item.label}</span>
          </button>
        </div>
        {open && item.children?.map(child => render(child, depth + 1))}
      </Fragment>
    )
  }

  return <>{roots.map(item => render(item, 0))}</>
}
