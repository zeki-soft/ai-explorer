import { useEffect, useMemo, useRef, useState } from 'react';
import type { DirEntry, FileMode, GitStatusResult, TrashWarn } from '../../shared/types';
import { crumbs, winBasename, winDirname } from '../../shared/pathutil';
import { emptySelection, applyClick, type Selection } from '../selection';
import { initHistory, canBack, canForward, navigate, goBack, goForward } from '../history';
import { renameCmd, moveCmd, copyCmd, mkdirCmd, newFileCmd, deleteCmd, OpError, type Command } from '../undo';
import { unwrap, type ConfirmRequest } from '../opresult';
import { gutterMarks, markKey, type GutterMark } from '../diffparse';
import { IDLE_MS } from '../ptystatus';
import { isMac, isTypingTarget, primaryMod } from '../keys';
import { useAppState, type Clipboard } from '../appstate';
import { Icon, type IconName } from './Icon';
import { Places } from './Places';
import { NavBar } from './NavBar';
import { StatusBar } from './StatusBar';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { SearchOverlay } from './SearchOverlay';

/** 確認後の再試行では入力された語を渡して同じコマンドを作り直す。 */
type CommandFactory = (confirm?: string) => Command;

/** 再マウント後も復元できるよう、タブとフォルダーの組ごとにスクロール位置を保持する。 */
const scrollOffsets = new Map<string, number>();

// KAN-32 一時保管した項目は失われず次回再試行されることを伝える。
const trashWarnMessage = (w: TrashWarn): string =>
  `${w.count} item${w.count === 1 ? '' : 's'}${w.volume ? ` on ${w.volume}` : ''} could not be moved to the Recycle Bin — they will be retried next launch.`;

/** Git と同じ記号を使う。中点は配下に変更があるフォルダー。 */
const MARK: Record<GutterMark, [glyph: string, title: string]> = {
  modified: ['M', '変更済み'],
  added: ['A', '追加済み (ステージ済み)'],
  deleted: ['D', '削除済み'],
  untracked: ['U', '新規 — まだ Git で追跡されていません'],
  renamed: ['R', '名前変更済み'],
  contains: ['·', '変更を含む'],
};

const dateFormat = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

type SortKey = 'name' | 'modifiedMs' | 'type' | 'size';
const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

function fileType(e: DirEntry) {
  if (e.isDirectory) return 'ファイル フォルダー';
  const dot = e.name.lastIndexOf('.');
  return dot > 0 && dot < e.name.length - 1 ? e.name.slice(dot + 1).toUpperCase() + ' ファイル' : 'ファイル';
}

function compareEntries(a: DirEntry, b: DirEntry, key: SortKey, descending: boolean) {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
  const byName = collator.compare(a.name, b.name);
  const order = key === 'name' ? byName : key === 'type'
    ? collator.compare(fileType(a), fileType(b))
    : (a[key] ?? -1) - (b[key] ?? -1);
  return (descending ? -1 : 1) * (order || byName);
}

export function FileBrowser({ cwd, tabId, focused, onNavigate, onOpenClaude, onOpenExternal, onOpenFile }: {
  cwd: string;
  tabId: string;
  // KAN-62 分割表示時はフォーカスされたペインだけがキー入力を処理する。
  focused: boolean;
  onNavigate: (p: string) => void;
  onOpenClaude: (p: string) => void;
  onOpenExternal: (p: string) => void;
  onOpenFile: (p: string, mode?: 'file' | 'diff') => void;
}) {
  const app = useAppState();
  const [history, setHistory] = useState(() => initHistory(cwd));
  const dir = history.current;
  const trail = crumbs(dir);
  const parent = trail.length > (/^[\\/]{2}/.test(dir) ? 2 : 1) ? trail.at(-2)?.path : undefined;
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: 'name', descending: false });
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [mode, setMode] = useState<FileMode>('explorer');
  const [selection, setSelection] = useState<Selection>(emptySelection());
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<string[] | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [searching, setSearching] = useState(false);
  const [git, setGit] = useState<GitStatusResult | null>(null);
  const noGit = useRef(false); // リポジトリ外や Git 未導入時は再確認を止める。
  const dragButton = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // KAN-25 スクロール位置は一覧要素ではなくタブごとに復元する。
  const listRef = useRef<HTMLUListElement>(null);
  const scrollKey = `${tabId}\0${dir}`;
  useEffect(() => {
    const el = listRef.current;
    if (el && !loading) el.scrollTop = scrollOffsets.get(scrollKey) ?? 0;
  }, [scrollKey, loading]);

  // 長い拒否理由は通常より長く表示する。
  const notify = (m: string, ms = 2500) => {
    clearTimeout(toastTimer.current);
    setToast(m);
    toastTimer.current = setTimeout(() => setToast(''), ms);
  };

  // 選択位置は隠し項目の除外後の一覧を基準にする。
  const shown = useMemo(() => {
    const visible = mode === 'developer' ? [...entries] : entries.filter(e => !e.hidden);
    return visible.sort((a, b) => compareEntries(a, b, sort.key, sort.descending));
  }, [entries, mode, sort]);

  const column = (key: SortKey, label: string, className = '') => {
    const active = sort.key === key;
    return (
      <button className={className + (active && !sort.descending ? ' ascending' : '')}
        aria-label={active ? label + (sort.descending ? '、降順' : '、昇順') : label}
        onClick={() => {
          // 選択は行番号で保持するため、並べ替え後に別のファイルへ操作が及ばないよう解除する。
          setSelection(emptySelection());
          setSort({ key, descending: active ? !sort.descending : key === 'modifiedMs' });
          if (listRef.current) listRef.current.scrollTop = 0;
        }}>
        {label}{active && <Icon name="down" size={12} />}
      </button>
    );
  };

  const selectedPaths = useMemo(
    () => [...selection.indices].sort((a, b) => a - b).map((i) => shown[i]).filter(Boolean).map((e) => e.path),
    [selection, shown]
  );

  const applyList = (r: Awaited<ReturnType<typeof window.api.fsList>>) => {
    setSelection(emptySelection());
    if (r.ok) { setEntries(r.entries); setListError(''); }
    else { setEntries([]); setListError(r.reason); }
  };
  const requestId = useRef(0);
  const load = () => {
    const id = ++requestId.current;
    window.api.fsList(dir).then(r => {
      if (id !== requestId.current) return;
      setLoading(false);
      applyList(r);
    }).catch((err) => {
      if (id !== requestId.current) return;
      setLoading(false);
      setEntries([]);
      setListError(err instanceof Error ? err.message : 'このフォルダーを読み込めませんでした');
    });
  };

  // 一覧の記号は Git 状態から取得する。対象外の場所では再実行を抑える。
  const gitRequest = useRef(0);
  const loadGit = () => {
    const id = ++gitRequest.current;
    window.api.gitStatus(dir)
      .then((r) => {
        if (id !== gitRequest.current) return;
        setGit(r);
        if (!r.ok && r.kind !== 'error') noGit.current = true;
      })
      .catch(() => { if (id === gitRequest.current) setGit(null); });
  };

  // 移動時に一覧を取得する。
  useEffect(() => {
    setEntries([]); setListError(''); setLoading(true); setSelection(emptySelection());
    setSearching(false);
    load();
  }, [dir]);
  useEffect(() => { noGit.current = false; setGit(null); loadGit(); }, [dir]);

  /** 端末出力が途切れたら Git 状態を再取得する。無出力時は定期実行しない。 */
  // 新規ファイルも反映するが、改名や選択中の一覧は更新しない。
  const idleReloadSafe = useRef(true);
  idleReloadSafe.current =
    !renaming && !menu && !confirmDel && !confirmRequest && !app.drag && selection.indices.size === 0;

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = window.api.onPtyData(() => {
      if (noGit.current) return;
      clearTimeout(t);
      t = setTimeout(() => { loadGit(); if (idleReloadSafe.current) load(); }, IDLE_MS);
    });
    return () => { off(); clearTimeout(t); };
  }, [dir]);

  const marks = useMemo(
    () => (git?.ok ? gutterMarks(git.files) : new Map<string, GutterMark>()),
    [git]
  );
  // 削除済みファイルには差分を開ける専用の行を設ける。
  const deletedHere = useMemo(
    () => (git?.ok
      ? git.files.filter((f) => f.status === 'deleted' && markKey(winDirname(f.path)) === markKey(dir))
      : []),
    [git, dir]
  );
  const gutter = (p: string) => {
    if (!git?.ok) return null; // リポジトリ外では記号欄を省く。
    const m = marks.get(markKey(p));
    return <span className={m ? `gutter g-${m}` : 'gutter'} title={m ? MARK[m][1] : undefined}>{m ? MARK[m][0] : ''}</span>;
  };
  // 外部からの作業フォルダー変更を反映する。
  useEffect(() => { if (cwd !== dir) setHistory((h) => navigate(h, cwd)); }, [cwd]);
  // 表示中のフォルダーを親に伝える。
  useEffect(() => { if (dir !== cwd) onNavigate(dir); }, [dir]);

  // 表示モードの変更と保存はメニューとステータスバーで共有する。
  useEffect(() => { window.api.settingsGet().then((s) => setMode(s.mode)); }, []);
  const toggleMode = () => {
    const next: FileMode = mode === 'developer' ? 'explorer' : 'developer';
    setMode(next);
    setSelection(emptySelection()); // 表示対象の変更で選択位置がずれるため解除する。
    void window.api.settingsSet({ mode: next });
  };
  useEffect(
    () => window.api.onMenuCommand((cmd) => { if (cmd === 'toggle-mode') toggleMode(); }),
    [mode]
  );

  // ごみ箱へ移動できなかった項目は次回再試行する。
  useEffect(() => window.api.onTrashWarn((warn) => notify(trashWarnMessage(warn), 6000)), []);

  const nav = (p: string) => setHistory((h) => navigate(h, p));
  const refresh = () => { load(); noGit.current = false; loadGit(); };

  /** 使用中の判定と取り消し履歴を経由する。拒否時は履歴に追加せず false を返す。 */
  const runGuarded = async (paths: string[], make: CommandFactory, confirm?: string): Promise<boolean> => {
    try {
      await app.withGuard(paths, () => app.undo.run(make(confirm)));
      return true;
    } catch (err) {
      if (err instanceof OpError) {
        const r = err.result;
        if (r.code === 'NEEDS_CONFIRM') {
          setConfirmRequest({
            reason: r.reason,
            typed: r.typed,
            confirm: async (word: string) => { if (await runGuarded(paths, make, word)) load(); },
          });
        } else notify(r.reason, 6000);
      } else notify('その項目は使用中です — しばらくしてからもう一度お試しください。');
      return false;
    }
  };

  // KAN-62 アプリ内のファイル操作用情報を保持する。OS 側のファイルコピーはテキストで上書きしない。
  const setClip = (c: NonNullable<Clipboard>) => {
    app.setClipboard(c);
    if (!window.api.clipboardHasFileDrop()) window.api.clipboardWriteText(c.paths.join('\n'));
  };

  const paste = async (destDir: string) => {
    const cb = app.clipboard;
    if (!cb || !cb.paths.length) return;
    for (const src of cb.paths) {
      const make: CommandFactory = cb.mode === 'copy'
        ? (c) => copyCmd(src, destDir, c)
        : (c) => moveCmd(src, destDir, c);
      if (!(await runGuarded([src, destDir], make))) return;
    }
    if (cb.mode === 'cut') app.setClipboard(null);
    load();
  };

  const commitRename = async () => {
    const r = renaming; setRenaming(null);
    if (!r) return;
    const name = r.value.trim();
    if (!name || name === winBasename(r.path)) return;
    const dest = winDirname(r.path) + '\\' + name;
    if (!(await runGuarded([r.path], (c) => renameCmd(r.path, dest, c)))) return;
    load();
  };

  const createThenRename = async (make: CommandFactory) => {
    const before = new Set(entries.map((e) => e.path));
    if (!(await runGuarded([dir], make))) return;
    const list = await window.api.fsList(dir);
    applyList(list);
    if (!list.ok) return;
    const created = list.entries.find((e) => !before.has(e.path));
    if (created) setRenaming({ path: created.path, value: created.name });
  };
  const newFolder = () => createThenRename((c) => mkdirCmd(dir, '新しいフォルダー', c));
  const newFile = () => createThenRename((c) => newFileCmd(dir, '新しいファイル', c));

  const doDelete = async () => {
    // 処理終了後に確認ダイアログ側で状態を解除する。
    const paths = confirmDel;
    if (!paths?.length) return;
    if (!(await runGuarded(paths, (c) => deleteCmd(paths, c)))) return;
    setSelection(emptySelection()); load();
  };

  // 取り消し失敗時は履歴を維持し、ディスク上の内容を再取得する。
  const runUndoRedo = async (fn: () => Promise<void>) => {
    try { await fn(); }
    catch (err) { notify(err instanceof OpError ? err.result.reason : '元に戻せませんでした — もう一度お試しください。', 6000); }
    load();
  };
  const doUndo = () => runUndoRedo(() => app.undo.undo());
  const doRedo = () => runUndoRedo(() => app.undo.redo());

  // パスごとに移動かコピーを実行する。
  const runDrop = async (paths: string[], destFolder: string, ev: { ctrlKey: boolean; shiftKey: boolean }, forced?: 'move' | 'copy') => {
    if (paths.some((p) => app.isBusy(p)) || app.isBusy(destFolder)) { notify('その項目は使用中です — ドロップできません。'); return; }
    for (const src of paths) {
      // KAN-89 コピー指定がなければメイン側で同一ボリュームか調べる。
      const kind = forced ?? ((ev.ctrlKey || !(await window.api.sameVolume(src, destFolder))) ? 'copy' : 'move');
      // 同じフォルダーへの移動は無視する。
      if (kind === 'move' && winDirname(src) === destFolder) continue;
      const make: CommandFactory = kind === 'copy'
        ? (c) => copyCmd(src, destFolder, c)
        : (c) => moveCmd(src, destFolder, c);
      if (!(await runGuarded([src, destFolder], make))) return;
    }
    app.setDrag(null);
    load();
  };

  // フォルダー行と一覧背景でドロップ処理を共有する。
  const dropInto = (dest: string, ev: React.DragEvent) => {
    const payload = app.drag;
    if (!payload || !payload.paths.length) return;
    const paths = payload.paths;
    if (dragButton.current === 2) {
      setMenu({
        x: ev.clientX, y: ev.clientY, items: [
          { label: 'ここに移動', onClick: () => runDrop(paths, dest, ev, 'move') },
          { label: 'ここにコピー', onClick: () => runDrop(paths, dest, ev, 'copy') },
          { separator: true },
          { label: 'キャンセル', onClick: () => app.setDrag(null) },
        ],
      });
    } else {
      runDrop(paths, dest, { ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey });
    }
  };

  const buildMenu = (entry: DirEntry | undefined, paths: string[]): MenuItem[] => {
    const canPaste = !!app.clipboard && app.clipboard.paths.length > 0;
    if (!entry) {
      return [
        { label: '貼り付け', onClick: () => paste(dir), disabled: !canPaste },
        { separator: true },
        { label: '新しいフォルダー', onClick: newFolder },
        { label: '新しいファイル', onClick: newFile },
        { separator: true },
        { label: 'エクスプローラーで表示', onClick: () => window.api.revealPath(dir) },
      ];
    }
    const isDir = entry.isDirectory;
    const items: MenuItem[] = [
      { label: '開く', onClick: () => (isDir ? nav(entry.path) : onOpenFile(entry.path)) },
    ];
    if (isDir) {
      items.push({ label: 'Claude で開く', onClick: () => onOpenClaude(entry.path) });
      items.push({ label: '外部ターミナルで開く', onClick: () => onOpenExternal(entry.path) });
    } else {
      // 差分がある場合だけ変更表示を案内する。
      const m = marks.get(markKey(entry.path));
      if (m && m !== 'untracked' && m !== 'contains') {
        items.push({ label: '変更を表示', onClick: () => onOpenFile(entry.path, 'diff') });
      }
      items.push({ label: '既定のアプリで開く', onClick: () => window.api.openPath(entry.path) });
    }
    items.push({ separator: true });
    items.push({ label: '切り取り', onClick: () => setClip({ mode: 'cut', paths }) });
    items.push({ label: 'コピー', onClick: () => setClip({ mode: 'copy', paths }) });
    items.push({ label: '貼り付け', onClick: () => paste(entry.path), disabled: !canPaste || !isDir });
    items.push({ separator: true });
    if (paths.length === 1) items.push({ label: '名前の変更', onClick: () => setRenaming({ path: entry.path, value: entry.name }) });
    items.push({ label: '削除', onClick: () => setConfirmDel(paths) });
    items.push({ separator: true });
    items.push({ label: '新しいフォルダー', onClick: newFolder });
    items.push({ label: '新しいファイル', onClick: newFile });
    items.push({ separator: true });
    items.push({ label: 'エクスプローラーで表示', onClick: () => window.api.revealPath(entry.path) });
    return items;
  };

  // キーボード操作
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // KAN-62 ウィンドウ全体で受けるため他ペインの操作には反応しない。
      if (!focused) return;
      const typing = isTypingTarget(e.target);
      // KAN-69 入力欄の編集中は移動や更新を抑止する。
      if (!typing) {
        if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); setHistory(goBack); return; }
        if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); setHistory(goForward); return; }
        if (e.key === 'F5') { e.preventDefault(); refresh(); return; }
      }
      // KAN-91 検索キーは入力中も受け付ける。
      if (primaryMod(e) && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); setSearching(true); return; }
      if (typing) return;
      if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) { e.preventDefault(); if (parent) nav(parent); return; }
      if (primaryMod(e) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); setSelection({ anchor: 0, indices: new Set(shown.map((_, i) => i)) }); return; }
      if (e.key === 'Escape') { setSelection(emptySelection()); setMenu(null); return; }
      if (primaryMod(e) && (e.key === 'x' || e.key === 'X')) { if (selectedPaths.length) setClip({ mode: 'cut', paths: selectedPaths }); return; }
      if (primaryMod(e) && (e.key === 'c' || e.key === 'C')) { if (selectedPaths.length) setClip({ mode: 'copy', paths: selectedPaths }); return; }
      if (primaryMod(e) && (e.key === 'v' || e.key === 'V')) { paste(dir); return; }
      if (primaryMod(e) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); doUndo(); return; }
      if (primaryMod(e) && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); doRedo(); return; }
      if (primaryMod(e) && e.shiftKey && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); newFolder(); return; }
      if (e.key === 'F2') { if (selectedPaths.length === 1) { const p = selectedPaths[0]; setRenaming({ path: p, value: winBasename(p) }); } return; }
      if (e.key === 'Delete') {
        e.preventDefault();
        const paths = selectedPaths;
        if (!paths.length) return;
        if (e.shiftKey) {
          // 完全削除は一時保管を通さない。拒否理由は通知で表示する。
          void unwrap(
            async (confirm) => {
              const r = await window.api.fsDelete(paths, { permanent: true, confirm });
              if (r.ok) { setSelection(emptySelection()); load(); } // 確認後の再試行も対象
              return r;
            },
            (m) => notify(m, 6000),
            setConfirmRequest,
          );
          return;
        }
        setConfirmDel(paths);
        return;
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [dir, shown, selectedPaths, app.clipboard, focused]);

  const command = (icon: IconName, title: string, action: () => void, disabled = false) => (
    <button title={title} aria-label={title} disabled={disabled} onClick={action}><Icon name={icon} /></button>
  );
  const single = selectedPaths.length === 1 ? selectedPaths[0] : undefined;
  return (
    <div className="filebrowser">
      <NavBar
        cwd={dir}
        parent={parent}
        onSearch={() => setSearching(true)}
        canBack={canBack(history)}
        canForward={canForward(history)}
        onBack={() => setHistory(goBack)}
        onForward={() => setHistory(goForward)}
        onRefresh={refresh}
        onNavigate={nav}
      />
      <div className="commands" role="group" aria-label="ファイル操作">
        <button title="新規作成" disabled={loading || !!listError} onClick={ev => {
          const rect = ev.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.left, y: rect.bottom, items: [
            { label: '新しいフォルダー', onClick: newFolder },
            { label: '新しいファイル', onClick: newFile },
          ] });
        }}>
          <Icon name="new" /><span>新規作成</span><Icon name="down" size={12} />
        </button>
        <i />
        {command('cut', '切り取り', () => setClip({ mode: 'cut', paths: selectedPaths }), !selectedPaths.length)}
        {command('copy', 'コピー', () => setClip({ mode: 'copy', paths: selectedPaths }), !selectedPaths.length)}
        {command('paste', '貼り付け', () => paste(dir), loading || !!listError || !app.clipboard?.paths.length)}
        {command('rename', '名前の変更', () => single && setRenaming({ path: single, value: winBasename(single) }), !single)}
        {command('delete', '削除', () => setConfirmDel(selectedPaths), !selectedPaths.length)}
        <i />
        <button title="現在のフォルダーを Claude で開く" onClick={() => onOpenClaude(dir)}>
          <Icon name="terminal" /><span>Claude で開く</span>
        </button>
      </div>
      {searching && (
        <SearchOverlay
          dir={dir}
          entries={shown}
          mode={mode}
          onClose={() => setSearching(false)}
          onOpen={(hit) => {
            setSearching(false);
            if (hit.isDirectory) nav(hit.path);
            else onOpenFile(hit.path);
          }}
        />
      )}
      <div className="browser-body">
        <Places dir={dir} onNavigate={nav} />
        <div className="details">
          <div className="columns">
            {column('name', '名前')}
            {column('modifiedMs', '更新日時', 'modified')}
            {column('type', '種類', 'file-type')}
            {column('size', 'サイズ', 'size')}
          </div>
          <ul
            ref={listRef}
            className={['entries', app.drag && dropTarget === dir ? 'dir-drop' : ''].join(' ').trim()}
            onScroll={(ev) => { if (!loading) scrollOffsets.set(scrollKey, ev.currentTarget.scrollTop); }}
            onContextMenu={(ev) => { ev.preventDefault(); setMenu({ x: ev.clientX, y: ev.clientY, items: buildMenu(undefined, []) }); }}
            onDragOver={(ev) => { if (app.drag) { ev.preventDefault(); setDropTarget(dir); } }}
            onDragLeave={(ev) => { if (ev.currentTarget === ev.target) setDropTarget((t) => (t === dir ? null : t)); }}
            onDrop={(ev) => { ev.preventDefault(); setDropTarget(null); dropInto(dir, ev); }}
          >
            {listError && <li className="empty">{listError}</li>}
            {!listError && !shown.length && !deletedHere.length && (
              <li className="empty">{loading ? '読み込み中…' : 'このフォルダーは空です。'}</li>
            )}
            {shown.map((e, i) => {
              const selected = selection.indices.has(i);
              // KAN-69 名前の編集中は親のダブルクリックで開かない。
              const isRenamingThis = renaming?.path === e.path;
              return (
                <li
                  key={e.path}
                  draggable={!isRenamingThis}
                  className={[selected ? 'entry selected' : 'entry', dropTarget === e.path ? 'drop-target' : ''].join(' ').trim()}
                  style={e.hidden ? { opacity: 0.55 } : undefined}
                  onMouseDown={(ev) => { dragButton.current = ev.button; }}
                  onClick={(ev) => setSelection((s) => applyClick(s, i, { ctrl: ev.ctrlKey, shift: ev.shiftKey }))}
                  onDoubleClick={isRenamingThis ? undefined : () => (e.isDirectory ? nav(e.path) : onOpenFile(e.path))}
                  onContextMenu={isRenamingThis
                    // 一覧背景のメニューまでイベントを伝えない。
                    ? (ev) => { ev.preventDefault(); ev.stopPropagation(); }
                    : (ev) => {
                        ev.preventDefault(); ev.stopPropagation();
                        const inSel = selection.indices.has(i);
                        if (!inSel) setSelection(applyClick(emptySelection(), i, { ctrl: false, shift: false }));
                        const paths = inSel ? selectedPaths : [e.path];
                        setMenu({ x: ev.clientX, y: ev.clientY, items: buildMenu(e, paths) });
                      }}
                  onDragStart={(ev) => {
                    let paths = selectedPaths;
                    if (!selection.indices.has(i)) { setSelection(applyClick(emptySelection(), i, { ctrl: false, shift: false })); paths = [e.path]; }
                    app.setDrag({ paths, sourceTabId: tabId });
                    ev.dataTransfer.setData('application/x-ce-files', JSON.stringify(paths));
                  }}
                  onDragOver={(ev) => { if (e.isDirectory && app.drag) { ev.preventDefault(); ev.stopPropagation(); setDropTarget(e.path); } }}
                  onDragLeave={() => setDropTarget((t) => (t === e.path ? null : t))}
                  onDrop={(ev) => {
                    if (!e.isDirectory) return; // 親に渡して現在のフォルダーにドロップする。
                    ev.preventDefault(); ev.stopPropagation(); setDropTarget(null);
                    dropInto(e.path, ev);
                  }}
                >
                  {renaming?.path === e.path ? (
                    <input
                      className="rename-input"
                      autoFocus
                      value={renaming.value}
                      onChange={(ev) => setRenaming({ path: e.path, value: ev.target.value })}
                      onClick={(ev) => ev.stopPropagation()}
                      onBlur={commitRename}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter') { ev.preventDefault(); commitRename(); }
                        else if (ev.key === 'Escape') { ev.preventDefault(); setRenaming(null); }
                      }}
                    />
                  ) : (
                    <>
                      <div className="entry-name">
                        {gutter(e.path)}
                        <span className="entry-label" title={e.isSymlink ? 'ジャンクション / シンボリックリンク' : undefined}>
                          <Icon name={e.isDirectory ? 'folder' : 'file'} />
                          <span>{e.name}{e.isSymlink ? ' ↗' : ''}</span>
                        </span>
                      </div>
                      <span className="modified">{e.modifiedMs == null ? '' : dateFormat.format(e.modifiedMs)}</span>
                      <span className="file-type">{fileType(e)}</span>
                      <span className="size">{e.size == null ? '' : Math.ceil(e.size / 1024).toLocaleString() + ' KB'}</span>
                    </>
                  )}
                  {e.isDirectory && !renaming && (
                    <button
                      className="entry-open"
                      title="このフォルダーを Claude で開く"
                      onClick={(ev) => { ev.stopPropagation(); onOpenClaude(e.path); }}
                    >
                      <Icon name="terminal" size={16} />
                    </button>
                  )}
                </li>
              );
            })}
            {/* 選択用の添字を保つため、実体のない削除済み項目は一覧の後ろに置く。 */}
            {deletedHere.map((f) => (
              <li
                key={f.path}
                className="entry ghost"
                title="削除済み — ディスク上にはもうありません。ダブルクリックで削除された内容を表示します。"
                onDoubleClick={() => onOpenFile(f.path, 'diff')}
              >
                <div className="entry-name">
                  {gutter(f.path)}
                  <span className="entry-label"><Icon name="file" /><s>{winBasename(f.path)}</s></span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <StatusBar count={shown.length} selected={selection.indices.size} mode={mode} onToggleMode={toggleMode} />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {/* 削除とポリシー確認で同じダイアログを使う。 */}
      {confirmDel && (
        <ConfirmDialog
          request={{
            reason: `${confirmDel.length} 個の項目を削除しますか? ${isMac() ? 'Cmd+Z' : 'Ctrl+Z'} またはごみ箱から復元できます。`,
            confirmLabel: '削除',
            confirm: doDelete,
          }}
          onClose={() => setConfirmDel(null)}
        />
      )}
      {confirmRequest && (
        <ConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
