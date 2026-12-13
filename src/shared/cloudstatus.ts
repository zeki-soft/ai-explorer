export type CloudStatus = 'online' | 'local' | 'pinned' | 'pending' | 'syncing' | 'paused' | 'error'

export interface CloudItemStatus {
  status?: CloudStatus
  shared?: boolean
}

export type CloudFolderStatus = [name: string, item: CloudItemStatus][]
