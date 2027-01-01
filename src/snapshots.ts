import { canonical } from './recovery'

export type Snapshot = {
  id: string
  at: number
  reason: string
  data: unknown
  fingerprint: string
}

const DB = 'timebox-planner-history'
const STORE = 'snapshots'
export const RECENT_SNAPSHOTS = 30
export const DAILY_SNAPSHOT_DAYS = 14

let dbPromise: Promise<IDBDatabase> | null = null
let chain: Promise<void> = Promise.resolve()
let pending = 0
let failure = ''
const listeners = new Set<() => void>()

function notify() { for (const l of listeners) l() }
export function subscribeSnapshots(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }
export function snapshotFailure() { return failure }

function dayOf(at: number): string {
  const d = new Date(at)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

export function retainedSnapshots<T extends { id: string; at: number }>(snapshots: T[], now = Date.now()): T[] {
  const sorted = [...snapshots].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))
  const keep = new Set(sorted.slice(0, RECENT_SNAPSHOTS).map((s) => s.id))
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const start = new Date(today)
  start.setDate(start.getDate() - (DAILY_SNAPSHOT_DAYS - 1))
  const daily = new Map<string, T>()
  for (const s of sorted) {
    if (s.at >= start.getTime()) daily.set(dayOf(s.at), s) // earliest snapshot of each day
  }
  for (const s of daily.values()) keep.add(s.id)
  return sorted.filter((s) => keep.has(s.id))
}

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is unavailable')); return }
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' })
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => { db.close(); dbPromise = null }
        resolve(db)
      }
      req.onerror = () => reject(req.error ?? new Error('Could not open snapshot history'))
      req.onblocked = () => reject(new Error('Snapshot history is blocked by another tab'))
    }).catch((error) => { dbPromise = null; throw error })
  }
  return dbPromise
}

function clean(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data
  const copy = { ...(data as Record<string, unknown>) }
  if (copy.settings && typeof copy.settings === 'object') {
    const settings = { ...(copy.settings as Record<string, unknown>) }
    delete settings.nvidiaProxyUrl
    copy.settings = settings
  }
  return copy
}

let counter = 0

async function put(data: unknown, reason: string): Promise<void> {
  const db = await open()
  const content = clean(data)
  const fingerprint = canonical(content)
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    const req = store.getAll()
    req.onsuccess = () => {
      const all = req.result as Snapshot[]
      const now = Date.now()
      const same = all.find((s) => s.fingerprint === fingerprint)
      let updated: Snapshot
      if (same) {
        updated = { ...same, at: now, reason }
        // Preserve the earliest copy of a day before moving a repeated state forward.
        const sameDay = all.filter((s) => dayOf(s.at) === dayOf(same.at))
        const earliest = sameDay.every((s) => s.at >= same.at)
        if (earliest && dayOf(same.at) !== dayOf(now) && now - same.at < DAILY_SNAPSHOT_DAYS * 86400000) {
          updated = { id: now + '-' + (++counter) + '-' + Math.random().toString(36).slice(2, 8), at: now, reason, data: content, fingerprint }
          // Keep the older daily copy; this is the only intentional duplicate.
        }
      } else {
        updated = { id: now + '-' + (++counter) + '-' + Math.random().toString(36).slice(2, 8), at: now, reason, data: content, fingerprint }
      }
      store.put(updated)
      const next = [...all.filter((s) => s.id !== updated.id), updated]
      const kept = new Set(retainedSnapshots(next, now).map((s) => s.id))
      for (const s of next) if (!kept.has(s.id)) store.delete(s.id)
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Could not save snapshot'))
    tx.onabort = () => reject(tx.error ?? new Error('Could not save snapshot'))
  })
}

/** Queue a snapshot synchronously; callers that overwrite persistent data await flushSnapshots(). */
export function takeSnapshot(data: unknown, reason: string): Promise<void> {
  if (!data || typeof data !== 'object') return chain
  const captured = structuredCloneSafe(clean(data))
  pending += 1
  chain = chain.then(async () => {
    try {
      await put(captured, reason)
      failure = ''
    } catch (error) {
      failure = error instanceof Error ? error.message : 'Could not save a recovery snapshot'
      // Keep an emergency copy if the separate database is unavailable.
      try {
        localStorage.setItem('timebox-planner-history-emergency', JSON.stringify({ at: Date.now(), reason, data: captured }))
      } catch {
        // The UI reports the failure.
      }
    } finally {
      pending -= 1
      notify()
    }
  })
  return chain
}

function structuredCloneSafe<T>(value: T): T {
  try { return structuredClone(value) } catch { return JSON.parse(JSON.stringify(value)) as T }
}

export async function flushSnapshots(): Promise<void> {
  let current: Promise<void>
  do {
    current = chain
    await current
  } while (pending > 0 || current !== chain)
}

export function hasPendingSnapshots(): boolean { return pending > 0 }

export async function listSnapshots(): Promise<Snapshot[]> {
  await flushSnapshots()
  let all: Snapshot[] = []
  try {
    const db = await open()
    all = await new Promise<Snapshot[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).getAll()
      req.onsuccess = () => resolve(req.result as Snapshot[])
      req.onerror = () => reject(req.error)
    })
  } catch {
    // Still offer the emergency copy.
  }
  try {
    const raw = localStorage.getItem('timebox-planner-history-emergency')
    if (raw) {
      const e = JSON.parse(raw) as { at: number; reason: string; data: unknown }
      if (e && e.data && !all.some((s) => s.fingerprint === canonical(e.data))) {
        all.push({ id: 'emergency', at: e.at, reason: e.reason, data: e.data, fingerprint: canonical(e.data) })
      }
    }
  } catch {
    // Ignore an unreadable emergency copy.
  }
  return all.sort((a, b) => b.at - a.at)
}
