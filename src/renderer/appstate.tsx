import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react'
import { UndoStack } from './undo'
import { clipStillOnOs } from './clipsync'

/** #8 shared は OS のクリップボードにも書き込めたかどうか。書き込めた場合は OS 側を正とする。 */
export type Clipboard = { mode: 'cut' | 'copy'; paths: string[]; shared?: boolean } | null
export type DragPayload = { paths: string[]; sourceTabId: string } | null

export interface AppState {
  clipboard: Clipboard
  setClipboard(c: Clipboard): void
  drag: DragPayload
  setDrag(d: DragPayload): void
  isBusy(path: string): boolean
  withGuard<T>(paths: string[], fn: () => Promise<T>): Promise<T>
  undo: UndoStack
}

const AppStateContext = createContext<AppState | null>(null)

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [clipboard, setClipboard] = useState<Clipboard>(null)
  const [drag, setDrag] = useState<DragPayload>(null)
  const busyRef = useRef<Set<string>>(new Set())
  const undoRef = useRef<UndoStack>(new UndoStack(100))

  // #8 ほかのアプリで別の内容をコピーした、またはエクスプローラーで貼り付けた場合は、切り取りの表示を取り消す。
  // ウィンドウに戻ったときに一度だけ確かめる（タブごとに問い合わせない）。
  const clipRef = useRef<Clipboard>(null)
  clipRef.current = clipboard
  useEffect(() => {
    const check = () => {
      const local = clipRef.current
      if (!local?.shared) return
      void window.api.clipboardReadFiles().then((os) => {
        if (os && clipRef.current === local && !clipStillOnOs(local, os)) setClipboard(null)
      })
    }
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [])

  const isBusy = useCallback((path: string) => busyRef.current.has(path), [])

  const withGuard = useCallback(async <T,>(paths: string[], fn: () => Promise<T>): Promise<T> => {
    if (paths.some((p) => busyRef.current.has(p))) throw new Error('busy')
    paths.forEach((p) => busyRef.current.add(p))
    try {
      return await fn()
    } finally {
      paths.forEach((p) => busyRef.current.delete(p))
    }
  }, [])

  const value: AppState = {
    clipboard,
    setClipboard,
    drag,
    setDrag,
    isBusy,
    withGuard,
    undo: undoRef.current,
  }

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
}

export function useAppState(): AppState {
  const ctx = useContext(AppStateContext)
  if (!ctx) throw new Error('useAppState must be used within AppStateProvider')
  return ctx
}
