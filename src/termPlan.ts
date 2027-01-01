import { dayDifference } from './journeys'
import { journeyOnDay } from './journeys'
import { CapacityLedger, fmtHours } from './capacity'
import { WeekCapacityLedger } from './weekCapacity'
import { minFutureStart } from './capacityTime'
import { applyRecurring } from './follow'
import { reserveHabits } from './habitSchedule'
import { rankedPriorities } from './completedPriorities'
import { effectiveGoalId } from './priorityHierarchy'
import { blockGoalId } from './goalNumbers'
import { rootGoalId } from './parentAllocation'
import { defaultTarget, monthRange, shiftMonth } from './goalTerms'
import { locatedGoals, type LocatedGoal } from './subgoalVisibility'
import { isSkipDay } from './skipDays'
import { overlap } from './places'
import { tripOn } from './trips'
import { addDays, daysInMonth, getDay, todayKey, weekStartKey } from './time'
import type { GoalItem, PlannerData, TermNear, TermPlan, TermReservation, TimeBlock } from './types'

const floor30 = (n: number) => Math.max(0, Math.floor((n + 0.000001) / 30) * 30)
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const LEVEL = { high: 0, medium: 1, low: 2 }

function index(data: PlannerData) {
  const goals = new Map<string, LocatedGoal>()
  for (const l of locatedGoals(data)) if (!goals.has(l.goal.id)) goals.set(l.goal.id, l)
  const children = new Map<string, string[]>()
  for (const [id, l] of goals) {
    const p = l.goal.parentId
    if (p && p !== id) children.set(p, [...(children.get(p) ?? []), id])
  }
  const subtree = (id: string): string[] => {
    const out: string[] = []
    const seen = new Set<string>()
    const walk = (x: string) => {
      if (seen.has(x)) return
      seen.add(x); out.push(x)
      for (const c of children.get(x) ?? []) walk(c)
    }
    walk(id)
    return out
  }
  return { goals, children, subtree }
}

export function orderedTermGoals(data: PlannerData, ids: string[], today = todayKey()): string[] {
  const idx = index(data)
  const year = today.slice(0, 4)
  const ranks = new Map<string, number>()
  const years = Object.keys(data.years).sort((a, b) => Number(b === year) - Number(a === year) || a.localeCompare(b))
  for (const y of years) {
    rankedPriorities(data.years[y]!).forEach((item, i) => {
      if (item.done) return
      const id = item.autoGoalId ?? effectiveGoalId(data, { scope: 'year', key: y, item, rank: i + 1 })
      if (id && !ranks.has(id)) ranks.set(id, i + 1)
    })
  }
  const rankOf = (id: string): number => {
    const seen = new Set<string>()
    let cur: string | undefined = id
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const r = ranks.get(cur)
      if (r !== undefined) return r
      cur = idx.goals.get(cur)?.goal.parentId
    }
    return Number.MAX_SAFE_INTEGER
  }
  const original = new Map(ids.map((id, i) => [id, i]))
  return [...new Set(ids)].sort((a, b) => {
    const ra = rankOf(a), rb = rankOf(b)
    if (ra !== rb) return ra - rb
    return LEVEL[idx.goals.get(a)?.goal.priority ?? 'medium'] - LEVEL[idx.goals.get(b)?.goal.priority ?? 'medium'] ||
      (original.get(a) ?? 0) - (original.get(b) ?? 0)
  })
}

export function termCandidates(data: PlannerData, today = todayKey()): LocatedGoal[] {
  const idx = index(data)
  const list = [...idx.goals.values()].filter((l) => {
    if (l.scope === 'day' || l.goal.done) return false
    // Only top-level parent goals can be timeboxed across a term; sub-goals auto-allocate inside their parent.
    if (l.goal.parentId && idx.goals.has(l.goal.parentId)) return false
    if (l.goal.termPlan) return true
    if (l.scope === 'year') {
      return l.key >= today.slice(0, 4) || (!!l.goal.targetMonth && l.goal.targetMonth >= today.slice(0, 7))
    }
    return true
  })
  const order = orderedTermGoals(data, list.map((l) => l.goal.id), today)
  return order.map((id) => idx.goals.get(id)!)
}

export function defaultTermHours(data: PlannerData, id: string, today = todayKey()): number {
  const idx = index(data)
  const g = idx.goals.get(id)?.goal
  if (!g) return 1
  if (g.termPlan) return g.termPlan.totalMinutes / 60
  const estimate = (x: string, seen = new Set<string>()): number => {
    if (seen.has(x)) return 0
    seen.add(x)
    const goal = idx.goals.get(x)?.goal
    if (!goal) return 0
    if (goal.estimatedHours) return goal.estimatedHours
    return sum((idx.children.get(x) ?? []).map((c) => estimate(c, seen)))
  }
  const existing = estimate(id)
  if (existing > 0) return Math.max(0.5, Math.round(existing * 2) / 2)
  const months = monthRange(today.slice(0, 7), defaultTarget(data, g, today), 120).length
  return Math.max(1, months) * 4
}

export function sanitizeTermPlan(value: unknown): TermPlan | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0
  const month = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(x)
  const day = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)
  if (!num(v.totalMinutes) || !month(v.targetMonth)) return undefined
  const reservations: TermReservation[] = []
  if (Array.isArray(v.reservations)) for (const r of v.reservations) {
    if (!r || typeof r !== 'object') continue
    const x = r as Record<string, unknown>
    if (month(x.month) && day(x.week) && day(x.date) && num(x.minutes) && x.minutes > 0) {
      reservations.push({ month: x.month, week: x.week, date: x.date, minutes: x.minutes })
    }
  }
  return {
    totalMinutes: v.totalMinutes,
    targetMonth: v.targetMonth,
    near: v.near === 'today' || v.near === 'month' ? v.near : 'week',
    reservations,
    queuedMinutes: num(v.queuedMinutes) ? v.queuedMinutes : 0,
    ...(typeof v.reason === 'string' && v.reason ? { reason: v.reason.slice(0, 500) } : {}),
    ...(day(v.earliestStart) ? { earliestStart: v.earliestStart } : {}),
  }
}

export function reservedMinutes(data: PlannerData, filter: { month?: string; dates?: string[] }, today = todayKey()): number {
  let total = 0
  for (const l of locatedGoals(data)) {
    if (l.goal.done || !l.goal.termPlan) continue
    for (const r of l.goal.termPlan.reservations) {
      if (filter.month && r.month !== filter.month) continue
      if (filter.dates && !filter.dates.includes(r.date)) continue
      if (r.month < today.slice(0, 7)) continue
      total += r.minutes
    }
  }
  return total
}

export function termQueue(data: PlannerData, today = todayKey()) {
  const idx = index(data)
  const ids = [...idx.goals.values()].filter((l) => !l.goal.done && (l.goal.termPlan?.queuedMinutes ?? 0) > 0).map((l) => l.goal.id)
  return orderedTermGoals(data, ids, today).map((id) => {
    const goal = idx.goals.get(id)!.goal
    return { goal, plan: goal.termPlan! }
  })
}

function nearDates(near: TermNear, today: string): Set<string> {
  if (near === 'today') return new Set([today])
  if (near === 'week') {
    const start = weekStartKey(today)
    return new Set(Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d >= today))
  }
  return new Set(daysInMonth(today.slice(0, 7)).filter((d) => d >= today))
}

function rewriteGoals(data: PlannerData, plans: Map<string, TermPlan | undefined>): PlannerData {
  const change = <T extends GoalItem>(g: T): T => {
    if (!plans.has(g.id)) return g
    const next = { ...g }
    const plan = plans.get(g.id)
    if (plan) next.termPlan = plan
    else delete next.termPlan
    return next
  }
  const mapPages = <T extends { goals: GoalItem[] }>(pages: Record<string, T>): Record<string, T> => {
    let out = pages
    for (const [key, page] of Object.entries(pages)) {
      if (!page.goals.some((g) => plans.has(g.id))) continue
      if (out === pages) out = { ...pages }
      out[key] = { ...page, goals: page.goals.map(change) }
    }
    return out
  }
  return { ...data, years: mapPages(data.years), months: mapPages(data.months), weeks: mapPages(data.weeks) }
}

/** Stable across devices, so concurrent promotions create the same boxes. */
export function termBoxId(goalId: string, date: string, start: number, duration: number): string {
  return 'term-' + encodeURIComponent(goalId) + '-' + date + '-' + start + '-' + duration
}

export type TermSelection = { id: string; hours?: number }

type Day = {
  date: string
  slots: number[]
  allowance: number
}

/** Rebuild every saved term plan in Year-priority order, adding or replacing the selected goals. */
export function planEntireTerm(
  data: PlannerData,
  selections: TermSelection[],
  near: TermNear,
  now = new Date(),
  preserveNear = false,
): PlannerData {
  const today = todayKey(now)
  const currentMonth = today.slice(0, 7)
  const idx = index(data)
  const requested = new Map<string, TermPlan>()

  for (const { goal } of idx.goals.values()) if (goal.termPlan) requested.set(goal.id, goal.termPlan)
  const normalizedSelections = selections.map((s) => ({ ...s, id: rootGoalId(data, s.id) }))
  for (const s of normalizedSelections) {
    const g = idx.goals.get(s.id)?.goal
    if (!g || g.done) continue
    const hours = s.hours !== undefined && Number.isFinite(s.hours) && s.hours >= 0 ? s.hours : defaultTermHours(data, s.id, today)
    requested.set(s.id, {
      totalMinutes: Math.round(hours * 2) * 30,
      targetMonth: defaultTarget(data, g, today),
      near,
      reservations: [],
      queuedMinutes: 0,
    })
  }

  const selected = new Set(normalizedSelections.map((s) => s.id))
  // Selecting a parent replaces separate plans for its sub-goals, and selecting a child
  // of an already planned parent is not expected; the parent wins to avoid double booking.
  for (const id of [...requested.keys()]) {
    for (const other of requested.keys()) {
      if (id === other || !requested.has(other)) continue
      if (idx.subtree(id).slice(1).includes(other)) {
        if (selected.has(other) && !selected.has(id)) requested.delete(id)
        else requested.delete(other)
      }
    }
  }

  const inactive = (id: string): boolean => {
    const seen = new Set<string>()
    let cur: string | undefined = id
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const g: GoalItem | undefined = idx.goals.get(cur)?.goal
      if (!g || g.done) return true
      cur = g.parentId
    }
    return false
  }
  for (const id of [...requested.keys()]) if (inactive(id)) requested.delete(id)

  const rebuild = new Set<string>()
  for (const l of idx.goals.values()) if (l.goal.termPlan) rebuild.add(l.goal.id)
  for (const id of requested.keys()) rebuild.add(id)
  // Clean up future boxes belonging to deleted goals.
  for (const page of Object.values(data.days)) for (const b of page.blocks) {
    if (b.termGoalId && !idx.goals.has(b.termGoalId)) rebuild.add(b.termGoalId)
  }

  const future = (date: string, b: TimeBlock) => !b.done && (date > today ||
    (date === today && b.startMinutes >= now.getHours() * 60 + now.getMinutes()))

  let days: PlannerData['days'] = { ...data.days }
  for (const [date, page] of Object.entries(data.days)) {
    const kept = page.blocks.filter((b) => !(b.termGoalId && rebuild.has(b.termGoalId) && future(date, b)))
    if (kept.length !== page.blocks.length) days[date] = { ...page, blocks: kept }
  }
  let base: PlannerData = { ...data, days }
  const monthly = new CapacityLedger(base, now, false)
  const weekly = new WeekCapacityLedger(base, now, false)

  const dayCache = new Map<string, Day>()
  const get = (date: string): Day => {
    const hit = dayCache.get(date)
    if (hit) return hit
    const stored = getDay(applyRecurring(base, date), date)
    const blocks = [...stored.blocks]
    const trip = tripOn(base, date)
    for (const original of trip?.plan?.itinerary ?? []) {
      const item = journeyOnDay(original, date)
      const id = trip && item ? 'trip-' + trip.id + '-' + original.id + (item.date !== original.date ? '-part-' + (dayDifference(original.date, date) + 1) : '') : ''
      if (trip && item && item.kind !== 'free' && !blocks.some((b) => b.id === id)) {
        blocks.push({ id, title: item.title, startMinutes: item.startMinutes, durationMinutes: item.durationMinutes, color: 'ink', done: false, priority: true })
      }
    }
    const slots: number[] = []
    const manualSkip = !!base.settings.skipDays?.[date]
    if (date >= today && !manualSkip && (!isSkipDay(base, date) || trip)) {
      if (base.habits.length) {
        const temp = { ...base, days: { ...base.days, [date]: { ...stored, blocks } } }
        blocks.push(...reserveHabits(temp, date, { notBefore: minFutureStart(date, now) }).blocks)
      }
      const start = Math.ceil(Math.max(base.settings.dayStartMinutes, minFutureStart(date, now)) / 30) * 30
      for (let s = start; s + 30 <= base.settings.dayEndMinutes; s += 30) {
        if (!blocks.some((b) => overlap(b, { startMinutes: s, durationMinutes: 30 }))) slots.push(s)
      }
    }
    const used = sum(stored.blocks.filter((b) => !b.travel && !b.habitId && future(date, b)).map((b) => b.durationMinutes))
    const month = date.slice(0, 7)
    const custom = base.settings.timeboxDailyHours
    let allowance = typeof custom === 'number' && Number.isFinite(custom)
      ? Math.max(0, custom * 60 - used)
      : monthly.limited(month) || weekly.limited(date) ? Infinity : Math.max(0, 360 - used)
    if (trip) allowance = Math.min(allowance, Math.max(0, 60 - used))
    const out = { date, slots, allowance }
    dayCache.set(date, out)
    return out
  }

  type Limits = Map<string, number>
  // Local copies let us measure a month without consuming its capacity.
  const categoryOf = (id: string): string | undefined => {
    const seen = new Set<string>()
    let cur: string | undefined = id
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const g: GoalItem | undefined = idx.goals.get(cur)?.goal
      if (g?.categoryId) return g.categoryId
      cur = g?.parentId
    }
    return undefined
  }

  const measure = (dates: string[], cat?: string, portable = false, maximum = Infinity): number => {
    let total = 0
    const local: Limits = new Map()
    for (const date of dates) {
      if (total >= maximum) break
      const trip = tripOn(base, date)
      if (trip && !portable) continue
      const d = get(date)
      const m = date.slice(0, 7)
      const w = weekStartKey(date)
      const mk = 'm' + m, wk = 'w' + w
      if (!local.has(mk)) local.set(mk, monthly.available(m, cat))
      if (!local.has(wk)) local.set(wk, weekly.available(date, cat))
      const n = floor30(Math.min(d.slots.length * 30, d.allowance, local.get(mk)!, local.get(wk)!, maximum - total))
      total += n
      local.set(mk, local.get(mk)! - n)
      local.set(wk, local.get(wk)! - n)
    }
    return total
  }

  const take = (date: string, minutes: number, cat?: string): number[] => {
    const d = get(date)
    const out: number[] = []
    while (out.length * 30 < minutes && d.slots.length) {
      // Prefer continuing a contiguous run, otherwise take the first free slot.
      const last = out.at(-1)
      let i = last === undefined ? 0 : d.slots.indexOf(last + 30)
      if (i < 0) i = 0
      out.push(d.slots.splice(i, 1)[0]!)
    }
    const actual = out.length * 30
    d.allowance -= actual
    monthly.add(date.slice(0, 7), cat, actual)
    weekly.add(date, cat, actual)
    return out
  }

  const availableOn = (date: string, cat?: string, portable = false): number => {
    if (tripOn(base, date) && !portable) return 0
    const d = get(date)
    return floor30(Math.min(d.slots.length * 30, d.allowance, monthly.available(date.slice(0, 7), cat), weekly.available(date, cat)))
  }

  const plans = new Map<string, TermPlan | undefined>()
  for (const id of rebuild) plans.set(id, undefined)
  const created = new Map<string, TimeBlock[]>()
  const order = orderedTermGoals(data, [...requested.keys()], today)

  type Pending = { id: string; cat?: string; portable: boolean; from: string }
  const pending: Pending[] = []

  for (const id of order) {
    const request = requested.get(id)!
    const location = idx.goals.get(id)!
    const goal = location.goal
    const target = goal.targetMonth ?? (selected.has(id) ? request.targetMonth : defaultTarget(data, goal, today))
    const cat = categoryOf(id)
    const portable = !!goal.portable
    const mode = preserveNear ? request.near : near
    const nearSet = nearDates(mode, today)

    let startMonth = currentMonth
    if (location.scope === 'year' && location.key + '-01' > startMonth) startMonth = location.key + '-01'
    const sub = new Set(idx.subtree(id))
    let covered = 0
    for (const [date, page] of Object.entries(days)) for (const b of page.blocks) {
      if (b.travel || b.habitId) continue
      const linked = blockGoalId(data, b, date)
      if (!linked || !sub.has(linked)) continue
      if (b.done || (date >= today && (date > today || b.startMinutes + b.durationMinutes > now.getHours() * 60 + now.getMinutes()))) {
        covered += b.durationMinutes
      }
    }
    let needed = floor30(Math.max(0, request.totalMinutes - covered))
    const initial = needed
    const months = target >= startMonth ? monthRange(startMonth, target, 120) : []

    const datesByMonth = new Map<string, string[]>()
    const capacities: number[] = []
    for (const m of months) {
      const dates = daysInMonth(m).filter((d) => d >= today)
      datesByMonth.set(m, dates)
      capacities.push(needed > 0 ? measure(dates, cat, portable, initial) : 0)
    }

    // Spread work evenly across the term; carry anything a month cannot hold to later months,
    // then use any earlier capacity that remains.
    const shares = new Array<number>(months.length).fill(0)
    let left = needed
    for (let i = 0; i < months.length && left > 0; i++) {
      const remainingMonths = months.length - i
      const even = Math.ceil(left / remainingMonths / 30) * 30
      shares[i] = Math.min(capacities[i]!, even, left)
      left -= shares[i]!
    }
    for (let i = 0; i < months.length && left > 0; i++) {
      const extra = Math.min(left, capacities[i]! - shares[i]!)
      shares[i] = shares[i]! + extra
      left -= extra
    }

    const reservations: TermReservation[] = []
    const allocate = (dates: string[], amount: number, book: boolean): number => {
      let leftToPlace = amount
      const placed = new Map<string, number[]>()
      // Give each available day up to one hour per pass, distributing work across the period.
      let active = dates.filter((d) => availableOn(d, cat, portable) > 0)
      while (leftToPlace > 0 && active.length) {
        const next: string[] = []
        for (const date of active) {
          if (leftToPlace <= 0) break
          const n = Math.min(60, leftToPlace, availableOn(date, cat, portable))
          if (n > 0) {
            const slots = take(date, n, cat)
            placed.set(date, [...(placed.get(date) ?? []), ...slots])
            leftToPlace -= slots.length * 30
          }
          if (n > 0) next.push(date)
        }
        active = next
      }
      for (const [date, slots] of placed) {
        if (!book) {
          const month = date.slice(0, 7), week = weekStartKey(date)
          const existing = reservations.find((r) => r.month === month && r.week === week)
          if (existing) existing.minutes += slots.length * 30
          else reservations.push({ month, week, date, minutes: slots.length * 30 })
          continue
        }
        slots.sort((a, b) => a - b)
        const list = created.get(date) ?? []
        let i = 0
        while (i < slots.length) {
          const start = slots[i]!
          let duration = 30
          i++
          while (i < slots.length && slots[i] === start + duration && duration < 120) { duration += 30; i++ }
          list.push({
            id: termBoxId(id, date, start, duration), title: goal.text, startMinutes: start, durationMinutes: duration,
            color: 'teal', done: false, priority: goal.priority === 'high',
            goalId: id, termGoalId: id,
            ...(cat ? { categoryId: cat } : {}),
            ...(goal.placeId ? { placeId: goal.placeId } : {}),
            ...(goal.portable ? { portable: true } : {}),
          })
        }
        created.set(date, list)
      }
      return amount - leftToPlace
    }

    let allocated = 0
    months.forEach((m, i) => {
      const amount = shares[i]!
      if (!amount) return
      const dates = datesByMonth.get(m)!
      const nearPart = dates.filter((d) => nearSet.has(d))
      const laterPart = dates.filter((d) => !nearSet.has(d))
      if (!laterPart.length) {
        allocated += allocate(nearPart, amount, true)
        return
      }
      if (!nearPart.length) {
        allocated += allocate(laterPart, amount, false)
        return
      }
      const nearCap = measure(nearPart, cat, portable)
      const laterCap = measure(laterPart, cat, portable)
      let nearAmount = nearCap + laterCap > 0 ? Math.round((amount * nearCap / (nearCap + laterCap)) / 30) * 30 : 0
      nearAmount = Math.min(amount, nearCap, nearAmount)
      const booked = allocate(nearPart, nearAmount, true)
      const reserved = allocate(laterPart, amount - booked, false)
      let done = booked + reserved
      if (done < amount) done += allocate(nearPart, amount - done, true)
      allocated += done
    })

    // Weekly limits can be shared across months; use any remaining capacity if rounding or
    // shared weeks left work over during the first distribution.
    if (allocated < initial) {
      for (const m of months) {
        if (allocated >= initial) break
        const dates = datesByMonth.get(m)!
        allocated += allocate(dates.filter((d) => nearSet.has(d)), initial - allocated, true)
        if (allocated < initial) allocated += allocate(dates.filter((d) => !nearSet.has(d)), initial - allocated, false)
      }
    }
    needed = Math.max(0, initial - allocated)
    let reason: string | undefined
    if (needed > 0) {
      if (target < startMonth) reason = 'The target month ' + target + ' has passed or is before this goal starts.'
      else {
        const fullMonths = months.filter((m) => monthly.limited(m) && monthly.available(m, cat) < 30)
        const weeks = [...new Set([...datesByMonth.values()].flat().filter((d) => !isSkipDay(base, d)).map(weekStartKey))]
        const fullWeeks = weeks.filter((w) => weekly.limited(w) && weekly.available(w, cat) < 30)
        const detail = fullMonths.length
          ? 'Monthly capacity is full in ' + fullMonths.slice(0, 4).join(', ') + (fullMonths.length > 4 ? ' and ' + (fullMonths.length - 4) + ' more months' : '') + '.'
          : fullWeeks.length
            ? 'Weekly capacity is full in ' + fullWeeks.length + ' week' + (fullWeeks.length === 1 ? '' : 's') + ' before the target.'
            : 'There is not enough free time before the target.'
        reason = fmtHours(needed) + 'h do not fit by ' + target + '. ' + detail +
          (order.indexOf(id) > 0 ? ' Higher-priority goals were allocated first.' : '') +
          (months.length === 120 && shiftMonth(startMonth, 119) < target ? ' Planning is limited to 120 months.' : '')
      }
      pending.push({ id, cat, portable, from: startMonth + '-01' > today ? startMonth + '-01' : today })
    }
    reservations.sort((a, b) => a.date.localeCompare(b.date))
    plans.set(id, {
      totalMinutes: request.totalMinutes,
      targetMonth: target,
      near: mode,
      reservations,
      queuedMinutes: needed,
      ...(reason ? { reason } : {}),
    })
  }

  // Find the earliest expected start for the overflow, simulating queued work in priority order.
  for (const p of pending) {
    const plan = plans.get(p.id)!
    let earliest: string | undefined
    for (const m of monthRange(p.from.slice(0, 7), shiftMonth(plan.targetMonth > currentMonth ? plan.targetMonth : currentMonth, 18), 138)) {
      for (const date of daysInMonth(m)) {
        if (date < p.from) continue
        if (availableOn(date, p.cat, p.portable) >= 30) {
          earliest = date
          break
        }
      }
      if (earliest) break
    }
    if (earliest) {
      plan.earliestStart = earliest
      let left = plan.queuedMinutes
      for (const m of monthRange(earliest.slice(0, 7), shiftMonth(earliest.slice(0, 7), 18), 19)) {
        for (const date of daysInMonth(m)) {
          if (date < earliest || left <= 0) continue
          const n = Math.min(left, availableOn(date, p.cat, p.portable))
          if (n > 0) { take(date, n, p.cat); left -= n }
        }
        if (left <= 0) break
      }
    }
  }

  days = { ...days }
  const usedIds = new Set(Object.values(days).flatMap((day) => day.blocks.map((b) => b.id)))
  for (const [date, blocks] of created) {
    for (const block of blocks) {
      const original = block.id
      let n = 2
      while (usedIds.has(block.id)) block.id = original + '-' + n++
      usedIds.add(block.id)
    }
    const withRec = applyRecurring({ ...base, days }, date)
    const page = getDay(withRec, date)
    days[date] = { ...page, blocks: [...page.blocks, ...blocks].sort((a, b) => a.startMinutes - b.startMinutes) }
  }
  base = rewriteGoals({ ...base, days }, plans)
  return base
}

export function removeTermPlan(data: PlannerData, id: string, now = new Date()): PlannerData {
  const today = todayKey(now)
  const days = { ...data.days }
  for (const [date, page] of Object.entries(data.days)) {
    const kept = page.blocks.filter((b) => !(b.termGoalId === id && !b.done &&
      (date > today || (date === today && b.startMinutes >= now.getHours() * 60 + now.getMinutes()))))
    if (kept.length !== page.blocks.length) days[date] = { ...page, blocks: kept }
  }
  return rewriteGoals({ ...data, days }, new Map([[id, undefined]]))
}

function triggerSignature(data: PlannerData): string {
  const goals = locatedGoals(data).map((l) => [
    l.goal.id, l.goal.done, l.goal.parentId ?? '', l.goal.targetMonth ?? '', l.goal.term ?? '', l.goal.priority ?? '',
    l.goal.termPlan?.totalMinutes ?? 0, l.goal.termPlan?.queuedMinutes ?? 0, l.goal.termPlan?.targetMonth ?? '',
  ])
  const blocks: string[] = []
  for (const [date, day] of Object.entries(data.days)) for (const b of day.blocks) {
    if (!b.travel?.auto) blocks.push(date + '|' + b.id + '|' + (b.done ? 1 : 0))
  }
  const priorities = Object.entries(data.years).map(([year, p]) => [year,
    rankedPriorities(p).map((x) => [x.id, x.autoGoalId ?? x.goalId ?? '', x.done]),
    (p.autoPriorities?.dismissed ?? []),
  ])
  return JSON.stringify({
    goals,
    blocks: blocks.sort(),
    priorities,
    month: data.settings.monthlyCapacity,
    week: data.settings.weeklyCapacity,
    daily: data.settings.timeboxDailyHours,
    start: data.settings.dayStartMinutes,
    end: data.settings.dayEndMinutes,
    skip: data.settings.skipDays,
    months: Object.entries(data.months).filter(([, p]) => p.capacity).map(([k, p]) => [k, p.capacity]),
    weeks: Object.entries(data.weeks).filter(([, p]) => p.capacity).map(([k, p]) => [k, p.capacity]),
  })
}

/** Reallocate after local changes that free or change capacity. Returns the same object if unchanged. */
function conflictingTermBoxes(data: PlannerData, now: Date): boolean {
  const today = todayKey(now)
  const seen = new Set<string>()
  for (const [date, day] of Object.entries(data.days)) {
    if (date < today) continue
    for (const b of day.blocks) {
      if (!b.termGoalId || b.done) continue
      if (seen.has(b.id)) return true
      seen.add(b.id)
      if (date === today && b.startMinutes < now.getHours() * 60 + now.getMinutes()) continue
      if (day.blocks.some((o) => o !== b && !o.travel?.auto && !(o.portable && !o.termGoalId) && overlap(b, o))) return true
    }
  }
  return false
}

/**
 * derived: the change came from sync or undo/redo. Those states already contain any
 * adjustment to a goal's total hours, so missing boxes must not reduce the total again.
 */
export function autoReallocateTerms(previous: PlannerData, next: PlannerData, now = new Date(), derived = false): { data: PlannerData; message?: string } {
  if (previous === next) return { data: next }
  const beforeGoals = locatedGoals(previous)
  const afterGoals = locatedGoals(next)
  if (!beforeGoals.some((l) => l.goal.termPlan) && !afterGoals.some((l) => l.goal.termPlan)) return { data: next }

  const conflict = derived && conflictingTermBoxes(next, now)
  const cheap = previous.years !== next.years || previous.months !== next.months || previous.weeks !== next.weeks ||
    previous.days !== next.days || previous.settings !== next.settings || (derived && previous.trips !== next.trips)
  if (!cheap && !conflict) return { data: next }
  if (!conflict && triggerSignature(previous) === triggerSignature(next) &&
      !(derived && JSON.stringify(previous.trips ?? null) !== JSON.stringify(next.trips ?? null))) return { data: next }

  const today = todayKey(now)
  let input = next
  const existing = new Set<string>()
  for (const day of Object.values(next.days)) for (const b of day.blocks) existing.add(b.id)

  // A time box the user explicitly deleted no longer counts as planned work for that goal.
  // Its capacity becomes available to queued goals.
  const removed = new Map<string, number>()
  const beforeDone = new Map(beforeGoals.map((l) => [l.goal.id, l.goal.done]))
  for (const [date, day] of (derived ? [] : Object.entries(previous.days))) for (const b of day.blocks) {
    if (b.termGoalId && !b.done && date >= today && !existing.has(b.id)) {
      const g = afterGoals.find((l) => l.goal.id === b.termGoalId)?.goal
      if (g?.termPlan && !g.done && !beforeDone.get(g.id)) removed.set(g.id, (removed.get(g.id) ?? 0) + b.durationMinutes)
    }
  }
  if (removed.size) {
    const updates = new Map<string, TermPlan>()
    for (const l of afterGoals) {
      const n = removed.get(l.goal.id)
      if (n && l.goal.termPlan) updates.set(l.goal.id, { ...l.goal.termPlan, totalMinutes: Math.max(0, l.goal.termPlan.totalMinutes - n) })
    }
    input = rewriteGoals(input, updates)
  }

  const first = locatedGoals(input).find((l) => l.goal.termPlan)?.goal.termPlan
  const result = planEntireTerm(input, [], first?.near ?? 'week', now, true)

  const summarize = (data: PlannerData) => locatedGoals(data).filter((l) => l.goal.termPlan).map((l) => ({
    id: l.goal.id,
    plan: l.goal.termPlan,
    boxes: Object.entries(data.days).flatMap(([date, day]) => day.blocks
      .filter((b) => b.termGoalId === l.goal.id && !b.done && date >= today)
      .map((b) => [date, b.startMinutes, b.durationMinutes] as const))
      .sort((a, b) => (a[0] + String(a[1]).padStart(4, '0')).localeCompare(b[0] + String(b[1]).padStart(4, '0'))),
  }))
  const orphan = Object.values(next.days).some((day) => day.blocks.some((b) => b.termGoalId && !b.done)) &&
    Object.values(result.days).reduce((n, d) => n + d.blocks.length, 0) !== Object.values(next.days).reduce((n, d) => n + d.blocks.length, 0)
  if (!orphan && JSON.stringify(summarize(next)) === JSON.stringify(summarize(result))) return { data: next }

  const oldQueue = new Map(termQueue(previous, today).map((q) => [q.goal.id, q.plan.queuedMinutes]))
  const newQueue = new Map(termQueue(result, today).map((q) => [q.goal.id, q.plan.queuedMinutes]))
  let promoted = 0
  let goalsPromoted = 0
  for (const [id, minutes] of oldQueue) {
    const g = locatedGoals(result).find((l) => l.goal.id === id)?.goal
    if (!g?.termPlan || g.done) continue
    const diff = minutes - (newQueue.get(id) ?? 0)
    if (diff > 0) { promoted += diff; goalsPromoted++ }
  }
  const added = [...newQueue].reduce((n, [id, minutes]) => n + Math.max(0, minutes - (oldQueue.get(id) ?? 0)), 0)
  const message = promoted > 0
    ? 'Moved ' + fmtHours(promoted) + 'h from Queue into the plan for ' + goalsPromoted + (goalsPromoted === 1 ? ' goal' : ' goals')
    : added > 0
      ? 'Term plan reallocated; ' + fmtHours(added) + 'h moved to Queue'
      : 'Term plan reallocated'
  return { data: result, message }
}
