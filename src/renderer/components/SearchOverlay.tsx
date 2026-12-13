import { Icon } from './Icon';
import { ShellIcon } from './ShellIcon'
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DirEntry, FileMode, SearchDone, SearchHit } from '../../shared/types';

/** 一覧を残したまま検索する。入力時は名前を絞り、Enter で配下を再帰検索する。 */
export function SearchOverlay({
  dir, entries, mode, onOpen, onClose,
}: {
  dir: string;
  entries: DirEntry[];
  mode: FileMode;
  onOpen: (hit: SearchHit) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [deep, setDeep] = useState<SearchHit[]>([]);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<SearchDone | null>(null);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchId = useRef<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // 読み込み済みの名前だけをローカルで照合する。
  const local = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return entries
      .filter((e) => e.name.toLowerCase().includes(q))
      .map((e) => ({ path: e.path, name: e.name, isDirectory: e.isDirectory }));
  }, [entries, query]);

  // 再帰検索と名前検索で重複したファイルを除く。
  const results = useMemo(() => {
    const seen = new Set(local.map((h) => h.path));
    return [...local, ...deep.filter((h) => !seen.has(h.path) || h.line !== undefined)];
  }, [local, deep]);

  useEffect(() => { setCursor(0); }, [query]);

  // キー操作で選択した行を表示範囲内に保つ。
  useEffect(() => {
    listRef.current?.children[cursor]?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  useEffect(() => {
    const offHits = window.api.onSearchHits((id, hits) => {
      if (id === searchId.current) setDeep((prev) => [...prev, ...hits]);
    });
    const offDone = window.api.onSearchDone((id, d) => {
      if (id !== searchId.current) return;
      searchId.current = null;
      setRunning(false);
      setDone(d);
    });
    return () => { offHits(); offDone(); };
  }, []);

  // 検索を閉じるときは実行中の ripgrep も止める。
  useEffect(() => () => { if (searchId.current) window.api.searchCancel(searchId.current); }, []);

  const runDeep = async () => {
    const q = query.trim();
    if (!q) return;
    if (searchId.current) window.api.searchCancel(searchId.current);
    setDeep([]);
    setDone(null);
    setRunning(true);
    searchId.current = await window.api.searchStart({
      root: dir,
      query: q,
      content: true,
      regex: false,
      caseSensitive: false,
      // 検索範囲は表示モードに合わせる。
      includeIgnored: mode === 'developer',
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, Math.max(results.length - 1, 0)));
      return;
    }
    if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      // 選択行があれば Enter で開き、なければ再帰検索する。
      if (cursor > 0 && results[cursor]) onOpen(results[cursor]);
      else if (results.length && cursor === 0 && deep.length) onOpen(results[0]);
      else runDeep();
    }
  };

  const status = () => {
    if (running) return `検索中… ${deep.length}`;
    if (done && !done.ok && done.kind === 'norg') return '名前のみ — 検索ツールが見つかりません';
    if (done && !done.ok && done.kind === 'badpattern') return '無効なパターン';
    if (done && !done.ok && done.kind === 'error') return done.reason;
    if (done?.ok && done.truncated) return `${results.length}+ (途中で停止)`;
    if (query.trim()) return `${results.length}`;
    return '';
  };

  return (
    <div className="search-overlay" onKeyDown={onKeyDown}>
      <div className="search-box">
        <input
          ref={inputRef}
          className="search-input"
          placeholder="このフォルダーを検索"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
        <span className="search-status">{status()}</span>
        <button className="search-close" title="閉じる (Esc)" aria-label="閉じる (Esc)" onClick={onClose}><Icon name="close" size={12} /></button>
      </div>

      {query.trim() && (
        <ul className="search-results" ref={listRef}>
          {results.length === 0 && !running && (
            <li className="empty">
              {done ? '一致する項目はありません' : '名前に一致する項目はありません — Enter キーでファイルの中身を検索します'}
            </li>
          )}
          {results.map((h, i) => (
            <li
              key={`${h.path}:${h.line ?? ''}`}
              className={['search-row', i === cursor ? 'active' : ''].join(' ').trim()}
              onMouseEnter={() => setCursor(i)}
              onClick={() => onOpen(h)}
            >
              <span className="search-name">
                <ShellIcon path={h.path} directory={h.isDirectory} /> {h.name}
                {h.line !== undefined && <span className="search-line">:{h.line}</span>}
              </span>
              {h.preview
                ? <span className="search-preview">{h.preview}</span>
                : <span className="search-path">{relative(dir, h.path)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 共通の先頭部分を省き、検索元からの相対パスを表示する。 */
function relative(root: string, p: string): string {
  const r = root.endsWith('\\') ? root : `${root}\\`;
  return p.toLowerCase().startsWith(r.toLowerCase()) ? p.slice(r.length) : p;
}
