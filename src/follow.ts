import { isPastTime } from './capacityTime'
import { plainBlocks } from './places'
import { addDays, canPlace, getDay, parseDateKey, todayKey, uid, weekStartKey } from './time'
import type { DayPlanDraft, PlannerData, RecurringBox, TimeBlock } from './types'

export function habitDone(data: PlannerData, date: string, habitId: string): boolean {
  return (data.habitLog[date] ?? []).includes(habitId)
}

export function habitStreak(data: PlannerData, habitId: string, today = todayKey()): number {
  let cursor = habitDone(data, today, habitId) ? today : addDays(today, -1)
  let count = 0
  while (habitDone(data, cursor, habitId)) {
    count += 1
    cursor = addDays(cursor, -1)
  }
  return count
}

export function weekdayMondayFirst(dateKey: string): number {
  const day = parseDateKey(dateKey).getDay()
  return day === 0 ? 7 : day
}

export function recurringMatches(box: RecurringBox, dateKey: string): boolean {
  const weekday = weekdayMondayFirst(dateKey)
  if (box.recurrence === 'daily') return true
  if (box.recurrence === 'weekdays') return weekday <= 5
  return box.weekday === weekday
}

export function applyRecurring(data: PlannerData, date: string): PlannerData {
  const page = getDay(data, date)
  const skipped = new Set(page.skippedRecurring ?? [])
  const present = new Set(page.blocks.flatMap((block) => (block.recurringId ? [block.recurringId] : [])))
  const blocks = [...page.blocks]
  let changed = false

  for (const box of data.recurring) {
    if (box.createdOn && date < box.createdOn) continue
    if (!recurringMatches(box, date) || skipped.has(box.id) || present.has(box.id)) continue
    const candidate = { startMinutes: box.startMinutes, durationMinutes: box.durationMinutes }
    if (
      box.startMinutes < data.settings.dayStartMinutes ||
      box.startMinutes + box.durationMinutes > data.settings.dayEndMinutes ||
      !canPlace(plainBlocks(blocks), candidate)
    ) {
      continue
    }
    const created: TimeBlock = {
      id: uid(),
      title: box.title,
      startMinutes: box.startMinutes,
      durationMinutes: box.durationMinutes,
      color: box.color,
      done: false,
      priority: box.priority,
      recurringId: box.id,
      ...(box.placeId ? { placeId: box.placeId } : {}),
      categoryId: box.categoryId,
    }
    blocks.push(created)
    changed = true
  }

  if (!changed && data.days[date]) return data
  if (!changed) return data
  return {
    ...data,
    days: {
      ...data.days,
      [date]: { ...page, blocks, skippedRecurring: page.skippedRecurring ?? [] },
    },
  }
}

export type DayStats = {
  planned: number
  done: number
  rate: number
  boxedMinutes: number
  doneMinutes: number
}

export function dayStats(data: PlannerData, date: string): DayStats {
  const page = data.days[date]
  if (!page) return { planned: 0, done: 0, rate: 0, boxedMinutes: 0, doneMinutes: 0 }
  const priorities = [...page.priorities.filter((item) => item !== null), ...(page.donePriorities ?? [])]
  const workBlocks = page.blocks.filter((block) => !block.travel)
  const planned = priorities.length + workBlocks.length
  const done = priorities.filter((item) => item.done).length + workBlocks.filter((block) => block.done).length
  const boxedMinutes = page.blocks.reduce((sum, block) => sum + block.durationMinutes, 0)
  const doneMinutes = page.blocks.filter((block) => block.done).reduce((sum, block) => sum + block.durationMinutes, 0)
  return {
    planned,
    done,
    rate: planned === 0 ? 0 : done / planned,
    boxedMinutes,
    doneMinutes,
  }
}

export function hoursByCategory(data: PlannerData, dates: string[]): Array<{ id: string; name: string; minutes: number }> {
  const totals = new Map<string, number>()
  for (const date of dates) {
    for (const block of data.days[date]?.blocks ?? []) {
      const id = block.categoryId || 'none'
      totals.set(id, (totals.get(id) ?? 0) + block.durationMinutes)
    }
  }
  const rows = data.categories.map((category) => ({
    id: category.id,
    name: category.name,
    minutes: totals.get(category.id) ?? 0,
  }))
  for (const [id, minutes] of totals) {
    if (id === 'travel' && !rows.some((r) => r.id === id)) rows.push({ id, name: 'Travel', minutes })
  }
  const uncategorized = totals.get('none') ?? 0
  if (uncategorized > 0) rows.push({ id: 'none', name: 'Uncategorized', minutes: uncategorized })
  return rows.filter((row) => row.minutes > 0)
}

export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
}

export function recentWeekStarts(today = todayKey(), count = 6): string[] {
  const current = weekStartKey(today)
  return Array.from({ length: count }, (_, index) => addDays(current, (index - count + 1) * 7))
}

export function fitPlanBlocks(
  data: PlannerData,
  date: string,
  draft: DayPlanDraft['blocks'],
): DayPlanDraft['blocks'] {
  const page = getDay(data, date)
  const placed = [...page.blocks]
  const accepted: DayPlanDraft['blocks'] = []
  for (const block of draft) {
    const durationMinutes = Math.max(30, Math.round(block.durationMinutes / 30) * 30)
    const startMinutes = Math.round(block.startMinutes / 30) * 30
    const candidate = { startMinutes, durationMinutes }
    if (
      isPastTime(date, startMinutes) ||
      startMinutes < data.settings.dayStartMinutes ||
      startMinutes + durationMinutes > data.settings.dayEndMinutes ||
      !canPlace(plainBlocks(placed), candidate)
    ) {
      continue
    }
    placed.push({
      id: 'draft',
      title: block.title,
      startMinutes,
      durationMinutes,
      color: 'sage',
      done: false,
      priority: false,
    })
    accepted.push({ ...block, startMinutes, durationMinutes })
  }
  return accepted
}
