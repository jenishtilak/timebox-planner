import { assertClientWritable, CLIENT_VERSION, SCHEMA_VERSION } from '../clientGuard'
import { useEffect, useRef, useState } from 'react'
import { doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebaseApp'
import { usePlanner } from '../PlannerContext'
import {
  applyCloudGoalNumberBook,
  cloudGoalNumbers,
  reconcileGoalNumbers,
  sameGoalNumberContent,
  sanitizeGoalNumbers,
} from '../goalNumbers'
import type { GoalNumberBook, PlannerData } from '../types'

export function isStaleGoalNumberBook(local: GoalNumberBook | undefined, cloud: GoalNumberBook, uid: string): boolean {
  if (!local || local.owner !== uid) return false
  const pending = new Set(local.pending ?? [])
  return Object.entries(local.entries).some(([id, entry]) => !pending.has(id) && cloud.entries[id]?.code !== entry.code)
}

function registryRef(uid: string) {
  return doc(db, 'users', uid, 'registry', 'goalNumbers')
}

async function commitGoalNumbers(uid: string, data: PlannerData): Promise<GoalNumberBook> {
  const ref = registryRef(uid)
  const legacyRef = doc(db, 'users', uid)
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref)
    const legacy = snapshot.exists() ? undefined : await transaction.get(legacyRef)
    const source = snapshot.exists() ? snapshot : legacy
    assertClientWritable(legacy?.exists() ? legacy.data()?.clientVersion : undefined)
    assertClientWritable(snapshot.exists() ? snapshot.data().clientVersion : undefined)
    const cloud = source?.exists() ? sanitizeGoalNumbers(source.data()?.goalNumbers) : undefined
    const next = reconcileGoalNumbers(cloud, data.goalNumbers, data)
    if ((!snapshot.exists() || !sameGoalNumberContent(cloud, next)) && (cloud || next.counter > 0)) {
      const versions = { clientVersion: CLIENT_VERSION, schemaVersion: SCHEMA_VERSION }
      transaction.set(ref, { goalNumbers: JSON.parse(JSON.stringify(cloudGoalNumbers(next))), ...versions, writtenAt: serverTimestamp() })
      // Tell older clients listening to the user document to reload, without changing their legacy registry.
      if (!snapshot.exists()) transaction.set(legacyRef, versions, { merge: true })
    }
    return next
  })
}

export function GoalNumbersSync({ uid }: { uid: string | null }) {
  const { ready, data, applyCloudGoalNumbers } = usePlanner()
  const dataRef = useRef(data)
  dataRef.current = data
  const [retry, setRetry] = useState(0)
  const running = useRef<string | null>(null)
  const initialized = useRef<string | null>(null)
  const activeUid = useRef(uid)
  activeUid.current = uid

  useEffect(() => {
    initialized.current = null
    if (!ready || !uid) return
    let cancelled = false
    let registrySeen = false
    let registryChecked = false
    let latestLegacy: Record<string, unknown> | undefined
    const apply = (value: Record<string, unknown>) => {
      try {
        assertClientWritable(value.clientVersion)
      } catch {
        return
      }
      const cloud = sanitizeGoalNumbers(value.goalNumbers)
      if (!cloud) return
      if (isStaleGoalNumberBook(dataRef.current.goalNumbers, cloud, uid)) return
      applyCloudGoalNumbers(cloud, uid)
    }
    const unsubscribe = onSnapshot(registryRef(uid), (snapshot) => {
      if (cancelled || snapshot.metadata.hasPendingWrites) return
      registryChecked = true
      if (snapshot.exists()) {
        registrySeen = true
        apply(snapshot.data())
      } else if (latestLegacy) {
        apply(latestLegacy)
      }
    }, () => {
      // The transaction path retries when the device reconnects.
    })
    const unsubscribeLegacy = onSnapshot(doc(db, 'users', uid), (snapshot) => {
      if (cancelled || !snapshot.exists() || snapshot.metadata.hasPendingWrites) return
      latestLegacy = snapshot.data()
      try {
        assertClientWritable(latestLegacy.clientVersion)
      } catch {
        return
      }
      if (registryChecked && !registrySeen) apply(latestLegacy)
    }, () => {
      // The transaction path retries when the device reconnects.
    })
    const online = () => setRetry((n) => n + 1)
    window.addEventListener('online', online)
    return () => {
      cancelled = true
      unsubscribe()
      unsubscribeLegacy()
      window.removeEventListener('online', online)
    }
  }, [ready, uid, applyCloudGoalNumbers])

  const book = data.goalNumbers
  useEffect(() => {
    if (!ready || !uid || !navigator.onLine) return
    const current = dataRef.current
    const local = current.goalNumbers
    const needs = initialized.current !== uid ||
      (local && (local.owner !== uid || (local.pending?.length ?? 0) > 0))
    if (!needs || running.current === uid) return
    if (!local && initialized.current === uid) return

    running.current = uid
    void commitGoalNumbers(uid, current).then((cloud) => {
      initialized.current = uid
      if (activeUid.current !== uid) return
      if (!isStaleGoalNumberBook(dataRef.current.goalNumbers, cloud, uid)) {
        if (cloud.counter > 0 || dataRef.current.goalNumbers) {
          // Check whether applying this result changes anything before committing.
          if (applyCloudGoalNumberBook(dataRef.current, cloud, uid) !== dataRef.current) applyCloudGoalNumbers(cloud, uid)
        }
      }
      running.current = null
      const latest = dataRef.current.goalNumbers
      if (latest && (latest.owner !== uid || (latest.pending?.length ?? 0) > 0)) setRetry((n) => n + 1)
    }).catch(() => {
      running.current = null
      if (activeUid.current === uid) {
        window.setTimeout(() => setRetry((n) => n + 1), 15000)
      }
    })
  }, [ready, uid, book, retry, applyCloudGoalNumbers])

  return null
}
