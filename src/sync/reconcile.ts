import { migratePriorityHierarchy } from '../priorityHierarchy'
import type { PlannerData } from '../types'
import { mergePlaces, sanitizePlaces } from '../places'
import { applyRecord, chooseRecord, recordsFromData, stableStringify } from './records'
import type { StampMap, SyncRecord } from './types'

export function reconcileRecords(
  data: PlannerData,
  stamps: StampMap,
  remoteRecords: SyncRecord[],
  now: number,
): { data: PlannerData; stamps: StampMap; uploads: SyncRecord[]; changed: boolean } {
  const localRecords = recordsFromData(data, stamps, now)
  const localByKey = new Map(localRecords.map((record) => [record.key, record]))
  const remoteByKey = new Map(remoteRecords.map((record) => [record.key, record]))
  const keys = new Set([...localByKey.keys(), ...remoteByKey.keys()])
  let next = data
  const nextStamps: StampMap = { ...stamps }
  const uploads: SyncRecord[] = []
  let changed = false

  for (const key of keys) {
    const local = localByKey.get(key)
    const remote = remoteByKey.get(key)
    // Places are a shared collection: concurrent additions survive, explicit deletions use tombstones.
    if (key === 'places' && local && remote) {
      const localPlaces = local.deleted ? undefined : sanitizePlaces(local.payload)
      const remotePlaces = remote.deleted ? undefined : sanitizePlaces(remote.payload)
      if (localPlaces || remotePlaces) {
        const merged = mergePlaces(localPlaces, remotePlaces)!
        const serialized = stableStringify(merged)
        const localSame = !local.deleted && !!localPlaces && stableStringify(localPlaces) === serialized
        const remoteSame = !remote.deleted && !!remotePlaces && stableStringify(remotePlaces) === serialized
        if (localSame && remoteSame) {
          nextStamps[key] = { updatedAt: Math.max(local.updatedAt, remote.updatedAt), deleted: false }
          continue
        }
        if (remoteSame) {
          next = { ...next, places: merged }
          nextStamps[key] = { updatedAt: remote.updatedAt, deleted: false }
          changed = true
          continue
        }
        // Keep the upload newer than the remote copy even when another device's clock is ahead.
        const updatedAt = localSame && local.updatedAt > remote.updatedAt
          ? local.updatedAt
          : Math.max(now, local.updatedAt + 1, remote.updatedAt + 1)
        const upload: SyncRecord = { key, updatedAt, deleted: false, payload: merged }
        if (!localSame) {
          next = { ...next, places: merged }
          changed = true
        }
        nextStamps[key] = { updatedAt, deleted: false }
        uploads.push(upload)
        continue
      }
    }
    const winner = chooseRecord(local, remote)
    if (winner === 'remote' && remote) {
      next = applyRecord(next, remote)
      nextStamps[key] = { updatedAt: remote.updatedAt, deleted: remote.deleted }
      changed = true
      continue
    }
    if (winner === 'local' && local) {
      if (!remote || remote.updatedAt < local.updatedAt || stableStringify(remote.payload) !== stableStringify(local.payload) || remote.deleted !== local.deleted) {
        uploads.push(local)
      }
      nextStamps[key] = { updatedAt: local.updatedAt, deleted: local.deleted }
    }
  }

  const migrated = migratePriorityHierarchy(next)
  return { data: migrated, stamps: nextStamps, uploads, changed: changed || migrated !== next }
}
