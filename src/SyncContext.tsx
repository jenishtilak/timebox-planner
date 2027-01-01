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
import { mergePlanners } from './sync/merge'
import { plannerFromRecords, recordsFromData, stampLocalChanges, stableStringify } from './sync/records'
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
  const { ready, data, applySyncedData } = usePlanner()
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
    applyingRef.current = true
    dataRef.current = next
    previousRef.current = next
    applySyncedData(next)
  }, [applySyncedData])

  const uploadLocal = useCallback(async (uid: string) => {
    const records = recordsFromData(dataRef.current, stampsRef.current, Date.now())
    if (records.length === 0) return
    pendingRef.current = true
    refreshStatus(userRef.current, true)
    try {
      await writeCloudRecords(uid, records)
      pendingRef.current = false
      refreshStatus(userRef.current, false)
    } catch {
      pendingRef.current = true
      refreshStatus(userRef.current, true)
    }
  }, [refreshStatus])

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
        const local = dataRef.current
        if (loadMergedUid() !== user.uid) {
          const built = plannerFromRecords(remote, local.settings.nvidiaProxyUrl)
          const merged = remote.some((record) => !record.deleted)
            ? mergePlanners(local, built.data, built.present)
            : local
          const now = Date.now()
          stampsRef.current = stampLocalChanges(null, merged, {}, now)
          // Force every current record to the merge timestamp so this device's union wins the first upload.
          for (const key of Object.keys(stampsRef.current)) {
            stampsRef.current[key] = { updatedAt: now, deleted: false }
          }
          saveStamps(stampsRef.current)
          applyRemote(merged)
          saveMergedUid(user.uid)
          await writeCloudRecords(user.uid, recordsFromData(merged, stampsRef.current, now))
        } else {
          const reconciled = reconcileRecords(local, stampsRef.current, remote, Date.now())
          stampsRef.current = reconciled.stamps
          saveStamps(stampsRef.current)
          if (reconciled.changed) applyRemote(reconciled.data)
          if (reconciled.uploads.length > 0) await writeCloudRecords(user.uid, reconciled.uploads)
        }
        if (cancelled) return
        mergedRef.current = true
        pendingRef.current = false
        refreshStatus(user, false)
        stop = listenCloudRecords(
          user.uid,
          (records, pending) => {
            pendingRef.current = pending
            if (!mergedRef.current) return
            const reconciled = reconcileRecords(dataRef.current, stampsRef.current, records, Date.now())
            stampsRef.current = reconciled.stamps
            saveStamps(stampsRef.current)
            if (reconciled.changed) applyRemote(reconciled.data)
            if (reconciled.uploads.length > 0 && userRef.current) {
              void writeCloudRecords(userRef.current.uid, reconciled.uploads)
            }
            refreshStatus(userRef.current, pending || reconciled.uploads.length > 0)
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
  }, [ready, user, applyRemote, refreshStatus])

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
    applyRemote(fresh)
    setUser(null)
    mergedRef.current = false
    refreshStatus(null, false)
  }, [applyRemote, refreshStatus])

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
