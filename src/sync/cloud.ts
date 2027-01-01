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
import { mergeById } from '../recovery'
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

function mergeRecord(local: SyncRecord, remote: SyncRecord, recovery?: RecoveryBook): SyncRecord {
  const l = plannerFromRecords([local], '').data
  const r = plannerFromRecords([remote], '').data
  if (recovery) l.recovery = recovery
  const merged = mergeById(l, r, (side) => side === 'local' ? local.updatedAt : remote.updatedAt)
  const payload = payloadsFromData(merged)[local.key]
  return {
    key: local.key,
    updatedAt: Math.max(Date.now(), local.updatedAt + 1, remote.updatedAt + 1),
    deleted: false,
    payload: payload ?? local.payload,
  }
}

let writeChain: Promise<void> = Promise.resolve()

export async function writeCloudRecords(uid: string, records: SyncRecord[], recovery?: RecoveryBook): Promise<void> {
  const task = writeChain.then(() => writeNow(uid, records, recovery))
  writeChain = task.catch(() => {})
  return task
}

async function writeNow(uid: string, records: SyncRecord[], recovery?: RecoveryBook): Promise<void> {
  assertClientWritable()
  await flushSnapshots()
  if (!records.length) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Offline: changes are saved on this device and will sync when reconnected.')
  }
  // Publish tombstones first so another device cannot mistake a deletion for a missing item.
  const recoveryRecords = records.filter((r) => r.key === 'recovery')
  const others = records.filter((r) => r.key !== 'recovery')
  const chunks: SyncRecord[][] = recoveryRecords.length ? [recoveryRecords] : []
  for (let i = 0; i < others.length; i += 100) chunks.push(others.slice(i, i + 100))

  for (const chunk of chunks) {
    await runTransaction(db, async (transaction) => {
      assertClientWritable()
      const refs = chunk.map((record) => doc(db, 'users', uid, 'records', record.key))
      const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)))
      const writes: Array<{ index: number; record: SyncRecord }> = []
      for (let i = 0; i < chunk.length; i++) {
        const local = chunk[i]!
        const snap = snapshots[i]!
        const remote = snap.exists() ? fromDoc(local.key, snap.data() as Record<string, unknown>) : undefined
        assertClientWritable(remote?.clientVersion)
        if (local.deleted) continue // whole-period deletion is never propagated
        let result = local
        if (remote && !remote.deleted) {
          if (stableStringify(remote.payload) === stableStringify(local.payload)) continue
          const unchangedSinceRead = local.baseUpdatedAt !== undefined && local.baseUpdatedAt === remote.updatedAt
          if (!unchangedSinceRead) {
            result = mergeRecord(local, remote, recovery)
          }
        }
        writes.push({ index: i, record: result })
      }
      for (const { index, record } of writes) {
        transaction.set(refs[index]!, {
          updatedAt: record.updatedAt,
          deleted: false,
          payload: JSON.parse(JSON.stringify(record.payload ?? null)),
          clientVersion: CLIENT_VERSION,
          schemaVersion: SCHEMA_VERSION,
        })
      }
    })
  }
}

