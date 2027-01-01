import { weekDates } from './follow'
import { addDays, addMonths, daysInMonth, formatMonthLabel, formatWeekLabel, getMonth, getWeek, getYear, monthKey, weekStartKey, yearKey } from './time'
import type { BlockColor, GoalItem, PlannerData } from './types'

export type AnalyticsScope = 'year' | 'month' | 'week'

export type CategoryRow = {
  id: string
  name: string
  color: BlockColor | 'none'
}

export type GoalCategoryStat = CategoryRow & {
  total: number
  done: number
  /** 0-100 */
  completion: number
  highTotal: number
  highDone: number
}

export type TimeCategoryStat = CategoryRow & {
  plannedMinutes: number
  doneMinutes: number
  /** Share of planned minutes, 0-100 */
  share: number
}

export const UNCATEGORISED = 'none'

/** Every category in settings order, then Uncategorised. */
export function categoryRows(data: PlannerData): CategoryRow[] {
  return [
    ...data.categories.map((category) => ({ id: category.id, name: category.name, color: category.color })),
    { id: UNCATEGORISED, name: 'Uncategorised', color: 'none' as const },
  ]
}

/** The anchor date moved by whole periods. */
export function shiftPeriodAnchor(scope: AnalyticsScope, anchor: string, amount: number): string {
  if (scope === 'week') return addDays(anchor, amount * 7)
  if (scope === 'month') return `${addMonths(monthKey(anchor), amount)}-01`
  return `${Number(yearKey(anchor)) + amount}-01-01`
}

export function periodKey(scope: AnalyticsScope, anchor: string): string {
  if (scope === 'year') return yearKey(anchor)
  if (scope === 'month') return monthKey(anchor)
  return weekStartKey(anchor)
}

export function periodLabel(scope: AnalyticsScope, anchor: string): string {
  if (scope === 'year') return yearKey(anchor)
  if (scope === 'month') return formatMonthLabel(monthKey(anchor))
  return formatWeekLabel(weekStartKey(anchor))
}

export function periodDates(scope: AnalyticsScope, anchor: string): string[] {
  if (scope === 'week') return weekDates(weekStartKey(anchor))
  if (scope === 'month') return daysInMonth(monthKey(anchor))
  const year = yearKey(anchor)
  return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`).flatMap(daysInMonth)
}

/** Goals stored on the Year, Month or Week page for the period. */
export function goalsForPeriod(data: PlannerData, scope: AnalyticsScope, anchor: string): GoalItem[] {
  if (scope === 'year') return getYear(data, yearKey(anchor)).goals
  if (scope === 'month') return getMonth(data, monthKey(anchor)).goals
  return getWeek(data, weekStartKey(anchor)).goals
}

function bucket(data: PlannerData, categoryId: string | undefined): string {
  if (!categoryId) return UNCATEGORISED
  return data.categories.some((category) => category.id === categoryId) ? categoryId : UNCATEGORISED
}

export function goalsByCategory(data: PlannerData, goals: GoalItem[]): { rows: GoalCategoryStat[]; total: GoalCategoryStat } {
  const counts = new Map<string, { total: number; done: number; highTotal: number; highDone: number }>()
  for (const goal of goals) {
    const id = bucket(data, goal.categoryId)
    const entry = counts.get(id) ?? { total: 0, done: 0, highTotal: 0, highDone: 0 }
    if (goal.priority === 'high') {
      entry.highTotal += 1
      if (goal.done) entry.highDone += 1
    }
    entry.total += 1
    if (goal.done) entry.done += 1
    counts.set(id, entry)
  }
  const rows = categoryRows(data).map((row) => {
    const entry = counts.get(row.id) ?? { total: 0, done: 0, highTotal: 0, highDone: 0 }
    return { ...row, ...entry, completion: entry.total ? Math.round((entry.done / entry.total) * 100) : 0 }
  })
  const total = goals.length
  const done = goals.filter((goal) => goal.done).length
  return {
    rows,
    total: {
      id: 'total',
      name: 'All goals',
      color: 'none',
      total,
      done,
      completion: total ? Math.round((done / total) * 100) : 0,
      highTotal: goals.filter((goal) => goal.priority === 'high').length,
      highDone: goals.filter((goal) => goal.priority === 'high' && goal.done).length,
    },
  }
}

export function timeByCategory(
  data: PlannerData,
  dates: string[],
): { rows: TimeCategoryStat[]; plannedMinutes: number; doneMinutes: number } {
  const totals = new Map<string, { planned: number; done: number }>()
  for (const date of dates) {
    for (const block of data.days[date]?.blocks ?? []) {
      const id = bucket(data, block.categoryId)
      const entry = totals.get(id) ?? { planned: 0, done: 0 }
      entry.planned += block.durationMinutes
      if (block.done) entry.done += block.durationMinutes
      totals.set(id, entry)
    }
  }
  let plannedMinutes = 0
  let doneMinutes = 0
  for (const entry of totals.values()) {
    plannedMinutes += entry.planned
    doneMinutes += entry.done
  }
  const rows = categoryRows(data).map((row) => {
    const entry = totals.get(row.id) ?? { planned: 0, done: 0 }
    return {
      ...row,
      plannedMinutes: entry.planned,
      doneMinutes: entry.done,
      share: plannedMinutes ? Math.round((entry.planned / plannedMinutes) * 100) : 0,
    }
  })
  return { rows, plannedMinutes, doneMinutes }
}

/** Goal counts per category for the chip summary on goal lists, e.g. "Study 4". */
export function goalChipCounts(data: PlannerData, goals: GoalItem[]): Array<CategoryRow & { count: number }> {
  return goalsByCategory(data, goals)
    .rows.filter((row) => row.total > 0)
    .map((row) => ({ id: row.id, name: row.name, color: row.color, count: row.total }))
}
