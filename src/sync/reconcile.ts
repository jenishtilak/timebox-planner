import type { PlannerData } from '../types'
import { payloadsFromData, plannerFromRecords, recordsFromData, stableStringify } from './records'
import type { ItemTimes, Stamp, StampMap, SyncRecord } from './types'
import { mergeById } from '../recovery'
import { assertClientWritable } from '../clientGuard'
import { itemsInRecord, mergeWithBases, same } from './threeWay'

export function remoteItemTimes(key: string, remote: SyncRecord, remotePayload: unknown, base?: unknown, previous?: ItemTimes, localFallback?: number): ItemTimes | undefined {
  const items = itemsInRecord(key, remotePayload)
  if (remote.itemTimes) return remote.itemTimes
  if (!items.size) return undefined
  const old = itemsInRecord(key, base)
  const out: ItemTimes = {}
  for (const [id, item] of items) {
    out[id] = base !== undefined && old.has(id) && same(old.get(id), item)
      ? (previous?.[id] ?? localFallback ?? remote.updatedAt)
      : remote.updatedAt
  }
  return out
}

export function mergedItemTimes(
  key: string,
  base: unknown,
  local: unknown,
  remote: unknown,
  merged: unknown,
  lt: number,
  rt: number,
  localTimes?: ItemTimes,
  remoteTimes?: ItemTimes,
): ItemTimes | undefined {
  const b = itemsInRecord(key, base)
  const l = itemsInRecord(key, local)
  const r = itemsInRecord(key, remote)
  const m = itemsInRecord(key, merged)
  const keys = new Set([...l.keys(), ...r.keys(), ...m.keys()])
  if (!keys.size) return undefined
  const out: ItemTimes = {}
  for (const id of keys) {
    const a = localTimes?.[id] ?? lt
    const z = remoteTimes?.[id] ?? rt
    let value: number
    if (same(l.get(id), r.get(id))) value = Math.max(a, z)
    else if (base !== undefined && same(l.get(id), b.get(id))) value = z
    else if (base !== undefined && same(r.get(id), b.get(id))) value = a
    else if (m.has(id) && same(m.get(id), l.get(id))) value = Math.max(a, z)
    else if (m.has(id) && same(m.get(id), r.get(id))) value = Math.max(a, z)
    else value = Math.max(a, z)
    if (m.has(id)) out[id] = value
  }
  return out
}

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

  const bases = new Map<string, unknown>()
  const localInfo = new Map<string, { updatedAt: number; itemTimes?: ItemTimes }>()
  const remoteInfo = new Map<string, { updatedAt: number; itemTimes?: ItemTimes }>()

  for (const key of allKeys) {
    const stamp = stamps[key]
    const l = localByKey.get(key)
    const r = remoteByKey.get(key)
    if (l) localInfo.set(key, { updatedAt: l.updatedAt, ...(stamp?.itemTimes ? { itemTimes: stamp.itemTimes } : {}) })
    if (r && !r.deleted && remotePayloads[key] !== undefined) {
      const base = stamp?.hasBase ? stamp.base : undefined
      if (key !== 'recovery' && base !== undefined) bases.set(key, base)
      const times = remoteItemTimes(key, r, remotePayloads[key], base, stamp?.itemTimes, stamp?.baseTime)
      remoteInfo.set(key, { updatedAt: r.updatedAt, ...(times ? { itemTimes: times } : {}) })
    }
  }

  let merged: PlannerData
  if (identical) merged = data
  else {
    const legacy = mergeById(data, remote, (side, key) => {
      return side === 'local' ? (localByKey.get(key)?.updatedAt ?? 0) : (remoteByKey.get(key)?.updatedAt ?? 0)
    }, now)
    merged = mergeWithBases({ legacy, local: data, remote, bases, localTimes: localInfo, remoteTimes: remoteInfo, now }).data
  }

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

    const li = localInfo.get(key), ri = remoteInfo.get(key)
    let itemTimes: ItemTimes | undefined = stamps[key]?.itemTimes
    if (ri) {
      itemTimes = mergedItemTimes(
        key, bases.get(key), localPayloads[key], remotePayloads[key], payload,
        li?.updatedAt ?? 0, ri.updatedAt, li?.itemTimes, ri.itemTimes,
      )
    }
    const metadata: Partial<Stamp> = {}
    if (itemTimes) metadata.itemTimes = itemTimes
    if (r && !r.deleted && key !== 'recovery' && remotePayloads[key] !== undefined) {
      metadata.hasBase = true
      const previous = stamps[key]
      metadata.base = previous?.hasBase && same(previous.base, remotePayloads[key]) ? previous.base : remotePayloads[key]
      metadata.baseTime = r.updatedAt
    } else if (stamps[key]?.hasBase) {
      metadata.hasBase = true
      metadata.base = stamps[key]!.base
      if (stamps[key]!.baseTime !== undefined) metadata.baseTime = stamps[key]!.baseTime
    }

    if (remoteSame && r) {
      nextStamps[key] = { updatedAt: r.updatedAt, deleted: false, ...metadata }
      continue
    }
    const localTime = l?.updatedAt ?? 0
    const remoteTime = r?.updatedAt ?? 0
    let updatedAt: number
    if (!r) updatedAt = localTime || now
    else if (l && !l.deleted && stableStringify(localPayloads[key] ?? null) === serialized && localTime > remoteTime) updatedAt = localTime
    else updatedAt = Math.max(now, localTime + 1, remoteTime + 1)
    nextStamps[key] = { updatedAt, deleted: false, ...metadata }

    uploads.push({
      key, updatedAt, deleted: false, payload,
      ...(itemTimes ? { itemTimes } : {}),
      ...(r ? { baseUpdatedAt: r.updatedAt } : {}),
      ...(r && !r.deleted && key !== 'recovery' && remotePayloads[key] !== undefined
        ? { hasBase: true, basePayload: remotePayloads[key], ...(ri?.itemTimes ? { baseItemTimes: ri.itemTimes } : {}) }
        : {}),
    })
  }

  // Remove stale local deletion stamps only when the record was retained by the union.
  return { data: changed ? next : data, stamps: nextStamps, uploads, changed }
}

/** Merge a pending upload with a cloud record that changed before the transaction committed. */
export function mergeConcurrentRecord(
  local: SyncRecord,
  remote: SyncRecord,
  recovery?: import('../recovery').RecoveryBook,
): { record: SyncRecord; conflicts: import('../recovery').RecoveryBook } {
  const l = plannerFromRecords([local], '').data
  const r = plannerFromRecords([remote], '').data
  if (recovery) l.recovery = recovery
  const legacy = mergeById(l, r, (side) => side === 'local' ? local.updatedAt : remote.updatedAt)
  const lp = payloadsFromData(l)[local.key]
  const rp = payloadsFromData(r)[local.key]
  const bases = new Map<string, unknown>()
  if (local.hasBase && local.basePayload !== undefined && local.key !== 'recovery') bases.set(local.key, local.basePayload)
  const rt = remoteItemTimes(local.key, remote, rp, local.basePayload, local.baseItemTimes, local.baseUpdatedAt)
  const result = mergeWithBases({
    legacy, local: l, remote: r, bases,
    localTimes: new Map([[local.key, { updatedAt: local.updatedAt, ...(local.itemTimes ? { itemTimes: local.itemTimes } : {}) }]]),
    remoteTimes: new Map([[local.key, { updatedAt: remote.updatedAt, ...(rt ? { itemTimes: rt } : {}) }]]),
    now: Date.now(),
  })
  const payload = payloadsFromData(result.data)[local.key] ?? local.payload
  const itemTimes = mergedItemTimes(local.key, local.basePayload, lp, rp, payload, local.updatedAt, remote.updatedAt, local.itemTimes, rt)
  return {
    record: {
      key: local.key,
      updatedAt: Math.max(Date.now(), local.updatedAt + 1, remote.updatedAt + 1),
      deleted: false,
      payload,
      ...(itemTimes ? { itemTimes } : {}),
    },
    conflicts: result.conflicts,
  }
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
