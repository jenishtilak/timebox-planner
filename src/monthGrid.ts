import { blockedHours } from './blockedHours'
import { resolveCategoryColor } from './categoryColors'
import { blockGoalId } from './goalNumbers'
import { skipDayInfo } from './skipDays'
import { addDays, daysInMonth, monthKey, todayKey, weekStartKey } from './time'
import { tripOn } from './trips'
import type { PlannerData } from './types'

export type MonthDayCell = {
  date: string
  dayNum: number
  inMonth: boolean
  isToday: boolean
  skipLabel: string | null
  tripTitle: string | null
  bookedMinutes: number
  freeMinutes: number
  blocksCount: number
  categoryColors: string[]
}

export type MonthWeekRow = {
  weekStart: string
  cells: MonthDayCell[]
  weekBookedMinutes: number
  weekCapacityHours: number | null
}

export type MonthHabitSummary = {
  habitId: string
  name: string
  accent: string
  doneDays: number
  totalDays: number
}

export function buildMonthCalendar(data: PlannerData, anchorDate: string, now = new Date()): MonthWeekRow[] {
  const month = monthKey(anchorDate)
  const today = todayKey(now)
  const firstOfMonth = month + '-01'
  const lastOfMonth = daysInMonth(month).at(-1)!
  const gridStart = weekStartKey(firstOfMonth)
  const gridDates: string[] = []
  let cursor = gridStart
  while (cursor <= lastOfMonth || gridDates.length % 7 !== 0) {
    gridDates.push(cursor)
    cursor = addDays(cursor, 1)
    if (gridDates.length >= 42) break
  }
  const rows: MonthWeekRow[] = []

  for (let i = 0; i < gridDates.length; i += 7) {
    const slice = gridDates.slice(i, i + 7)
    const ws = weekStartKey(slice[0]!)
    let weekBooked = 0
    const cells: MonthDayCell[] = slice.map((date) => {
      const inMonth = date.startsWith(month)
      const day = data.days[date]
      const stats = blockedHours(data, [date], now)
      if (inMonth) weekBooked += stats.blocked
      const skip = skipDayInfo(data, date)
      const trip = tripOn(data, date)
      const colors: string[] = []
      for (const b of day?.blocks ?? []) {
        if (b.travel || b.journey) continue
        const gId = blockGoalId(data, b, date)
        const c = resolveCategoryColor(data, {
          categoryId: b.categoryId,
          goalId: gId ?? b.goalId ?? b.termGoalId,
          habitId: b.habitId,
        })
        const hex = c?.spec.accent ?? '#2f6bff'
        if (!colors.includes(hex)) colors.push(hex)
        if (colors.length >= 4) break
      }
      return {
        date,
        dayNum: Number(date.slice(8, 10)),
        inMonth,
        isToday: date === today,
        skipLabel: skip && !skip.trip ? skip.label : null,
        tripTitle: trip ? trip.title : null,
        bookedMinutes: stats.blocked,
        freeMinutes: stats.free,
        blocksCount: day?.blocks.length ?? 0,
        categoryColors: colors,
      }
    })
    const weekCap = data.weeks[ws]?.capacity?.hours ?? data.settings.weeklyCapacity?.hours ?? null
    rows.push({
      weekStart: ws,
      cells,
      weekBookedMinutes: weekBooked,
      weekCapacityHours: typeof weekCap === 'number' && weekCap > 0 ? weekCap : null,
    })
  }
  return rows
}

export function buildMonthHabitSummary(data: PlannerData, anchorDate: string): MonthHabitSummary[] {
  const month = monthKey(anchorDate)
  const days = daysInMonth(month)
  return data.habits.map((h) => {
    const c = resolveCategoryColor(data, {
      categoryId: (h as { categoryId?: string }).categoryId,
      habitId: h.id,
    })
    const doneDays = days.filter((d) => !!(data.habitLog?.[d]?.includes(h.id))).length
    return {
      habitId: h.id,
      name: h.name,
      accent: c?.spec.accent ?? '#2f6bff',
      doneDays,
      totalDays: days.length,
    }
  })
}
