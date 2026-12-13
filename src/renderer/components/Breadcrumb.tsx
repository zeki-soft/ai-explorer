import { Icon } from './Icon';
import { crumbs } from '../../shared/pathutil';

export function Breadcrumb({ cwd, onNavigate }: { cwd: string; onNavigate: (p: string) => void }) {
  return (
    <div className="breadcrumb">
      {crumbs(cwd).map((c, i) => (
        <button type="button" key={i} className="crumb" title={c.path} onClick={() => onNavigate(c.path)}>
          <Icon name="right" size={12} /><span>{c.label.replace(/[\\/]$/, '') || '/'}</span>
        </button>
      ))}
    </div>
  );
}
