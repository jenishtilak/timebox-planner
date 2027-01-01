import { sanitizeHierarchyFields, migratePriorityHierarchy } from './priorityHierarchy'
import { sanitizePrioritySlots } from './prioritySlots'
import { archiveCompletedPriorities } from './completedPriorities'
import { completionFields, sanitizeStoredPriorities } from './periodPriorities'
import { sanitizeGoalNumbers } from './goalNumbers'
import { isDateKey, sanitizeSkipDays } from './skipDays'
import { sanitizePeriodPriorities } from './periodPriorities'
import { sanitizeTrips } from './trips'
import { migratePlaces, placeFields, ownPlaces, sanitizePlaces } from './places'
import { sanitizeCapacity } from './capacity'
import { sanitizeHabitSchedule } from './habitSchedule'
import { DEFAULT_CATEGORIES, DEFAULT_HABITS, DEFAULT_NVIDIA_MODEL, defaultData, defaultSettings, emptyDay } from './time'
import type { BlockColor, Category, DayPage, DumpItem, GoalItem, Habit, MonthPage, PlannerData, PriorityItem, Recurrence, RecurringBox, Settings, TimeBlock, WeekPage, YearPage } from './types'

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
    return [{ ...(typeof row.numberFrom === 'string' && row.numberFrom ? { numberFrom: row.numberFrom } : {}), ...(typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? { createdAt: row.createdAt } : {}), id: asString(row.id) || crypto.randomUUID(), text, done: asBoolean(row.done), ...(typeof row.tripId === 'string' && row.tripId ? { tripId: row.tripId } : {}), ...(typeof row.parentId === 'string' && row.parentId ? { parentId: row.parentId } : {}), ...placeFields(ownPlaces(row as { placeId?: string; placeIds?: string[] })) }]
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
  if (typeof row.goalId === 'string' && row.goalId) item.goalId = row.goalId
  Object.assign(item, sanitizeHierarchyFields(row))
  Object.assign(item, placeFields(ownPlaces(row as { placeId?: string; placeIds?: string[] })))
  return item
}

function sanitizeBlock(value: unknown): TimeBlock | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const title = asString(row.title).trim() || 'Time box'
  const startMinutes = asNumber(row.startMinutes, -1)
  const durationMinutes = asNumber(row.durationMinutes, 0)
  const travel = row.travel && typeof row.travel === 'object' ? row.travel as Record<string, unknown> : null
  const validTravel = !!travel && typeof travel.from === 'string' && typeof travel.to === 'string'
  if (startMinutes < 0 || (validTravel ? durationMinutes <= 0 : durationMinutes < 30)) return null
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
  if (typeof row.categoryId === 'string' && row.categoryId) block.categoryId = row.categoryId
  if (typeof row.recurringId === 'string' && row.recurringId) block.recurringId = row.recurringId
  if (typeof row.goalId === 'string' && row.goalId) block.goalId = row.goalId
  if (typeof row.habitId === 'string' && row.habitId) block.habitId = row.habitId
  if (typeof row.placeId === 'string' && row.placeId) block.placeId = row.placeId
  if (typeof row.tripId === 'string' && row.tripId) block.tripId = row.tripId
  if (row.portable === true) block.portable = true
  if (row.autoHabit === true) block.autoHabit = true
  if (validTravel && travel) block.travel = { from: travel.from as string, to: travel.to as string, ...(travel.auto === true ? { auto: true } : {}) }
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
    if (typeof row.createdAt === 'number' && Number.isFinite(row.createdAt)) goal.createdAt = row.createdAt
    if (typeof row.portable === 'boolean') goal.portable = row.portable
    if (typeof row.parentId === 'string' && row.parentId) goal.parentId = row.parentId
    Object.assign(goal, placeFields(ownPlaces(row as { placeId?: string; placeIds?: string[] })))
    if (typeof row.categoryId === 'string' && row.categoryId) goal.categoryId = row.categoryId
    if (row.priority === 'high' || row.priority === 'low') goal.priority = row.priority
    if (typeof row.targetMonth === 'string' && /^\d{4}-\d{2}$/.test(row.targetMonth)) goal.targetMonth = row.targetMonth
    if (typeof row.estimatedHours === 'number' && Number.isFinite(row.estimatedHours) && row.estimatedHours > 0) goal.estimatedHours = Math.round(row.estimatedHours * 2) / 2
    if (typeof row.brief === 'string' && row.brief.trim()) goal.brief = row.brief.trim().slice(0, 1200)
    if (Array.isArray(row.chat)) {
      const chat = row.chat
        .filter((m): m is Record<string, unknown> => !!m && typeof m === 'object')
        .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({ role: m.role as 'user' | 'assistant', text: String(m.text).slice(0, 2000), at: typeof m.at === 'string' ? m.at : '' }))
        .slice(-50)
      if (chat.length) goal.chat = chat
    }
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
    if (Array.isArray(row.priorities)) months[month].priorities = sanitizePeriodPriorities(row.priorities)
    if (Array.isArray(row.donePriorities)) months[month].donePriorities = sanitizeDonePeriodPriorities(row.donePriorities)
    if (Array.isArray(row.priorityQueue)) months[month].priorityQueue = sanitizeStoredPriorities(row.priorityQueue)
    if (Array.isArray(row.priorityBacklog)) months[month].priorityBacklog = sanitizeStoredPriorities(row.priorityBacklog).map((p) => ({ ...p, done: false }))
    months[month] = archiveCompletedPriorities(months[month]!)
    const capacity = sanitizeCapacity(row.capacity)
    if (capacity) months[month].capacity = capacity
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
      ...(Array.isArray(row.priorities) ? { priorities: sanitizePeriodPriorities(row.priorities) } : {}),
      ...(Array.isArray(row.donePriorities) ? { donePriorities: sanitizeDonePeriodPriorities(row.donePriorities) } : {}),
      ...(Array.isArray(row.priorityQueue) ? { priorityQueue: sanitizeStoredPriorities(row.priorityQueue) } : {}),
      ...(Array.isArray(row.priorityBacklog) ? { priorityBacklog: sanitizeStoredPriorities(row.priorityBacklog).map((p) => ({ ...p, done: false })) } : {}),
      goals: sanitizeGoals(row.goals),
      reviewWell: asString(row.reviewWell),
      reviewImprove: asString(row.reviewImprove),
      ...(row.aiReview && typeof row.aiReview === 'object' && typeof (row.aiReview as Record<string, unknown>).text === 'string'
        ? {
            aiReview: {
              at: asString((row.aiReview as Record<string, unknown>).at),
              text: asString((row.aiReview as Record<string, unknown>).text).slice(0, 4000),
              nextFocus: Array.isArray((row.aiReview as Record<string, unknown>).nextFocus)
                ? ((row.aiReview as Record<string, unknown>).nextFocus as unknown[])
                    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && typeof (f as Record<string, unknown>).text === 'string')
                    .slice(0, 8)
                    .map((f) => ({
                      text: String(f.text).slice(0, 160),
                      hours: typeof f.hours === 'number' && Number.isFinite(f.hours) ? f.hours : 2,
                      ...(typeof f.goalId === 'string' ? { goalId: f.goalId } : {}),
                    }))
                : [],
            },
          }
        : {}),
    }
    const capacity = sanitizeCapacity(row.capacity)
    if (capacity) {
      // Weekly capacity is stored under the Monday of its ISO week.
      const bounded = {
        ...capacity,
        hours: Math.min(168, capacity.hours),
        ...(capacity.categories ? { categories: Object.fromEntries(Object.entries(capacity.categories).map(([id, h]) => [id, Math.min(168, h)])) } : {}),
      }
      weeks[weekStart]!.capacity = bounded
    }
    weeks[weekStart] = archiveCompletedPriorities(weeks[weekStart]!)
  }
  return weeks
}

function sanitizeDonePeriodPriorities(value: unknown[]) {
  if (!value.length) return []
  return sanitizeStoredPriorities(value).map((item) => {
    const original = value.find((v) => !!v && typeof v === 'object' && (v as Record<string, unknown>).id === item.id)
    return { ...item, done: true, ...completionFields(original) }
  })
}

function sanitizeDay(date: string, value: unknown): DayPage {
  const day = emptyDay(date)
  if (!value || typeof value !== 'object') return day
  const row = value as Record<string, unknown>
  const priorities = Array.isArray(row.priorities) ? row.priorities : []
  return archiveCompletedPriorities({
    date,
    ...(Array.isArray(row.priorityQueue) ? {
      priorityQueue: row.priorityQueue.flatMap((value) => {
        const item = sanitizePriority(value)
        return item ? [item] : []
      }),
    } : {}),
    ...(Array.isArray(row.donePriorities) ? {
      donePriorities: row.donePriorities.flatMap((value) => {
        const item = sanitizePriority(value)
        return item ? [{ ...item, done: true, ...completionFields(value) }] : []
      }),
    } : {}),
    dump: sanitizeDump(row.dump),
    priorities: [sanitizePriority(priorities[0]), sanitizePriority(priorities[1]), sanitizePriority(priorities[2])],
    blocks: Array.isArray(row.blocks) ? row.blocks.flatMap((block) => {
      const parsed = sanitizeBlock(block)
      return parsed ? [parsed] : []
    }) : [],
    ...(Array.isArray(row.skippedHabits) ? { skippedHabits: row.skippedHabits.filter((id): id is string => typeof id === 'string') } : {}),
    skippedRecurring: Array.isArray(row.skippedRecurring)
      ? row.skippedRecurring.filter((id): id is string => typeof id === 'string')
      : [],
  })
}

function sanitizeCategories(value: unknown): Category[] {
  if (!Array.isArray(value) || value.length === 0) return DEFAULT_CATEGORIES.map((category) => ({ ...category }))
  const categories = value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const name = asString(row.name).trim()
    if (!name) return []
    return [{
      id: asString(row.id) || crypto.randomUUID(),
      name,
      color: isColor(row.color) ? row.color : 'sage',
    }]
  })
  return categories.length > 0 ? categories : DEFAULT_CATEGORIES.map((category) => ({ ...category }))
}

function sanitizeHabits(value: unknown, missing: boolean): Habit[] {
  if (missing) return DEFAULT_HABITS.map((habit) => ({ ...habit }))
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const name = asString(row.name).trim()
    if (!name) return []
    const habit: Habit = { id: asString(row.id) || crypto.randomUUID(), name }
    if (typeof row.categoryId === 'string' && row.categoryId) habit.categoryId = row.categoryId
    Object.assign(habit, sanitizeHabitSchedule(row))
    if (typeof row.goalId === 'string' && row.goalId) habit.goalId = row.goalId
    if (typeof row.portable === 'boolean') habit.portable = row.portable
    Object.assign(habit, placeFields(ownPlaces(row as { placeId?: string; placeIds?: string[] })))
    if (typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt)) habit.updatedAt = row.updatedAt
    return [habit]
  })
}

function sanitizeHabitLog(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object') return {}
  const log: Record<string, string[]> = {}
  for (const [date, ids] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(ids)) continue
    log[date] = ids.filter((id): id is string => typeof id === 'string')
  }
  return log
}

function isRecurrence(value: unknown): value is Recurrence {
  return value === 'daily' || value === 'weekdays' || value === 'weekly'
}

function sanitizeRecurring(value: unknown): RecurringBox[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const title = asString(row.title).trim()
    const startMinutes = asNumber(row.startMinutes, -1)
    const durationMinutes = asNumber(row.durationMinutes, 0)
    if (!title || startMinutes < 0 || durationMinutes < 30 || !isRecurrence(row.recurrence)) return []
    const box: RecurringBox = {
      id: asString(row.id) || crypto.randomUUID(),
      title,
      startMinutes,
      durationMinutes,
      color: isColor(row.color) ? row.color : 'sage',
      recurrence: row.recurrence,
      weekday: Math.min(7, Math.max(1, Math.round(asNumber(row.weekday, 1)))),
      priority: asBoolean(row.priority),
    }
    if (isDateKey(row.createdOn)) box.createdOn = row.createdOn
    if (typeof row.categoryId === 'string' && row.categoryId) box.categoryId = row.categoryId
    if (typeof row.placeId === 'string' && row.placeId) box.placeId = row.placeId
    return [box]
  })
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
  const model = asString(row.nvidiaModel).trim() || DEFAULT_NVIDIA_MODEL
  const proxy = asString(row.nvidiaProxyUrl).trim()
  let planReminderMinutes = asNumber(row.planReminderMinutes, defaults.planReminderMinutes)
  planReminderMinutes = Math.min(23 * 60, Math.max(0, Math.round(planReminderMinutes / 15) * 15))
  const focusMinutes = [15, 25, 45, 50].includes(asNumber(row.focusMinutes, defaults.focusMinutes))
    ? asNumber(row.focusMinutes, defaults.focusMinutes)
    : defaults.focusMinutes
  return {
    dayStartMinutes,
    dayEndMinutes,
    theme,
    remindersEnabled: asBoolean(row.remindersEnabled),
    nvidiaModel: model,
    nvidiaProxyUrl: proxy,
    planReminderEnabled: asBoolean(row.planReminderEnabled),
    planReminderMinutes,
    focusMinutes,
    ...(row.autoRescheduleMissed === true ? { autoRescheduleMissed: true } : {}),
    ...(sanitizeSkipDays(row.skipDays) !== undefined ? { skipDays: sanitizeSkipDays(row.skipDays) } : {}),
    ...(sanitizeCapacity(row.monthlyCapacity) ? { monthlyCapacity: sanitizeCapacity(row.monthlyCapacity) } : {}),
    ...(sanitizeCapacity(row.weeklyCapacity) ? { weeklyCapacity: sanitizeWeeklyCapacity(sanitizeCapacity(row.weeklyCapacity)!) } : {}),
    ...(sanitizePrioritySlots(row.topPriorities) ? { topPriorities: sanitizePrioritySlots(row.topPriorities) } : {}),
  }
}

export function sanitizePlanner(value: unknown, migrateHierarchy = true): PlannerData | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (row.version !== 1 || !row.days || typeof row.days !== 'object') return null
  const days: Record<string, DayPage> = {}
  for (const [date, page] of Object.entries(row.days as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    days[date] = sanitizeDay(date, page)
  }
  const result = migratePlaces({
    version: 1,
    ...(sanitizeGoalNumbers(row.goalNumbers) ? { goalNumbers: sanitizeGoalNumbers(row.goalNumbers)! } : {}),
    settings: sanitizeSettings(row.settings),
    days,
    years: sanitizeYears(row.years),
    months: sanitizeMonths(row.months),
    weeks: sanitizeWeeks(row.weeks),
    categories: sanitizeCategories(row.categories),
    habits: sanitizeHabits(row.habits, row.habits === undefined),
    habitLog: sanitizeHabitLog(row.habitLog),
    recurring: sanitizeRecurring(row.recurring),
    ...(sanitizePlaces(row.places) ? { places: sanitizePlaces(row.places) } : {}),
    ...(sanitizeTrips(row.trips) ? { trips: sanitizeTrips(row.trips) } : {}),
  })
  return migrateHierarchy ? migratePriorityHierarchy(result) : result
}

const KEY_STORE = 'timebox-planner-nvidia-key'

export function loadNvidiaKey(): string {
  try {
    return localStorage.getItem(KEY_STORE) ?? ''
  } catch {
    return ''
  }
}

export function saveNvidiaKey(key: string): void {
  try {
    const trimmed = key.trim()
    if (trimmed) localStorage.setItem(KEY_STORE, trimmed)
    else localStorage.removeItem(KEY_STORE)
  } catch {
    // The key stays in memory for this session if storage is blocked.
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

function sanitizeWeeklyCapacity(capacity: import('./types').MonthCapacity): import('./types').MonthCapacity {
  return {
    ...capacity,
    hours: Math.min(168, capacity.hours),
    ...(capacity.categories ? { categories: Object.fromEntries(Object.entries(capacity.categories).map(([id, h]) => [id, Math.min(168, h)])) } : {}),
  }
}
