import { reservationRows } from './termReservations'
import { futureBlockMinutes, periodTime } from './capacityTime'
import { applyRecurring } from './follow'
import { daysInMonth, getDay, getMonth, todayKey } from './time'
import type { GoalItem, MonthCapacity, PlannerData, TimeBlock } from './types'

const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 744

export function sanitizeCapacity(value: unknown): MonthCapacity | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const stamp = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? { updatedAt: row.updatedAt } : {}
  if (row.useDefault === true) return { hours: 0, useDefault: true, ...stamp }
  if (!valid(row.hours)) return undefined
  const categories: Record<string, number> = {}
  if (row.categories && typeof row.categories === 'object') {
    for (const [id, hours] of Object.entries(row.categories as Record<string, unknown>)) {
      if (valid(hours) && id !== '__proto__') categories[id] = Math.round(hours * 100) / 100
    }
  }
  return { hours: Math.round(row.hours * 100) / 100, ...(Object.keys(categories).length ? { categories } : {}), ...stamp }
}

/** Keep the capacity that exists; when both exist, keep the more recently edited one. */
export function mergeCapacity(local?: MonthCapacity, remote?: MonthCapacity): MonthCapacity | undefined {
  if (!local) return remote
  if (!remote) return local
  return (remote.updatedAt ?? 0) > (local.updatedAt ?? 0) ? remote : local
}

export function effectiveCapacity(data: PlannerData, month: string): { capacity?: MonthCapacity; source: 'month' | 'default' | 'none' } {
  const own = data.months[month]?.capacity
  if (own && !own.useDefault) return { capacity: own, source: 'month' }
  if (data.settings.monthlyCapacity && !data.settings.monthlyCapacity.useDefault) return { capacity: data.settings.monthlyCapacity, source: 'default' }
  return { source: 'none' }
}

export function allGoals(data: PlannerData): Map<string, GoalItem> {
  const map = new Map<string, GoalItem>()
  for (const pages of [data.years, data.months, data.weeks]) {
    for (const page of Object.values(pages)) for (const goal of page.goals as GoalItem[]) map.set(goal.id, goal)
  }
  return map
}

export const fmtHours = (minutes: number): string => String(Math.round((minutes / 60) * 100) / 100)

export function capacitySummary(data: PlannerData, month: string, now = new Date()) {
  const goals = allGoals(data)
  const cat = (id?: string, goalId?: string) => {
    const value = id || (goalId ? goals.get(goalId)?.categoryId : undefined)
    return value && data.categories.some((c) => c.id === value) ? value : ''
  }
  let planned = 0
  let futurePlanned = 0
  let habits = 0
  let done = 0
  const byCategory: Record<string, number> = {}
  const futureByCategory: Record<string, number> = {}
  for (const date of daysInMonth(month)) {
    for (const block of getDay(applyRecurring(data, date), date).blocks as TimeBlock[]) {
      if (block.travel) continue
      if (block.habitId) {
        habits += block.durationMinutes
        continue
      }
      planned += block.durationMinutes
      const future = futureBlockMinutes(block, date, now)
      futurePlanned += future
      if (block.done) done += block.durationMinutes
      const id = cat(block.categoryId, block.goalId)
      byCategory[id] = (byCategory[id] ?? 0) + block.durationMinutes
      futureByCategory[id] = (futureByCategory[id] ?? 0) + future
    }
  }
  const monthGoals = getMonth(data, month).goals
  const estimatedByCategory: Record<string, number> = {}
  let estimated = 0
  for (const goal of monthGoals) {
    const minutes = (goal.estimatedHours ?? 0) * 60
    estimated += minutes
    const id = cat(goal.categoryId)
    estimatedByCategory[id] = (estimatedByCategory[id] ?? 0) + minutes
  }
  const { capacity, source } = effectiveCapacity(data, month)
  const time = periodTime(data, daysInMonth(month), now)
  const base = capacity ? Math.round(capacity.hours * 60) : undefined
  const available = base === undefined ? undefined : Math.round(base * time.activeFraction)
  const futureCapacity = available === undefined ? undefined : Math.round(available * time.futureFraction)
  const limits: Record<string, number> = {}
  if (capacity?.categories) {
    for (const [id, hours] of Object.entries(capacity.categories)) {
      if (data.categories.some((c) => c.id === id)) limits[id] = Math.round(hours * 60 * time.activeFraction)
    }
  }
  return {
    month,
    source,
    base,
    skipped: time.skipped,
    futureFraction: time.futureFraction,
    futureCapacity,
    futurePlanned,
    futureByCategory,
    elapsed: available === undefined ? 0 : Math.max(0, available - (futureCapacity ?? 0) - (planned - futurePlanned)),
    available,
    planned,
    habits,
    done,
    estimated,
    remaining: futureCapacity === undefined ? undefined : Math.max(0, futureCapacity - futurePlanned),
    byCategory,
    estimatedByCategory,
    limits,
    unestimated: monthGoals.filter((g) => !g.estimatedHours).length,
  }
}

/** Tracks remaining monthly capacity while a plan is built or applied. */
export class CapacityLedger {
  private months = new Map<string, ReturnType<typeof capacitySummary>>()
  private data: PlannerData
  private now: Date

  private respectReservations: boolean
  constructor(data: PlannerData, now = new Date(), respectReservations = true) {
    this.data = data
    this.now = now
    this.respectReservations = respectReservations
  }

  private get(month: string) {
    let item = this.months.get(month)
    if (!item) {
      item = capacitySummary(this.data, month, this.now)
      this.months.set(month, item)
      if (this.respectReservations) {
        for (const r of reservationRows(this.data)) {
          if (r.month !== month || r.month < todayKey(this.now)) continue
          const id = r.categoryId && this.data.categories.some((c) => c.id === r.categoryId) ? r.categoryId : ''
          item.futurePlanned += r.minutes
          item.futureByCategory[id] = (item.futureByCategory[id] ?? 0) + r.minutes
        }
      }
    }
    return item
  }

  limited(month: string): boolean {
    return this.get(month).available !== undefined
  }

  total(month: string): number {
    const s = this.get(month)
    return s.futureCapacity === undefined ? Infinity : Math.max(0, s.futureCapacity - s.futurePlanned)
  }

  available(month: string, categoryId?: string): number {
    const s = this.get(month)
    if (s.available === undefined) return Infinity
    const total = Math.max(0, (s.futureCapacity ?? 0) - s.futurePlanned)
    const id = categoryId && this.data.categories.some((c) => c.id === categoryId) ? categoryId : ''
    if (id && Object.prototype.hasOwnProperty.call(s.limits, id)) {
      return Math.max(0, Math.min(total, Math.round(s.limits[id] * s.futureFraction) - (s.futureByCategory[id] ?? 0)))
    }
    // Hours split into specific categories stay reserved for those categories.
    let reserved = 0
    for (const [key, limit] of Object.entries(s.limits)) reserved += Math.max(0, Math.round(limit * s.futureFraction) - (s.futureByCategory[key] ?? 0))
    return Math.max(0, total - reserved)
  }

  add(month: string, categoryId: string | undefined, minutes: number): void {
    const s = this.get(month)
    const id = categoryId && this.data.categories.some((c) => c.id === categoryId) ? categoryId : ''
    s.planned += minutes
    s.futurePlanned += minutes
    s.byCategory[id] = (s.byCategory[id] ?? 0) + minutes
    s.futureByCategory[id] = (s.futureByCategory[id] ?? 0) + minutes
  }
}
