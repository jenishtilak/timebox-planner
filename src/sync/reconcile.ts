import type { PlannerData } from '../types'
import { payloadsFromData, plannerFromRecords, recordsFromData, stableStringify } from './records'
import type { StampMap, SyncRecord } from './types'
import { mergeById } from '../recovery'
import { assertClientWritable } from '../clientGuard'

export function reconcileRecords(
  data: PlannerData,
  stamps: StampMap,
  remoteRecords: SyncRecord[],
  now: number,
): { data: PlannerData; stamps: StampMap; uploads: SyncRecord[]; changed: boolean } {
  for (const record of remoteRecords) assertClientWritable(record.clientVersion)

  const localRecords = recordsFromData(data, stamps, now)
  const localByKey = new Map(localRecords.map((r) => [r.key, r]))
  const remoteByKey = new Map(remoteRecords.map((r) => [r.key, r]))
  const built = plannerFromRecords(remoteRecords, data.settings.nvidiaProxyUrl)
  const remote = { ...built.data }
  if (!built.present.has('settings')) remote.settings = data.settings
  if (!built.present.has('categories')) remote.categories = []
  if (!built.present.has('habits')) remote.habits = []

  const remotePayloads = payloadsFromData(remote)
  const localPayloads = payloadsFromData(data)

  // Fast path: identical content needs no merge or upload.
  const allKeys = new Set([...Object.keys(localPayloads), ...Object.keys(remotePayloads)])
  let identical = true
  for (const key of allKeys) {
    if (stableStringify(localPayloads[key] ?? null) !== stableStringify(remotePayloads[key] ?? null)) { identical = false; break }
  }

  const merged = identical ? data : mergeById(data, remote, (side, key) => {
    return side === 'local' ? (localByKey.get(key)?.updatedAt ?? 0) : (remoteByKey.get(key)?.updatedAt ?? 0)
  }, now)

  const next = identical ? data : { ...merged }
  const mergedPayloads = payloadsFromData(next)
  const nextStamps: StampMap = { ...stamps }
  const uploads: SyncRecord[] = []
  let changed = false

  for (const key of new Set([...allKeys, ...Object.keys(mergedPayloads)])) {
    const payload = mergedPayloads[key]
    if (payload === undefined) continue
    const l = localByKey.get(key)
    const r = remoteByKey.get(key)
    const serialized = stableStringify(payload)
    if (stableStringify(localPayloads[key] ?? null) !== serialized) changed = true

    const remoteSame = !!r && !r.deleted && (
      stableStringify(remotePayloads[key] ?? null) === serialized ||
      stableStringify(r.payload) === serialized
    )
    if (remoteSame && r) {
      nextStamps[key] = { updatedAt: r.updatedAt, deleted: false }
      continue
    }
    const localTime = l?.updatedAt ?? 0
    const remoteTime = r?.updatedAt ?? 0
    let updatedAt: number
    if (!r) updatedAt = localTime || now
    else if (l && !l.deleted && stableStringify(localPayloads[key] ?? null) === serialized && localTime > remoteTime) updatedAt = localTime
    else updatedAt = Math.max(now, localTime + 1, remoteTime + 1)
    nextStamps[key] = { updatedAt, deleted: false }
    uploads.push({ key, updatedAt, deleted: false, payload, ...(r ? { baseUpdatedAt: r.updatedAt } : {}) })
  }

  // Remove stale local deletion stamps only when the record was retained by the union.
  return { data: changed ? next : data, stamps: nextStamps, uploads, changed }
}

/** Select records whose content differs from the last known cloud state. */
export function changedCloudRecords(records: SyncRecord[], known: Map<string, SyncRecord>): SyncRecord[] {
  return records.filter((record) => {
    const previous = known.get(record.key)
    if (!previous) return true
    if (record.deleted && !previous.deleted) return false // never delete a whole period implicitly
    if (record.deleted && previous.deleted) return false
    return previous.deleted || stableStringify(previous.payload) !== stableStringify(record.payload)
  })
}
