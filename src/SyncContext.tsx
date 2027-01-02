import { GoalNumbersSync } from './components/GoalNumbersSync'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  GoogleAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
} from 'firebase/auth'
import { auth, firebaseEmulatorEnabled, googleProvider } from './firebaseApp'
import { usePlanner } from './PlannerContext'
import { defaultData } from './time'
import { listenCloudRecords, readCloudRecords, writeCloudRecords } from './sync/cloud'
import { takeSnapshot } from './snapshots'
import { assertClientWritable, checkClientVersion } from './clientGuard'
import type { SyncRecord } from './sync/types'
import { payloadSettingsDefault } from './sync/defaults'
import { plannerFromRecords, stampLocalChanges, stableStringify } from './sync/records'
import { reconcileRecords } from './sync/reconcile'
import { clearSyncLocalState, loadMergedUid, loadStamps, saveMergedUid, saveStamps } from './sync/stamps'
import type { StampMap, SyncStatus, SyncUser } from './sync/types'
import type { PlannerData } from './types'

type SyncContextValue = {
  user: SyncUser | null
  status: SyncStatus
  authError: string
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  clearDevice: () => Promise<void>
}

const SyncContext = createContext<SyncContextValue | null>(null)

function mobileBrowser(): boolean {
  return window.matchMedia('(max-width: 820px), (pointer: coarse)').matches
}

function authMessage(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return ''
  if (code === 'auth/unauthorized-domain') {
    return 'This site is not yet allowed for Google sign-in. The planner still works on this device.'
  }
  if (code === 'auth/network-request-failed') return 'Google sign-in needs a network connection.'
  return 'Google sign-in did not finish. The planner still works on this device.'
}

function popupFailed(error: unknown): boolean {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
  return code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/web-storage-unsupported'
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const { ready, data, applySyncedData, clearPlanner } = usePlanner()
  const [user, setUser] = useState<SyncUser | null>(null)
  const [status, setStatus] = useState<SyncStatus>('signed-out')
  const [authError, setAuthError] = useState('')
  const [online, setOnline] = useState(() => navigator.onLine)
  const dataRef = useRef(data)
  const stampsRef = useRef<StampMap>(loadStamps())
  const previousRef = useRef<PlannerData | null>(null)
  const applyingRef = useRef(false)
  const mergedRef = useRef(false)
  const userRef = useRef<SyncUser | null>(null)
  const pendingRef = useRef(false)
  const uploadTimer = useRef<number | null>(null)
  const cloudRef = useRef<Map<string, SyncRecord>>(new Map())

  const rememberCloud = useCallback((records: SyncRecord[]) => {
    cloudRef.current = new Map(records.map((record) => [record.key, record]))
  }, [])

  useEffect(() => {
    dataRef.current = data
    userRef.current = user
  }, [data, user])

  const refreshStatus = useCallback((nextUser: SyncUser | null, pending: boolean) => {
    if (!nextUser) {
      setStatus('signed-out')
      return
    }
    if (!navigator.onLine) {
      setStatus('offline')
      return
    }
    setStatus(pending ? 'syncing' : 'synced')
  }, [])

  const applyRemote = useCallback((next: PlannerData) => {
    if (stableStringify(next) === stableStringify(dataRef.current)) return
    void takeSnapshot(dataRef.current, 'Before applying synced data')
    applyingRef.current = true
    dataRef.current = next
    previousRef.current = next
    applySyncedData(next)
  }, [applySyncedData])

  const sendUploads = useCallback(async (uid: string, uploads: SyncRecord[]) => {
    if (!uploads.length) return
    assertClientWritable()
    const replacing = uploads.some((record) => cloudRef.current.has(record.key))
    if (replacing) {
      const cloud = plannerFromRecords([...cloudRef.current.values()], '').data
      await takeSnapshot({ ...cloud, goalNumbers: undefined }, 'Before updating cloud data')
    }
    const beforeWrite = new Map(cloudRef.current)
    const written = await writeCloudRecords(uid, uploads, dataRef.current.recovery)
    const nextStamps = { ...stampsRef.current }
    let stampChanged = false
    for (const record of written.records) {
      // Do not overwrite a newer listener update with the result of an earlier upload.
      if (cloudRef.current.get(record.key) === beforeWrite.get(record.key)) {
        cloudRef.current.set(record.key, {
          key: record.key, updatedAt: record.updatedAt, deleted: record.deleted, payload: record.payload,
          ...(record.itemTimes ? { itemTimes: record.itemTimes } : {}),
        })
      }
      const upload = uploads.find((u) => u.key === record.key)
      const stamp = nextStamps[record.key]
      // If the transaction stored exactly this device's upload, that version is now
      // a common ancestor even before the listener echoes it back.
      if (upload && stamp?.hasBase && record.key !== 'recovery' &&
          stableStringify(upload.basePayload ?? null) === stableStringify(stamp.base ?? null) &&
          stableStringify(record.payload) === stableStringify(upload.payload)) {
        nextStamps[record.key] = { ...stamp, hasBase: true, base: upload.payload, baseTime: record.updatedAt }
        stampChanged = true
      }
    }
    if (stampChanged) {
      stampsRef.current = nextStamps
      saveStamps(stampsRef.current)
    }
  }, [])

  const uploadLocal = useCallback(async (uid: string) => {
    if (!checkClientVersion()) return
    try {
      const known = [...cloudRef.current.values()]
      const reconciled = reconcileRecords(dataRef.current, stampsRef.current, known, Date.now())
      stampsRef.current = reconciled.stamps
      saveStamps(stampsRef.current)
      if (reconciled.changed) applyRemote(reconciled.data)
      if (reconciled.uploads.length === 0) {
        if (pendingRef.current) {
          pendingRef.current = false
          refreshStatus(userRef.current, false)
        }
        return
      }
      pendingRef.current = true
      refreshStatus(userRef.current, true)
      await sendUploads(uid, reconciled.uploads)
      pendingRef.current = false
      refreshStatus(userRef.current, false)
    } catch {
      pendingRef.current = true
      refreshStatus(userRef.current, true)
    }
  }, [applyRemote, refreshStatus, sendUploads])

  const queueUpload = useCallback((uid: string) => {
    if (uploadTimer.current) window.clearTimeout(uploadTimer.current)
    uploadTimer.current = window.setTimeout(() => {
      void uploadLocal(uid)
    }, 280)
  }, [uploadLocal])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      if (userRef.current && mergedRef.current) queueUpload(userRef.current.uid)
    }
    const onOffline = () => {
      setOnline(false)
      refreshStatus(userRef.current, pendingRef.current)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [queueUpload, refreshStatus])

  useEffect(() => {
    void getRedirectResult(auth).catch((error: unknown) => {
      const message = authMessage(error)
      if (message) setAuthError(message)
    })
    return onAuthStateChanged(auth, (next) => {
      if (!next) {
        setUser(null)
        mergedRef.current = false
        refreshStatus(null, false)
        return
      }
      setUser({ uid: next.uid, email: next.email ?? 'Signed in' })
      setAuthError('')
    })
  }, [refreshStatus])

  useEffect(() => {
    if (!firebaseEmulatorEnabled) return
    const helper = window as Window & { __timeboxSignIn?: (email: string) => Promise<void> }
    helper.__timeboxSignIn = async (email: string) => {
      const credential = GoogleAuthProvider.credential(JSON.stringify({
        sub: email,
        email,
        email_verified: true,
      }))
      await signInWithCredential(auth, credential)
    }
    return () => {
      delete helper.__timeboxSignIn
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    if (!previousRef.current) {
      previousRef.current = data
      if (Object.keys(stampsRef.current).length === 0) {
        stampsRef.current = stampLocalChanges(null, data, {}, Date.now())
        saveStamps(stampsRef.current)
      }
      return
    }
    if (applyingRef.current) {
      applyingRef.current = false
      previousRef.current = data
      return
    }
    if (stableStringify(previousRef.current) === stableStringify(data)) return
    stampsRef.current = stampLocalChanges(previousRef.current, data, stampsRef.current, Date.now())
    saveStamps(stampsRef.current)
    previousRef.current = data
    if (userRef.current && mergedRef.current) queueUpload(userRef.current.uid)
  }, [data, ready, queueUpload])

  useEffect(() => {
    if (!ready || !user) return
    let cancelled = false
    let stop: (() => void) | undefined
    mergedRef.current = false
    refreshStatus(user, true)

    void (async () => {
      try {
        const remote = await readCloudRecords(user.uid)
        if (cancelled) return
        rememberCloud(remote)
        await takeSnapshot(dataRef.current, 'Before cloud sync')
        if (cancelled) return
        let local = dataRef.current
        let initialStamps = stampsRef.current
        const first = loadMergedUid() !== user.uid
        if (first) {
          const built = plannerFromRecords(remote, local.settings.nvidiaProxyUrl)
          if (built.present.has('settings') && payloadSettingsDefault(local)) {
            local = { ...local, settings: { ...built.data.settings, nvidiaProxyUrl: local.settings.nvidiaProxyUrl } }
          }
          // On a first sync, prefer existing cloud values for fields both copies changed.
          initialStamps = {}
        }
        const reconciled = reconcileRecords(local, initialStamps, remote, Date.now())
        const settingsChanged = first && local !== dataRef.current
        stampsRef.current = reconciled.stamps
        saveStamps(stampsRef.current)
        if (reconciled.changed || settingsChanged) applyRemote(reconciled.changed ? reconciled.data : local)
        if (first) saveMergedUid(user.uid)
        await sendUploads(user.uid, reconciled.uploads)
        if (cancelled) return
        mergedRef.current = true
        pendingRef.current = false
        refreshStatus(user, false)
        // Include any local edits made while the initial sync was running.
        queueUpload(user.uid)
        stop = listenCloudRecords(
          user.uid,
          (records, pending) => {
            pendingRef.current = pending
            if (!mergedRef.current) return
            rememberCloud(records)
            try {
              const next = reconcileRecords(dataRef.current, stampsRef.current, records, Date.now())
              stampsRef.current = next.stamps
              saveStamps(stampsRef.current)
              if (next.changed) applyRemote(next.data)
              if (next.uploads.length > 0 && userRef.current) {
                queueUpload(userRef.current.uid)
              }
              refreshStatus(userRef.current, pending || next.uploads.length > 0)
            } catch {
              refreshStatus(userRef.current, true)
            }
          },
          () => {
            setStatus(navigator.onLine ? 'syncing' : 'offline')
          },
        )
      } catch {
        if (!cancelled) setStatus(navigator.onLine ? 'syncing' : 'offline')
      }
    })()

    return () => {
      cancelled = true
      stop?.()
    }
  }, [ready, user, applyRemote, refreshStatus, queueUpload, rememberCloud, sendUploads])

  useEffect(() => {
    refreshStatus(user, pendingRef.current)
  }, [online, user, refreshStatus])

  const signIn = useCallback(async () => {
    setAuthError('')
    try {
      if (mobileBrowser()) {
        try {
          await signInWithPopup(auth, googleProvider)
        } catch (error) {
          if (!popupFailed(error)) throw error
          await signInWithRedirect(auth, googleProvider)
        }
        return
      }
      await signInWithPopup(auth, googleProvider)
    } catch (error) {
      if (mobileBrowser() && popupFailed(error)) {
        await signInWithRedirect(auth, googleProvider)
        return
      }
      const message = authMessage(error)
      if (message) setAuthError(message)
    }
  }, [])

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth)
    setUser(null)
    mergedRef.current = false
    refreshStatus(null, false)
  }, [refreshStatus])

  const clearDevice = useCallback(async () => {
    if (auth.currentUser) await firebaseSignOut(auth)
    clearSyncLocalState()
    stampsRef.current = {}
    const fresh = defaultData()
    applyingRef.current = true
    dataRef.current = fresh
    previousRef.current = fresh
    clearPlanner(fresh)
    setUser(null)
    mergedRef.current = false
    refreshStatus(null, false)
  }, [applyRemote, clearPlanner, refreshStatus])

  const value = useMemo<SyncContextValue>(
    () => ({ user, status, authError, signIn, signOut, clearDevice }),
    [user, status, authError, signIn, signOut, clearDevice],
  )

  return <SyncContext.Provider value={value}><GoalNumbersSync uid={user?.uid ?? null} />{children}</SyncContext.Provider>
}

export function useSync(): SyncContextValue {
  const value = useContext(SyncContext)
  if (!value) throw new Error('useSync must be used within SyncProvider')
  return value
}

export function syncStatusLabel(status: SyncStatus): string {
  if (status === 'signed-out') return 'Local only'
  if (status === 'syncing') return 'Syncing'
  if (status === 'offline') return 'Offline'
  return 'Synced'
}
