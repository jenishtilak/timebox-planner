import { sanitizeAutoPriorityFields } from './autoPriorities'
import { sanitizeHierarchyFields as hierarchyFields } from './priorityHierarchy'
import { ownPlaces, placeFields, resolver, type MultiPlaceItem } from './places'
import { addDays, getMonth, getWeek, getYear, monthKey, parseDateKey, uid, weekStartKey } from './time'
import type { DonePriority, PeriodPriority, PeriodPrioritySlots, PlannerData } from './types'

export type PriorityScope = 'week' | 'month' | 'year'

export function isoWeekKey(date: string): string {
  const thursday = parseDateKey(addDays(weekStartKey(date), 3))
  const isoYear = thursday.getFullYear()
  const first = new Date(isoYear, 0, 1)
  const day = Math.round((Date.UTC(isoYear, thursday.getMonth(), thursday.getDate()) - Date.UTC(isoYear, first.getMonth(), first.getDate())) / 86400000)
  const week = Math.floor(day / 7) + 1
  return isoYear + '-W' + String(week).padStart(2, '0')
}

/** Existing synced week records use the Monday of the ISO week; month records use YYYY-MM. */
export function periodPriorityStorageKey(scope: PriorityScope, date: string): string {
  if (scope === 'year') return 'year:' + date.slice(0, 4)
  if (scope === 'month') return 'month:' + monthKey(date)
  const iso = isoWeekKey(date)
  const [year, week] = iso.split('-W').map(Number)
  const jan4 = year + '-01-04'
  return 'week:' + addDays(weekStartKey(jan4), (week! - 1) * 7)
}

export function sanitizePeriodPriorities(value: unknown): PeriodPrioritySlots {
  const rows = Array.isArray(value) ? value : []
  return [0, 1, 2].map((index) => {
    const value = rows[index]
    if (!value || typeof value !== 'object') return null
    const row = value as Record<string, unknown>
    const text = typeof row.text === 'string' ? row.text.trim().slice(0, 500) : ''
    if (!text) return null
    return {
      id: typeof row.id === 'string' && row.id ? row.id : uid(),
      text,
      done: row.done === true,
      ...(typeof row.goalId === 'string' && row.goalId ? { goalId: row.goalId } : {}),
      ...(typeof row.dumpId === 'string' && row.dumpId ? { dumpId: row.dumpId } : {}),
      ...hierarchyFields(row),
      ...sanitizeAutoPriorityFields(row),
      ...placeFields(ownPlaces(row as MultiPlaceItem)),
    }
  }) as PeriodPrioritySlots
}

function pageKey(scope: PriorityScope, date: string): string {
  return periodPriorityStorageKey(scope, date).split(':')[1]!
}

export function getPeriodPriorities(data: PlannerData, scope: PriorityScope, date: string): PeriodPrioritySlots {
  const key = pageKey(scope, date)
  const slots = scope === 'year' ? data.years[key]?.priorities : scope === 'week' ? data.weeks[key]?.priorities : data.months[key]?.priorities
  return [slots?.[0] ?? null, slots?.[1] ?? null, slots?.[2] ?? null]
}

export function setPeriodPriorities(data: PlannerData, scope: PriorityScope, date: string, priorities: PeriodPrioritySlots): PlannerData {
  const key = pageKey(scope, date)
  if (scope === 'week') {
    return { ...data, weeks: { ...data.weeks, [key]: { ...getWeek(data, key), priorities } } }
  }
  if (scope === 'year') return { ...data, years: { ...data.years, [key]: { ...getYear(data, key), priorities } } }
  return { ...data, months: { ...data.months, [key]: { ...getMonth(data, key), priorities } } }
}

export function periodPriorityPlaces(data: PlannerData, priority: PeriodPriority): string[] {
  const places = resolver(data)
  const own = places.validPlaces(priority)
  return own.length ? own : places.goalPlaces(priority.goalId)
}

export function periodPriorityPlace(data: PlannerData, priority: PeriodPriority): string | undefined {
  return periodPriorityPlaces(data, priority)[0]
}

export function mergePeriodPriorities(local?: PeriodPrioritySlots, remote?: PeriodPrioritySlots): PeriodPrioritySlots | undefined {
  if (!local) return remote
  if (!remote) return local
  const result = local.map((p) => p ? { ...p } : null) as PeriodPrioritySlots
  for (const [index, priority] of remote.entries()) {
    if (!priority) continue
    const existing = result.find((p) => p?.id === priority.id)
    if (existing) {
      existing.done = existing.done || priority.done
      continue
    }
    const free = result[index] === null ? index : result.findIndex((p) => p === null)
    if (free >= 0) result[free] = { ...priority }
  }
  return result
}

export function sanitizeStoredPriorities(value: unknown): PeriodPriority[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((row) => {
    const item = sanitizePeriodPriorities([row, null, null])[0]
    if (!item || seen.has(item.id)) return []
    seen.add(item.id)
    return [item]
  })
}

export function completionFields(value: unknown): Pick<DonePriority, 'doneAt' | 'originalSlot'> {
  if (!value || typeof value !== 'object') return {}
  const row = value as Record<string, unknown>
  return {
    ...(Array.isArray(row.previousOrder) ? { previousOrder: row.previousOrder.filter((id): id is string => typeof id === 'string') } : {}),
    ...(typeof row.doneAt === 'number' && Number.isFinite(row.doneAt) && row.doneAt > 0 ? { doneAt: row.doneAt } : {}),
    ...(typeof row.originalSlot === 'number' && Number.isInteger(row.originalSlot) && row.originalSlot >= 0 ? { originalSlot: row.originalSlot } : {}),
  }
}
