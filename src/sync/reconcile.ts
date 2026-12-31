import type { PlannerData } from '../types'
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

  return { data: next, stamps: nextStamps, uploads, changed }
}
