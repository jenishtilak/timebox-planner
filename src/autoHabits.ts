import { isSkipDay } from './skipDays'
import { applyRecurring } from './follow'
import { habitDue, reserveHabits } from './habitSchedule'
import { getDay, todayKey } from './time'
import type { Habit, PlannerData, TimeBlock } from './types'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function hasHabitBlock(blocks: TimeBlock[], habit: Habit): boolean {
  return blocks.some((b) => b.habitId === habit.id || (!!b.tripId && !b.travel && same(b.title, habit.name)))
}

/** Add booked habit boxes for visible days. Past days are left as historical records. */
export function applyScheduledHabits(data: PlannerData, dates: string[], today = todayKey()): PlannerData {
  if (!data.habits.length) return data
  let next = data
  for (const date of [...new Set(dates)]) {
    if (date < today || isSkipDay(next, date)) continue
    const page = getDay(next, date)
    const missing = data.habits.some((h) => habitDue(h, date) && !page.skippedHabits?.includes(h.id) && !hasHabitBlock(page.blocks, h))
    if (!missing) continue
    next = applyRecurring(next, date)
    const reserved = reserveHabits(next, date, { automatic: true }).blocks
    if (!reserved.length) continue
    const current = getDay(next, date)
    const ids = new Set(current.blocks.map((b) => b.id))
    const added = reserved.map((b) => {
      let id = b.id
      while (ids.has(id)) id += '-next'
      ids.add(id)
      return id === b.id ? b : { ...b, id }
    })
    next = { ...next, days: { ...next.days, [date]: { ...current, blocks: [...current.blocks, ...added] } } }
  }
  return next
}

function scheduleSignature(h?: Habit): string {
  return h ? JSON.stringify([h.name, h.durationMinutes ?? 30, h.preferredTime ?? '', h.weekdays ?? null, h.categoryId ?? '']) : ''
}

/** Rebuild untouched automatic boxes when the underlying habit schedule changes. */
export function reconcileScheduledHabits(next: PlannerData, previous: PlannerData): PlannerData {
  if (next.habits === previous.habits) return next
  const before = new Map(previous.habits.map((h) => [h.id, h]))
  const after = new Map(next.habits.map((h) => [h.id, h]))
  const changed = new Set<string>()
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    if (scheduleSignature(before.get(id)) !== scheduleSignature(after.get(id))) changed.add(id)
  }
  if (!changed.size) return next
  // Importing or replacing a planner already provides its own schedule.
  const today = todayKey()
  let days = next.days
  const regenerate: string[] = []
  for (const [date, page] of Object.entries(next.days)) {
    if (date < today || isSkipDay(next, date)) continue
    const remaining = page.blocks.filter((b) => !(b.autoHabit && !b.done && b.habitId && changed.has(b.habitId)))
    if (remaining.length === page.blocks.length) continue
    if (days === next.days) days = { ...days }
    days[date] = { ...page, blocks: remaining }
    regenerate.push(date)
  }
  return days === next.days ? next : applyScheduledHabits({ ...next, days }, regenerate, today)
}
