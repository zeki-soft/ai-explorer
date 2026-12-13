import { useState } from 'react';
import { winBasename } from '../../shared/pathutil';
import { Icon } from './Icon';
import { Breadcrumb } from './Breadcrumb';

export function NavBar({ cwd, parent, canBack, canForward, onBack, onForward, onRefresh, onSearch, onNavigate }: {
  cwd: string;
  parent?: string;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onSearch: () => void;
  onRefresh: () => void;
  onNavigate: (p: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);

  const commit = async () => {
    const p = (editing ?? '').trim();
    setEditing(null);
    if (!p || p === cwd) return;
    // 存在確認の失敗も移動不可として扱う。
    const exists = await window.api.fsExists(p).catch(() => false);
    if (exists) onNavigate(p);
  };

  return (
    <div className="navbar">
      <button className="nav-btn" title="戻る (Alt+Left)" disabled={!canBack} onClick={onBack}><Icon name="back" /></button>
      <button className="nav-btn" title="進む (Alt+Right)" disabled={!canForward} onClick={onForward}><Icon name="forward" /></button>
      <button className="nav-btn" title="上へ (Alt+Up)" disabled={!parent} onClick={() => parent && onNavigate(parent)}><Icon name="up" /></button>
      <button className="nav-btn" title="最新の情報に更新 (F5)" onClick={onRefresh}><Icon name="refresh" /></button>
      {editing !== null ? (
        <input
          className="address-input"
          aria-label="アドレス"
          onFocus={e => e.currentTarget.select()}
          autoFocus
          value={editing}
          onChange={(e) => setEditing(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); }
          }}
        />
      ) : (
        <div className="address" onClick={(e) => { if (e.target === e.currentTarget) setEditing(cwd); }}>
          <Icon name="desktop" />
          <Breadcrumb cwd={cwd} onNavigate={onNavigate} />
        </div>
      )}
      <button className="search-trigger" onClick={onSearch} title="このフォルダーを検索 (Ctrl+F)">
        <span>{winBasename(cwd) || cwd} を検索</span><Icon name="search" />
      </button>
    </div>
  );
}
