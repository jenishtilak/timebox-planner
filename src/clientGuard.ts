export const CLIENT_VERSION = 28
export const SCHEMA_VERSION = 26
const VERSION_KEY = 'timebox-planner-client-version'
export const LOCAL_REVISION_KEY = 'timebox-planner-local-revision'

export class StaleClientError extends Error {
  constructor(message = 'A newer version of Timebox Planner is using this data. Reload to continue.') {
    super(message)
    this.name = 'StaleClientError'
  }
}

let blocked = false
const listeners = new Set<() => void>()

export function supportsVersion(version: unknown): boolean {
  if (version === undefined || version === null) return true
  return typeof version === 'number' && Number.isFinite(version) && version <= CLIENT_VERSION
}

export function canCloudWrite(writerVersion: unknown, storedVersion?: unknown): boolean {
  return typeof writerVersion === 'number' && writerVersion >= CLIENT_VERSION &&
    (storedVersion === undefined || (typeof storedVersion === 'number' && writerVersion >= storedVersion))
}

export function blockClient() {
  if (blocked) return
  blocked = true
  for (const l of listeners) l()
}

export function checkClientVersion(version?: unknown): boolean {
  if (!supportsVersion(version)) blockClient()
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = Number(localStorage.getItem(VERSION_KEY) ?? 0)
      if (saved > CLIENT_VERSION) blockClient()
    }
  } catch {
    // Storage may be unavailable.
  }
  return !blocked
}

export function assertClientWritable(version?: unknown) {
  if (!checkClientVersion(version)) throw new StaleClientError()
}

export function isClientBlocked() { return blocked }
export function subscribeClient(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }

export function registerClientVersion() {
  assertClientWritable()
  try { localStorage.setItem(VERSION_KEY, String(CLIENT_VERSION)) } catch { /* ignore */ }
}

export const TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36)

export type TabMessage =
  | { type: 'hello' | 'saved' | 'version'; tab: string; version: number; revision?: string }

let channel: BroadcastChannel | null = null
const tabListeners = new Set<(m: TabMessage) => void>()

function handle(message: TabMessage) {
  if (!message || message.tab === TAB_ID) return
  if (typeof message.version === 'number' && message.version > CLIENT_VERSION) blockClient()
  for (const l of tabListeners) l(message)
}

export function startTabChannel() {
  if (channel || typeof window === 'undefined') return
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('timebox-planner-tabs')
      channel.onmessage = (event: MessageEvent<TabMessage>) => handle(event.data)
      publishTab('hello')
    }
  } catch {
    channel = null
  }
  window.addEventListener('storage', (event) => {
    if (event.key === VERSION_KEY) checkClientVersion()
    if (event.key === LOCAL_REVISION_KEY && event.newValue) {
      try {
        const value = JSON.parse(event.newValue) as { tab: string; revision: string; version: number }
        if (!channel) handle({ type: 'saved', tab: value.tab, revision: value.revision, version: value.version })
      } catch { /* ignore */ }
    }
  })
}

export function publishTab(type: TabMessage['type'], revision?: string) {
  try { channel?.postMessage({ type, tab: TAB_ID, version: CLIENT_VERSION, ...(revision ? { revision } : {}) } satisfies TabMessage) } catch { /* ignore */ }
}

export function subscribeTabs(l: (m: TabMessage) => void) {
  tabListeners.add(l)
  startTabChannel()
  return () => { tabListeners.delete(l) }
}

export type LocalRevision = { tab: string; revision: string; version: number }
export function readLocalRevision(): LocalRevision | null {
  try {
    const raw = localStorage.getItem(LOCAL_REVISION_KEY)
    return raw ? JSON.parse(raw) as LocalRevision : null
  } catch { return null }
}

export function writeLocalRevision(): LocalRevision {
  const value = { tab: TAB_ID, revision: TAB_ID + ':' + Date.now() + ':' + Math.random().toString(36).slice(2), version: CLIENT_VERSION }
  try { localStorage.setItem(LOCAL_REVISION_KEY, JSON.stringify(value)) } catch { /* ignore */ }
  publishTab('saved', value.revision)
  return value
}
