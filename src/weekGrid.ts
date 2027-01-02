import { blockedHours } from './blockedHours'
import { resolveCategoryColor, type CategoryColorSpec } from './categoryColors'
import { blockGoalId, goalNumber } from './goalNumbers'
import { skipDayInfo } from './skipDays'
import { addDays, todayKey, weekStartKey } from './time'
import { tripOn } from './trips'
import type { PlannerData, TimeBlock } from './types'

export type WeekBlockItem = {
  block: TimeBlock
  colorSpec: CategoryColorSpec | null
  goalCode: string | null
}

export type WeekDayColumn = {
  date: string
  weekday: string
  dayNum: number
  isToday: boolean
  skipLabel: string | null
  tripTitle: string | null
  bookedMinutes: number
  freeMinutes: number
  blocks: WeekBlockItem[]
}

export type WeekHabitRow = {
  habitId: string
  name: string
  colorSpec: CategoryColorSpec | null
  days: Array<{ date: string; done: boolean }>
  doneCount: number
}

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function buildWeekGrid(data: PlannerData, anchorDate: string, now = new Date()): WeekDayColumn[] {
  const start = weekStartKey(anchorDate)
  const today = todayKey(now)
  const cols: WeekDayColumn[] = []

  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i)
    const day = data.days[date]
    const stats = blockedHours(data, [date], now)
    const skip = skipDayInfo(data, date)
    const trip = tripOn(data, date)
    const sorted = [...(day?.blocks ?? [])].sort((a, b) => a.startMinutes - b.startMinutes || a.durationMinutes - b.durationMinutes || a.id.localeCompare(b.id))
    const blocks: WeekBlockItem[] = sorted.map((block) => {
      const gId = blockGoalId(data, block, date)
      const color = resolveCategoryColor(data, {
        categoryId: block.categoryId,
        goalId: gId ?? block.goalId ?? block.termGoalId,
        habitId: block.habitId,
        travel: !!block.travel,
        journey: !!block.journey,
      })
      return {
        block,
        colorSpec: color?.spec ?? null,
        goalCode: gId ? goalNumber(data, gId) ?? null : null,
      }
    })
    cols.push({
      date,
      weekday: WEEKDAY_SHORT[i]!,
      dayNum: Number(date.slice(8, 10)),
      isToday: date === today,
      skipLabel: skip && !skip.trip ? skip.label : null,
      tripTitle: trip ? trip.title : null,
      bookedMinutes: stats.blocked,
      freeMinutes: stats.free,
      blocks,
    })
  }
  return cols
}

export function buildWeekHabitMatrix(data: PlannerData, anchorDate: string): WeekHabitRow[] {
  const start = weekStartKey(anchorDate)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  return data.habits.map((h) => {
    const color = resolveCategoryColor(data, {
      categoryId: (h as { categoryId?: string }).categoryId,
      habitId: h.id,
    })
    const days = dates.map((date) => ({
      date,
      done: !!(data.habitLog?.[date]?.includes(h.id)),
    }))
    return {
      habitId: h.id,
      name: h.name,
      colorSpec: color?.spec ?? null,
      days,
      doneCount: days.filter((d) => d.done).length,
    }
  })
}
