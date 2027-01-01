export type SyncStatus = 'signed-out' | 'syncing' | 'synced' | 'offline'

export type ItemTimes = Record<string, number>

export type SyncRecord = {
  key: string
  updatedAt: number
  deleted: boolean
  payload: unknown
  clientVersion?: number
  baseUpdatedAt?: number
  itemTimes?: ItemTimes
  hasBase?: boolean
  basePayload?: unknown
  baseItemTimes?: ItemTimes
}

export type Stamp = {
  updatedAt: number
  deleted: boolean
  hasBase?: boolean
  base?: unknown
  itemTimes?: ItemTimes
  baseTime?: number
  sent?: { payload: unknown; updatedAt: number }
}

export type StampMap = Record<string, Stamp>

export type SyncUser = {
  uid: string
  email: string
}
