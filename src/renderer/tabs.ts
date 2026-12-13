import { winBasename, winDirname } from '../shared/pathutil'
import { addToGroup } from '../shared/groups'
import type { ControlTab, PersistedTab, PtyStatus, TabView, TerminalKind } from '../shared/types'

export interface Tab {
  id: string
  view: TabView
  cwd: string // 操作対象のフォルダー。ビューアーではファイルの親。
  ptyId?: string
  title: string
  terminalKind?: TerminalKind // 端末タブのみ設定する。
  /** Claude、Codex、Antigravity のタブの再開に使う会話 ID。 */
  sessionId?: string
  filePath?: string // 閲覧中のファイルの絶対パス。
  viewerMode?: 'file' | 'diff' // 通常表示は fsRead、差分表示は gitDiff を使う。
  renamed?: boolean // 名前を手動指定した場合は移動時に上書きしない。
  /** 所属するタブグループの ID。 */
  groupId?: string
  /** KAN-53 固定タブは左端にアイコンだけを表示する。 */
  pinned?: boolean
  /** KAN-41 エージェントが開始した会話であることを復元後も維持する。 */
  agentSpawned?: true
}

export function toPersisted(t: Tab): PersistedTab {
  return {
    id: t.id,
    view: t.view,
    cwd: t.cwd,
    title: t.title,
    renamed: t.renamed,
    groupId: t.groupId,
    pinned: t.pinned,
    terminalKind: t.terminalKind,
    resumeSessionId: t.sessionId,
    filePath: t.filePath,
    viewerMode: t.viewerMode,
    agentSpawned: t.agentSpawned,
  }
}

/** KAN-39 listTabs に公開する1件分の情報。 */
export function toControlTab(t: Tab, status: ReadonlyMap<string, PtyStatus>): ControlTab {
  return {
    id: t.id,
    ptyId: t.ptyId,
    view: t.view,
    cwd: t.cwd,
    title: t.title,
    terminalKind: t.terminalKind,
    status: t.ptyId ? status.get(t.ptyId) : undefined,
    agentSpawned: t.agentSpawned,
  }
}

/** 復元できない場合は null。端末の起動は選択されるまで遅らせる。 */
export function fromPersisted(p: PersistedTab): Tab | null {
  if (p.view === 'terminal') {
    // 作業フォルダーがない端末は復元できない。
    if (!p.cwd) return null
    return {
      id: p.id,
      view: 'terminal',
      cwd: p.cwd,
      title: p.title,
      renamed: p.renamed,
      groupId: p.groupId,
      pinned: p.pinned,
      terminalKind: p.terminalKind ?? 'claude',
      sessionId: p.resumeSessionId,
      agentSpawned: p.agentSpawned,
    }
  }
  if (p.view === 'viewer' && !p.filePath) return null // 表示するファイルがない。
  return {
    id: p.id,
    view: p.view,
    cwd: p.cwd,
    title: p.title,
    renamed: p.renamed,
    groupId: p.groupId,
    pinned: p.pinned,
    filePath: p.filePath,
    viewerMode: p.viewerMode,
  }
}

/** 復元後、まだプロセスを割り当てていない端末。 */
export function needsSpawn(t: Tab): boolean {
  return t.view === 'terminal' && !t.ptyId
}

export function newFilesTab(cwd: string): Tab {
  return { id: crypto.randomUUID(), view: 'files', cwd, title: winBasename(cwd) }
}

export function newTerminalTab(
  cwd: string, kind: TerminalKind, ptyId: string, title: string, sessionId?: string,
  agentSpawned?: true,
): Tab {
  return {
    id: crypto.randomUUID(), view: 'terminal', cwd, ptyId, terminalKind: kind, title, sessionId,
    agentSpawned,
  }
}

/** 閲覧専用タブ。通常の操作では親フォルダーを使う。 */
export function newViewerTab(filePath: string, mode: 'file' | 'diff' = 'file'): Tab {
  return {
    id: crypto.randomUUID(),
    view: 'viewer',
    cwd: winDirname(filePath),
    filePath,
    viewerMode: mode,
    title: winBasename(filePath),
  }
}

/** KAN-37 最新の配列から ID で削除し、連続して閉じたときの取りこぼしを防ぐ。 */
export function closeTabList(ts: Tab[], id: string): Tab[] {
  return ts.filter((t) => t.id !== id)
}

/** KAN-37 同じファイルのビューアーを再利用し、対象範囲にない場合は追加する。 */
export function openViewerTabList(
  ts: Tab[], filePath: string, mode: 'file' | 'diff', sourceGroupId?: string, scopeIds?: ReadonlySet<string>,
): { tabs: Tab[]; id: string } {
  const open = ts.find(
    (t) => t.view === 'viewer' && t.filePath === filePath && t.viewerMode === mode &&
      (scopeIds === undefined || scopeIds.has(t.id)),
  )
  if (open) return { tabs: ts, id: open.id }
  const t = newViewerTab(filePath, mode)
  const tabs = sourceGroupId !== undefined ? addToGroup([...ts, t], t.id, sourceGroupId) : [...ts, t]
  return { tabs, id: t.id }
}

/** #8 Ctrl+PageUp / Ctrl+PageDown の移動先。端では反対側へ回り込み、移動先がなければ null。 */
export function adjacentTabId(ids: readonly string[], active: string, dir: 1 | -1): string | null {
  const i = ids.indexOf(active)
  if (i === -1) return ids.length ? ids[dir === 1 ? 0 : ids.length - 1] : null
  if (ids.length < 2) return null
  return ids[(i + dir + ids.length) % ids.length]
}
