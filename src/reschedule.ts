import { futureBlockMinutes } from './capacityTime'
import { isSkipDay } from './skipDays'
import { goalPortable, habitPortable, tripOn } from './trips'
import { isAutoTravel, plainBlocks, resolver, travelDay } from './places'
import { applyRecurring } from './follow'
import { CapacityLedger } from './capacity'
import { reserveHabits } from './habitSchedule'
import { addDays, canPlace, getDay, nowMinutes, parseDateKey, todayKey } from './time'
import { habitDone } from './follow'
import type { GoalItem, GoalPriority, PlannerData, TimeBlock } from './types'

export type MissedBlock = {
  date: string
  block: TimeBlock
  goalText?: string
  priority: GoalPriority
  targetMonth?: string
}

export type RescheduleMove = {
  key: string
  fromDate: string
  blockId: string
  title: string
  durationMinutes: number
  fromStart: number
  toDate: string | null
  toStart: number | null
  priority: GoalPriority
  goalText?: string
  include: boolean
  /** A new habit reservation, saved before missed boxes are moved. */
  newHabit?: TimeBlock
  placeId?: string
}

const RANK: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }

function goalOf(data: PlannerData, id?: string): GoalItem | undefined {
  if (!id) return undefined
  for (const pages of [data.weeks, data.months, data.years]) {
    for (const page of Object.values(pages)) {
      const hit = (page.goals as GoalItem[]).find((g) => g.id === id)
      if (hit) return hit
    }
  }
  return undefined
}

/** Stored boxes from the last lookback days (and earlier today) that are not done and whose time has passed. */
export function findMissed(data: PlannerData, now = new Date(), lookback = 7): MissedBlock[] {
  const today = todayKey(now)
  const nowMin = nowMinutes(now)
  const out: MissedBlock[] = []
  for (let i = lookback; i >= 0; i--) {
    const date = addDays(today, -i)
    const page = data.days[date]
    if (!page || isSkipDay(data, date)) continue
    for (const block of page.blocks) {
      if (block.done || block.travel) continue
      const recurring = block.recurringId ? data.recurring.find((r) => r.id === block.recurringId) : undefined
      if (recurring?.createdOn && date < recurring.createdOn) continue
      // Habits are daily; a previous day's habit is not moved onto another day.
      if (block.habitId && date < today) continue
      const ended = date < today || block.startMinutes + block.durationMinutes <= nowMin
      if (!ended) continue
      const goal = goalOf(data, block.goalId)
      out.push({
        date,
        block,
        goalText: goal?.text,
        priority: goal?.priority ?? (block.priority ? 'high' : 'medium'),
        targetMonth: goal?.targetMonth,
      })
    }
  }
  return out.sort(
    (a, b) =>
      RANK[a.priority] - RANK[b.priority] ||
      (a.targetMonth ?? '9999-99').localeCompare(b.targetMonth ?? '9999-99') ||
      a.date.localeCompare(b.date) ||
      a.block.startMinutes - b.block.startMinutes,
  )
}

type Busy = { start: number; end: number }

function busyOn(data: PlannerData, date: string, ignore: Set<string>): Busy[] {
  const page = getDay(applyRecurring(data, date), date)
  return (data.places?.items.length ? plainBlocks(page.blocks) : page.blocks).filter((b) => !ignore.has(b.id)).map((b) => ({ start: b.startMinutes, end: b.startMinutes + b.durationMinutes }))
}

/** Plan moves for missed boxes into the next free slots from now onward. Deterministic. */
export function planReschedule(data: PlannerData, missed: MissedBlock[], skipWeekdays: number[] = [], now = new Date(), horizonDays = 14): RescheduleMove[] {
  const today = todayKey(now)
  const nowMin = nowMinutes(now)
  const moving = new Set(missed.map((m) => m.block.id))
  const start0 = data.settings.dayStartMinutes
  const end0 = data.settings.dayEndMinutes
  const placedByDay = new Map<string, Busy[]>()
  const habitReservations = new Map<string, TimeBlock[]>()
  const usedDays = new Set<string>()
  const moves: RescheduleMove[] = []
  const ledger = new CapacityLedger(data, now)
  const locatedByDay = new Map<string, TimeBlock[]>()
  const places = resolver(data)
  const hasPlaces = !!data.places?.items.length

  // Today's missed habit boxes move later today, before other missed boxes.
  const ordered = [...missed].sort((a, b) => Number(!!b.block.habitId) - Number(!!a.block.habitId))
  function ensureHabits(date: string) {
    if (habitReservations.has(date)) return
    const reserved = reserveHabits(data, date, {
      notBefore: date === today ? Math.ceil(nowMin / 30) * 30 : 0,
    })
    habitReservations.set(date, reserved.blocks)
  }

  for (const item of ordered) {
    const duration = Math.max(30, item.block.durationMinutes)
    let found: { date: string; start: number; place?: string } | null = null
    const categoryId = item.block.categoryId ?? goalOf(data, item.block.goalId)?.categoryId
    for (let offset = 0; offset <= horizonDays && !found; offset++) {
      const date = addDays(today, offset)
      if (isSkipDay(data, item.date)) break
      if (isSkipDay(data, date)) continue
      if (item.block.habitId && date !== item.date) continue
      if (skipWeekdays.includes(parseDateKey(date).getDay())) continue
      const trip = tripOn(data, date)
      if (trip) {
        const ownTrip = item.block.tripId === trip.id
        const portable = item.block.portable || (item.block.habitId ? habitPortable(data, item.block.habitId, trip) : goalPortable(data, item.block.goalId, trip))
        if (!ownTrip && !portable) continue
      } else if (item.block.tripId && data.trips?.items.some((t) => t.id === item.block.tripId && t.startDate <= item.date && item.date <= t.endDate)) {
        continue
      }
      const crossMonth = date.slice(0, 7) !== item.date.slice(0, 7)
      if (!item.block.habitId && crossMonth && ledger.available(date.slice(0, 7), categoryId) < duration) continue
      ensureHabits(date)
      const habits = (habitReservations.get(date) ?? []).map((h) => ({ start: h.startMinutes, end: h.startMinutes + h.durationMinutes }))
      const busy = [...busyOn(data, date, moving), ...habits, ...(placedByDay.get(date) ?? [])]
      let cursor = start0
      if (date === today) cursor = Math.max(cursor, Math.ceil(nowMin / 30) * 30)
      const starts: number[] = []
      for (let start = cursor; start + duration <= end0; start += 30) starts.push(start)
      const place = hasPlaces ? places.blockPlace(item.block) : undefined
      const dayBlocks = hasPlaces
        ? [
            ...getDay(applyRecurring(data, date), date).blocks.filter((b) => !moving.has(b.id) && !isAutoTravel(b)),
            ...(habitReservations.get(date) ?? []),
            ...(locatedByDay.get(date) ?? []),
          ]
        : []
      if (hasPlaces && (place || dayBlocks.some((b) => places.blockPlace(b) || b.travel))) {
        const route = travelDay(data, dayBlocks)
        const candidate = { ...item.block, startMinutes: 0, durationMinutes: duration }
        // Prefer grouping with the same place on the earliest feasible day.
        let best: { start: number; score: number; place?: string } | null = null
        const options: Array<string | undefined> = place ? places.blockPlaces(item.block) : [place]
        for (const start of starts) {
          for (const option of options) {
            const check = route.check({ ...candidate, startMinutes: start }, option)
            if (!check.ok) continue
            const score = (start - cursor) + (option ? check.added * 6 : 0)
            if (!best || score < best.score) best = { start, score, place: option }
          }
          // Later candidates cannot beat this one unless travel savings are unusually large.
          if (!place && best) break
        }
        if (best) found = { date, start: best.start, place: best.place }
      } else {
        for (const start of starts) {
          if (busy.every((b) => start + duration <= b.start || start >= b.end)) {
            found = { date, start }
            break
          }
        }
      }
    }
    if (found) {
      if (hasPlaces) locatedByDay.set(found.date, [...(locatedByDay.get(found.date) ?? []), { ...item.block, startMinutes: found.start, ...(found.place ? { placeId: found.place } : {}) }])
      placedByDay.set(found.date, [...(placedByDay.get(found.date) ?? []), { start: found.start, end: found.start + duration }])
      usedDays.add(found.date)
      if (!item.block.habitId) {
        const previousFuture = futureBlockMinutes(item.block, item.date, now)
        ledger.add(found.date.slice(0, 7), categoryId, duration)
        if (previousFuture > 0) ledger.add(item.date.slice(0, 7), categoryId, -previousFuture)
      }
    }
    moves.push({
      key: item.date + ':' + item.block.id,
      fromDate: item.date,
      blockId: item.block.id,
      title: item.block.title,
      durationMinutes: duration,
      fromStart: item.block.startMinutes,
      toDate: found?.date ?? null,
      toStart: found?.start ?? null,
      priority: item.priority,
      goalText: item.goalText,
      include: found !== null,
      ...((found?.place ?? (hasPlaces ? places.blockPlace(item.block) : undefined)) ? { placeId: found?.place ?? places.blockPlace(item.block) } : {}),
    })
  }

  const habitMoves: RescheduleMove[] = []
  for (const date of [...usedDays].sort()) {
    for (const habit of habitReservations.get(date) ?? []) {
      // Stable ids keep repeated planning from creating duplicates.
      const block = { ...habit, id: 'habit-' + habit.habitId + '-' + date }
      habitMoves.push({
        key: 'habit:' + date + ':' + habit.habitId,
        fromDate: date,
        blockId: block.id,
        title: habit.title,
        durationMinutes: habit.durationMinutes,
        fromStart: habit.startMinutes,
        toDate: date,
        toStart: habit.startMinutes,
        priority: 'medium',
        include: true,
        newHabit: block,
        ...(hasPlaces && places.blockPlace(block) ? { placeId: places.blockPlace(block) } : {}),
      })
    }
  }
  return [...habitMoves, ...moves]
}

export function applyMoves(data: PlannerData, moves: RescheduleMove[]): { data: PlannerData; moved: number } {
  let next = data
  let moved = 0
  const requiredDates = new Set(moves.filter((m) => !m.newHabit && m.include && m.toDate).map((m) => m.toDate))
  for (const move of moves) {
    if (!move.newHabit || !move.include || !move.toDate || !requiredDates.has(move.toDate)) continue
    if (isSkipDay(next, move.toDate)) continue
    next = applyRecurring(next, move.toDate)
    const page = getDay(next, move.toDate)
    const habit = move.newHabit
    if (habitDone(next, move.toDate, habit.habitId ?? '')) continue
    if (page.blocks.some((b) => b.habitId === habit.habitId || b.id === habit.id)) continue
    if (!canPlace(plainBlocks(page.blocks), habit)) continue
    next = { ...next, days: { ...next.days, [move.toDate]: { ...page, blocks: [...page.blocks, habit] } } }
  }
  for (const move of moves) {
    if (move.newHabit) continue
    if (!move.include || !move.toDate || move.toStart === null) continue
    if (isSkipDay(next, move.toDate) || isSkipDay(next, move.fromDate)) continue
    const source = next.days[move.fromDate]
    const block = source?.blocks.find((b) => b.id === move.blockId)
    if (!source || !block || block.done) continue
    const target = move.toDate
    next = applyRecurring(next, target)
    const targetPage = getDay(next, target)
    const candidate = { startMinutes: move.toStart, durationMinutes: move.durationMinutes }
    const clash = plainBlocks(targetPage.blocks).some(
      (b) => b.id !== block.id && candidate.startMinutes < b.startMinutes + b.durationMinutes && b.startMinutes < candidate.startMinutes + candidate.durationMinutes,
    )
    if (clash) continue
    const days = { ...next.days }
    const src = days[move.fromDate]!
    days[move.fromDate] = {
      ...src,
      blocks: src.blocks.filter((b) => b.id !== block.id),
      skippedRecurring: block.recurringId && move.fromDate !== target ? [...new Set([...(src.skippedRecurring ?? []), block.recurringId])] : src.skippedRecurring,
      ...(block.habitId && move.fromDate !== target ? { skippedHabits: [...new Set([...(src.skippedHabits ?? []), block.habitId])] } : {}),
    }
    const dst = days[target] ?? getDay(next, target)
    const kept = dst.blocks.filter((b) => b.id !== block.id)
    days[target] = { ...dst, blocks: [...kept, { ...block, startMinutes: move.toStart, durationMinutes: move.durationMinutes }] }
    next = { ...next, days }
    moved += 1
  }
  return { data: next, moved }
}
