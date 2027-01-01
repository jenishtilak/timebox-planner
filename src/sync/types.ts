export type SyncStatus = 'signed-out' | 'syncing' | 'synced' | 'offline'

export type SyncRecord = {
  key: string
  updatedAt: number
  deleted: boolean
  payload: unknown
  clientVersion?: number
  baseUpdatedAt?: number
}

export type Stamp = {
  updatedAt: number
  deleted: boolean
}

export type StampMap = Record<string, Stamp>

export type SyncUser = {
  uid: string
  email: string
}
