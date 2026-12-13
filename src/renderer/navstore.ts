// #12 ナビゲーションのツリーの状態。全ペインで共有し、タブを切り替えても開いた状態を残す。
import type { Api } from '../shared/ipc'
import type { DriveInfo, DriveKind, NavFolder } from '../shared/types'

export type NavApi = Pick<Api, 'navDrives' | 'navDistros' | 'navSubdirs' | 'navShares'>

export interface NavState {
  drives: DriveInfo[]
  distros: string[]
  /** 開いている項目。見出しは PC・network・linux、ほかはパス。 */
  open: ReadonlySet<string>
  children: ReadonlyMap<string, NavFolder[]>
}

const HEADINGS = new Set(['PC', 'network', 'linux'])

const FALLBACK: Record<DriveKind, string> = {
  fixed: 'ローカル ディスク',
  removable: 'USB ドライブ',
  network: 'ネットワーク ドライブ',
  cdrom: 'CD ドライブ',
}

export const driveName = (d: DriveInfo): string => `${d.label || FALLBACK[d.kind]} (${d.root.slice(0, 2)})`

export const distroPath = (name: string): string => `\\\\wsl.localhost\\${name}`

/** 割り当て済みドライブの接続先サーバー。WSL は Linux の項目に出すので除く。 */
export function serversOf(drives: DriveInfo[]): string[] {
  const servers = new Map<string, string>()
  for (const d of drives) {
    const name = d.remote?.match(/^\\\\([^\\]+)/)?.[1]
    if (!name || /^wsl(\.localhost|\$)$/i.test(name)) continue
    if (!servers.has(name.toLowerCase())) servers.set(name.toLowerCase(), name)
  }
  return [...servers.keys()].sort().map(k => servers.get(k)!)
}

/** 項目の下にあるものをまとめて外すための、場所の一覧。 */
function placesOf(s: NavState): string[] {
  return [
    ...s.drives.map(d => d.root),
    ...s.distros.map(distroPath),
    ...serversOf(s.drives).map(n => `\\\\${n}`),
  ]
}

const isUnder = (key: string, place: string) =>
  key === place || key.startsWith(place.endsWith('\\') ? place : place + '\\')

export function createNavStore(api: NavApi) {
  let state: NavState = { drives: [], distros: [], open: new Set(['PC']), children: new Map() }
  const listeners = new Set<() => void>()
  // 応答しない共有で読み込みが積み重ならないようにする。
  const loading = new Set<string>()
  let refreshing: Promise<void> | null = null
  let again = false

  const set = (patch: Partial<NavState>) => {
    state = { ...state, ...patch }
    listeners.forEach(fn => fn())
  }

  async function load(key: string): Promise<void> {
    if (HEADINGS.has(key) || loading.has(key)) return
    loading.add(key)
    try {
      const server = /^\\\\([^\\]+)$/.exec(key)?.[1]
      const folders = await (server ? api.navShares(server) : api.navSubdirs(key))
      // 読み込み中に取り外された項目は戻さない。
      if (state.open.has(key)) set({ children: new Map(state.children).set(key, folders) })
    } catch {
      /* 直前の内容を残す。 */
    } finally {
      loading.delete(key)
    }
  }

  async function fetchRoots(): Promise<void> {
    const [drives, distros] = await Promise.all([
      api.navDrives().catch(() => null),
      api.navDistros().catch(() => null),
    ])
    const before = placesOf(state)
    const next = { ...state, drives: drives ?? state.drives, distros: distros ?? state.distros }
    const after = new Set(placesOf(next))
    const gone = before.filter(p => !after.has(p))
    const alive = (key: string) => !gone.some(p => isUnder(key, p))
    set({
      drives: next.drives,
      distros: next.distros,
      open: new Set([...state.open].filter(alive)),
      children: new Map([...state.children].filter(([key]) => alive(key))),
    })
    for (const key of state.open) void load(key)
  }

  return {
    get: () => state,
    subscribe(fn: () => void): () => void {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    /** 取得中に呼ばれたら、終了後にもう一度取得する。 */
    refresh(): Promise<void> {
      again = true
      refreshing ??= (async () => {
        try {
          while (again) {
            again = false
            await fetchRoots()
          }
        } finally {
          refreshing = null
        }
      })()
      return refreshing
    },
    toggle(key: string): void {
      const open = new Set(state.open)
      if (!open.delete(key)) open.add(key)
      set({ open })
      if (open.has(key)) void load(key)
    },
  }
}

export type NavStore = ReturnType<typeof createNavStore>
