import type { FileMode } from '../../shared/types'

export function StatusBar({
  count,
  selected,
  mode,
  onToggleMode,
}: {
  count: number
  selected: number
  mode: FileMode
  onToggleMode(): void
}) {
  const dev = mode === 'developer'
  return (
    <div className="statusbar">
      <span>{count} 個の項目</span>
      {selected > 0 && <span>{selected} 個を選択</span>}
      <button
        className={`mode-toggle${dev ? ' mode-toggle--dev' : ''}`}
        onClick={onToggleMode}
        title={
          dev
            ? '開発者モード: 隠しファイルを表示し、危険な操作を許可しています。クリックするとエクスプローラーモードに切り替えます。'
            : 'エクスプローラーモード: 隠しファイルとシステムパスを保護しています。クリックすると開発者モードに切り替えます。'
        }
      >
        {dev ? '開発者' : 'エクスプローラー'}
      </button>
    </div>
  )
}
