import { migratePriorityHierarchy } from '../priorityHierarchy'
import { sanitizeTrips } from '../trips'
import { sanitizeRecovery } from '../recovery'
import { sanitizePlaces } from '../places'
import { sanitizePlanner } from '../storage'
import { DEFAULT_CATEGORIES, defaultSettings, emptyDay } from '../time'
import type { DayPage, MonthPage, PlannerData, Settings, WeekPage, YearPage } from '../types'
import type { ItemTimes, StampMap, SyncRecord } from './types'
import { changedItemTimes, itemsInRecord } from './threeWay'

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>
    const next: Record<string, unknown> = {}
    for (const key of Object.keys(row).sort()) {
      if (row[key] !== undefined) next[key] = sortValue(row[key])
    }
    return next
  }
  return value
}

export function syncableSettings(settings: Settings): Omit<Settings, 'nvidiaProxyUrl'> {
  return {
    dayStartMinutes: settings.dayStartMinutes,
    dayEndMinutes: settings.dayEndMinutes,
    theme: settings.theme,
    remindersEnabled: settings.remindersEnabled,
    nvidiaModel: settings.nvidiaModel,
    planReminderEnabled: settings.planReminderEnabled,
    planReminderMinutes: settings.planReminderMinutes,
    focusMinutes: settings.focusMinutes,
    ...(settings.autoRescheduleMissed ? { autoRescheduleMissed: true } : {}),
    ...(typeof settings.autoAddPriorities === 'boolean' ? { autoAddPriorities: settings.autoAddPriorities } : {}),
    ...(typeof settings.timeboxDailyHours === 'number' ? { timeboxDailyHours: settings.timeboxDailyHours } : {}),
    ...(settings.skipDays !== undefined ? { skipDays: settings.skipDays } : {}),
    ...(settings.monthlyCapacity ? { monthlyCapacity: settings.monthlyCapacity } : {}),
    ...(settings.weeklyCapacity ? { weeklyCapacity: settings.weeklyCapacity } : {}),
    ...(settings.topPriorities ? { topPriorities: settings.topPriorities } : {}),
  }
}

export function payloadsFromData(data: PlannerData): Record<string, unknown> {
  const payloads: Record<string, unknown> = {
    settings: syncableSettings(data.settings),
    categories: data.categories,
    habits: data.habits,
    recurring: data.recurring,
  }
  if (data.places) payloads.places = data.places
  if (data.trips) payloads.trips = data.trips
  if (data.recovery) payloads.recovery = data.recovery
  if (data.queuedDayPriorities?.length) payloads.queuedDayPriorities = data.queuedDayPriorities
  for (const [date, page] of Object.entries(data.days)) payloads[`day:${date}`] = page
  for (const [year, page] of Object.entries(data.years)) payloads[`year:${year}`] = page
  for (const [month, page] of Object.entries(data.months)) payloads[`month:${month}`] = page
  for (const [weekStart, page] of Object.entries(data.weeks)) payloads[`week:${weekStart}`] = page
  for (const [date, ids] of Object.entries(data.habitLog)) payloads[`habitLog:${date}`] = ids
  return payloads
}

function fillItemTimes(key: string, value: unknown, times: ItemTimes | undefined, fallback: number): ItemTimes {
  const out: ItemTimes = { ...times }
  for (const id of itemsInRecord(key, value).keys()) {
    if (out[id] === undefined) out[id] = fallback
  }
  return out
}

export function stampLocalChanges(previous: PlannerData | null, next: PlannerData, stamps: StampMap, now: number): StampMap {
  const before = previous ? payloadsFromData(previous) : {}
  const after = payloadsFromData(next)
  const keys = new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(stamps)])
  const updated: StampMap = { ...stamps }
  for (const key of keys) {
    const had = Object.prototype.hasOwnProperty.call(before, key)
    const has = Object.prototype.hasOwnProperty.call(after, key)
    if (!previous) {
      if (has && !updated[key]) updated[key] = { updatedAt: now, deleted: false }
      continue
    }
    if (had && has && stableStringify(before[key]) === stableStringify(after[key])) continue
    if (!had && !has) continue
    // A local edit must be newer than the version it changed, even if the clock
    // has not advanced (same millisecond) or this device's clock is behind.
    const previousStamp = updated[key]
    const previousTime = previousStamp?.updatedAt ?? 0
    const at = Math.max(now, previousTime + 1)
    // Items without an individual timestamp inherit the previous record timestamp.
    let itemTimes = changedItemTimes(key, before[key], after[key], previousStamp ? fillItemTimes(key, before[key], previousStamp.itemTimes, previousTime) : undefined, at)
    if (itemTimes && !Object.keys(itemTimes).length) itemTimes = undefined
    updated[key] = { ...previousStamp, updatedAt: at, deleted: !has, ...(itemTimes ? { itemTimes } : {}) }
  }
  return updated
}

export function recordsFromData(data: PlannerData, stamps: StampMap, now: number): SyncRecord[] {
  const payloads = payloadsFromData(data)
  const keys = new Set([...Object.keys(payloads), ...Object.keys(stamps)])
  const records: SyncRecord[] = []
  for (const key of keys) {
    const stamp = stamps[key]
    const has = Object.prototype.hasOwnProperty.call(payloads, key)
    if (!has && !stamp?.deleted) continue
    records.push({
      key,
      updatedAt: stamp?.updatedAt ?? now,
      deleted: !has || Boolean(stamp?.deleted),
      payload: has ? payloads[key] : null,
    })
  }
  return records
}

function shell(data?: Partial<PlannerData>): PlannerData {
  return {
    version: 1,
    settings: data?.settings ?? defaultSettings(),
    days: data?.days ?? {},
    years: data?.years ?? {},
    months: data?.months ?? {},
    weeks: data?.weeks ?? {},
    categories: data?.categories ?? DEFAULT_CATEGORIES.map((category) => ({ ...category })),
    habits: data?.habits ?? [],
    habitLog: data?.habitLog ?? {},
    recurring: data?.recurring ?? [],
  }
}

function sanitized(partial: Partial<PlannerData>): PlannerData | null {
  return sanitizePlanner(shell(partial), false)
}

export function applyRecord(data: PlannerData, record: SyncRecord): PlannerData {
  const proxy = data.settings.nvidiaProxyUrl
  if (record.deleted) return removeRecord(data, record.key)

  if (record.key === 'settings') {
    const parsed = sanitized({ settings: { ...(record.payload as Settings), nvidiaProxyUrl: proxy } })
    if (!parsed) return data
    return { ...data, settings: { ...parsed.settings, nvidiaProxyUrl: proxy } }
  }
  if (record.key === 'recovery') {
    const book = sanitizeRecovery(record.payload)
    return book ? { ...data, recovery: book } : data
  }
  if (record.key === 'trips') {
    const trips = sanitizeTrips(record.payload)
    return trips ? { ...data, trips } : data
  }
  if (record.key === 'places') {
    const places = sanitizePlaces(record.payload)
    return places ? { ...data, places } : data
  }
  if (record.key === 'categories') {
    const parsed = sanitized({ categories: record.payload as PlannerData['categories'] })
    return parsed ? { ...data, categories: parsed.categories } : data
  }
  if (record.key === 'habits') {
    const parsed = sanitized({ habits: record.payload as PlannerData['habits'] })
    return parsed ? { ...data, habits: parsed.habits } : data
  }
  if (record.key === 'recurring') {
    const parsed = sanitized({ recurring: record.payload as PlannerData['recurring'] })
    return parsed ? { ...data, recurring: parsed.recurring } : data
  }
  if (record.key === 'queuedDayPriorities') {
    const items = Array.isArray(record.payload) ? (record.payload as PlannerData['queuedDayPriorities']) : []
    return { ...data, queuedDayPriorities: items }
  }
  if (record.key.startsWith('day:')) {
    const date = record.key.slice(4)
    const parsed = sanitized({ days: { [date]: record.payload as DayPage } })
    const page = parsed?.days[date] ?? emptyDay(date)
    return { ...data, days: { ...data.days, [date]: page } }
  }
  if (record.key.startsWith('year:')) {
    const year = record.key.slice(5)
    const parsed = sanitized({ years: { [year]: record.payload as YearPage } })
    const page = parsed?.years[year]
    return page ? { ...data, years: { ...data.years, [year]: page } } : data
  }
  if (record.key.startsWith('month:')) {
    const month = record.key.slice(6)
    const parsed = sanitized({ months: { [month]: record.payload as MonthPage } })
    const page = parsed?.months[month]
    return page ? { ...data, months: { ...data.months, [month]: page } } : data
  }
  if (record.key.startsWith('week:')) {
    const weekStart = record.key.slice(5)
    const parsed = sanitized({ weeks: { [weekStart]: record.payload as WeekPage } })
    const page = parsed?.weeks[weekStart]
    return page ? { ...data, weeks: { ...data.weeks, [weekStart]: page } } : data
  }
  if (record.key.startsWith('habitLog:')) {
    const date = record.key.slice(9)
    const parsed = sanitized({ habitLog: { [date]: record.payload as string[] } })
    return { ...data, habitLog: { ...data.habitLog, [date]: parsed?.habitLog[date] ?? [] } }
  }
  return data
}

export function removeRecord(data: PlannerData, key: string): PlannerData {
  if (key === 'queuedDayPriorities') {
    const next = { ...data }
    delete next.queuedDayPriorities
    return next
  }
  if (key === 'trips') {
    const next = { ...data }
    delete next.trips
    return next
  }
  if (key === 'places') {
    const next = { ...data }
    delete next.places
    return next
  }
  if (key.startsWith('day:')) {
    const days = { ...data.days }
    delete days[key.slice(4)]
    return { ...data, days }
  }
  if (key.startsWith('year:')) {
    const years = { ...data.years }
    delete years[key.slice(5)]
    return { ...data, years }
  }
  if (key.startsWith('month:')) {
    const months = { ...data.months }
    delete months[key.slice(6)]
    return { ...data, months }
  }
  if (key.startsWith('week:')) {
    const weeks = { ...data.weeks }
    delete weeks[key.slice(5)]
    return { ...data, weeks }
  }
  if (key.startsWith('habitLog:')) {
    const habitLog = { ...data.habitLog }
    delete habitLog[key.slice(9)]
    return { ...data, habitLog }
  }
  return data
}

export function plannerFromRecords(records: SyncRecord[], localProxy: string): { data: PlannerData; present: Set<string> } {
  let data = shell({
    settings: { ...defaultSettings(), nvidiaProxyUrl: localProxy },
    categories: [],
    habits: [],
  })
  const present = new Set<string>()
  for (const record of records) {
    if (record.deleted) continue
    present.add(record.key)
    data = applyRecord(data, record)
  }
  data = migratePriorityHierarchy({ ...data, settings: { ...data.settings, nvidiaProxyUrl: localProxy } })
  return { data, present }
}

export function chooseRecord(local: SyncRecord | undefined, remote: SyncRecord | undefined): 'local' | 'remote' | 'same' {
  if (!local && !remote) return 'same'
  if (!local) return 'remote'
  if (!remote) return 'local'
  if (remote.updatedAt > local.updatedAt) return 'remote'
  if (local.updatedAt > remote.updatedAt) return 'local'
  if (stableStringify(local) === stableStringify(remote)) return 'same'
  return 'local'
}
