import { defaultData, defaultSettings, emptyDay } from './time'
import type { BlockColor, DayPage, DumpItem, GoalItem, MonthPage, PlannerData, PriorityItem, Settings, TimeBlock, WeekPage, YearPage } from './types'

const DB_NAME = 'timebox-planner'
const DB_VERSION = 1
const STORE = 'planner'
const KEY = 'data'
const LS_KEY = 'timebox-planner-data'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB failed to open'))
  })
}

async function idbGet(): Promise<unknown> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const request = tx.objectStore(STORE).get(KEY)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'))
  })
}

async function idbSet(value: PlannerData): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(value, KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'))
  })
}

function readLocal(): unknown {
  try {
    const raw = localStorage.getItem(LS_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeLocal(data: PlannerData): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data))
  } catch {
    // Quota or private mode: IndexedDB remains the primary store.
  }
}

export async function loadPlanner(): Promise<PlannerData> {
  try {
    const stored = await idbGet()
    const parsed = sanitizePlanner(stored)
    if (parsed) return parsed
  } catch {
    // Fall through to localStorage.
  }
  return sanitizePlanner(readLocal()) ?? defaultData()
}

export async function savePlanner(data: PlannerData): Promise<void> {
  writeLocal(data)
  try {
    await idbSet(data)
  } catch {
    // localStorage already holds a copy.
  }
}

function isColor(value: unknown): value is BlockColor {
  return value === 'sage' || value === 'clay' || value === 'ink' || value === 'ochre' || value === 'rose' || value === 'teal'
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asBoolean(value: unknown): boolean {
  return value === true
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function sanitizeDump(value: unknown): DumpItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const text = asString(row.text).trim()
    if (!text) return []
    return [{ id: asString(row.id) || crypto.randomUUID(), text, done: asBoolean(row.done) }]
  })
}

function sanitizePriority(value: unknown): PriorityItem | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const text = asString(row.text).trim()
  if (!text) return null
  const item: PriorityItem = {
    id: asString(row.id) || crypto.randomUUID(),
    text,
    done: asBoolean(row.done),
  }
  if (typeof row.dumpId === 'string') item.dumpId = row.dumpId
  return item
}

function sanitizeBlock(value: unknown): TimeBlock | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const title = asString(row.title).trim() || 'Time box'
  const startMinutes = asNumber(row.startMinutes, -1)
  const durationMinutes = asNumber(row.durationMinutes, 0)
  if (startMinutes < 0 || durationMinutes < 30) return null
  const block: TimeBlock = {
    id: asString(row.id) || crypto.randomUUID(),
    title,
    startMinutes,
    durationMinutes,
    color: isColor(row.color) ? row.color : 'sage',
    done: asBoolean(row.done),
    priority: asBoolean(row.priority),
  }
  if (row.sourceKind === 'dump' || row.sourceKind === 'priority') block.sourceKind = row.sourceKind
  if (typeof row.sourceId === 'string') block.sourceId = row.sourceId
  return block
}

function sanitizeGoals(value: unknown): GoalItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const text = asString(row.text).trim()
    if (!text) return []
    const goal: GoalItem = {
      id: asString(row.id) || crypto.randomUUID(),
      text,
      done: asBoolean(row.done),
    }
    if (typeof row.parentId === 'string' && row.parentId) goal.parentId = row.parentId
    return [goal]
  })
}

function sanitizeYears(value: unknown): Record<string, YearPage> {
  if (!value || typeof value !== 'object') return {}
  const years: Record<string, YearPage> = {}
  for (const [year, page] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{4}$/.test(year)) continue
    const row = page && typeof page === 'object' ? (page as Record<string, unknown>) : {}
    years[year] = { year, goals: sanitizeGoals(row.goals) }
  }
  return years
}

function sanitizeMonths(value: unknown): Record<string, MonthPage> {
  if (!value || typeof value !== 'object') return {}
  const months: Record<string, MonthPage> = {}
  for (const [month, page] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    const row = page && typeof page === 'object' ? (page as Record<string, unknown>) : {}
    months[month] = { month, goals: sanitizeGoals(row.goals) }
  }
  return months
}

function sanitizeWeeks(value: unknown): Record<string, WeekPage> {
  if (!value || typeof value !== 'object') return {}
  const weeks: Record<string, WeekPage> = {}
  for (const [weekStart, page] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) continue
    const row = page && typeof page === 'object' ? (page as Record<string, unknown>) : {}
    weeks[weekStart] = {
      weekStart,
      goals: sanitizeGoals(row.goals),
      reviewWell: asString(row.reviewWell),
      reviewImprove: asString(row.reviewImprove),
    }
  }
  return weeks
}

function sanitizeDay(date: string, value: unknown): DayPage {
  const day = emptyDay(date)
  if (!value || typeof value !== 'object') return day
  const row = value as Record<string, unknown>
  const priorities = Array.isArray(row.priorities) ? row.priorities : []
  return {
    date,
    dump: sanitizeDump(row.dump),
    priorities: [sanitizePriority(priorities[0]), sanitizePriority(priorities[1]), sanitizePriority(priorities[2])],
    blocks: Array.isArray(row.blocks) ? row.blocks.flatMap((block) => {
      const parsed = sanitizeBlock(block)
      return parsed ? [parsed] : []
    }) : [],
  }
}

function sanitizeSettings(value: unknown): Settings {
  const defaults = defaultSettings()
  if (!value || typeof value !== 'object') return defaults
  const row = value as Record<string, unknown>
  const theme = row.theme === 'light' || row.theme === 'dark' || row.theme === 'system' ? row.theme : defaults.theme
  let dayStartMinutes = asNumber(row.dayStartMinutes, defaults.dayStartMinutes)
  let dayEndMinutes = asNumber(row.dayEndMinutes, defaults.dayEndMinutes)
  dayStartMinutes = Math.min(22 * 60, Math.max(0, Math.round(dayStartMinutes / 60) * 60))
  dayEndMinutes = Math.min(24 * 60, Math.max(60, Math.round(dayEndMinutes / 60) * 60))
  if (dayEndMinutes <= dayStartMinutes) {
    dayStartMinutes = defaults.dayStartMinutes
    dayEndMinutes = defaults.dayEndMinutes
  }
  return {
    dayStartMinutes,
    dayEndMinutes,
    theme,
    remindersEnabled: asBoolean(row.remindersEnabled),
  }
}

export function sanitizePlanner(value: unknown): PlannerData | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (row.version !== 1 || !row.days || typeof row.days !== 'object') return null
  const days: Record<string, DayPage> = {}
  for (const [date, page] of Object.entries(row.days as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    days[date] = sanitizeDay(date, page)
  }
  return {
    version: 1,
    settings: sanitizeSettings(row.settings),
    days,
    years: sanitizeYears(row.years),
    months: sanitizeMonths(row.months),
    weeks: sanitizeWeeks(row.weeks),
  }
}

export function downloadBackup(data: PlannerData): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const stamp = new Date().toISOString().slice(0, 10)
  link.href = url
  link.download = `timebox-planner-${stamp}.json`
  link.click()
  URL.revokeObjectURL(url)
}
