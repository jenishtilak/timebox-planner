import { reservationRows } from './termReservations'
import { applyRecurring } from './follow'
import { effectiveCapacity } from './capacity'
import { futureBlockMinutes, periodTime } from './capacityTime'
import { addDays, getDay, todayKey, weekStartKey } from './time'
import type { MonthCapacity, PlannerData } from './types'

export function effectiveWeekCapacity(data: PlannerData, date: string): { capacity?: MonthCapacity; source: 'week' | 'default' | 'none' } {
  const own = data.weeks[weekStartKey(date)]?.capacity
  if (own && !own.useDefault) return { capacity: own, source: 'week' }
  if (data.settings.weeklyCapacity && !data.settings.weeklyCapacity.useDefault) return { capacity: data.settings.weeklyCapacity, source: 'default' }
  return { source: 'none' }
}

export function weekCapacitySummary(data: PlannerData, date: string, now = new Date()) {
  const weekStart = weekStartKey(date)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const time = periodTime(data, dates, now)
  const { capacity, source } = effectiveWeekCapacity(data, date)
  let planned = 0
  let futurePlanned = 0
  let done = 0
  let habits = 0
  const byCategory: Record<string, number> = {}
  const futureByCategory: Record<string, number> = {}
  const goals = new Map([...Object.values(data.years), ...Object.values(data.months), ...Object.values(data.weeks)]
    .flatMap((p) => p.goals).map((g) => [g.id, g]))
  for (const day of dates) {
    for (const b of getDay(applyRecurring(data, day), day).blocks) {
      if (b.travel) continue
      if (b.habitId) { habits += b.durationMinutes; continue }
      planned += b.durationMinutes
      if (b.done) done += b.durationMinutes
      const future = futureBlockMinutes(b, day, now)
      futurePlanned += future
      const raw = b.categoryId || (b.goalId ? goals.get(b.goalId)?.categoryId : undefined)
      const id = raw && data.categories.some((c) => c.id === raw) ? raw : ''
      byCategory[id] = (byCategory[id] ?? 0) + b.durationMinutes
      futureByCategory[id] = (futureByCategory[id] ?? 0) + future
    }
  }
  const base = capacity ? Math.round(capacity.hours * 60) : undefined
  const available = base === undefined ? undefined : Math.round(base * time.activeFraction)
  const futureCapacity = available === undefined ? undefined : Math.round(available * time.futureFraction)
  const remaining = futureCapacity === undefined ? undefined : Math.max(0, futureCapacity - futurePlanned)
  const pastCapacity = available === undefined ? 0 : available - (futureCapacity ?? 0)
  const elapsed = Math.max(0, pastCapacity - (planned - futurePlanned))
  const limits: Record<string, number> = {}
  if (capacity?.categories) {
    for (const [id, h] of Object.entries(capacity.categories)) {
      if (data.categories.some((c) => c.id === id)) limits[id] = Math.round(h * 60 * time.activeFraction)
    }
  }
  return {
    weekStart, dates, source, base, available, planned, futurePlanned, futureCapacity, remaining,
    elapsed, done, habits, skipped: time.skipped, skippedMinutes: base === undefined ? 0 : base - (available ?? 0),
    limits, byCategory, futureByCategory, futureFraction: time.futureFraction,
  }
}

/** Separate ledger for weekly limits; monthly ledger remains independent. */
export class WeekCapacityLedger {
  private weeks = new Map<string, ReturnType<typeof weekCapacitySummary>>()
  private data: PlannerData
  private now: Date
  private respectReservations: boolean
  constructor(data: PlannerData, now = new Date(), respectReservations = true) {
    this.data = data
    this.now = now
    this.respectReservations = respectReservations
  }
  get(date: string) {
    const key = weekStartKey(date)
    let s = this.weeks.get(key)
    if (!s) {
      s = weekCapacitySummary(this.data, key, this.now)
      this.weeks.set(key, s)
      if (this.respectReservations) {
        for (const r of reservationRows(this.data)) {
          if (r.week !== key || r.month < todayKey(this.now)) continue
          const id = r.categoryId && this.data.categories.some((c) => c.id === r.categoryId) ? r.categoryId : ''
          s.futurePlanned += r.minutes
          s.futureByCategory[id] = (s.futureByCategory[id] ?? 0) + r.minutes
        }
      }
    }
    return s
  }
  limited(date: string): boolean {
    return this.get(date).available !== undefined
  }
  available(date: string, categoryId?: string): number {
    const s = this.get(date)
    if (s.futureCapacity === undefined) return Infinity
    const id = categoryId && this.data.categories.some((c) => c.id === categoryId) ? categoryId : ''
    let reserved = 0
    for (const [key, limit] of Object.entries(s.limits)) {
      const left = Math.max(0, Math.round(limit * s.futureFraction) - (s.futureByCategory[key] ?? 0))
      if (id === key) return Math.max(0, Math.min(s.futureCapacity - s.futurePlanned, left))
      reserved += left
    }
    return Math.max(0, s.futureCapacity - s.futurePlanned - reserved)
  }
  total(date: string): number {
    const s = this.get(date)
    return s.futureCapacity === undefined ? Infinity : Math.max(0, s.futureCapacity - s.futurePlanned)
  }
  add(date: string, categoryId: string | undefined, minutes: number): void {
    const s = this.get(date)
    const id = categoryId && this.data.categories.some((c) => c.id === categoryId) ? categoryId : ''
    s.futurePlanned += minutes
    s.planned += minutes
    s.futureByCategory[id] = (s.futureByCategory[id] ?? 0) + minutes
    s.byCategory[id] = (s.byCategory[id] ?? 0) + minutes
  }
}

export function hasAiCapacity(data: PlannerData, level: string, anchor: string, months: string[]): boolean {
  if (months.some((m) => effectiveCapacity(data, m).capacity !== undefined)) return true
  return level === 'week' && effectiveWeekCapacity(data, anchor).capacity !== undefined
}
