import { Icon } from './components/Icon';
import { ShellIcon } from './components/ShellIcon';
import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { Tab } from './tabs';
import type { ClaudeState, TabGroup } from '../shared/types';
import type { CellKey, Side } from './gridlayout';
import { useAppState, type DragPayload } from './appstate';
import { GROUP_COLORS, moveGroupRun, reorderWithGroups, segments } from '../shared/groups';
import { ContextMenu } from './components/ContextMenu';

export const TAB_MIME = 'application/x-ce-tab';
/** KAN-56 ドラッグ対象が移動元ペインで唯一のタブのときだけ付ける印。 */
export const LONE_MIME = 'application/x-ce-tab-lone';
/** KAN-66 グループ見出しのドラッグにはグループ ID を渡す。 */
export const GROUP_MIME = 'application/x-ce-tabgroup';
const SPRING_MS = 600;
/** 押し出されたタブが移動する時間。 */
const SLIDE_MS = 160;

/** KAN-52 移動中のタブ ID と実際に動かす要素のキーを分ける。 */
type Dnd =
  // KAN-52 操作中の増減に備え、添字を固定せず ID で現在位置を引く。
  | { kind: 'tab'; id: string; ids: Set<string>; moveKeys: string[] }
  | { kind: 'group'; groupId: string; ids: Set<string>; moveKeys: string[] };

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// KAN-84 保存する色と表示名を対応付ける。
export const COLOR_NAMES = ['ブルー', 'グリーン', 'ライトブルー'];

/** タブ列から利用するグループ操作。 */
export interface GroupActions {
  create: (tabId: string) => void;
  add: (tabId: string, groupId: string) => void;
  remove: (tabId: string) => void;
  rename: (groupId: string, name: string) => void;
  recolor: (groupId: string, color: string) => void;
  /** タブは閉じずグループだけを解除する。 */
  ungroup: (groupId: string) => void;
  closeTabs: (groupId: string) => void;
  toggleCollapsed: (groupId: string) => void;
}

/** KAN-56 タブ列から利用する分割操作。 */
export interface SplitActions {
  /** ペインを閉じられる分割状態か。 */
  split: boolean;
  /** 対象タブを新しいペインへ移す。 */
  onSplit: (tabId: string, side: Side) => void;
  /** ペインを閉じて隣にタブを統合する。 */
  onClosePane: (paneKey: CellKey) => void;
}

interface Props {
  /** KAN-45 このタブ列での表示順。分割時はペイン単位で管理する。 */
  tabs: Tab[];
  groups: TabGroup[];
  groupActions: GroupActions;
  splitActions: SplitActions;
  activeId: string;
  /** KAN-73 端末 ID に対応する状態。報告がなければ推測しない。 */
  claudeState: ReadonlyMap<string, ClaudeState>;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onAdd: () => void;
  onReorder: (from: number, insert: number) => void; // 挿入位置は取り出した後の添字。
  /** KAN-52 グループ全体を取り出した後の位置にまとめて移す。 */
  onReorderGroup: (groupId: string, insert: number) => void;
  /** KAN-53 固定とグループ所属の排他制御を共有する。 */
  onTogglePin: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onOpenExplorer: (id: string) => void;
  onOpenTerminal: (id: string) => void;
  onOpenIde: (id: string) => void;
  /** KAN-66 移動先がなければサブメニューを出さない。 */
  otherSpaces?: { id: string; name: string }[];
  /** 別のスペースへタブまたはグループを移す。確認は呼び出し先で行う。 */
  onMoveTabToSpace?: (tabId: string, spaceId: string) => void;
  onMoveGroupToSpace?: (groupId: string, spaceId: string) => void;
  /** KAN-55 スペースメニューは全体の左端に一つだけ置く。 */
  spaceMenu?: ReactNode;
  /** 所属ペイン。全体のタブ列なら null。 */
  paneKey?: CellKey | null;
  /** 別のタブ列から受け入れるタブと挿入位置。 */
  onAdopt?: (tabId: string, insert: number) => void;
  /** 背景を押した場合だけペインの移動を開始する。 */
  onPaneGrab?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

export function TabBar({
  tabs, groups, groupActions, splitActions, activeId, claudeState, onSelect, onClose, onAdd, onReorder,
  onReorderGroup, onTogglePin, onRename, onOpenExplorer, onOpenTerminal, onOpenIde, spaceMenu,
  otherSpaces = [], onMoveTabToSpace, onMoveGroupToSpace, paneKey = null, onAdopt, onPaneGrab,
}: Props) {
  // プロバイダーの準備前でも描画できるようにする。
  let drag: DragPayload = null;
  try { drag = useAppState().drag; } catch { /* プロバイダーの準備前 */ }

  // イベントから即時参照する値とプレビュー描画用の状態を併用する。
  const dndRef = useRef<Dnd | null>(null);
  const insertRef = useRef<number | null>(null);
  const [dnd, setDnd] = useState<Dnd | null>(null);
  const [insert, setInsert] = useState<number | null>(null);
  const [springId, setSpringId] = useState<string | null>(null);
  const springTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [gmenu, setGmenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [gRenaming, setGRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  /** KAN-66 移動先の候補があるときだけメニューを作る。 */
  const moveTo = (label: string, go: ((spaceId: string) => void) | undefined) =>
    otherSpaces.length && go
      ? [{ label, items: otherSpaces.map((s) => ({ label: s.name, onClick: () => go(s.id) })) }]
      : [];

  const clearSpring = () => {
    if (springTimer.current) { clearTimeout(springTimer.current); springTimer.current = null; }
    setSpringId(null);
  };

  const startSpring = (id: string) => {
    if (springTimer.current) clearTimeout(springTimer.current);
    setSpringId(id);
    springTimer.current = setTimeout(() => { onSelect(id); clearSpring(); }, SPRING_MS);
  };

  const startRename = (id: string) => {
    const t = tabs.find((x) => x.id === id);
    if (!t) return;
    setGRenaming(null);
    setDraft(t.title);
    setRenaming(id);
  };

  const commitRename = () => {
    if (renaming) onRename(renaming, draft);
    setRenaming(null);
  };

  // タブ名とグループ名の編集は同時に開かない。
  const startGroupRename = (id: string) => {
    const g = groups.find((x) => x.id === id);
    if (!g) return;
    setRenaming(null);
    setDraft(g.name);
    setGRenaming(id);
  };

  const commitGroupRename = () => {
    if (gRenaming) groupActions.rename(gRenaming, draft);
    setGRenaming(null);
  };

  const renameInput = (commit: () => void, cancel: () => void) => (
    <input
      className="tab-rename"
      autoFocus
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onDragStart={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      }}
    />
  );

  // KAN-45 ドラッグの添字はグループ分割前の平坦なタブ列を基準にする。
  const indexOf = new Map(tabs.map((t, i) => [t.id, i] as const));

  // KAN-52 ドラッグ時のスライド表示
  const view: Tab[] =
    dnd === null || insert === null
      ? tabs
      : dnd.kind === 'tab'
        ? (() => {
            const from = indexOf.get(dnd.id);
            return from === undefined ? tabs : reorderWithGroups(tabs, from, insert);
          })()
        : moveGroupRun(tabs, dnd.groupId, insert);

  const stripRef = useRef<HTMLDivElement>(null);
  /** 各タブの中心は開始時の位置に固定する。 */
  const geom = useRef<{ id: string; center: number }[]>([]);
  /** FLIP の移動前の左端座標。 */
  const lastLeft = useRef<Map<string, number>>(new Map());
  /** 要素内でつかんだ位置と現在の移動量。 */
  const grab = useRef({ dx: 0, tx: 0 });
  const ghost = useRef<HTMLCanvasElement | null>(null);
  /** KAN-52 プレビュー反映直後に位置を補正するため最後の X 座標を保持する。 */
  const lastX = useRef<number | null>(null);

  const slideNode = (key: string) =>
    stripRef.current?.querySelector<HTMLElement>(`[data-slide="${CSS.escape(key)}"]`) ?? null;

  /** 新しい順序で描画し、移動前との差分を transform で戻してから解放する。 */
  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const nodes = [...el.querySelectorAll<HTMLElement>('[data-slide]')];
    const before = lastLeft.current;
    lastLeft.current = new Map(nodes.map((n) => [n.dataset.slide!, n.getBoundingClientRect().left] as const));
    if (!dnd || reducedMotion()) return;

    const moved: HTMLElement[] = [];
    for (const n of nodes) {
      if (dnd.ids.has(n.dataset.slide!)) continue;
      // 親グループの移動を子に二重適用しない。
      if (n.parentElement?.closest<HTMLElement>('[data-slide]')?.style.transform) continue;
      const was = before.get(n.dataset.slide!);
      const dx = was === undefined ? 0 : was - lastLeft.current.get(n.dataset.slide!)!;
      if (!dx) continue;
      n.style.transition = 'none';
      n.style.transform = `translateX(${dx}px)`;
      moved.push(n);
    }
    if (moved.length) {
      void el.offsetWidth; // 逆方向の移動を描画に反映する。
      for (const n of moved) { n.style.transition = `transform ${SLIDE_MS}ms ease`; n.style.transform = ''; }
    }
    // KAN-52 再マウント後は次のイベントを待たずにポインター位置へ合わせる。
    if (lastX.current !== null) follow(lastX.current);
  });

  const beginDrag = (next: Dnd, e: React.DragEvent, node: HTMLElement | null) => {
    dndRef.current = next;
    insertRef.current = null;
    setDnd(next);
    setInsert(null);
    // 折りたたみ中の要素は見出しの左右で挿入位置を判定する。
    const el = stripRef.current;
    geom.current = tabs.map((t) => {
      const n = el && (slideNode(t.id) ?? (t.groupId ? slideNode(`g:${t.groupId}`) : null));
      const r = n?.getBoundingClientRect();
      return { id: t.id, center: r ? r.left + r.width / 2 : Number.MAX_SAFE_INTEGER };
    });
    grab.current = { dx: node ? e.clientX - node.getBoundingClientRect().left : 0, tx: 0 };
    // KAN-52 プレビューで親が変わっても終了を検出できるよう元の要素で直接受ける。
    if (node) node.addEventListener('dragend', cancelDrag, { once: true });
    e.dataTransfer.effectAllowed = 'move';
    // 実際の要素を追従させるため標準のドラッグ画像を抑える。
    if (!reducedMotion()) {
      if (!ghost.current) {
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        ghost.current = c;
      }
      try { e.dataTransfer.setDragImage(ghost.current, 0, 0); } catch { /* 検証用の合成イベント */ }
    }
  };

  const endDrag = () => {
    for (const n of stripRef.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? []) {
      n.style.transition = '';
      n.style.transform = '';
    }
    dndRef.current = null;
    insertRef.current = null;
    lastX.current = null;
    setDnd(null);
    setInsert(null);
  };

  // KAN-52 複数経路から終了しても同じ後処理を繰り返さない。
  const cancelDrag = () => { clearSpring(); endDrag(); };

  /** ドラッグ対象を除き、ポインターより左に残るタブ数を数える。 */
  const insertAt = (x: number, ids: Set<string>) =>
    geom.current.reduce((n, g) => n + (!ids.has(g.id) && g.center < x ? 1 : 0), 0);

  /** KAN-56 別の列からの移動では開始時の情報がないため現在位置から求める。 */
  const adoptInsertAt = (x: number) =>
    tabs.reduce((n, t) => {
      const node = slideNode(t.id) ?? (t.groupId ? slideNode(`g:${t.groupId}`) : null);
      const r = node?.getBoundingClientRect();
      return n + (r && r.left + r.width / 2 < x ? 1 : 0);
    }, 0);

  const follow = (x: number) => {
    for (const key of dndRef.current?.moveKeys ?? []) {
      const n = slideNode(key);
      if (!n) continue;
      // 取得した左端から現在の移動分を差し引く。
      const t = grab.current.tx + x - grab.current.dx - n.getBoundingClientRect().left;
      grab.current.tx = t;
      n.style.transition = 'none';
      n.style.transform = `translateX(${t}px)`;
    }
  };

  const renderTab = (t: Tab) => {
    let cls = t.id === activeId ? 'tab active' : 'tab';
    if (t.pinned) cls += ' pinned';
    if (dnd?.kind === 'tab' && dnd.ids.has(t.id)) cls += ' dragging';
    if (springId === t.id) cls += ' spring-target';
    const isTerminal = t.view === 'terminal';
    const isClaude = isTerminal && t.terminalKind === 'claude';
    // KAN-74 復元後の未起動タブや状態未報告の端末は不明のまま表示する。
    const cState: ClaudeState | undefined = isClaude && t.ptyId ? claudeState.get(t.ptyId) : undefined;
    // KAN-76 入力待ちは点と枠で区別し、別の状態として保存しない。
    if (cState === 'awaiting-input') cls += ' needs-input';
    return (
      <button
        key={t.id}
        data-slide={t.id}
        className={cls}
        // 固定タブは名前をツールチップで確認できるようにする。
        title={t.pinned ? t.title : undefined}
        draggable={renaming !== t.id}
        onClick={() => onSelect(t.id)}
        // KAN-69 改名中はタブのメニューを開かない。
        onContextMenu={renaming === t.id ? undefined : (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: t.id }); }}
        onDragStart={(e) => {
          beginDrag({ kind: 'tab', id: t.id, ids: new Set([t.id]), moveKeys: [t.id] }, e, e.currentTarget);
          e.dataTransfer.setData(TAB_MIME, t.id);
          // KAN-56 dragover 中は types の有無だけで判定するため空でない値を入れる。
          if (tabs.length === 1) e.dataTransfer.setData(LONE_MIME, t.id);
        }}
        onDragEnter={(e) => {
          // ファイルを重ねたまま待つと対象タブに切り替える。
          if (drag && e.dataTransfer.types.includes('application/x-ce-files')) {
            if (springId !== t.id) startSpring(t.id);
          }
        }}
        // 並べ替えは動くタブ単体で判定せず、列全体で処理する。
        onDragOver={(e) => { if (drag && !dndRef.current) e.preventDefault(); }}
        onDragLeave={() => { if (springId === t.id) clearSpring(); }}
      >
        <span className="tab-icon">
          {isClaude
            ? <span className={cState ? `tab-status ${cState}` : 'tab-status'} />
            : isTerminal
              ? <Icon name={t.terminalKind === 'codex' || t.terminalKind === 'antigravity' ? t.terminalKind : 'terminal'} />
              : <ShellIcon path={t.view === 'viewer' ? t.filePath : t.cwd} directory={t.view !== 'viewer'} />}
        </span>
        {/* 固定中はアイコンだけ表示し、名前と閉じるボタンを隠す。 */}
        {renaming === t.id
          ? renameInput(commitRename, () => setRenaming(null))
          : !t.pinned && <span className="tab-title">{t.title}</span>}
        {!t.pinned && (
          <span className="close" aria-label="閉じる" onClick={(e) => { e.stopPropagation(); onClose(t.id); }}><Icon name="close" size={12} /></span>
        )}
      </button>
    );
  };

  return (
    <div
      className={paneKey === null ? 'tabbar' : 'tabbar panestrip'}
      // KAN-56 タブ列へのドロップを背後のペイン端より優先する。
      data-panestrip={paneKey ?? undefined}
      ref={stripRef}
      // 背景そのものを押した場合だけ移動する。子のメニュー操作まで捕捉しない。
      onPointerDown={(e) => {
        if (!onPaneGrab || e.button !== 0 || e.target !== e.currentTarget) return;
        onPaneGrab(e);
      }}
      onDragOver={(e) => {
        const d = dndRef.current;
        if (!(e.dataTransfer.types.includes(TAB_MIME) || e.dataTransfer.types.includes(GROUP_MIME))) return;
        // dragover 中はデータを読めないため、自分の列で開始したかで判別する。
        if (!d) {
          if (!onAdopt) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const at = insertAt(e.clientX, d.ids);
        if (at !== insertRef.current) { insertRef.current = at; setInsert(at); }
        if (!reducedMotion()) { lastX.current = e.clientX; follow(e.clientX); }
      }}
      onDrop={(e) => {
        const d = dndRef.current;
        const at = insertRef.current;
        // ファイルのドロップでもホバータイマーを必ず止める。
        clearSpring();
        if (!d) {
          const id = onAdopt && e.dataTransfer.getData(TAB_MIME);
          if (!id) return;
          e.preventDefault();
          onAdopt!(id, adoptInsertAt(e.clientX));
          return;
        }
        e.preventDefault();
        endDrag();
        if (at === null) return;
        // 位置が同じでもグループ境界では所属が変わり得る。
        if (d.kind === 'tab') {
          // KAN-52 途中の追加や削除に備え現在位置を引き直す。
          const from = indexOf.get(d.id);
          if (from !== undefined) onReorder(from, at);
        } else onReorderGroup(d.groupId, at);
      }}
      onDragEnd={cancelDrag}
    >
      {spaceMenu}
      {/* 連続したタブをグループごとにまとめ、見出しと色の帯を付ける。 */}
      {segments(view, groups).map((seg, si) =>
        seg.group === null ? (
          <Fragment key={`loose-${si}`}>{seg.tabs.map(renderTab)}</Fragment>
        ) : (
          <div
            key={seg.group.id}
            data-slide={`g:${seg.group.id}`}
            className={dnd?.kind === 'group' && dnd.groupId === seg.group.id ? 'tabgroup dragging' : 'tabgroup'}
            style={{ '--group-color': seg.group.color } as CSSProperties}
          >
            <span
              className="group-label"
              // KAN-52 見出しのドラッグはグループ全体を移動する。
              draggable={gRenaming !== seg.group.id}
              onDragStart={(e) => {
                const g = seg.group!;
                const key = `g:${g.id}`;
                beginDrag({
                  kind: 'group',
                  groupId: g.id,
                  // メンバーは親と一緒に動くため個別の移動から除外する。
                  ids: new Set([key, ...tabs.filter((t) => t.groupId === g.id).map((t) => t.id)]),
                  moveKeys: [key],
                }, e, e.currentTarget.closest<HTMLElement>('.tabgroup'));
                e.dataTransfer.setData(GROUP_MIME, g.id);
              }}
              onClick={() => { if (gRenaming !== seg.group!.id) groupActions.toggleCollapsed(seg.group!.id); }}
              // KAN-69 見出しの改名中もメニューを抑止する。
              onContextMenu={gRenaming === seg.group.id ? undefined : (e) => { e.preventDefault(); setGmenu({ x: e.clientX, y: e.clientY, id: seg.group!.id }); }}
            >
              {gRenaming === seg.group.id
                ? renameInput(commitGroupRename, () => setGRenaming(null))
                : (
                  <>
                    <span className="group-label-name">{seg.group.name}</span>
                    {seg.group.collapsed && (
                      <span className="group-label-count"> ({seg.tabs.length})</span>
                    )}
                  </>
                )}
            </span>
            {/* 折りたたみ時はメンバーを非表示にする。 */}
            {!seg.group.collapsed && seg.tabs.map(renderTab)}
          </div>
        ),
      )}
      <button className="tab add" title="新しいタブ" aria-label="新しいタブ" onClick={onAdd}><Icon name="new" size={16} /></button>

      {menu && (() => {
        const t = tabs.find((x) => x.id === menu.id);
        // 分割は対象タブを新しいペインに移す操作。
        const splitItems = [
          ...(tabs.length >= 2 ? [
            { label: '右に分割', onClick: () => splitActions.onSplit(menu.id, 'right' as const) },
            { label: '下に分割', onClick: () => splitActions.onSplit(menu.id, 'bottom' as const) },
          ] : []),
          ...(splitActions.split && paneKey !== null
            ? [{ label: 'ペインを閉じる', onClick: () => splitActions.onClosePane(paneKey) }]
            : []),
        ];
        return (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
            items={[
              { label: '名前の変更', onClick: () => startRename(menu.id) },
              { label: 'エクスプローラーで開く', onClick: () => onOpenExplorer(menu.id) },
              { label: 'ターミナルを開く', onClick: () => onOpenTerminal(menu.id) },
              { label: 'IDE で開く', onClick: () => onOpenIde(menu.id) },
              ...(splitItems.length ? [{ separator: true as const }, ...splitItems] : []),
              { separator: true },
              { label: t?.pinned ? 'タブのピン留めを解除' : 'タブをピン留め', onClick: () => onTogglePin(menu.id) },
              // KAN-53 固定とグループ所属は排他的に扱う。
              ...(t?.pinned ? [] : [
                { label: 'このタブから新しいグループを作成', onClick: () => groupActions.create(menu.id) },
                // KAN-45 現在のタブ列に属するグループだけを候補にする。
                ...groups
                  .filter((g) => g.id !== t?.groupId && tabs.some((x) => x.groupId === g.id))
                  .map((g) => ({ label: `「${g.name}」に追加`, swatch: g.color, onClick: () => groupActions.add(menu.id, g.id) })),
                ...(t?.groupId ? [{ label: 'グループから削除', onClick: () => groupActions.remove(menu.id) }] : []),
              ]),
              // KAN-66 固定されたタブでも移動メニューは利用できる。
              ...moveTo('タブの移動先', onMoveTabToSpace && ((sid) => onMoveTabToSpace(menu.id, sid))),
              { separator: true },
              // KAN-57 固定中はメニューからも閉じられない。先に固定を解除する。
              { label: '閉じる', disabled: !!t?.pinned, onClick: () => onClose(menu.id) },
            ]}
          />
        );
      })()}

      {gmenu && (
        <ContextMenu
          x={gmenu.x}
          y={gmenu.y}
          onClose={() => setGmenu(null)}
          items={[
            { label: 'グループ名の変更', onClick: () => startGroupRename(gmenu.id) },
            { separator: true },
            ...GROUP_COLORS.map((c, i) => ({
              label: COLOR_NAMES[i] ?? `色 ${i + 1}`,
              swatch: c,
              onClick: () => groupActions.recolor(gmenu.id, c),
            })),
            { separator: true },
            // KAN-66 グループごと移動する場合は所属 ID を保つ。
            ...moveTo('グループの移動先', onMoveGroupToSpace && ((sid) => onMoveGroupToSpace(gmenu.id, sid))),
            { label: 'グループ解除', onClick: () => groupActions.ungroup(gmenu.id) },
            { label: 'グループのタブを閉じる', onClick: () => groupActions.closeTabs(gmenu.id) },
          ]}
        />
      )}
    </div>
  );
}
