import { isSkipDay } from './skipDays'
import { habitPortable, tripOn } from './trips'
import { dayPlacesMap, isAutoTravel, placeName, resolver, travelDay } from './places'
import { applyRecurring, habitDone } from './follow'
import { formatMinutes, getDay, parseDateKey, uid } from './time'
import type { Habit, PlannerData, TimeBlock } from './types'

export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function habitDue(habit: Habit, date: string): boolean {
  return !habit.weekdays || habit.weekdays.includes(parseDateKey(date).getDay())
}

export function preferredLabel(habit: Habit): string {
  const p = habit.preferredTime
  if (!p) return 'Any time'
  if (p === 'morning') return 'Morning'
  if (p === 'afternoon') return 'Afternoon'
  if (p === 'evening') return 'Evening'
  const m = /^(\d{2}):(\d{2})$/.exec(p)
  return m ? formatMinutes(Number(m[1]) * 60 + Number(m[2])) : 'Any time'
}

function preferredRange(habit: Habit, start: number, end: number): { want: number; from: number; to: number } {
  const p = habit.preferredTime
  if (p === 'morning') return { want: Math.max(start, 9 * 60), from: Math.max(start, 6 * 60), to: Math.min(end, 12 * 60) }
  if (p === 'afternoon') return { want: 14 * 60, from: Math.max(start, 12 * 60), to: Math.min(end, 17 * 60) }
  if (p === 'evening') return { want: 18 * 60, from: Math.max(start, 17 * 60), to: end }
  if (p) {
    const m = /^(\d{2}):(\d{2})$/.exec(p)
    if (m) {
      const want = Number(m[1]) * 60 + Number(m[2])
      return { want: Math.ceil(want / 30) * 30, from: start, to: end }
    }
  }
  return { want: Math.max(start, 9 * 60), from: start, to: end }
}

const specific = (habit: Habit) => !!habit.preferredTime && /^\d{2}:\d{2}$/.test(habit.preferredTime)

/** New habit boxes for one day. Existing habit boxes and already completed habits are not repeated. */
export function reserveHabits(
  data: PlannerData,
  date: string,
  opts: { start?: number; end?: number; notBefore?: number; ignore?: Set<string>; automatic?: boolean } = {},
): { blocks: TimeBlock[]; unplaced: string[] } {
  if (isSkipDay(data, date) && !opts.automatic) return { blocks: [], unplaced: [] }
  if (isSkipDay(data, date) && opts.automatic && data.settings.skipDays?.[date]) return { blocks: [], unplaced: [] }
  const page = getDay(applyRecurring(data, date), date)
  const hasPlaces = !!data.places?.items.length
  const existing = page.blocks.filter((b) => !opts.ignore?.has(b.id) && !(hasPlaces && isAutoTravel(b)))
  const route = hasPlaces ? travelDay(data, existing) : null
  const places = resolver(data)
  const busy = existing.map((b) => ({ start: b.startMinutes, end: b.startMinutes + b.durationMinutes }))
  const start = Math.ceil(Math.max(data.settings.dayStartMinutes, opts.start ?? 0, opts.notBefore ?? 0) / 30) * 30
  const end = Math.floor(Math.min(data.settings.dayEndMinutes, opts.end ?? 1440) / 30) * 30
  const blocks: TimeBlock[] = []
  const unplaced: string[] = []
  const habits = data.habits
    .filter((h) => habitDue(h, date))
    .sort((a, b) => Number(specific(b)) - Number(specific(a)))

  for (const habit of habits) {
    if (existing.some((b) => b.habitId === habit.id)) continue
    if (opts.automatic) {
      if (page.skippedHabits?.includes(habit.id)) continue
      if (existing.some((b) => b.tripId && !b.travel && b.title.trim().toLowerCase() === habit.name.trim().toLowerCase())) continue
    } else if (habitDone(data, date, habit.id)) continue
    const trip = tripOn(data, date)
    if (trip && !habitPortable(data, habit.id, trip) && !opts.automatic) continue
    const duration = habit.durationMinutes ?? 30
    const pref = preferredRange(habit, start, end)
    const free = (s: number) => s >= start && s + duration <= end && busy.every((b) => s + duration <= b.start || s >= b.end)
    const candidates: number[] = []
    for (let s = start; s + duration <= end; s += 30) candidates.push(s)
    const inside = (s: number) => s >= pref.from && s + duration <= pref.to
    candidates.sort((a, b) => Number(inside(b)) - Number(inside(a)) || Math.abs(a - pref.want) - Math.abs(b - pref.want) || a - b)
    let found: number | undefined
    let place = route && !trip ? places.habitPlace(habit.id) : undefined
    const habitOptions = route && !trip ? places.habitPlaces(habit.id) : []
    if (route && (place || existing.some((b) => places.blockPlace(b)) || blocks.some((b) => places.blockPlace(b)))) {
      const order = new Map(candidates.map((c, i) => [c, i]))
      const options: Array<string | undefined> = habitOptions.length ? habitOptions : [place]
      const evaluated = candidates.flatMap((c) => options.map((option) => {
        const check = route.check({ startMinutes: c, durationMinutes: duration }, option)
        return { c, option, ...check }
      })).filter((c) => c.ok)
      // Keep preferred periods first; within them, favour less travel for flexible habits.
      const score = (c: { c: number; added: number }) =>
        Math.abs(c.c - pref.want) + (specific(habit) ? 0 : Math.max(-60, c.added) * 4)
      evaluated.sort((a, b) => Number(inside(b.c)) - Number(inside(a.c)) || score(a) - score(b) || order.get(a.c)! - order.get(b.c)!)
      found = evaluated[0]?.c
      if (evaluated[0] && habitOptions.length > 1) place = evaluated[0].option
    } else {
      found = candidates.find(free)
    }
    if (found === undefined && opts.automatic) {
      // Keep the habit visible even when the day is full; the user can move it.
      const latest = Math.max(start, end - duration)
      found = Math.max(0, Math.min(1440 - duration, Math.max(start, Math.min(pref.want, latest))))
    }
    if (found === undefined) {
      unplaced.push(habit.name)
      continue
    }
    const category = data.categories.find((c) => c.id === habit.categoryId)
    const block: TimeBlock = {
      id: opts.automatic ? 'auto-habit-' + date + '-' + habit.id : uid(),
      title: habit.name,
      startMinutes: found,
      durationMinutes: duration,
      color: category?.color ?? 'teal',
      done: opts.automatic ? habitDone(data, date, habit.id) : false,
      priority: false,
      habitId: habit.id,
      ...(opts.automatic ? { autoHabit: true } : {}),
      ...(trip ? { portable: true } : {}),
      ...(!trip && habitOptions.length > 1 && place ? { placeId: place } : {}),
      ...(habit.categoryId ? { categoryId: habit.categoryId } : {}),
    }
    blocks.push(block)
    route?.add(block, place)
    busy.push({ start: found, end: found + duration })
  }
  blocks.sort((a, b) => a.startMinutes - b.startMinutes)
  return { blocks, unplaced }
}

export function addTempBlocks(data: PlannerData, items: Array<{ date: string; block: TimeBlock }>): PlannerData {
  let next = data
  for (const { date, block } of items) {
    next = applyRecurring(next, date)
    const page = getDay(next, date)
    next = { ...next, days: { ...next.days, [date]: { ...page, blocks: [...page.blocks, block] } } }
  }
  return next
}

export function habitContext(data: PlannerData, dates: string[]) {
  return dates.map((date) => ({
    date,
    habits: data.habits.filter((h) => habitDue(h, date) && (!tripOn(data, date) || habitPortable(data, h.id, tripOn(data, date)!))).map((h) => {
      const block = getDay(applyRecurring(data, date), date).blocks.find((b) => b.habitId === h.id)
      const actualPlace = block ? (dayPlacesMap(data, getDay(data, date).blocks).get(block) ?? resolver(data).blockPlace(block)) : resolver(data).habitPlace(h.id)
      const possible = resolver(data).habitPlaces(h.id)
      return {
        name: h.name,
        minutes: block?.durationMinutes ?? h.durationMinutes ?? 30,
        preferred: preferredLabel(h),
        scheduled: block ? formatMinutes(block.startMinutes) + '-' + formatMinutes(block.startMinutes + block.durationMinutes) : undefined,
        done: habitDone(data, date, h.id),
        ...(placeName(data, actualPlace) ? { place: placeName(data, actualPlace) } : {}),
        ...(!block && possible.length > 1 ? { places: possible.map((id) => placeName(data, id)) } : {}),
      }
    }),
  }))
}

export type HabitSchedule = Pick<Habit, 'durationMinutes' | 'preferredTime' | 'weekdays'>

export function sanitizeHabitSchedule(row: Record<string, unknown>): HabitSchedule {
  const out: HabitSchedule = {}
  if (typeof row.durationMinutes === 'number' && Number.isFinite(row.durationMinutes) && row.durationMinutes >= 5) {
    out.durationMinutes = Math.min(480, Math.max(30, Math.ceil(row.durationMinutes / 30) * 30))
  }
  if (typeof row.preferredTime === 'string' && /^(morning|afternoon|evening|([01]\d|2[0-3]):[0-5]\d)$/.test(row.preferredTime)) {
    out.preferredTime = row.preferredTime
  }
  if (Array.isArray(row.weekdays)) {
    out.weekdays = [...new Set(row.weekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  }
  return out
}
