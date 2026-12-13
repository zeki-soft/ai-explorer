import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isShellIconPath, SHELL_ICON_BATCH, shellIconRequest, type ShellIconRequest, type ShellLocation } from '../../shared/shellicons'
import { Icon, type IconName } from './Icon'

type Listener = (image: string | null) => void
interface Pending {
  key: string
  request: ShellIconRequest
  listeners: Set<Listener>
  started?: boolean
}

const typeCache = new Map<string, string | null>()
const pathCache = new Map<string, string | null>()
const cacheFor = (request: ShellIconRequest) => isShellIconPath(request) ? pathCache : typeCache
const pending = new Map<string, Pending>()
let revision = 0
const refreshListeners = new Set<() => void>()

export function refreshShellIcons() {
  revision++
  for (const listener of refreshListeners) listener()
}

function subscribeToRefresh(listener: () => void) {
  if (!refreshListeners.size) window.addEventListener('focus', refreshShellIcons)
  refreshListeners.add(listener)
  return () => {
    refreshListeners.delete(listener)
    if (!refreshListeners.size) window.removeEventListener('focus', refreshShellIcons)
  }
}

const getRevision = () => revision

// ネットワーク先の応答を待っている間も拡張子やローカルパスを取得する。
const running = new Set<string>()
const laneOf = (request: ShellIconRequest) =>
  !isShellIconPath(request) ? 'type' : request.value.startsWith('\\\\') ? 'network' : 'path'

async function load(lane: string) {
  if (running.has(lane)) return
  running.add(lane)
  try {
    // 同じフレーム内に表示されたアイコンをまとめる。
    await new Promise(resolve => setTimeout(resolve, 0))
    for (;;) {
      const batch = [...pending.values()].filter(job => laneOf(job.request) === lane && job.listeners.size)
        .slice(0, SHELL_ICON_BATCH)
      if (!batch.length) break
      for (const job of batch) job.started = true
      const images = await window.api.fsIcons(batch.map(job => job.request)).catch(() => [])
      batch.forEach(({ key, request, listeners }, i) => {
        pending.delete(key)
        const image = images[i] ?? null
        if (image || request.kind === 'overlay') {
          const cache = cacheFor(request)
          cache.set(key, image)
          if (cache.size > 1024) cache.delete(cache.keys().next().value!)
        }
        for (const listener of listeners) listener(image)
      })
    }
  } finally {
    running.delete(lane)
  }
}

function subscribe(key: string, request: ShellIconRequest, listener: Listener) {
  const cache = cacheFor(request)
  const image = cache.get(key)
  if (image !== undefined) {
    cache.delete(key)
    cache.set(key, image)
    listener(image)
    return
  }
  let job = pending.get(key)
  if (!job) {
    job = { key, request, listeners: new Set() }
    pending.set(key, job)
  }
  job.listeners.add(listener)
  void load(laneOf(request))
  return () => {
    job.listeners.delete(listener)
    if (!job.listeners.size && !job.started) pending.delete(key)
  }
}

export function ShellIcon({ path, directory, location, fallback = directory ? 'folder' : 'file' }: {
  path?: string
  directory: boolean
  location?: ShellLocation
  fallback?: IconName
}) {
  const node = useRef<HTMLElement>(null)
  const [result, setResult] = useState<{ key: string; image: string | null }>()
  const [overlay, setOverlay] = useState<{ path: string; image: string | null }>()
  const currentRevision = useSyncExternalStore(subscribeToRefresh, getRevision)
  const request = shellIconRequest(path, directory, location)
  const key = request && request.kind + ':' + request.value
  useEffect(() => {
    const request = shellIconRequest(path, directory, location)
    if (!node.current || !key || !request) return
    const subscriptions: Array<(() => void) | undefined> = []
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      const cacheKey = isShellIconPath(request) ? key + ':' + currentRevision : key
      subscriptions.push(subscribe(cacheKey, request, image => setResult({ key, image })))
      if (request.kind === 'extension' && path) {
        const value = path.replace(/\//g, '\\')
        // 同じ拡張子でも管理状態は項目ごとに異なる。
        subscriptions.push(subscribe('overlay:' + value + ':' + currentRevision,
          { kind: 'overlay', value }, image => setOverlay({ path, image })))
      }
    })
    observer.observe(node.current)
    return () => {
      observer.disconnect()
      for (const unsubscribe of subscriptions) unsubscribe?.()
    }
  }, [key, path, directory, location, currentRevision])
  const baseKey = request && isShellIconPath(request) ? key + ':' + currentRevision : key
  const base = result?.key === key ? result?.image : request && cacheFor(request).get(baseKey ?? '')
  const image = (request?.kind === 'extension' && overlay?.path === path ? overlay?.image : null) || base
  return (
    <i className="icon shell-icon" ref={node} aria-hidden="true">
      {image ? <img src={image} alt="" draggable={false} /> : <Icon name={fallback} size={16} />}
    </i>
  )
}
