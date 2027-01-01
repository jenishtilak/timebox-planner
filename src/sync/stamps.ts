import type { Stamp, StampMap } from './types'

const STAMP_KEY = 'timebox-planner-sync-stamps'
const BASE_KEY = 'timebox-planner-sync-base'
const MERGED_KEY = 'timebox-planner-sync-merged'

type SavedBase = Pick<Stamp, 'hasBase' | 'base' | 'baseTime' | 'sent'>

export function loadStamps(): StampMap {
  try {
    const raw = localStorage.getItem(STAMP_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as StampMap
    if (!parsed || typeof parsed !== 'object') return {}
    try {
      const baseRaw = localStorage.getItem(BASE_KEY)
      const bases = baseRaw ? JSON.parse(baseRaw) as Record<string, SavedBase> : {}
      for (const [key, value] of Object.entries(bases)) {
        if (parsed[key] && value?.hasBase) parsed[key] = { ...parsed[key]!, ...value }
      }
    } catch {
      // Without a saved base, the next merge uses the existing union behavior.
    }
    return parsed
  } catch {
    return {}
  }
}

export function saveStamps(stamps: StampMap): void {
  let encoded: string
  try {
    const light: StampMap = {}
    const bases: Record<string, SavedBase> = {}
    for (const [key, stamp] of Object.entries(stamps)) {
      const { hasBase, base, baseTime, sent, ...rest } = stamp
      light[key] = rest
      if (hasBase) bases[key] = { hasBase, base, ...(baseTime !== undefined ? { baseTime } : {}), ...(sent ? { sent } : {}) }
    }
    encoded = JSON.stringify(light)
    if (encoded !== localStorage.getItem(STAMP_KEY)) {
      localStorage.setItem(STAMP_KEY, encoded)
    }
    try {
      const baseEncoded = JSON.stringify(bases)
      if (baseEncoded !== localStorage.getItem(BASE_KEY)) {
        localStorage.setItem(BASE_KEY, baseEncoded)
      }
    } catch {
      // Never block normal sync metadata because the extra merge baseline does not fit.
      localStorage.removeItem(BASE_KEY)
    }
  } catch {
    // Sync can rebuild stamps from the next successful merge.
    try {
      localStorage.removeItem(BASE_KEY)
      const light: StampMap = {}
      for (const [key, stamp] of Object.entries(stamps)) {
        light[key] = { updatedAt: stamp.updatedAt, deleted: stamp.deleted }
      }
      localStorage.setItem(STAMP_KEY, JSON.stringify(light))
    } catch {
      // Storage is unavailable.
    }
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
    localStorage.removeItem(BASE_KEY)
    localStorage.removeItem(MERGED_KEY)
  } catch {
    // Ignore storage failures while clearing this device.
  }
}
