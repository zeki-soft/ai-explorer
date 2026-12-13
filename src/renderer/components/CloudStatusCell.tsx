import type { CloudItemStatus, CloudStatus } from '../../shared/cloudstatus'
import { Icon, type IconName } from './Icon'

const statusIcons: Record<CloudStatus, { label: string; icon: IconName }> = {
  online: { label: 'オンライン専用', icon: 'cloud' },
  local: { label: 'このデバイスで利用可能', icon: 'check' },
  pinned: { label: 'このデバイス上で常に保持する', icon: 'check' },
  pending: { label: '同期保留中', icon: 'sync' },
  syncing: { label: '同期中', icon: 'sync' },
  paused: { label: '同期一時停止中', icon: 'pause' },
  error: { label: '同期エラー', icon: 'close' },
}

export function cloudStatusLabel(item: CloudItemStatus | undefined) {
  return [item?.status && statusIcons[item.status].label, item?.shared && '共有中'].filter(Boolean).join('、')
}

export function CloudStatusCell({ item }: { item?: CloudItemStatus }) {
  const label = cloudStatusLabel(item)
  return (
    <span className="cloud-status" data-col="status" title={label || undefined}>
      {label && <span className="cloud-status-icons" role="img" aria-label={label}>
        {item?.status && <span className={`cloud-mark cloud-${item.status}`}>
          <Icon name={statusIcons[item.status].icon} size={item.status === 'error' || item.status === 'pinned' || item.status === 'local' ? 10 : 16} />
        </span>}
        {item?.shared && <Icon name="people" size={16} />}
      </span>}
    </span>
  )
}
