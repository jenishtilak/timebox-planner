import type { StampMap } from './types'

const STAMP_KEY = 'timebox-planner-sync-stamps'
const MERGED_KEY = 'timebox-planner-sync-merged'

export function loadStamps(): StampMap {
  try {
    const raw = localStorage.getItem(STAMP_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as StampMap
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function saveStamps(stamps: StampMap): void {
  try {
    localStorage.setItem(STAMP_KEY, JSON.stringify(stamps))
  } catch {
    // Sync can rebuild stamps from the next successful merge.
  }
}

export function loadMergedUid(): string {
  try {
    return localStorage.getItem(MERGED_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveMergedUid(uid: string): void {
  try {
    if (uid) localStorage.setItem(MERGED_KEY, uid)
    else localStorage.removeItem(MERGED_KEY)
  } catch {
    // The next sign-in will merge again if this flag cannot be stored.
  }
}

export function clearSyncLocalState(): void {
  try {
    localStorage.removeItem(STAMP_KEY)
    localStorage.removeItem(MERGED_KEY)
  } catch {
    // Ignore storage failures while clearing this device.
  }
}
