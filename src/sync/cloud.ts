import { plannerFromRecords, payloadsFromData, stableStringify } from './records'
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  runTransaction,
  type Unsubscribe,
} from 'firebase/firestore'
import { db } from '../firebaseApp'
import type { SyncRecord } from './types'
import { mergeRecovery, sanitizeRecovery } from '../recovery'
import { mergeConcurrentRecord } from './reconcile'
import { assertClientWritable, CLIENT_VERSION, SCHEMA_VERSION } from '../clientGuard'
import { flushSnapshots } from '../snapshots'
import type { RecoveryBook } from '../recovery'

function recordsCol(uid: string) {
  return collection(db, 'users', uid, 'records')
}

function fromDoc(key: string, value: Record<string, unknown>): SyncRecord {
  return {
    key,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
    deleted: value.deleted === true,
    payload: value.deleted === true ? null : (value.payload ?? null),
    ...(typeof value.clientVersion === 'number' ? { clientVersion: value.clientVersion } : {}),
    ...(value.itemTimes && typeof value.itemTimes === 'object' && !Array.isArray(value.itemTimes)
      ? { itemTimes: value.itemTimes as Record<string, number> } : {}),
  }
}

export async function readCloudRecords(uid: string): Promise<SyncRecord[]> {
  const snap = await getDocs(recordsCol(uid))
  return snap.docs.map((entry) => fromDoc(entry.id, entry.data() as Record<string, unknown>))
}

export function listenCloudRecords(
  uid: string,
  onRecords: (records: SyncRecord[], pending: boolean) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    recordsCol(uid),
    (snap) => {
      onRecords(
        snap.docs.map((entry) => fromDoc(entry.id, entry.data() as Record<string, unknown>)),
        snap.metadata.hasPendingWrites,
      )
    },
    (error) => onError(error),
  )
}

let writeChain: Promise<unknown> = Promise.resolve()

export type CloudWriteResult = { records: SyncRecord[]; conflicts: RecoveryBook }

export async function writeCloudRecords(uid: string, records: SyncRecord[], recovery?: RecoveryBook): Promise<CloudWriteResult> {
  const task = writeChain.then(() => writeNow(uid, records, recovery))
  writeChain = task.catch(() => {})
  return task
}

async function writeNow(uid: string, records: SyncRecord[], recovery?: RecoveryBook): Promise<CloudWriteResult> {
  assertClientWritable()
  await flushSnapshots()
  const output: CloudWriteResult = { records: [], conflicts: {} }
  if (!records.length) return output
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Offline: changes are saved on this device and will sync when reconnected.')
  }
  // Publish tombstones first so another device cannot mistake a deletion for a missing item.
  const recoveryRecords = records.filter((r) => r.key === 'recovery')
  const others = records.filter((r) => r.key !== 'recovery')
  const chunks: SyncRecord[][] = recoveryRecords.length ? [recoveryRecords] : []
  for (let i = 0; i < others.length; i += 100) chunks.push(others.slice(i, i + 100))

  for (const chunk of chunks) {
    const committed = await runTransaction(db, async (transaction) => {
      assertClientWritable()
      const refs = chunk.map((record) => doc(db, 'users', uid, 'records', record.key))
      const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)))
      const writes: Array<{ index: number; record: SyncRecord }> = []
      const actual: SyncRecord[] = []
      let conflicts: RecoveryBook = {}
      for (let i = 0; i < chunk.length; i++) {
        const local = chunk[i]!
        const snap = snapshots[i]!
        const remote = snap.exists() ? fromDoc(local.key, snap.data() as Record<string, unknown>) : undefined
        assertClientWritable(remote?.clientVersion)
        if (local.deleted) continue // whole-period deletion is never propagated
        let result = local
        if (remote && !remote.deleted) {
          if (stableStringify(remote.payload) === stableStringify(local.payload)) {
            actual.push(remote)
            continue
          }
          const unchangedSinceRead = local.baseUpdatedAt !== undefined && local.baseUpdatedAt === remote.updatedAt &&
            (!local.hasBase || stableStringify(payloadsFromData(plannerFromRecords([remote], '').data)[local.key] ?? null) ===
              stableStringify(local.basePayload ?? null))
          if (!unchangedSinceRead) {
            const merged = mergeConcurrentRecord(local, remote, recovery)
            result = merged.record
            conflicts = mergeRecovery(conflicts, merged.conflicts) ?? {}
          }
        }
        writes.push({ index: i, record: result })
        actual.push(result)
      }

      // Preserve losing edits in Trash atomically with the merged cloud data.
      const recoveryRef = doc(db, 'users', uid, 'records', 'recovery')
      let recoveryWrite: SyncRecord | undefined
      if (Object.keys(conflicts).length) {
        const snap = await transaction.get(recoveryRef)
        const current = snap.exists() ? fromDoc('recovery', snap.data() as Record<string, unknown>) : undefined
        assertClientWritable(current?.clientVersion)
        const existing: RecoveryBook = { ...(recovery ?? {}), ...((current?.payload as RecoveryBook | null) ?? {}) }
        // Add only new conflict markers; never replace a marker restored by the user.
        const added: RecoveryBook = {}
        for (const [key, marker] of Object.entries(conflicts)) if (!existing[key]) added[key] = marker
        const book = { ...(sanitizeRecovery(current?.payload) ?? {}), ...added }
        const combined = mergeRecovery(mergeRecovery(undefined, recovery), book) ?? book
        recoveryWrite = {
          key: 'recovery',
          updatedAt: Math.max(Date.now(), (current?.updatedAt ?? 0) + 1),
          deleted: false,
          payload: combined,
        }
      }

      const write = (ref: typeof recoveryRef, record: SyncRecord) => {
        transaction.set(ref, {
          updatedAt: record.updatedAt,
          deleted: false,
          payload: JSON.parse(JSON.stringify(record.payload ?? null)),
          clientVersion: CLIENT_VERSION,
          schemaVersion: SCHEMA_VERSION,
          ...(record.itemTimes ? { itemTimes: record.itemTimes } : {}),
        })
      }
      for (const { index, record } of writes) write(refs[index]!, record)
      if (recoveryWrite) write(recoveryRef, recoveryWrite)
      return { actual, conflicts }
    })
    output.records.push(...committed.actual)
    Object.assign(output.conflicts, committed.conflicts)
  }
  return output
}
