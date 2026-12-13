import { useEffect, useRef, useState } from 'react';
import { winDirname } from '../../shared/pathutil';
import type { RecentFolder } from '../../shared/types';
import logo from '../../../img/icon.png';
import { Icon } from './Icon';

const RECENT_LIMIT = 5;

/** #21 表示中のワークスペースにタブがないときの開始画面。 */
export function StartScreen({ spaceName, onNewTab, onOpenFolder, onOpenClaude, onOpenCodex }: {
  spaceName: string;
  onNewTab(): void;
  onOpenFolder(path: string): void;
  onOpenClaude(path: string): Promise<void>;
  onOpenCodex(path: string): Promise<void>;
}) {
  const [recent, setRecent] = useState<RecentFolder[]>([]);
  useEffect(() => {
    void window.api.recentsList().then((r) => setRecent(r.slice(0, RECENT_LIMIT)));
  }, []);

  // タブは端末の起動後に追加されるため、それまでの二度押しで複数起動しないようにする。
  const starting = useRef(false);
  const start = (open: () => Promise<void>) => {
    if (starting.current) return;
    starting.current = true;
    void open().finally(() => { starting.current = false; });
  };

  return (
    <div className="startscreen">
      <div className="startscreen-body">
        <img className="startscreen-logo" src={logo} alt="" draggable={false} />
        <h1>ワークスペース「{spaceName}」にはタブがありません</h1>
        <p>作業ごとにタブをまとめて、上のメニューから切り替えられます</p>
        <div className="startscreen-actions">
          <button className="startscreen-new" onClick={onNewTab}>＋ 新しいタブ</button>
          <span className="startscreen-keys"><kbd>Ctrl</kbd>+<kbd>T</kbd></span>
        </div>
        {recent.length > 0 && (
          <section className="startscreen-recents">
            <h2>最近使ったフォルダー</h2>
            <ul>
              {recent.map((r) => {
                const name = r.name || r.path;
                return (
                  <li key={r.path}>
                    <button className="startscreen-recent-open" title={r.path} onClick={() => onOpenFolder(r.path)}>
                      <Icon name="folder" />
                      <span className="startscreen-recent-name">{name}</span>
                      <span className="startscreen-recent-path">{winDirname(r.path)}</span>
                    </button>
                    <button className="startscreen-agent" aria-label={`${name} を Claude で開く`}
                      onClick={() => start(() => onOpenClaude(r.path))}>
                      <Icon name="claude" size={16} />Claude
                    </button>
                    <button className="startscreen-agent" aria-label={`${name} を Codex で開く`}
                      onClick={() => start(() => onOpenCodex(r.path))}>
                      <Icon name="codex" size={16} />Codex
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
