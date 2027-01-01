import { stableStringify } from './records'
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  runTransaction,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore'
import { db } from '../firebaseApp'
import type { SyncRecord } from './types'
import { mergePlaces, sanitizePlaces } from '../places'

function recordsCol(uid: string) {
  return collection(db, 'users', uid, 'records')
}

function fromDoc(key: string, value: Record<string, unknown>): SyncRecord {
  return {
    key,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
    deleted: value.deleted === true,
    payload: value.deleted === true ? null : (value.payload ?? null),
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

async function writePlaces(uid: string, record: SyncRecord): Promise<void> {
  const local = record.deleted ? undefined : sanitizePlaces(record.payload)
  const ref = doc(db, 'users', uid, 'records', record.key)
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref)
    const data = snapshot.exists() ? snapshot.data() : undefined
    const remoteRecord = data ? fromDoc(record.key, data) : undefined
    const remote = remoteRecord && !remoteRecord.deleted ? sanitizePlaces(remoteRecord.payload) : undefined
    const merged = mergePlaces(local, remote)
    if (!merged) {
      transaction.set(ref, { updatedAt: record.updatedAt, deleted: true, payload: null })
      return
    }
    const remoteExists = !!remoteRecord
    const sameAsLocal = !!local && stableStringify(merged) === stableStringify(local)
    const updatedAt = sameAsLocal && remoteRecord && record.updatedAt >= remoteRecord.updatedAt
      ? record.updatedAt
      : remoteExists && remote && stableStringify(merged) === stableStringify(remote)
        ? remoteRecord!.updatedAt
        : Math.max(record.updatedAt, (remoteRecord?.updatedAt ?? 0) + 1, Date.now())
    transaction.set(ref, {
      updatedAt,
      deleted: false,
      payload: JSON.parse(JSON.stringify(merged)),
    })
  })
}

export async function writeCloudRecords(uid: string, records: SyncRecord[]): Promise<void> {
  const places = records.find((record) => record.key === 'places')
  const others = records.filter((record) => record.key !== 'places')
  for (let index = 0; index < others.length; index += 400) {
    const batch = writeBatch(db)
    for (const record of others.slice(index, index + 400)) {
      batch.set(doc(db, 'users', uid, 'records', record.key), {
        updatedAt: record.updatedAt,
        deleted: record.deleted,
        payload: record.deleted ? null : JSON.parse(JSON.stringify(record.payload ?? null)),
      })
    }
    await batch.commit()
  }
  if (places) await writePlaces(uid, places)
}
