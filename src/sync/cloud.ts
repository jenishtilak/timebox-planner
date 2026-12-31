import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore'
import { db } from '../firebaseApp'
import type { SyncRecord } from './types'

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

export async function writeCloudRecords(uid: string, records: SyncRecord[]): Promise<void> {
  for (let index = 0; index < records.length; index += 400) {
    const batch = writeBatch(db)
    for (const record of records.slice(index, index + 400)) {
      batch.set(doc(db, 'users', uid, 'records', record.key), {
        updatedAt: record.updatedAt,
        deleted: record.deleted,
        payload: record.deleted ? null : JSON.parse(JSON.stringify(record.payload ?? null)),
      })
    }
    await batch.commit()
  }
}
