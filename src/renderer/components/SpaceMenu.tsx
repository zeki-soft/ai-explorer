import { Icon } from './Icon'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { Space, SpaceColor } from '../../shared/types'
import { acceleratorLabel, canDeleteSpace, nextFocusIndex } from '../spacemenu'
import type { SpaceKeybinds } from '../keys'
import { orderSpaces } from '../spaces'
import { deleteSpaceReason, type CloseRisk } from '../closeguard'
import { ConfirmDialog } from './ConfirmDialog'
import { SpaceColorPicker } from './SpaceColorPicker'
import { GROUP_MIME, TAB_MIME, COLOR_NAMES } from '../TabBar'
import { GROUP_COLORS } from '../../shared/groups'
// スタイルは index.css にまとめる。

/** KAN-45 スペースの切り替えと管理に使う操作。 */
export interface SpaceMenuProps {
  spaces: Space[]
  activeSpaceId: string
  onSwitch: (id: string) => void
  onCreate: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  /** KAN-57 固定はスペースの削除を防ぐ。中のタブには影響しない。 */
  onTogglePin: (id: string, pinned: boolean) => void
  /** KAN-84 スペースの色を設定または解除する。 */
  onSetColor: (id: string, color: SpaceColor | undefined) => void
  /** KAN-57 削除確認で説明する対象タブの状態。 */
  tabsOf: (spaceId: string) => Promise<{ risks: CloseRisk[]; pinnedCount: number }>
  /** KAN-66 タブやグループのドロップもメニューと同じ操作に渡す。 */
  onMoveTab: (tabId: string, spaceId: string) => void
  onMoveGroup: (groupId: string, spaceId: string) => void
  /** KAN-76 スペースに入力待ちの Claude があるかを都度判定する。 */
  needsInput: (spaceId: string) => boolean
  /** KAN-95 最新の設定から解決したショートカットを表示する。 */
  keybinds: SpaceKeybinds
}

/** ドラッグのデータ形式で受け入れ可否を判定する。 */
const movable = (t: DataTransfer) => t.types.includes(TAB_MIME) || t.types.includes(GROUP_MIME)

export function SpaceMenu({
  spaces, activeSpaceId, onSwitch, onCreate, onRename, onDelete, onTogglePin, onSetColor, tabsOf,
  onMoveTab, onMoveGroup, needsInput, keybinds,
}: SpaceMenuProps) {
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState('')
  /** KAN-100 削除確認の対象と、確認時に必要な情報を保持する。 */
  const [confirmDelete, setConfirmDelete] =
    useState<{ id: string; risks: CloseRisk[]; pinnedCount: number } | null>(null)
  // KAN-85 色選択の対象はスペース ID で保持する。
  const [customColorId, setCustomColorId] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLElement | null)[]>([])
  itemRefs.current = []
  const registerItem = (el: HTMLElement | null) => { if (el) itemRefs.current.push(el) }

  // 同じ ID の行で入力欄が重複しないようにする。
  const uniqueSpaces = spaces.filter((s, i) => spaces.findIndex((x) => x.id === s.id) === i)
  const active = uniqueSpaces.find((s) => s.id === activeSpaceId)

  // KAN-81 固定済みを先に並べ、各区分内の順番を維持する。
  const ordered = orderSpaces(uniqueSpaces)
  const pinnedCount = ordered.filter((s) => s.pinned).length

  // KAN-76 表示中以外のスペースだけを通知対象にする。
  const otherNeedsInput = uniqueSpaces.some((s) => s.id !== activeSpaceId && needsInput(s.id))

  const close = () => {
    setOpen(false)
    setRenaming(false)
    setAdding(false)
  }

  /** KAN-66 ドラッグがボタンに到達したら移動先の一覧を開く。 */
  useEffect(() => {
    const openOnDrag = (e: DragEvent) => {
      const el = ref.current
      if (!el || open || !e.dataTransfer || !movable(e.dataTransfer)) return
      const r = el.getBoundingClientRect()
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)
        setOpen(true)
    }
    // Windows のネイティブドラッグでは、進入後の dragover がドロップ直前まで届かないことがある。
    window.addEventListener('dragenter', openOnDrag, true)
    window.addEventListener('dragover', openOnDrag, true)
    return () => {
      window.removeEventListener('dragenter', openOnDrag, true)
      window.removeEventListener('dragover', openOnDrag, true)
    }
  }, [open])

  // 外側のクリックで閉じる。
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // ボタンにフォーカスがあるときも外枠でキーを受ける。
  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape') { e.preventDefault(); close(); return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const items = itemRefs.current
      const idx = items.indexOf(document.activeElement as HTMLElement)
      const next = nextFocusIndex(idx, e.key, items.length)
      if (next >= 0) items[next]?.focus()
    }
  }

  // 編集中に他の項目を選んだら編集を終える。入力欄内は除く。
  const onDropdownMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault()
  }

  const startRename = () => {
    if (!active) return
    setRenameDraft(active.name)
    setAdding(false)
    setRenaming(true)
  }
  const commitRename = () => {
    const name = renameDraft.trim()
    if (name && active) onRename(active.id, name)
    close()
  }

  const startAdd = () => {
    setAddDraft('')
    setRenaming(false)
    setAdding(true)
  }
  const commitAdd = () => {
    const name = addDraft.trim()
    if (name) onCreate(name)
    close()
  }

  return (
    <div
      className="spacemenu"
      ref={ref}
      onKeyDown={onMenuKeyDown}
      // 対応するドラッグだけドロップを許可する。
      onDragOver={(e) => {
        if (!movable(e.dataTransfer)) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
      }}
      // 行以外に落とした場合もドラッグ中の状態を解除する。
      onDrop={(e) => {
        if (!movable(e.dataTransfer)) return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <button
        className="spacemenu-btn"
        onClick={() => setOpen((o) => !o)}
        title={active?.name}
      >
        <span className="spacemenu-name">{active?.name ?? 'ワークスペース'}</span> <Icon name="down" size={12} />
        {/* 一覧を開かずに他スペースの入力待ちが分かるようにする。 */}
        {otherNeedsInput && <span className="spacemenu-flag" aria-hidden />}
      </button>

      {open && (
        <div className="spacemenu-dropdown" onMouseDown={onDropdownMouseDown}>
          <ul className="spacemenu-list">
            {ordered.map((s, i) => {
              // ショートカット番号は固定と未固定で別に数える。
              const groupIdx = s.pinned ? i : i - pinnedCount
              const accel = acceleratorLabel(groupIdx, s.pinned ? keybinds.switchPinned : keybinds.switchUnpinned)
              return (
                <Fragment key={s.id}>
                  {/* 両区分がある場合だけ区切りを置く。 */}
                  {i === pinnedCount && pinnedCount > 0 && pinnedCount < ordered.length && (
                    <li className="spacemenu-sep" role="separator" />
                  )}
                  <li>
                    {renaming && s.id === activeSpaceId ? (
                      <input
                        ref={(el) => registerItem(el)}
                        className="spacemenu-rename"
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { e.preventDefault(); commitRename() }
                          if (e.key === 'Escape') { e.preventDefault(); close() }
                        }}
                      />
                    ) : (
                      <button
                        ref={(el) => registerItem(el)}
                        className={
                          s.id === activeSpaceId
                            ? `spacemenu-item active${s.pinned ? ' pinned' : ''}`
                            : `spacemenu-item${s.pinned ? ' pinned' : ''}`
                        }
                        onClick={() => { onSwitch(s.id); close() }}
                        // KAN-66 行へのドロップではタブを移動し、クリックでスペースを切り替える。
                        onDrop={(e) => {
                          const tabId = e.dataTransfer.getData(TAB_MIME)
                          const groupId = e.dataTransfer.getData(GROUP_MIME)
                          if (!tabId && !groupId) return
                          e.preventDefault()
                          e.stopPropagation()
                          if (tabId) onMoveTab(tabId, s.id)
                          else onMoveGroup(groupId, s.id)
                          close()
                        }}
                      >
                        <span className="spacemenu-check">{s.id === activeSpaceId && <Icon name="check" size={12} />}</span>
                        <span className="spacemenu-item-name" title={s.name}>{s.name}</span>
                        {/* 入力待ちのあるスペースを行ごとに示す。 */}
                        {s.id !== activeSpaceId && needsInput(s.id) && <span className="spacemenu-flag" aria-hidden />}
                        {/* 固定の印は装飾として扱う。 */}
                        {s.pinned && <span className="spacemenu-pin" aria-hidden="true"><Icon name="pin" size={12} /></span>}
                        {accel && <span className="spacemenu-accel">{accel}</span>}
                      </button>
                    )}
                  </li>
                </Fragment>
              )
            })}
          </ul>

          <div className="spacemenu-sep" />

          <ul className="spacemenu-list">
            <li>
              {adding ? (
                <input
                  ref={(el) => registerItem(el)}
                  className="spacemenu-rename"
                  autoFocus
                  value={addDraft}
                  placeholder="ワークスペース名"
                  onChange={(e) => setAddDraft(e.target.value)}
                  onBlur={commitAdd}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commitAdd() }
                    if (e.key === 'Escape') { e.preventDefault(); close() }
                  }}
                />
              ) : (
                <button ref={(el) => registerItem(el)} className="spacemenu-item" onClick={startAdd}>
                  新しい空のワークスペース
                </button>
              )}
            </li>
            <li>
              <button
                ref={(el) => registerItem(el)}
                className="spacemenu-item"
                onClick={startRename}
                disabled={!active}
              >
                名前の変更
              </button>
            </li>
            {active && (
              <li>
                <button
                  ref={(el) => registerItem(el)}
                  className="spacemenu-item"
                  onClick={() => { onTogglePin(active.id, !active.pinned); close() }}
                >
                  {active.pinned ? 'ワークスペースのピン留めを解除' : 'ワークスペースをピン留め'}
                </button>
              </li>
            )}
            {/* 既存の色見本付きメニューを再利用する。 */}
            {active && (
              <li className="ctx-item ctx-sub">
                色
                <span className="ctx-caret"><Icon name="right" size={12} /></span>
                <ul className="ctx-menu">
                  {GROUP_COLORS.map((c, i) => (
                    <li key={c} className="ctx-item" onClick={() => { onSetColor(active.id, c); close() }}>
                      <span className="ctx-swatch" style={{ background: c }} />
                      {COLOR_NAMES[i] ?? `色 ${i + 1}`}
                    </li>
                  ))}
                  <li className="ctx-sep" />
                  <li className="ctx-item" onClick={() => { setCustomColorId(active.id); close() }}>
                    カスタム…
                  </li>
                  {active.color !== undefined && (
                    <li className="ctx-item" onClick={() => { onSetColor(active.id, undefined); close() }}>
                      色なし
                    </li>
                  )}
                </ul>
              </li>
            )}
            {active && canDeleteSpace(uniqueSpaces.length, active.pinned) && (
              <li>
                <button
                  ref={(el) => registerItem(el)}
                  className="spacemenu-item"
                  onClick={() => {
                    const id = active.id
                    void tabsOf(id).then((t) => setConfirmDelete({ id, ...t }))
                    close()
                  }}
                >
                  削除
                </button>
              </li>
            )}
          </ul>
        </div>
      )}

      {/* 削除対象がなくなれば共通確認ダイアログも閉じる。 */}
      {confirmDelete && (() => {
        const target = uniqueSpaces.find((s) => s.id === confirmDelete.id)
        if (!target) return null
        return (
          <ConfirmDialog
            request={{
              reason: deleteSpaceReason(
                target.name, target.tabIds.length, confirmDelete.risks, confirmDelete.pinnedCount),
              confirmLabel: '削除',
              confirm: () => {
                // 確認中に固定された可能性があるため再判定する。
                if (canDeleteSpace(uniqueSpaces.length, target.pinned)) onDelete(target.id)
              },
            }}
            onClose={() => setConfirmDelete(null)}
          />
        )
      })()}

      {/* 色設定の対象も最新のスペース一覧から取得する。 */}
      {customColorId && (() => {
        const target = uniqueSpaces.find((s) => s.id === customColorId)
        if (!target) return null
        return (
          <SpaceColorPicker
            initial={typeof target.color === 'object' ? target.color : undefined}
            onApply={(color) => { onSetColor(target.id, color); setCustomColorId(null) }}
            onCancel={() => setCustomColorId(null)}
          />
        )
      })()}
    </div>
  )
}
