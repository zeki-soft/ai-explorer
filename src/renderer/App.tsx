import { isWindows } from '../shared/pathutil';
import { Icon } from './components/Icon';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  newFilesTab, newTerminalTab, toPersisted, toControlTab, fromPersisted, needsSpawn,
  closeTabList, openViewerTabList, adjacentTabId, type Tab,
} from './tabs';
import {
  cellAt, cellKey, cellOf, closeCell, compact, insertAtSeam, layoutTabIds, moveCellBeside,
  moveTab, neighbour, readingOrder, reflow, removeTab, setCellTabs, showTab, single, splitCell,
  swapCells, type CellKey, type Side,
} from './gridlayout';
import {
  dividerId, dropZone, gridPlacement, zoneId,
  type Box, type DropZone, type PaneBox, type SeamBox,
} from './splitgrid';
import { SplitDividers } from './components/SplitDividers';
import { GridPicker } from './components/GridPicker';
import {
  addToGroup, deleteGroup, moveGroupRun, newGroup, recolorGroup, removeFromGroup,
  renameGroup, reorderWithGroups, setCollapsed, setPinned,
} from '../shared/groups';
import {
  addTabToSpace, createSpace, deleteSpace, orderSpaces, removeTabFromSpace, renameSpace,
  reorderInSpace, setActiveTab, setSpaceColor, setSpacePinned, switchSpace,
} from './spaces';
import { spaceColorStyle } from '../shared/spacecolor';
import { closeReason, closeRisk, moveTabReason, type CloseRisk } from './closeguard';
import type { ConfirmRequest } from './opresult';
import type {
  AgentState, ControlRequest, ControlResult, GridCell, GridLayout, Space, SpawnConfirmRequest, TabGroup,
} from '../shared/types';
import {
  DEFAULT_SPACE_KEYBINDS, isTextBox, isTypingTarget, modsMatch, pinnedSpaceIndex, primaryMods, resolveSpaceKeybinds,
  spaceCycle, spaceIndex, tabIndexKey, type Mods, type SpaceKeybinds,
} from './keys';
import { usePtyStatus } from './ptystatus';
import { useClaudeState } from './claudestate';
import { spaceNeedsInput } from './spacemenu';
import { enteredAwaitingInput, needsNotifSetup, notifyIfEnteredAwaitingInput, shouldToast, showToast } from './notify';
import { attentionNeeded } from './attention';
import { isTypingActive, shouldAutoSwitch } from './autoswitch';
import { FileBrowser } from './components/FileBrowser';
import { Terminal } from './components/Terminal';
import { Viewer } from './components/Viewer';
import { DiffView } from './components/DiffView';
import { SettingsModal } from './components/SettingsModal';
import { NotifSetupCard } from './components/NotifSetupCard';
import { ConfirmDialog } from './components/ConfirmDialog';
import { SpawnConfirm } from './components/SpawnConfirm';
import { StartScreen } from './components/StartScreen';
import { SpaceMenu } from './components/SpaceMenu';
import { SpaceSwitcher } from './components/SpaceSwitcher';
import { LONE_MIME, TAB_MIME, TabBar, type GroupActions, type SplitActions } from './TabBar';

const basename = (p: string) => p.split(/[\\/]/).pop() || p;

/** #15 再起動ボタンを出す状態。 */
const ENDED: ReadonlySet<AgentState | undefined> = new Set(['exited', 'crashed'] as const);
/** KAN-100 空のマップは全シェルの状態が不明なことを示す。 */
const NO_BUSY: ReadonlyMap<string, boolean> = new Map();

/** タブが属するペインの座標。 */
const keyOfTab = (layout: GridLayout, tabId: string | undefined | null): CellKey | null => {
  const c = tabId ? cellOf(layout, tabId) : null;
  return c ? cellKey(c) : null;
};

/** Alt クリックとドラッグを区別する移動量。 */
const PANE_DRAG_PX = 4;

/** KAN-101 切り替えパネルを表示するまでの長押し時間。 */
const SWITCHER_DELAY_MS = 120;

/** KAN-101 修飾キーの変更だけでは切り替えを確定しない。 */
const MOD_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

/** スペースの tabIds 順にタブを取得し、存在しない ID は飛ばす。 */
const sliceOf = (tabIds: readonly string[], records: readonly Tab[]): Tab[] => {
  const m = new Map(records.map((t) => [t.id, t] as const));
  return tabIds.map((id) => m.get(id)).filter((t): t is Tab => t !== undefined);
};

export function App() {
  // tabs は ID で参照する保管場所。表示順は各タブ列の tabIds で管理する。
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [groups, setGroups] = useState<TabGroup[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [activeSpaceId, setActiveSpaceId] = useState<string>('');
  const [active, setActive] = useState<string>('');
  const [workspaceRestored, setWorkspaceRestored] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // KAN-79 初回案内を表示するか、設定項目の有無で判定する。
  const [showNotifSetup, setShowNotifSetup] = useState(false);
  useEffect(() => {
    void window.api.settingsGet().then((s) => setShowNotifSetup(needsNotifSetup(s)));
  }, []);
  // KAN-83 正規化済みのキー設定を端末にも渡す。
  const [keybinds, setKeybinds] = useState<SpaceKeybinds>(DEFAULT_SPACE_KEYBINDS);
  const refreshKeybinds = () =>
    void window.api.settingsGet().then((s) => setKeybinds(resolveSpaceKeybinds(s.spaceKeybinds)));
  useEffect(() => { refreshKeybinds(); }, []);
  /** KAN-41 エージェントからの起動確認。承認の消費はメイン側で行う。 */
  const [spawnAsk, setSpawnAsk] = useState<SpawnConfirmRequest | null>(null);
  /** KAN-56 配置選択中は開閉だけを管理し、確定まで配置を変えない。 */
  const [picker, setPicker] = useState(false);
  /** KAN-57 閉じる確認。表示していない間は null。 */
  const [pendingClose, setPendingClose] = useState<ConfirmRequest | null>(null);
  /** KAN-66 スペース間移動の確認は閉じる確認と別に保持する。 */
  const [pendingMove, setPendingMove] = useState<ConfirmRequest | null>(null);
  const status = usePtyStatus();
  // KAN-73 エージェントの状態は一か所で共有する。フックから報告されない場合もある。
  const [claudeState, reportAgentState] = useClaudeState();
  useEffect(() => window.api.onClaudeSession((ptyId, sessionId) => {
    setTabs(ts => ts.map(t => t.ptyId === ptyId && t.terminalKind !== 'shell' ? { ...t, sessionId } : t));
  }), []);
  // KAN-78 入力待ちの通知に使うウィンドウのフォーカス状態。
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
  // KAN-80 アプリ内で最後にキー入力があった時刻。
  const lastInputAt = useRef(0);
  useEffect(() => {
    const onKeyDown = () => { lastInputAt.current = Date.now(); };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  // KAN-78 タスクバー表示に必要な真偽値が変わったときだけ送る。
  const lastAttentionSent = useRef<boolean | null>(null);
  useEffect(() => {
    // フォーカス中のタブの端末 ID。
    const visiblePtyId = tabs.find((t) => t.id === active)?.ptyId ?? null;
    const need = attentionNeeded(claudeState, focused, visiblePtyId);
    if (need !== lastAttentionSent.current) {
      lastAttentionSent.current = need;
      window.api.setAttention(need);
    }
  }, [claudeState, focused, active, tabs]);
  // 分割位置の比率を計算する基準領域。
  const contentRef = useRef<HTMLDivElement>(null);
  // KAN-56 ペインの直接操作
  /** 常設のドロップ表示を DOM 経由で更新する。 */
  const indicatorRef = useRef<HTMLDivElement>(null);
  /** 同じ領域内の移動で再描画しないための ID。 */
  const lastZone = useRef('none');
  /** 各ペインと境界の位置はドラッグ開始時に一度だけ測る。 */
  const dropGeom = useRef<{ panes: PaneBox[]; seams: SeamBox[]; origin: DOMRect } | null>(null);
  /** 移動中のペインはタブ一式をまとめて扱う。 */
  const paneDrag = useRef<
    { key: CellKey; x: number; y: number; moved: boolean; pointerId: number } | null
  >(null);
  const lastActivated = useRef<Map<string, number>>(new Map());
  const spawning = useRef<Set<string>>(new Set());
  const pendingFolder = useRef<string | null>(null); // 最近開いたフォルダーのメニュー項目
  // KAN-55 最近のセッションを開く操作は別の待ち行列に入れる。
  const pendingSession = useRef<[string, string | undefined] | null>(null);

  /** 非同期処理の書き込み時点で最新のスペースを参照する。 */
  const activeSpaceIdRef = useRef('');
  const goToSpace = (id: string) => { activeSpaceIdRef.current = id; setActiveSpaceId(id); };

  // 現在のスペースの表示順。並べ替え結果は tabIds に書き戻す。
  const activeSpace = spaces.find((s) => s.id === activeSpaceId);
  const spaceTabs = sliceOf(activeSpace?.tabIds ?? [], tabs);

  // KAN-46 分割時はセル単位で表示タブを決める。

  /** KAN-56 存在しないタブを除き、実際に表示できる配置を導く。 */
  const layout = useMemo(() => {
    const l = activeSpace?.layout;
    if (!l) return null;
    const members = sliceOf(activeSpace!.tabIds, tabs).map((t) => t.id);
    const live = new Set(members);
    const seen = new Set<string>();
    const cells: GridCell[] = [];
    for (const c of l.cells) {
      const ids = c.tabIds.filter((id) => live.has(id) && !seen.has(id));
      if (!ids.length) continue; // 空になったペインは除く。
      ids.forEach((id) => seen.add(id));
      cells.push(
        ids.length === c.tabIds.length && ids.includes(c.activeTabId)
          ? c
          : { ...c, tabIds: ids, activeTabId: ids.includes(c.activeTabId) ? c.activeTabId : ids[0] },
      );
    }
    if (cells.length < 2) return null; // 1ペインなら分割を解除する。
    const orphans = members.filter((id) => !seen.has(id));
    if (orphans.length) {
      const host = cells.find((c) => c.tabIds.includes(active)) ?? readingOrder({ ...l, cells })[0];
      cells[cells.indexOf(host)] = { ...host, tabIds: [...host.tabIds, ...orphans] };
    }
    const same = cells.length === l.cells.length && cells.every((c, i) => c === l.cells[i]);
    return same ? l : compact({ ...l, cells });
  }, [activeSpace, tabs, active]);

  const placement = useMemo(
    () => gridPlacement(layout, activeSpace?.colFractions, activeSpace?.rowFractions),
    [layout, activeSpace?.colFractions, activeSpace?.rowFractions],
  );

  const activeTab = spaceTabs.find((t) => t.id === active);

  /** 分割中はセルごとに選択中の1タブだけを表示する。 */
  const visible = placement.split
    ? spaceTabs.filter((t) => placement.panes[t.id])
    : activeTab ? [activeTab] : [];
  const visibleIds = new Set(visible.map((t) => t.id));

  /** フォーカス中のペインは選択タブの所属から求める。 */
  const focusedKey = layout && active ? keyOfTab(layout, active) : null;

  /** ペイン別またはスペース全体のタブ列を取得する。 */
  const sliceFor = (key: CellKey | null): Tab[] =>
    key !== null && layout ? sliceOf(cellAt(layout, key)?.tabIds ?? [], tabs) : spaceTabs;

  /** 現在のスペースだけを更新する。 */
  const mapActiveSpace = (fn: (s: Space) => Space) =>
    setSpaces((ss) => ss.map((s) => (s.id === activeSpaceIdRef.current ? fn(s) : s)));

  // KAN-43 現在のフォーカスをスペースの復帰先にも記録する。
  const selectTab = (id: string) => {
    lastActivated.current.set(id, Date.now());
    setActive(id);
    setSpaces((ss) => {
      // 変更がなければ参照を維持し、不要な保存を避ける。
      const i = ss.findIndex((s) => s.id === activeSpaceIdRef.current);
      const l = i === -1 ? null : ss[i].layout;
      const next = l && showTab(l, id);
      const shown =
        next && next !== l ? ss.map((s, k) => (k === i ? withLayout(s, l, next) : s)) : ss;
      return setActiveTab(shown, activeSpaceIdRef.current, id);
    });
  };

  /** 新しいタブは表示中のスペースに追加する。 */
  const addToActiveSpace = (id: string) =>
    setSpaces((ss) => addTabToSpace(ss, activeSpaceIdRef.current, id));

  /** KAN-56 グループ操作は対象のタブ列だけに適用する。 */
  const applyToSlice = (key: CellKey | null) => (fn: (slice: Tab[]) => Tab[]) => {
    const slice = sliceFor(key);
    const after = fn(slice);
    if (after === slice) return;
    const patched = new Map(after.map((t) => [t.id, t] as const));
    const order = after.map((t) => t.id);
    setTabs((ts) => ts.map((t) => patched.get(t.id) ?? t));
    setSpaces((ss) => ss.map((s) => {
      if (s.id !== activeSpaceIdRef.current) return s;
      // 未補正の配置に戻ってタブを失わないよう、描画中の配置に書き戻す。
      if (key === null || !layout) return { ...s, tabIds: order };
      return withLayout(s, layout, setCellTabs(layout, key, order));
    }));
  };

  /** KAN-47 新規タブの所属と表示位置を同時に決める。 */
  const landTab = (
    id: string,
    opts: { pane?: CellKey | null; from?: string; group?: string; records?: Tab[] } = {},
  ) => {
    addToActiveSpace(id);
    const { group, records } = opts;
    const regroup = (slice: Tab[]) =>
      group === undefined || !records ? null : addToGroup(slice, id, group).map((t) => t.id);
    setSpaces((ss) => ss.map((s) => {
      if (s.id !== activeSpaceIdRef.current) return s;
      const l = s.layout;
      if (!l) {
        const order = regroup(sliceOf(s.tabIds, records ?? []));
        return order ? { ...s, tabIds: order } : s;
      }
      const first = readingOrder(l)[0];
      if (!first) return s;
      const host = (opts.pane && cellAt(l, opts.pane) ? opts.pane : null)
        ?? keyOfTab(l, opts.from) ?? keyOfTab(l, active) ?? cellKey(first);
      const moved = moveTab(l, id, host);
      if (moved === l) return s;
      const cell = cellOf(moved, id)!;
      const order = regroup(sliceOf(cell.tabIds, records ?? []));
      return withLayout(s, l, order ? setCellTabs(moved, cellKey(cell), order) : moved);
    }));
  };

  /** スペースに移動したときのフォーカス先。 */
  const focusOf = (s: Space | undefined): string =>
    (s?.activeTabId && s.tabIds.includes(s.activeTabId) ? s.activeTabId : s?.tabIds[0]) ?? '';

  useEffect(() => {
    (async () => {
      const w = await window.api.workspaceGet();
      const restored = w.tabs.map(fromPersisted).filter((t): t is Tab => t !== null);
      // KAN-45 読み込み時に各タブ列を正規化済み。復元時にスペースをまたいで並べ替えない。
      setGroups(w.groups);
      const space = w.spaces.find((s) => s.id === w.activeSpaceId) ?? w.spaces[0];
      goToSpace(space.id);
      // #21 タブがなければ自動で作らず、開始画面を表示する。
      // 前回選択したタブが復元された場合だけそこに戻る。
      const live = new Set(restored.map((t) => t.id));
      const mine = space.tabIds.filter((id) => live.has(id));
      const focus = (space.activeTabId && live.has(space.activeTabId) ? space.activeTabId : mine[0]) ?? '';
      setSpaces(w.spaces);
      setTabs(restored);
      // スペースの変更がまだ反映されていないため selectTab は呼ばない。
      if (focus) lastActivated.current.set(focus, Date.now());
      setActive(focus);
      setWorkspaceRestored(true);
    })();
  }, []);

  // 復元した端末を起動し、可能な場合は既存の会話を再開する。
  const spawnFor = async (t: Tab): Promise<string> => {
    if (t.terminalKind === 'shell') return window.api.ptySpawn({ path: t.cwd, shell: true });
    // #13 再開できる会話があるかは起動側で確かめる。
    if (t.terminalKind === 'codex') return window.api.ptySpawn({ path: t.cwd, codex: true, resumeId: t.sessionId });
    if (t.terminalKind === 'antigravity')
      return window.api.ptySpawn({ path: t.cwd, antigravity: true, resumeId: t.sessionId });
    const known = t.sessionId
      ? (await window.api.sessionsList(t.cwd)).some((s) => s.id === t.sessionId)
      : false;
    return window.api.ptySpawn({
      path: t.cwd,
      resumeId: known ? t.sessionId : undefined,
      sessionId: known ? undefined : t.sessionId,
      // KAN-41 再起動後もエージェント由来の印を残し、再帰起動を防ぐ。
      agentSpawned: t.agentSpawned,
    });
  };

  // KAN-46 復元した端末は初めて選択されたときに起動する。
  useEffect(() => {
    for (const t of tabs) {
      if (!visibleIds.has(t.id) || !needsSpawn(t) || spawning.current.has(t.id)) continue;
      // 古いワークスペースの会話にも追跡可能な ID を割り当てる。
      spawn(t.terminalKind === 'claude' && !t.sessionId ? { ...t, sessionId: crypto.randomUUID() } : t);
    }
  }, [active, tabs, placement]);

  const spawn = (t: Tab) => {
    spawning.current.add(t.id);
    spawnFor(t)
      .then((ptyId) => {
        // KAN-45 起動待ちの間にタブやスペースが閉じられることがある。
        setTabs((ts) => {
          if (!ts.some((x) => x.id === t.id)) { window.api.ptyKill(ptyId); return ts; }
          return ts.map((x) => (x.id === t.id ? { ...x, ptyId, sessionId: t.sessionId } : x));
        });
      })
      .finally(() => spawning.current.delete(t.id));
  };

  // 読み込み前の空の状態でワークスペースを上書きしない。
  const persist = () =>
    window.api.workspaceSet({
      version: 1, groups, tabs: tabs.map(toPersisted), spaces, activeSpaceId,
    });

  // KAN-43 再起動直前の変更も残すためフォーカスは直ちに保存する。
  useEffect(() => {
    if (!workspaceRestored) return;
    persist();
  }, [workspaceRestored, active, activeTab?.sessionId]);

  // KAN-64 その他の変更はまとめて保存する。
  const prevTabCount = useRef(tabs.length);
  useEffect(() => {
    if (!workspaceRestored) return;
    const droppedBelow = tabs.length < prevTabCount.current;
    prevTabCount.current = tabs.length;
    if (droppedBelow) { persist(); return; }
    const timer = setTimeout(persist, 400);
    return () => clearTimeout(timer);
  }, [workspaceRestored, tabs, groups, spaces, activeSpaceId]);

  // KAN-47 アプリメニューから届くコマンドを振り分ける。
  const menuHandler = useRef<(cmd: string, arg?: string) => void>(() => {});
  menuHandler.current = (cmd, arg) => {
    if (cmd === 'new-tab') addTab();
    // Ctrl+W でも共通の閉じる判定を通す。代わりに別のタブを閉じない。
    else if (cmd === 'close-tab') { if (active) requestClose([active]); }
    else if (cmd === 'open-settings') setShowSettings(true);
    else if (arg && cmd === 'switch-workspace') switchToSpace(arg);
    else if (arg && cmd === 'open-file') openViewerTab(arg);
    else if (arg && cmd === 'open-path') {
      if (!workspaceRestored) { pendingFolder.current = arg; return; }
      openFolderTab(arg);
    }
  };
  useEffect(() => window.api.onMenuCommand((cmd, arg) => menuHandler.current(cmd, arg)), []);

  // KAN-55 最近のセッションは menu:session で受け取り、起動引数と同じ時点で保留を解除する。
  const sessionHandler = useRef<(path: string, resumeId?: string) => void>(() => {});
  sessionHandler.current = (path, resumeId) => {
    if (!workspaceRestored) { pendingSession.current = [path, resumeId]; return; }
    openClaudeNewTab(path, resumeId);
  };
  useEffect(() => window.api.onMenuSession((path, resumeId) => sessionHandler.current(path, resumeId)), []);

  // 購読が始まり、復元したワークスペースが反映されてから起動引数を受け取る。
  useEffect(() => {
    if (!workspaceRestored) return;
    const folder = pendingFolder.current;
    pendingFolder.current = null;
    if (folder) openFolderTab(folder);
    const session = pendingSession.current;
    pendingSession.current = null;
    if (session) openClaudeNewTab(...session);
    window.api.cliReady();
  }, [workspaceRestored]);

  const update = (id: string, patch: Partial<Tab>) =>
    setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  // KAN-44 折りたたんだグループに入るタブが見えるよう展開する。
  const expand = (groupId: string) =>
    setGroups((gs) => (gs.find((g) => g.id === groupId)?.collapsed ? setCollapsed(gs, groupId, false) : gs));

  // KAN-47 追加ボタンと Ctrl+T には起点タブがないためフォーカス中のペインを使う。
  const addTab = async (pane?: CellKey | null) => {
    const home = await window.api.fsHome();
    const t = newFilesTab(home);
    setTabs((ts) => [...ts, t]); landTab(t.id, { pane }); selectTab(t.id);
  };

  // KAN-47 外部から開くタブは末尾に追加する。
  const openFolderTab = (p: string) => {
    const t = newFilesTab(p);
    setTabs((ts) => [...ts, t]); landTab(t.id); selectTab(t.id);
  };

  // KAN-47 ファイルごとに独立したタブを開く。
  const openViewerTab = async (filePath: string, mode: 'file' | 'diff' = 'file', sourceId?: string) => {
    const link = sourceId !== undefined && (await window.api.settingsGet()).groupWithSource;
    const scope = new Set(activeSpace?.tabIds ?? []);
    setTabs((ts) => {
      const groupId = link ? ts.find((t) => t.id === sourceId)?.groupId : undefined;
      if (groupId !== undefined) expand(groupId);
      const { tabs: next, id } = openViewerTabList(ts, filePath, mode, groupId, scope);
      landTab(id, { group: groupId, records: next, from: sourceId });
      selectTab(id);
      return next;
    });
  };

  /** KAN-57 非同期処理では反映済みの最新のタブ、スペース、フォーカスを参照する。 */
  const committed = useRef({ tabs, spaces, active });
  useEffect(() => { committed.current = { tabs, spaces, active }; });

  const closeTab = (id: string) => {
    const { tabs: nowTabs, spaces: nowSpaces, active: nowActive } = committed.current;
    // KAN-57 操作対象のタブが属するスペースを更新する。
    const ownerId = nowSpaces.find((s) => s.tabIds.includes(id))?.id ?? activeSpaceIdRef.current;
    const t = nowTabs.find((x) => x.id === id);
    if (t?.ptyId) window.api.ptyKill(t.ptyId);
    lastActivated.current.delete(id);
    // KAN-46 配置からもタブを取り除き、空になった場合だけペインを除く。
    setSpaces((ss) => {
      const removed = removeTabFromSpace(ss, ownerId, id);
      if (removed === ss) return ss;
      return removed.map((s) =>
        s.id === ownerId && s.layout
          ? withLayout(s, s.layout, removeTab(s.layout, id))
          : s);
    });
    setTabs((ts) => {
      const remaining = closeTabList(ts, id);
      if (id === nowActive) {
        // KAN-44 閉じたタブと同じスペース内から次の候補を選ぶ。
        const mine = new Set(nowSpaces.find((s) => s.id === ownerId)?.tabIds ?? []);
        const survivors = remaining.filter((x) => mine.has(x.id));
        // KAN-46 最近使った順で選び、スペースが空の場合だけ未選択とする。
        setActive(survivors.length
          ? survivors.reduce((a, b) =>
            (lastActivated.current.get(b.id) ?? 0) > (lastActivated.current.get(a.id) ?? 0) ? b : a).id
          : '');
      }
      return remaining;
    });
  };

  /** KAN-44 確認後の一括クローズ。フォーカス中のタブを最後に処理する。 */
  const closeNow = (ids: readonly string[]) => {
    const byId = new Map(committed.current.tabs.map((t) => [t.id, t] as const));
    const nowActive = committed.current.active;
    const doomed = ids
      .map((i) => byId.get(i))
      .filter((t): t is Tab => t !== undefined && !t.pinned);
    [...doomed.filter((t) => t.id !== nowActive), ...doomed.filter((t) => t.id === nowActive)]
      .forEach((t) => closeTab(t.id));
  };

  /** KAN-100 生きている通常シェルの端末 ID だけを問い合わせる。 */
  const shellPtyIds = (ts: readonly Tab[]): string[] =>
    ts.filter((t) => t.view === 'terminal' && t.terminalKind === 'shell'
      && t.ptyId && status.get(t.ptyId) !== 'stopped')
      .map((t) => t.ptyId!);

  /** KAN-100 一括で問い合わせ、失敗時は不明として警告対象にする。 */
  const probeBusy = async (ids: readonly string[]): Promise<ReadonlyMap<string, boolean>> => {
    try {
      return new Map(Object.entries(await window.api.ptyBusy(ids)));
    } catch {
      return NO_BUSY;
    }
  };

  /** KAN-100 タブを閉じるすべての経路で共通の確認を行う。 */
  const requestClose = (ids: readonly string[], mode: 'ask' | 'now' = 'ask'): string[] => {
    const byId = new Map(committed.current.tabs.map((t) => [t.id, t] as const));
    const resolved = ids.map((i) => byId.get(i)).filter((t): t is Tab => t !== undefined);
    // どの経路でも固定タブを閉じない。
    const refused = resolved.filter((t) => t.pinned);
    const rest = resolved.filter((t) => !t.pinned);
    const doomed = rest.map((t) => t.id);
    if (doomed.length && mode === 'now') closeNow(doomed);
    else if (doomed.length) {
      const decide = (busy: ReadonlyMap<string, boolean>) => {
        const reason = closeReason(rest.map((t) => closeRisk(t, status, claudeState, busy)));
        // KAN-100 失われる作業がなければ確認を省略する。
        if (reason === null) closeNow(doomed);
        else setPendingClose({
          reason,
          confirmLabel: 'タブを閉じる',
          // キャンセル時は安全な項目を含め一括操作全体を取り消す。
          confirm: () => closeNow(doomed),
        });
      };
      // KAN-100 対象シェルがある場合だけ一度問い合わせる。
      const ids = shellPtyIds(rest);
      if (ids.length) void probeBusy(ids).then(decide);
      else decide(NO_BUSY);
    }
    return refused.map((t) => t.id);
  };

  // KAN-44 移動後のグループ所属も同時に更新する。
  const reorderTabs = (key: CellKey | null) => (from: number, insert: number) => {
    const slice = sliceFor(key);
    const moved = slice[from];
    if (!moved) return;
    const next = reorderWithGroups(slice, from, insert);
    const newGroupId = next.find((t) => t.id === moved.id)?.groupId;
    setSpaces((ss) => ss.map((s) => {
      if (s.id !== activeSpaceIdRef.current) return s;
      // ペイン内の順序はセルの tabIds に書き込む。
      if (key !== null && layout)
        return withLayout(s, layout, setCellTabs(layout, key, next.map((t) => t.id)));
      // KAN-53 要求位置ではなく実際の移動先で判定する。
      const landed = next.findIndex((t) => t.id === moved.id);
      return reorderInSpace([s], s.id, from, landed)[0];
    }));
    if (newGroupId === moved.groupId) return;
    // 保管側では所属だけを変え、位置はタブ列で管理する。
    setTabs((ts) => ts.map((t) => (t.id === moved.id ? next.find((x) => x.id === moved.id)! : t)));
    if (newGroupId !== undefined) expand(newGroupId);
  };

  // KAN-52 見出しのドラッグは対象列だけでグループをまとめて移動する。
  const reorderGroup = (key: CellKey | null) => (groupId: string, insert: number) =>
    applyToSlice(key)((sl) => moveGroupRun(sl, groupId, insert));

  // 空グループの整理を各操作後の共通処理に集約する。
  useEffect(() => {
    setGroups((gs) => {
      const live = new Set(tabs.map((t) => t.groupId));
      return gs.every((g) => live.has(g.id)) ? gs : gs.filter((g) => live.has(g.id));
    });
  }, [tabs]);

  // KAN-37 メニュー操作は対象スペースのタブ列に限定する。
  const groupActionsFor = (key: CellKey | null): GroupActions => ({
    create: (tabId) => {
      const g = newGroup('グループ', groups);
      setGroups([...groups, g]);
      applyToSlice(key)((sl) => addToGroup(sl, tabId, g.id));
    },
    add: (tabId, groupId) => applyToSlice(key)((sl) => addToGroup(sl, tabId, groupId)),
    remove: (tabId) => applyToSlice(key)((sl) => removeFromGroup(sl, tabId)),
    rename: (groupId, name) => setGroups((gs) => renameGroup(gs, groupId, name.trim() || 'グループ')),
    recolor: (groupId, color) => setGroups((gs) => recolorGroup(gs, groupId, color)),
    toggleCollapsed: (groupId) =>
      setGroups((gs) => setCollapsed(gs, groupId, !gs.find((g) => g.id === groupId)?.collapsed)),
    ungroup: (groupId) => {
      // グループ解除では所属だけを外してタブを残す。
      const next = deleteGroup(groups, tabs, groupId);
      setGroups(next.groups);
      setTabs(next.tabs);
    },
    closeTabs: (groupId) => {
      // KAN-44 一括操作を1回の確認にまとめる。
      requestClose(sliceFor(key).filter((t) => t.groupId === groupId).map((t) => t.id));
    },
  });

  /** KAN-53 固定と解除でも所属変更と同様に対象列を更新する。 */
  // KAN-56 固定の範囲は実際に表示されているペイン。
  const togglePin = (key: CellKey | null) => (id: string) =>
    applyToSlice(key)((sl) => setPinned(sl, id, !sl.find((t) => t.id === id)?.pinned));

  // KAN-41 新しい会話にはここで ID を割り当てて復元に備える。
  const claudeSpawn = async (cwd: string, resumeId?: string, agentSpawned?: true) => {
    await window.api.recentsAdd(cwd);
    const sessionId = resumeId ?? crypto.randomUUID();
    const ptyId = await window.api.ptySpawn({
      path: cwd, resumeId, sessionId: resumeId ? undefined : sessionId, agentSpawned,
    });
    return { ptyId, sessionId };
  };

  // フォルダー表示をその場で Claude 端末に切り替える。
  const openClaude = async (id: string, cwd: string, resumeId?: string) => {
    const { ptyId, sessionId } = await claudeSpawn(cwd, resumeId);
    update(id, {
      view: 'terminal', cwd, ptyId, terminalKind: 'claude', sessionId, title: basename(cwd),
    });
  };

  // #13 Codex も Claude と同じく、フォルダー表示をその場で端末に切り替える。
  // #14 Antigravity も同じ開き方にする。
  const openAgent = async (id: string, cwd: string, kind: 'codex' | 'antigravity') => {
    await window.api.recentsAdd(cwd);
    const ptyId = await window.api.ptySpawn({ path: cwd, [kind]: true });
    update(id, {
      view: 'terminal', cwd, ptyId, terminalKind: kind, sessionId: undefined, title: basename(cwd),
    });
  };

  // KAN-47 最近開いたプロジェクトのセッションは末尾に追加する。
  const openClaudeNewTab = async (cwd: string, resumeId?: string, agentSpawned?: true) => {
    const { ptyId, sessionId } = await claudeSpawn(cwd, resumeId, agentSpawned);
    const t = newTerminalTab(cwd, 'claude', ptyId, basename(cwd), sessionId, agentSpawned);
    setTabs((ts) => [...ts, t]); landTab(t.id); selectTab(t.id);
  };

  // #21 開始画面からは Codex も新しいタブで開く。
  const openCodexNewTab = async (cwd: string) => {
    await window.api.recentsAdd(cwd);
    const ptyId = await window.api.ptySpawn({ path: cwd, codex: true });
    const t = newTerminalTab(cwd, 'codex', ptyId, basename(cwd));
    setTabs((ts) => [...ts, t]); landTab(t.id); selectTab(t.id);
  };

  // KAN-47 指定フォルダーで通常のシェルを開く。
  const openShellTab = async (cwd: string, sourceId?: string) => {
    const link = sourceId !== undefined && (await window.api.settingsGet()).groupWithSource;
    const ptyId = await window.api.ptySpawn({ path: cwd, shell: true });
    const t = newTerminalTab(cwd, 'shell', ptyId, 'ターミナル');
    setTabs((ts) => {
      const groupId = link ? ts.find((x) => x.id === sourceId)?.groupId : undefined;
      if (groupId !== undefined) expand(groupId);
      const next = groupId === undefined ? [...ts, t] : addToGroup([...ts, t], t.id, groupId);
      // フォーカスの更新順を維持するため更新関数内で選択する。
      landTab(t.id, { group: groupId, records: next, from: sourceId });
      selectTab(t.id);
      return next;
    });
  };

  // タブの作業フォルダーを解決してメニュー操作を実行する。
  const cwdOf = (id: string) => tabs.find((t) => t.id === id)?.cwd;
  const onOpenExplorer = (id: string) => { const p = cwdOf(id); if (p) window.api.openPath(p); };
  const onOpenTerminal = (id: string) => { const p = cwdOf(id); if (p) openShellTab(p, id); };
  const onOpenIde = (id: string) => { const p = cwdOf(id); if (p) window.api.ideOpen(p); };
  const onRename = (id: string, title: string) =>
    update(id, { title: title.trim() || (cwdOf(id) ? basename(cwdOf(id)!) : 'タブ'), renamed: true });

  // KAN-39 制御要求は状態の反映を待って順に処理する。
  const controlQueue = useRef<ControlRequest[]>([]);
  const controlBusy = useRef(false);
  const [controlTick, setControlTick] = useState(0);

  // 受信処理は最初に一度だけ登録する。
  useEffect(() => window.api.onControlRequest((req) => {
    controlQueue.current.push(req);
    setControlTick((n) => n + 1); // 処理用の副作用を起動するため更新を反映する。
  }), []);

  /** 操作の例外は呼び出し元へ失敗として返す。 */
  const runControl = async (req: ControlRequest): Promise<ControlResult> => {
    // メイン側が待機を終えた要求を遅れて実行しない。
    if (Date.now() > req.deadline) throw new Error('control: expired');
    // 復元結果が反映されるまで要求を待機させる。
    if (!workspaceRestored) throw new Error('control: not ready');
    switch (req.op) {
      case 'listTabs':
        // 全スペースのタブを保管順で返す。
        return tabs.map((t) => toControlTab(t, status));
      case 'closeTab': {
        const { tabId } = req.args;
        if (!tabs.some((t) => t.id === tabId)) throw new Error(`control: unknown tab ${tabId}`);
        // KAN-57 別のスペースのタブを閉じる場合も所属先を基準に処理する。
        if (requestClose([tabId], 'now').length)
          throw new Error(`control: tab ${tabId} is pinned`);
        return null;
      }
      case 'openViewerTab':
        // 起点のないタブとして追加し、反映後に応答する。
        await openViewerTab(req.args.filePath, req.args.mode ?? 'file');
        return null;
      case 'openClaudeSession':
        // KAN-41 子からさらに起動できないようエージェント由来の印は常に付ける。
        await openClaudeNewTab(req.args.cwd, req.args.resumeId, true);
        return null;
      default:
        // 型上は到達不能だが IPC 境界では検査する。
        throw new Error(`control: unknown op ${(req as { op: string }).op}`);
    }
  };

  useEffect(() => {
    if (controlBusy.current || !controlQueue.current.length) return;
    const req = controlQueue.current.shift()!;
    controlBusy.current = true;
    // 応答処理自体の失敗で二重返信しないよう then の第2引数を使う。
    runControl(req).then(
      (result) => window.api.controlReply({ id: req.id, ok: true, result }),
      (e: unknown) => window.api.controlReply({
        id: req.id, ok: false, error: e instanceof Error ? e.message : String(e),
      }),
    )
      // 次の描画で待ち行列を再確認する。
      .finally(() => { controlBusy.current = false; setControlTick((n) => n + 1); });
  }, [controlTick]);

  // KAN-41 エージェント起動の確認。表示されないまま拒否扱いになるのを防ぐ。
  useEffect(() => window.api.onSpawnConfirm(setSpawnAsk), []);

  // 確認の解除と回答を同じ処理にまとめる。
  const answerSpawn = (allow: boolean) => {
    if (!spawnAsk) return;
    window.api.spawnConfirmAnswer(spawnAsk.token, allow);
    setSpawnAsk(null);
  };

  // KAN-23 スペースの切り替えでは端末を破棄しない。

  const switchToSpace = (id: string) => {
    const r = switchSpace(spaces, activeSpaceId, id);
    if (r.activeSpaceId === activeSpaceId) return;
    goToSpace(r.activeSpaceId);
    const focus = r.activeTabId ?? r.tabIds[0] ?? '';
    if (focus) lastActivated.current.set(focus, Date.now());
    setActive(focus);
  };

  /** KAN-79 通知から対象のタブへフォーカスを移す共通処理。 */
  const jumpToTab = (spaceId: string, tabId: string) => {
    goToSpace(spaceId);
    selectTab(tabId);
  };

  /** KAN-77 状態遷移時に通知音、デスクトップ通知、自動切り替えを処理する。 */
  const prevClaudeState = useRef<ReadonlyMap<string, AgentState>>(new Map());
  useEffect(() => {
    const prev = prevClaudeState.current;
    prevClaudeState.current = claudeState;
    if (prev === claudeState) return;
    const entered: Array<[string, AgentState]> = [];
    for (const [ptyId, state] of claudeState) {
      if (enteredAwaitingInput(prev.get(ptyId), state)) entered.push([ptyId, state]);
    }
    if (!entered.length) return;
    void window.api.settingsGet().then((s) => {
      const activePtyId = tabs.find((t) => t.id === active)?.ptyId;
      let effectiveActiveState = activePtyId ? claudeState.get(activePtyId) : undefined;
      const typingActive = isTypingActive(isTypingTarget(document.activeElement), lastInputAt.current, Date.now());
      for (const [ptyId, state] of entered) {
        const tab = tabs.find((t) => t.ptyId === ptyId);
        if (!tab) continue;
        const space = spaces.find((sp) => sp.tabIds.includes(tab.id));
        const appFocused = document.hasFocus();
        const tabVisible = space?.id === activeSpaceId && tab.id === active;
        notifyIfEnteredAwaitingInput(prev.get(ptyId), state, !s.notifySound);
        if (shouldToast({ notifyDesktop: s.notifyDesktop, appFocused, tabVisible })) {
          showToast({
            agent: tab.terminalKind === 'codex' ? 'Codex' : tab.terminalKind === 'antigravity' ? 'Antigravity' : 'Claude',
            spaceName: space?.name ?? 'AI Explorer',
            folder: basename(tab.cwd),
            onClick: () => {
              window.api.notifyFocusWindow();
              if (space) jumpToTab(space.id, tab.id);
            },
          });
        }
        // KAN-79 通知のクリックと同じ移動処理を使う。
        if (space && shouldAutoSwitch(
          { prev: prev.get(ptyId), next: state },
          s,
          { typingActive, activeState: effectiveActiveState },
        )) {
          effectiveActiveState = state;
          jumpToTab(space.id, tab.id);
        }
      }
    });
  }, [claudeState, tabs, spaces, activeSpaceId, active, jumpToTab]);

  // KAN-45 並行した追加を失わないよう最新の状態に対して更新する。
  const onCreateSpace = (name: string) => {
    const { spaces: withNew, id } = createSpace(spaces, name);
    const created = withNew[withNew.length - 1];
    setSpaces((ss) => [...ss, created]);
    goToSpace(id);
    setActive(''); // 新しいスペースは空で開始する。
  };

  const onDeleteSpace = (id: string) => {
    const r = deleteSpace(spaces, activeSpaceId, id);
    if (!r.ok) return; // 最後のスペースや存在しないスペースは削除しない。
    // 削除対象のスペースに属する端末だけを終了する。
    const doomed = new Set(r.closedTabIds);
    for (const t of tabs) if (doomed.has(t.id) && t.ptyId) window.api.ptyKill(t.ptyId);
    for (const tid of r.closedTabIds) lastActivated.current.delete(tid);
    setTabs((ts) => ts.filter((t) => !doomed.has(t.id)));
    // KAN-45 保存用の配列は最新状態から計算し直す。
    setSpaces((ss) => {
      const rr = deleteSpace(ss, activeSpaceIdRef.current, id);
      return rr.ok ? rr.spaces : ss;
    });
    goToSpace(r.activeSpaceId);
    setActive(focusOf(r.spaces.find((s) => s.id === r.activeSpaceId)));
  };

  // KAN-66 別のスペースへ移すときは元の配置からもタブを除く。
  const spacesAfterMove = (ss: Space[], spaceId: string, ids: readonly string[]): Space[] => {
    const isPinned = new Set(committed.current.tabs.filter((t) => t.pinned).map((t) => t.id));
    return ids.reduce((acc, id) => {
      const ownerId = acc.find((s) => s.tabIds.includes(id))?.id;
      const added = addTabToSpace(acc, spaceId, id);
      if (added === acc) return acc; // 指定先が不明または既に所属している。
      const dest = added.find((s) => s.id === spaceId)!;
      const next = isPinned.has(id)
        ? reorderInSpace(added, spaceId, dest.tabIds.length - 1,
            dest.tabIds.filter((x) => x !== id && isPinned.has(x)).length)
        : added;
      return next.map((s) => {
        if (s.id !== ownerId || !s.layout) return s;
        const vacated = removeTab(s.layout, id);
        // セルに所属しない場合は既存の参照を保つ。
        return vacated === s.layout ? s : withLayout(s, s.layout, vacated);
      });
    }, ss);
  };

  /** 指定順に移動し、元のスペースのフォーカスを閉じる場合と同様に更新する。 */
  const moveToSpace = (ids: readonly string[], spaceId: string, ungroup: boolean) => {
    const { spaces: nowSpaces, active: nowActive } = committed.current;
    if (!ids.length || !nowSpaces.some((s) => s.id === spaceId)) return;
    const ownerId = nowSpaces.find((s) => ids.some((id) => s.tabIds.includes(id)))?.id;
    if (!ownerId || ownerId === spaceId) return;
    if (ungroup)
      setTabs((ts) => ts.map((t) => {
        if (!ids.includes(t.id) || t.groupId === undefined) return t;
        const { groupId: _drop, ...rest } = t;
        return rest;
      }));
    setSpaces((ss) => spacesAfterMove(ss, spaceId, ids));
    // 最新のタブ一覧でフォーカス先を再判定する。
    if (ids.includes(nowActive) && ownerId === activeSpaceIdRef.current)
      setActive(focusOf(spacesAfterMove(nowSpaces, spaceId, ids).find((s) => s.id === ownerId)));
  };

  const moveTabToSpace = (tabId: string, spaceId: string) => {
    const { tabs: nowTabs, spaces: nowSpaces } = committed.current;
    const t = nowTabs.find((x) => x.id === tabId);
    // 既に移動先にあるタブは操作しない。
    if (!t || nowSpaces.find((s) => s.tabIds.includes(tabId))?.id === spaceId) return;
    const reason = moveTabReason(t.groupId !== undefined);
    // 確認不要の移動ではダイアログを出さない。
    if (reason === null) { moveToSpace([tabId], spaceId, false); return; }
    setPendingMove({ reason, confirmLabel: 'タブを移動', confirm: () => moveToSpace([tabId], spaceId, true) });
  };

  const moveGroupToSpace = (groupId: string, spaceId: string) => {
    const { tabs: nowTabs, spaces: nowSpaces } = committed.current;
    const byId = new Map(nowTabs.map((t) => [t.id, t] as const));
    // グループは元のスペースの表示順で移動する。
    const owner = nowSpaces.find((s) => s.tabIds.some((id) => byId.get(id)?.groupId === groupId));
    if (!owner) return;
    moveToSpace(owner.tabIds.filter((id) => byId.get(id)?.groupId === groupId), spaceId, false);
  };

  // KAN-82 固定と未固定のスペースを別々に数える。設定変更は次の入力から反映する。
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const unpinned = spaceIndex(e, keybinds.switchUnpinned);
      const pinned = unpinned === null ? pinnedSpaceIndex(e, keybinds.switchPinned) : null;
      if (unpinned === null && pinned === null) return;
      if (isTextBox(e.target)) return; // アプリの入力欄だけを除外し、端末では有効にする。
      const pool = pinned !== null ? spaces.filter((s) => s.pinned) : spaces.filter((s) => !s.pinned);
      const target = pool[pinned !== null ? pinned : unpinned!];
      if (!target) return; // 対象の番号がなければ入力を奪わない。
      e.preventDefault();
      switchToSpace(target.id);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [spaces, activeSpaceId, keybinds]);

  // KAN-82 スペースを順送り・逆送りする。並べ替えに備え候補は ID で追跡する。
  const [switcher, setSwitcher] = useState<{ id: string; shown: boolean } | null>(null);
  const switcherRef = useRef<string | null>(null);
  const switcherTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearSwitcherTimer = () => {
    if (switcherTimer.current !== null) clearTimeout(switcherTimer.current);
    switcherTimer.current = null;
  };
  const endSwitcher = () => {
    clearSwitcherTimer();
    switcherRef.current = null;
    setSwitcher(null);
  };
  const commitSwitcher = () => {
    const id = switcherRef.current;
    endSwitcher();
    if (id) switchToSpace(id);
  };
  // アンマウント時の解除を通常の更新から分離する。
  useEffect(() => clearSwitcherTimer, []);

  useEffect(() => {
    // KAN-101 長押しを終了できるよう両方のキー設定に修飾キーを必須とする。
    const canHold = [keybinds.cycleNext.mods, keybinds.cyclePrev.mods]
      .every((m) => !!(m.ctrl || m.shift || m.alt || m.meta));
    // どちらかの切り替え操作の修飾キーが押されている間は継続する。
    // #8 Alt+Tab と同じく、ほかの修飾キー（Shift など）を足しても確定しない。完全一致にすると、
    // Ctrl+PageDown の長押し中に Shift を押しただけで確定してしまう。
    const held = (e: KeyboardEvent, m: Mods) =>
      (!m.ctrl || e.ctrlKey) && (!m.shift || e.shiftKey) && (!m.alt || e.altKey) && (!m.meta || e.metaKey);
    const holdActive = (e: KeyboardEvent) =>
      held(e, keybinds.cycleNext.mods) || held(e, keybinds.cyclePrev.mods);

    const onKeyDown = (e: KeyboardEvent) => {
      const dir = spaceCycle(e, keybinds.cycleNext, keybinds.cyclePrev);
      if (switcherRef.current !== null) {
        if (e.key === 'Escape') {
          // Escape で取り消し、背後の操作には伝えない。
          e.preventDefault();
          e.stopPropagation();
          endSwitcher();
          return;
        }
        if (!holdActive(e)) {
          // キーを離したイベントを取りこぼした場合も現在の修飾状態で判定する。
          commitSwitcher();
        } else if (dir === null && !MOD_KEYS.has(e.key)) {
          // 長押し中に別のショートカットが実行されたらそちらを優先する。
          endSwitcher();
        }
      }
      if (dir === null) return;
      if (isTextBox(e.target)) return;
      e.preventDefault();
      const ordered = orderSpaces(spaces);
      if (ordered.length < 2) return; // 候補がなくても切り替えキーは消費する。
      // 押すたびに現在位置から候補を計算する。
      const fromId = switcherRef.current ?? activeSpaceId;
      const from = ordered.findIndex((s) => s.id === fromId);
      const next = ordered[((from === -1 ? 0 : from) + dir + ordered.length) % ordered.length];
      if (!canHold) { switchToSpace(next.id); return; }
      const opening = switcherRef.current === null;
      switcherRef.current = next.id;
      setSwitcher((s) => ({ id: next.id, shown: s?.shown ?? false }));
      // 表示だけを遅らせ、選択位置は既に更新しておく。
      if (opening) {
        switcherTimer.current = setTimeout(() => {
          switcherTimer.current = null;
          setSwitcher((s) => (s ? { ...s, shown: true } : null));
        }, SWITCHER_DELAY_MS);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (switcherRef.current !== null && !holdActive(e)) commitSwitcher();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (switcherRef.current === null) return;
      // 切り替え確定に使ったクリックでファイルも選択しないようにする。
      e.preventDefault();
      e.stopPropagation();
      // pointerdown の抑止だけでは click が届くため別に消費する。
      if (e.button === 0) {
        const eatClick = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
        window.addEventListener('click', eatClick, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', eatClick, true), 500);
      }
      commitSwitcher();
    };
    // アプリからフォーカスが外れるとキー解放を受信できない場合がある。
    const onBlur = () => { if (switcherRef.current !== null) commitSwitcher(); };

    // ペインのハンドラーより前にキャプチャ段階で処理する。
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [spaces, activeSpaceId, keybinds]);

  /** KAN-56 各ペインの配置とクリックによるフォーカス処理。 */
  const paneProps = (t: Tab) => ({
    className: 'pane',
    style: placement.panes[t.id],
    'data-pane': t.id,
    ...(placement.split ? { onPointerDownCapture: () => selectTab(t.id) } : {}),
  });

  // ドラッグ中は DOM の寸法を更新し、確定値はスペースに保存する。
  const persistFractions = (cols: number[], rows: number[]) =>
    mapActiveSpace((s) => ({ ...s, colFractions: cols, rowFractions: rows }));

  /** KAN-56 配置の書き込みを集約する。解除時は各ペインの読み順でタブを戻す。 */
  const withLayout = (s: Space, prev: GridLayout | null, next: GridLayout | null): Space => {
    const grid = next && next.cells.length >= 2 ? next : null;
    return {
      ...s,
      tabIds: next ? layoutTabIds(next) : s.tabIds,
      layout: grid,
      colFractions: prev && grid && grid.cols === prev.cols ? s.colFractions : undefined,
      rowFractions: prev && grid && grid.rows === prev.rows ? s.rowFractions : undefined,
    };
  };

  /** タブを指定方向の新しいペインに移す。初回は単一ペインから分割する。 */
  const splitPane = (tabId: string, side: Side) => {
    mapActiveSpace((s) => {
      const base = layout ?? single(s.tabIds, active);
      const host = keyOfTab(base, tabId);
      if (!host) return s;
      const next = splitCell(base, host, tabId, side);
      if (next === base) return s;
      return withLayout(s, layout, next);
    });
    selectTab(tabId); // 分割後に選択を反映する。
  };

  /** ペインを閉じてもタブは隣に統合して残す。 */
  const closePane = (key: CellKey) => {
    if (!layout) return;
    const next = closeCell(layout, key);
    if (next === layout) return;
    mapActiveSpace((s) => withLayout(s, layout, next));
    // フォーカス中のタブが移動したら統合先に表示する。
    if (active) selectTab(active);
  };

  // KAN-56 ペインのドラッグ操作

  const paneEl = (tabId: string) =>
    contentRef.current?.querySelector<HTMLElement>(`[data-pane="${CSS.escape(tabId)}"]`) ?? null;

  /** タブ列を含むペイン全体の領域。 */
  const slotEl = (key: CellKey) =>
    contentRef.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(key)}"]`) ?? null;

  /** ドラッグ中の判定には開始時に測ったグリッドの矩形を使う。 */
  const measureDrop = (lone: boolean) => {
    const node = contentRef.current;
    if (!node) return null;
    const origin = node.getBoundingClientRect();
    const rel = (r: DOMRect): Box =>
      ({ left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height });
    // 未分割でも最初の分割ができるよう単一ペイン扱いとする。
    const cells: [CellKey, string][] = placement.split
      ? placement.cells.map((c) => [cellKey(c), c.activeTabId] as [CellKey, string])
      : active ? [['0,0', active]] : [];
    const panes: PaneBox[] = [];
    for (const [cell, tabId] of cells) {
      const el = paneEl(tabId);
      if (el) panes.push({ cell, ...rel(el.getBoundingClientRect()) });
    }
    const seams: SeamBox[] = [];
    if (!lone)
      for (const d of placement.dividers) {
        const el = node.querySelector<HTMLElement>(`[data-divider="${dividerId(d)}"]`);
        if (el) seams.push({ ...d, ...rel(el.getBoundingClientRect()) });
      }
    const g = { panes, seams, origin };
    dropGeom.current = g;
    return g;
  };

  /** ドロップ表示を直接更新し、同じ領域への重複書き込みを避ける。 */
  const paint = (z: DropZone) => {
    const el = indicatorRef.current;
    const id = zoneId(z);
    if (!el || id === lastZone.current) return;
    lastZone.current = id;
    el.dataset.zone = z.kind === 'none' ? '' : id;
    el.style.cssText = z.kind === 'none'
      ? ''
      : `display:block;left:${z.box.left}px;top:${z.box.top}px;`
        + `width:${z.box.width}px;height:${z.box.height}px`;
  };

  /** ドラッグ終了時は参照と表示をまとめて解除する。 */
  const endDrop = () => { dropGeom.current = null; paint({ kind: 'none' }); };

  const endPaneDrag = () => {
    const node = contentRef.current;
    node?.classList.remove('dragging-pane');
    for (const n of node?.querySelectorAll('.pane-dragging') ?? []) n.classList.remove('pane-dragging');
    endDrop();
  };

  /** タブを指定領域に移動する。拒否時は順序や選択も変えない。 */
  const applyTabDrop = (tabId: string, z: DropZone) => {
    if (!tabId || z.kind === 'none') return;
    // 未分割で中央に落とした場合はそのタブを表示するだけ。
    if (z.kind === 'centre' && !layout) { selectTab(tabId); return; }
    // 未分割で端に落とした場合は最初の分割を作る。
    const base = layout ?? (z.kind === 'edge' ? single(activeSpace?.tabIds ?? [], active) : null);
    if (!base) return;
    const next =
      z.kind === 'centre' ? moveTab(base, tabId, z.cell)
        : z.kind === 'edge' ? splitCell(base, z.cell, tabId, z.side)
          : insertAtSeam(base, tabId, z.axis, z.index, z.start, z.end);
    if (next === base) return; // 移動不可
    mapActiveSpace((s) => withLayout(s, layout, next));
    selectTab(tabId);
  };

  /** ペイン全体を指定領域に移す。 */
  /** 別ペインのタブ列に落としたタブを追加し、空になった移動元を整理する。 */
  const adoptInto = (key: CellKey) => (tabId: string, insert: number) => {
    if (!layout) return;
    const next = moveTab(layout, tabId, key, insert);
    if (next === layout) return;
    mapActiveSpace((s) => withLayout(s, layout, next));
    selectTab(tabId);
  };

  const applyPaneDrop = (key: CellKey, z: DropZone) => {
    if (!layout) return;
    const next =
      z.kind === 'centre' ? swapCells(layout, key, z.cell)
        : z.kind === 'edge' ? moveCellBeside(layout, key, z.cell, z.side)
          : layout;
    if (next === layout) return;
    mapActiveSpace((s) => withLayout(s, layout, next));
  };

  const zoneAt = (
    g: NonNullable<typeof dropGeom.current>, clientX: number, clientY: number,
  ) => dropZone(g.panes, g.seams, clientX - g.origin.left, clientY - g.origin.top);

  // KAN-56 タブ列外へのドロップをキャプチャ段階で扱う。タブ列上は各列に任せる。
  const onStrip = (e: React.DragEvent<HTMLDivElement>) =>
    !!(e.target as Element).closest?.('[data-panestrip]');

  const contentDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes(TAB_MIME)) return;
    if (onStrip(e)) { endDrop(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const g = dropGeom.current ?? measureDrop(e.dataTransfer.types.includes(LONE_MIME));
    if (g) paint(zoneAt(g, e.clientX, e.clientY));
  };

  const contentDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const g = dropGeom.current;
    if (!e.dataTransfer.types.includes(TAB_MIME) || !g || onStrip(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const z = zoneAt(g, e.clientX, e.clientY);
    endDrop();
    applyTabDrop(e.dataTransfer.getData(TAB_MIME), z);
  };

  /** KAN-56 ペインのタブ列の背景をつかんで移動する。 */
  const onStripGrab = (key: CellKey) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (!placement.split) return;
    e.preventDefault();
    paneDrag.current = { key, x: e.clientX, y: e.clientY, moved: false, pointerId: e.pointerId };
    contentRef.current?.setPointerCapture(e.pointerId);
  };

  /** 本体では Alt と主ボタンのドラッグでも移動できる。 */
  const onPaneDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!placement.split || !e.altKey || e.button !== 0 || !layout) return;
    const el = e.target as Element;
    if (el.closest?.('[data-panestrip]')) return; // タブ列側で処理する。
    const tabId = el.closest?.('[data-pane]')?.getAttribute('data-pane');
    const key = tabId ? keyOfTab(layout, tabId) : null;
    if (!key) return;
    e.preventDefault();
    e.stopPropagation();
    paneDrag.current = { key, x: e.clientX, y: e.clientY, moved: false, pointerId: e.pointerId };
    // ポインターを捕捉して領域外の操作も追跡する。
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPaneMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = paneDrag.current;
    if (!g) return;
    if (!g.moved) {
      if (Math.abs(e.clientX - g.x) < PANE_DRAG_PX && Math.abs(e.clientY - g.y) < PANE_DRAG_PX) return;
      g.moved = true;
      measureDrop(true);
      contentRef.current?.classList.add('dragging-pane');
      // 座標を変えず透明度と輪郭で移動元を示す。
      slotEl(g.key)?.classList.add('pane-dragging');
      const shown = layout && cellAt(layout, g.key)?.activeTabId;
      if (shown) paneEl(shown)?.classList.add('pane-dragging');
    }
    const geom = dropGeom.current;
    if (geom) paint(zoneAt(geom, e.clientX, e.clientY));
  };

  const onPaneUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = paneDrag.current;
    const geom = dropGeom.current;
    paneDrag.current = null;
    if (!g) return;
    endPaneDrag();
    // しきい値未満は通常のクリックとして処理する。
    if (!g.moved) {
      const shown = layout && cellAt(layout, g.key)?.activeTabId;
      if (shown) selectTab(shown);
      return;
    }
    if (e.type === 'pointercancel' || !geom) return;
    applyPaneDrop(g.key, zoneAt(geom, e.clientX, e.clientY));
  };

  // Escape で配置を変えずにドラッグを中止する。
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!paneDrag.current) return;
      if (e.type === 'keyup') { if (e.key === 'Alt') e.preventDefault(); return; }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      paneDrag.current = null;
      endPaneDrag();
    };
    const done = () => endDrop();
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('dragend', done, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('dragend', done, true);
    };
  }, []);

  /** 指定した行列に再配置する。1セルなら分割を解除する。 */
  const applyReflow = (cols: number, rows: number) => {
    setPicker(false);
    if (!layout) return; // 再配置対象なし
    const next = reflow(layout, cols, rows);
    if (!next) return;
    mapActiveSpace((s) => withLayout(s, layout, next));
  };

  /** 選択中に Ctrl と矢印でペインを交換する。交換は即時確定する。 */
  const movePane = (dir: Side) => {
    if (!layout || !focusedKey) return;
    const n = neighbour(layout, focusedKey, dir);
    if (!n) return;
    const next = swapCells(layout, focusedKey, n);
    if (next === layout) return;
    mapActiveSpace((s) => withLayout(s, layout, next));
  };

  // KAN-91 配置選択のショートカットは他の処理より先に受け取る。
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!modsMatch(e, primaryMods({ shift: true }))) return;
      if (e.key.toLowerCase() !== 'g') return;
      if (isTextBox(e.target)) return; // 改名、アドレス、検索の入力欄だけを除外する。
      e.preventDefault();
      e.stopPropagation();
      setPicker((p) => !p);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);

  // #8 エクスプローラーと同じく、Ctrl+Tab / Ctrl+Shift+Tab で前後のタブ、Ctrl+1〜9 で n 番目のタブへ移動する。
  // 対象はフォーカス中のペインのタブ列。端末に渡る前に受け取る。スペースの割り当てと重なる場合はスペースを優先する。
  const tabKeys = useRef<(e: KeyboardEvent) => void>(() => {});
  tabKeys.current = (e) => {
    if (isTextBox(e.target)) return;
    if (spaceCycle(e, keybinds.cycleNext, keybinds.cyclePrev) !== null) return;
    if (spaceIndex(e, keybinds.switchUnpinned) !== null || pinnedSpaceIndex(e, keybinds.switchPinned) !== null) return;
    const ids = sliceFor(focusedKey).map((t) => t.id);
    let target: string | null = null;
    if (e.key === 'Tab' && (modsMatch(e, { ctrl: true }) || modsMatch(e, { ctrl: true, shift: true }))) {
      target = adjacentTabId(ids, active, e.shiftKey ? -1 : 1);
      // 移動先がなくても、Tab でフォーカスが動かないようにする。
      e.preventDefault();
      e.stopPropagation();
    } else {
      const i = tabIndexKey(e);
      if (i === null) return;
      target = ids[i] ?? null;
      if (!target) return; // 対象の番号がなければ入力を奪わない。
      e.preventDefault();
      e.stopPropagation();
    }
    if (target && target !== active) selectTab(target);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => tabKeys.current(e);
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);

  const splitActions: SplitActions = {
    split: placement.split,
    onSplit: splitPane,
    onClosePane: closePane,
  };

  /** 全体と各ペインのタブ列で同じ操作を共有する。 */
  /** KAN-66 移動メニューに表示する候補を所属先に応じて絞る。 */
  const otherSpaces = spaces
    .filter((s) => s.id !== activeSpaceId)
    .map((s) => ({ id: s.id, name: s.name }));

  const stripProps = (key: CellKey | null, list: Tab[]) => ({
    tabs: list,
    groups,
    groupActions: groupActionsFor(key),
    splitActions,
    claudeState,
    onSelect: selectTab,
    // KAN-57 閉じるボタンとメニューは同じ確認処理を通す。
    onClose: (id: string) => { requestClose([id]); },
    onAdd: () => addTab(key),
    onReorder: reorderTabs(key),
    onReorderGroup: reorderGroup(key),
    onTogglePin: togglePin(key),
    onRename,
    onOpenExplorer,
    onOpenTerminal,
    onOpenIde,
    otherSpaces,
    onMoveTabToSpace: moveTabToSpace,
    onMoveGroupToSpace: moveGroupToSpace,
    paneKey: key,
  });

  const spaceMenu = (
    <>
      {isWindows && <button className="app-menu" title="アプリケーション メニュー" onClick={() => window.api.showMenu()}><Icon name="menu" /></button>}
      <SpaceMenu
        spaces={spaces}
        activeSpaceId={activeSpaceId}
        onSwitch={switchToSpace}
        onCreate={onCreateSpace}
        onRename={(id, name) => setSpaces((ss) => renameSpace(ss, id, name))}
        onDelete={onDeleteSpace}
        onTogglePin={(id, pinned) => setSpaces((ss) => setSpacePinned(ss, id, pinned))}
        onSetColor={(id, color) => setSpaces((ss) => setSpaceColor(ss, id, color))}
        // KAN-66 スペースへのドロップもメニューと同じ移動処理を使う。
        onMoveTab={moveTabToSpace}
        onMoveGroup={moveGroupToSpace}
        // KAN-100 端末の状態をスペースのタブと照合する。シェルの処理状況は一括取得する。
        tabsOf={async (spaceId): Promise<{ risks: CloseRisk[]; pinnedCount: number }> => {
          const members = sliceOf(spaces.find((x) => x.id === spaceId)?.tabIds ?? [], tabs);
          const ids = shellPtyIds(members);
          const busy = ids.length ? await probeBusy(ids) : NO_BUSY;
          return {
            risks: members.map((t) => closeRisk(t, status, claudeState, busy)),
            pinnedCount: members.filter((t) => t.pinned).length,
          };
        }}
        // KAN-76 スペースの所属と Claude の状態を端末 ID で照合する。
        needsInput={(spaceId) =>
          spaceNeedsInput(sliceOf(spaces.find((x) => x.id === spaceId)?.tabIds ?? [], tabs), claudeState)}
        // KAN-95 実際の操作判定と同じキー設定をメニューに表示する。
        keybinds={keybinds}
      />
    </>
  );

  return (
    <div
      // KAN-84 色が設定されたスペースだけにテーマ別の CSS 変数を渡す。
      data-windows={isWindows || undefined}
      className={activeSpace?.color !== undefined ? 'app app-colored' : 'app'}
      style={spaceColorStyle(activeSpace?.color) as CSSProperties}
    >
      {/* 分割時は上部バーの高さを保ち、タブと追加ボタンを各ペインに移す。 */}
      {placement.split
        ? <div className="tabbar spacebar">{spaceMenu}</div>
        : <TabBar {...stripProps(null, spaceTabs)} activeId={active} spaceMenu={spaceMenu} />}
      <div
        className="content"
        ref={contentRef}
        style={placement.container}
        // KAN-56 タブのドラッグだけを先に扱い、ファイルは従来の処理へ渡す。
        onDragOverCapture={contentDragOver}
        onDropCapture={contentDrop}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) endDrop();
        }}
        onPointerDownCapture={onPaneDown}
        onPointerMove={onPaneMove}
        onPointerUp={onPaneUp}
        onPointerCancel={onPaneUp}
      >
        {/* #21 読み込み前は activeSpace がないため、開始画面は一瞬も出ない。 */}
        {activeSpace && spaceTabs.length === 0 && (
          <StartScreen
            key={activeSpace.id}
            spaceName={activeSpace.name}
            onNewTab={() => addTab()}
            onOpenFolder={openFolderTab}
            onOpenClaude={(p) => openClaudeNewTab(p)}
            onOpenCodex={openCodexNewTab}
          />
        )}
        {/* 一覧とビューアーは表示中だけマウントする。 */}
        {visible.map((t) => (t.view === 'terminal' ? null : (
          <div key={t.id} {...paneProps(t)}>
            {t.view === 'files' && (
              <FileBrowser
                cwd={t.cwd}
                tabId={t.id}
                // KAN-62 フォーカス中のペインだけがショートカットに応答する。
                focused={t.id === active}
                onNavigate={(p) =>
                  update(t.id, { cwd: p, ...(t.renamed ? {} : { title: basename(p) }) })
                }
                onOpenClaude={(p) => openClaude(t.id, p)}
                onOpenCodex={(p) => openAgent(t.id, p, 'codex')}
                onOpenAntigravity={(p) => openAgent(t.id, p, 'antigravity')}
                onOpenExternal={(p) => window.api.externalOpen(p)}
                onOpenFile={(p, m) => openViewerTab(p, m, t.id)}
              />
            )}
            {t.view === 'viewer' && t.filePath && (
              t.viewerMode === 'diff'
                ? <DiffView filePath={t.filePath} />
                : <Viewer filePath={t.filePath} />
            )}
          </div>
        )))}
        {/* 端末は非表示でも維持し、各セルで選択されたものを表示する。 */}
        {tabs.map((t) =>
          t.view === 'terminal' && t.ptyId ? (
            <div key={t.id} {...paneProps(t)} hidden={!visibleIds.has(t.id)}>
              {/* #15 終了したエージェントは、同じ会話で起動し直せる。 */}
              {t.terminalKind !== 'shell' && ENDED.has(claudeState.get(t.ptyId)) && (
                <button className="restart-chip" onClick={() => update(t.id, { ptyId: undefined })}>
                  <Icon name="refresh" size={14} />再起動
                </button>
              )}
              <Terminal
                ptyId={t.ptyId}
                kind={t.terminalKind}
                onAgentState={reportAgentState}
                keybinds={keybinds}
                active={t.id === active && !showSettings && !pendingClose && !pendingMove && !spawnAsk && !showNotifSetup}
              />
            </div>
          ) : null,
        )}
        {/* ペインごとのタブ列は本体と同じ階層に配置する。 */}
        {placement.cells.map((c) => {
          const key = cellKey(c);
          return (
            <div
              key={key}
              className={c.tabIds.includes(active) ? 'paneslot pane-focused' : 'paneslot'}
              data-cell={key}
              style={placement.strips[key]}
            >
              <TabBar
                {...stripProps(key, sliceOf(c.tabIds, tabs))}
                activeId={c.activeTabId}
                onAdopt={adoptInto(key)}
                onPaneGrab={onStripGrab(key)}
              />
            </div>
          );
        })}
        {/* 区切りだけを描画する。ペインは子にしない。 */}
        <SplitDividers
          placement={placement}
          containerRef={contentRef}
          onResize={persistFractions}
        />
        {/* ドロップ位置はペインと同じ階層に置き、paint で更新する。 */}
        <div className="drop-indicator" data-zone="" aria-hidden ref={indicatorRef} />
      </div>
      {/* スペース切り替え表示はアプリ直下に置く。 */}
      {switcher?.shown && (
        <SpaceSwitcher spaces={orderSpaces(spaces)} highlightId={switcher.id} />
      )}
      {/* 配置選択はグリッドの外に描画する。 */}
      {picker && (
        <GridPicker
          // 分割がなければ再配置するペイン数は0。
          count={layout?.cells.length ?? 0}
          anchor={contentRef.current?.getBoundingClientRect() ?? null}
          onApply={applyReflow}
          onMovePane={movePane}
          onClose={() => setPicker(false)}
        />
      )}
      {showSettings && (
        // KAN-83 設定画面を閉じるときに保存の有無によらず最新の設定を読む。
        <SettingsModal onClose={() => { setShowSettings(false); refreshKeybinds(); }} />
      )}
      {showNotifSetup && (
        <NotifSetupCard
          onDone={(choices) => {
            setShowNotifSetup(false);
            void window.api.settingsSet({ ...choices, notifSetupSeen: true });
          }}
        />
      )}
      {pendingClose && (
        <ConfirmDialog request={pendingClose} onClose={() => setPendingClose(null)} />
      )}
      {pendingMove && (
        <ConfirmDialog request={pendingMove} onClose={() => setPendingMove(null)} />
      )}
      {/* コード実行の確認は他のダイアログより手前に表示する。 */}
      {spawnAsk && <SpawnConfirm request={spawnAsk} onAnswer={answerSpawn} />}
    </div>
  );
}
