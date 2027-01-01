import { dayDifference } from './journeys'
import { journeyOnDay } from './journeys'
import { CapacityLedger, fmtHours } from './capacity'
import { WeekCapacityLedger } from './weekCapacity'
import { minFutureStart } from './capacityTime'
import { applyRecurring } from './follow'
import { habitDue, reserveHabits } from './habitSchedule'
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
import type { GoalItem, PlannerData, TermBoxRange, TermNear, TermPlan, TermReservation, TimeBlock } from './types'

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

/** Maximum horizon (in months) for creating daily term time boxes. */
export const MAX_TERM_BOX_MONTHS = 24

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export function sanitizeBoxRange(value: unknown): TermBoxRange | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (v.kind === 'term' || v.kind === 'week' || v.kind === 'month') return { kind: v.kind }
  if (v.kind === 'custom' && typeof v.from === 'string' && typeof v.until === 'string' && ISO_DAY.test(v.from) && ISO_DAY.test(v.until)) {
    return v.from <= v.until ? { kind: 'custom', from: v.from, until: v.until } : { kind: 'custom', from: v.until, until: v.from }
  }
  return undefined
}

export function inBoxRange(date: string, range: TermBoxRange | undefined, today: string): boolean {
  if (!range || range.kind === 'term') return true
  if (range.kind === 'week') return weekStartKey(date) === weekStartKey(today)
  if (range.kind === 'month') return date.slice(0, 7) === today.slice(0, 7)
  const from = range.from <= range.until ? range.from : range.until
  const until = range.from <= range.until ? range.until : range.from
  return date >= from && date <= until
}

export function formatBoxRange(range: TermBoxRange | undefined): string {
  if (!range || range.kind === 'term') return 'Entire term'
  if (range.kind === 'week') return 'This week'
  if (range.kind === 'month') return 'This month'
  return range.from + ' → ' + range.until
}

const roundHalf = (n: number, min = 0.5) => Math.max(min, Math.round(n * 2) / 2)

/**
 * Available days from now through the goal's target month (capped at MAX_TERM_BOX_MONTHS).
 * Excludes skip days and days away/travelling, and counts today only if at least 30 min remain.
 */
export function termAvailableDays(
  data: PlannerData,
  goal: Pick<GoalItem, 'id' | 'targetMonth' | 'term'>,
  now = new Date(),
  targetOverride?: string,
): string[] {
  const today = todayKey(now)
  const currentMonth = today.slice(0, 7)
  const idx = index(data)
  const loc = idx.goals.get(goal.id)
  let startMonth = currentMonth
  if (loc?.scope === 'year' && loc.key + '-01' > startMonth) startMonth = loc.key + '-01'
  const target = targetOverride ?? goal.targetMonth ?? defaultTarget(data, goal as GoalItem, today)
  if (target < startMonth) return []
  const months = monthRange(startMonth, target, MAX_TERM_BOX_MONTHS)
  const todayHasTime =
    Math.ceil(Math.max(data.settings.dayStartMinutes, minFutureStart(today, now)) / 30) * 30 + 30 <=
    data.settings.dayEndMinutes
  const out: string[] = []
  for (const m of months) {
    for (const date of daysInMonth(m)) {
      if (date < today) continue
      if (date === today && !todayHasTime) continue
      if (data.settings.skipDays?.[date]) continue
      if (isSkipDay(data, date)) continue
      out.push(date)
    }
  }
  return out
}

/** Total term minutes for a given hours/day pace and available day count. */
export function termTotalMinutes(hoursPerDay: number, availableDaysCount: number): number {
  if (!Number.isFinite(hoursPerDay) || hoursPerDay <= 0 || availableDaysCount <= 0) return 0
  return Math.round(hoursPerDay * 2) * 30 * availableDaysCount
}

/** Effective daily timebox hour limit (before subtracting habits). */
export function dailyTimeboxLimitHours(data: PlannerData): number {
  const custom = data.settings.timeboxDailyHours
  if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 0) return custom
  const windowHours = Math.max(0.5, (data.settings.dayEndMinutes - data.settings.dayStartMinutes) / 60)
  const hasCapacityLimit =
    !!data.settings.monthlyCapacity ||
    !!data.settings.weeklyCapacity ||
    Object.values(data.months).some((m) => !!m.capacity) ||
    Object.values(data.weeks).some((w) => !!w.capacity)
  return hasCapacityLimit ? windowHours : Math.min(6, windowHours)
}

/** Typical daily habit hours averaged across a 7-day cycle from today. */
export function typicalDailyHabitHours(data: PlannerData, now = new Date()): number {
  if (!data.habits.length) return 0
  const today = todayKey(now)
  let totalMinutes = 0
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i)
    for (const h of data.habits) {
      if (habitDue(h, d)) totalMinutes += h.durationMinutes ?? 30
    }
  }
  return Math.round((totalMinutes / 7 / 60) * 10) / 10
}

/** Daily limit breakdown after subtracting typical daily habit time. */
export function dailyGoalLimitInfo(data: PlannerData, now = new Date()): {
  rawLimitHours: number
  habitHours: number
  goalLimitHours: number
} {
  const rawLimitHours = Math.round(dailyTimeboxLimitHours(data) * 10) / 10
  const habitHours = typicalDailyHabitHours(data, now)
  const goalLimitHours = Math.max(0, Math.round((rawLimitHours - habitHours) * 10) / 10)
  return { rawLimitHours, habitHours, goalLimitHours }
}

/**
 * Default or derived hours/day for a goal in Term Planning (0.5h steps, min 0.5).
 * - Saved v33 plan with hoursPerDay: returns stored hoursPerDay.
 * - Saved v32 plan without hoursPerDay: derives totalMinutes / 60 / availableDays.
 * - Unplanned goal with estimate (or sub-goal estimates): derives estimate / availableDays.
 * - Unplanned goal with no estimate: defaults to 1h/day.
 */
export function termPlanHoursPerDay(data: PlannerData, id: string, now = new Date()): number {
  const idx = index(data)
  const g = idx.goals.get(id)?.goal
  if (!g) return 1
  if (g.termPlan?.hoursPerDay && Number.isFinite(g.termPlan.hoursPerDay) && g.termPlan.hoursPerDay > 0) {
    return roundHalf(g.termPlan.hoursPerDay)
  }
  const avail = termAvailableDays(data, g, now, g.termPlan?.targetMonth)
  const days = Math.max(1, avail.length)
  if (g.termPlan) {
    return roundHalf(g.termPlan.totalMinutes / 60 / days)
  }
  const estimate = (x: string, seen = new Set<string>()): number => {
    if (seen.has(x)) return 0
    seen.add(x)
    const goal = idx.goals.get(x)?.goal
    if (!goal) return 0
    if (goal.estimatedHours) return goal.estimatedHours
    return sum((idx.children.get(x) ?? []).map((c) => estimate(c, seen)))
  }
  const existing = estimate(id)
  if (existing > 0) return roundHalf(existing / days)
  return 1
}

export function defaultTermHours(data: PlannerData, id: string, today = todayKey()): number {
  const idx = index(data)
  const g = idx.goals.get(id)?.goal
  if (!g) return 1
  if (g.termPlan) return g.termPlan.totalMinutes / 60
  const now = new Date(today + 'T00:00:00')
  const avail = termAvailableDays(data, g, now)
  const hpd = termPlanHoursPerDay(data, id, now)
  return Math.max(0.5, termTotalMinutes(hpd, Math.max(1, avail.length)) / 60)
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
  const hpd = typeof v.hoursPerDay === 'number' && Number.isFinite(v.hoursPerDay) && v.hoursPerDay > 0 && v.hoursPerDay <= 24
    ? roundHalf(v.hoursPerDay)
    : undefined
  const boxRange = sanitizeBoxRange(v.boxRange)
  return {
    ...(hpd !== undefined ? { hoursPerDay: hpd } : {}),
    ...(boxRange ? { boxRange } : {}),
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

export type TermSelection = { id: string; hoursPerDay?: number; hours?: number; boxRange?: TermBoxRange }

type Day = {
  date: string
  slots: number[]
  allowance: number
}

/** Rebuild every saved term plan in Year-priority order, boxing real parent-goal timeboxes across the entire term. */
export function planEntireTerm(
  data: PlannerData,
  selections: TermSelection[],
  near: TermNear = 'month',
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
    const target = defaultTarget(data, g, today)
    const boxRange = sanitizeBoxRange(s.boxRange) ?? { kind: 'term' as const }
    if (s.hoursPerDay !== undefined && Number.isFinite(s.hoursPerDay) && s.hoursPerDay > 0) {
      const hpd = roundHalf(s.hoursPerDay)
      const avail = termAvailableDays(data, g, now, target)
      requested.set(s.id, {
        hoursPerDay: hpd,
        boxRange,
        totalMinutes: termTotalMinutes(hpd, avail.length),
        targetMonth: target,
        near,
        reservations: [],
        queuedMinutes: 0,
      })
    } else if (s.hours !== undefined && Number.isFinite(s.hours) && s.hours >= 0) {
      requested.set(s.id, {
        boxRange,
        totalMinutes: Math.round(s.hours * 2) * 30,
        targetMonth: target,
        near,
        reservations: [],
        queuedMinutes: 0,
      })
    } else {
      const hpd = termPlanHoursPerDay(data, s.id, now)
      const avail = termAvailableDays(data, g, now, target)
      requested.set(s.id, {
        hoursPerDay: hpd,
        boxRange,
        totalMinutes: termTotalMinutes(hpd, avail.length),
        targetMonth: target,
        near,
        reservations: [],
        queuedMinutes: 0,
      })
    }
  }

  const selected = new Set(normalizedSelections.map((s) => s.id))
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
  for (const page of Object.values(data.days)) for (const b of page.blocks) {
    if (b.termGoalId && !idx.goals.has(b.termGoalId)) rebuild.add(b.termGoalId)
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const future = (date: string, b: TimeBlock) => !b.done && (date > today ||
    (date === today && b.startMinutes >= nowMinutes))

  let days: PlannerData['days'] = { ...data.days }
  for (const [date, page] of Object.entries(data.days)) {
    const kept = page.blocks.filter((b) => !(b.termGoalId && rebuild.has(b.termGoalId) && future(date, b)))
    if (kept.length !== page.blocks.length) days[date] = { ...page, blocks: kept }
  }
  let base: PlannerData = { ...data, days }
  const monthly = new CapacityLedger(base, now, false)
  const weekly = new WeekCapacityLedger(base, now, false)
  const hasRecurring = base.recurring.length > 0
  const hasHabits = base.habits.length > 0
  const hasTrips = (base.trips?.items.length ?? 0) > 0

  const dayCache = new Map<string, Day>()
  const get = (date: string): Day => {
    const hit = dayCache.get(date)
    if (hit) return hit
    const stored = getDay(hasRecurring ? applyRecurring(base, date) : base, date)
    const blocks = [...stored.blocks]
    const trip = hasTrips ? tripOn(base, date) : undefined
    for (const original of trip?.plan?.itinerary ?? []) {
      const item = journeyOnDay(original, date)
      const id = trip && item ? 'trip-' + trip.id + '-' + original.id + (item.date !== original.date ? '-part-' + (dayDifference(original.date, date) + 1) : '') : ''
      if (trip && item && item.kind !== 'free' && !blocks.some((b) => b.id === id)) {
        blocks.push({ id, title: item.title, startMinutes: item.startMinutes, durationMinutes: item.durationMinutes, color: 'ink', done: false, priority: true })
      }
    }
    const slots: number[] = []
    const manualSkip = !!base.settings.skipDays?.[date]
    let reservedHabitMinutes = 0
    if (date >= today && !manualSkip && (!isSkipDay(base, date) || trip)) {
      if (hasHabits) {
        const temp = { ...base, days: { ...base.days, [date]: { ...stored, blocks } } }
        const reserved = reserveHabits(temp, date, { notBefore: minFutureStart(date, now) }).blocks
        reservedHabitMinutes = sum(reserved.map((b) => b.durationMinutes))
        blocks.push(...reserved)
      }
      const start = Math.ceil(Math.max(base.settings.dayStartMinutes, minFutureStart(date, now)) / 30) * 30
      for (let s = start; s + 30 <= base.settings.dayEndMinutes; s += 30) {
        if (!blocks.some((b) => overlap(b, { startMinutes: s, durationMinutes: 30 }))) slots.push(s)
      }
    }
    const used = sum(stored.blocks.filter((b) => !b.travel && !b.habitId && future(date, b)).map((b) => b.durationMinutes))
    const existingHabitMinutes = sum(stored.blocks.filter((b) => b.habitId && !stored.skippedHabits?.includes(b.habitId)).map((b) => b.durationMinutes))
    const habitMinutes = existingHabitMinutes + reservedHabitMinutes
    const month = date.slice(0, 7)
    const custom = base.settings.timeboxDailyHours
    const dayStart = Math.max(base.settings.dayStartMinutes, minFutureStart(date, now))
    const dayWindow = Math.max(0, base.settings.dayEndMinutes - dayStart)
    let allowance = typeof custom === 'number' && Number.isFinite(custom)
      ? Math.max(0, custom * 60 - used - habitMinutes)
      : monthly.limited(month) || weekly.limited(date)
        ? Math.max(0, dayWindow - used - habitMinutes)
        : Math.max(0, 360 - used - habitMinutes)
    if (trip) allowance = Math.min(allowance, Math.max(0, 60 - used))
    const out = { date, slots, allowance }
    dayCache.set(date, out)
    return out
  }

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

  const take = (date: string, minutes: number, cat?: string): number[] => {
    const d = get(date)
    const out: number[] = []
    const month = date.slice(0, 7)
    const can = floor30(Math.min(minutes, d.slots.length * 30, d.allowance, monthly.available(month, cat), weekly.available(date, cat)))
    const count = Math.floor(can / 30)
    if (!count) return out
    for (let i = 0; i < count; i++) out.push(d.slots.shift()!)
    const used = out.length * 30
    d.allowance = Math.max(0, d.allowance - used)
    monthly.add(month, cat, used)
    weekly.add(date, cat, used)
    return out
  }

  const availableOn = (date: string, cat?: string, portable = false): number => {
    const trip = hasTrips ? tripOn(base, date) : undefined
    if (trip && !portable) return 0
    const d = get(date)
    return floor30(Math.min(d.slots.length * 30, d.allowance, monthly.available(date.slice(0, 7), cat), weekly.available(date, cat)))
  }

  const plans = new Map<string, TermPlan | undefined>()
  for (const id of rebuild) plans.set(id, undefined)
  const created = new Map<string, TimeBlock[]>()
  const order = orderedTermGoals(data, [...requested.keys()], today)

  type Pending = { id: string; cat?: string; portable: boolean; from: string }
  const pending: Pending[] = []

  const emitBoxes = (id: string, goal: GoalItem, cat: string | undefined, date: string, slots: number[]) => {
    if (!slots.length) return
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

  for (const id of order) {
    const request = requested.get(id)!
    const location = idx.goals.get(id)!
    const goal = location.goal
    const target = goal.targetMonth ?? (selected.has(id) ? request.targetMonth : defaultTarget(data, goal, today))
    const cat = categoryOf(id)
    const portable = !!goal.portable
    const mode = preserveNear ? request.near : near

    let startMonth = currentMonth
    if (location.scope === 'year' && location.key + '-01' > startMonth) startMonth = location.key + '-01'
    const months = target >= startMonth ? monthRange(startMonth, target, MAX_TERM_BOX_MONTHS) : []
    const availDates = termAvailableDays(base, goal, now, target)

    // Recompute derived totalMinutes when user applies hoursPerDay; preserve explicit reductions from auto-reallocation.
    const computedFromDaily = request.hoursPerDay !== undefined
      ? termTotalMinutes(request.hoursPerDay, availDates.length)
      : request.totalMinutes
    const effectiveTotalMinutes = target < startMonth
      ? Math.max(request.totalMinutes, request.hoursPerDay !== undefined ? Math.round(request.hoursPerDay * 2) * 30 : 0)
      : request.hoursPerDay !== undefined
        ? (selected.has(id) ? computedFromDaily : Math.min(request.totalMinutes, computedFromDaily))
        : request.totalMinutes

    const sub = new Set(idx.subtree(id))
    let covered = 0
    for (const [date, page] of Object.entries(days)) for (const b of page.blocks) {
      if (b.travel || b.habitId) continue
      const linked = blockGoalId(data, b, date)
      if (!linked || !sub.has(linked)) continue
      if (b.done || (date >= today && (date > today || b.startMinutes + b.durationMinutes > nowMinutes))) {
        covered += b.durationMinutes
      }
    }
    let needed = floor30(Math.max(0, effectiveTotalMinutes - covered))
    const initial = needed
    let allocated = 0
    const boxRange: TermBoxRange = sanitizeBoxRange(request.boxRange) ?? { kind: 'term' }
    const reservations: TermReservation[] = []
    const recordDaySlots = (date: string, slots: number[]) => {
      if (!slots.length) return
      if (inBoxRange(date, boxRange, today)) {
        emitBoxes(id, goal, cat, date, slots)
      } else {
        const month = date.slice(0, 7), week = weekStartKey(date)
        const existing = reservations.find((r) => r.month === month && r.week === week && r.date === date)
        if (existing) existing.minutes += slots.length * 30
        else reservations.push({ month, week, date, minutes: slots.length * 30 })
      }
    }

    if (request.hoursPerDay !== undefined) {
      // Allocate the per-day target across every available day in the term (boxed in boxRange, reserved outside).
      const dailyTarget = Math.max(30, Math.round(request.hoursPerDay * 2) * 30)
      for (const date of availDates) {
        if (allocated >= initial) break
        const want = Math.min(dailyTarget, initial - allocated)
        const can = availableOn(date, cat, portable)
        const n = Math.min(want, can)
        if (n > 0) {
          const slots = take(date, n, cat)
          recordDaySlots(date, slots)
          allocated += slots.length * 30
        }
      }
    } else {
      // Legacy total-hours plan: distribute evenly across months in the term.
      const placed = new Map<string, number[]>()
      let leftToPlace = needed
      const byMonth = months.map((m) => availDates.filter((d) => d.startsWith(m)))
      const placeInDates = (dates: string[], limit: number): number => {
        let rem = limit
        let active = dates.filter((d) => availableOn(d, cat, portable) > 0)
        while (rem > 0 && active.length) {
          const next: string[] = []
          for (const date of active) {
            if (rem <= 0) break
            const n = Math.min(60, rem, availableOn(date, cat, portable))
            if (n > 0) {
              const slots = take(date, n, cat)
              placed.set(date, [...(placed.get(date) ?? []), ...slots])
              rem -= slots.length * 30
            }
            if (n > 0) next.push(date)
          }
          active = next
        }
        return limit - rem
      }
      for (let i = 0; i < byMonth.length && leftToPlace > 0; i++) {
        const remainingMonths = byMonth.length - i
        const share = Math.min(leftToPlace, Math.ceil(leftToPlace / remainingMonths / 30) * 30)
        leftToPlace -= placeInDates(byMonth[i]!, share)
      }
      if (leftToPlace > 0) {
        for (const dates of byMonth) {
          if (leftToPlace <= 0) break
          leftToPlace -= placeInDates(dates, leftToPlace)
        }
      }
      for (const [date, slots] of placed) recordDaySlots(date, slots)
      allocated = needed - leftToPlace
    }
    reservations.sort((a, b) => a.date.localeCompare(b.date))

    needed = Math.max(0, initial - allocated)
    let reason: string | undefined
    if (needed > 0) {
      if (target < startMonth) reason = 'The target month ' + target + ' has passed or is before this goal starts.'
      else {
        const fullMonths = months.filter((m) => monthly.limited(m) && monthly.available(m, cat) < 30)
        const weeks = [...new Set(availDates.map(weekStartKey))]
        const fullWeeks = weeks.filter((w) => weekly.limited(w) && weekly.available(w, cat) < 30)
        const detail = fullMonths.length
          ? 'Monthly capacity is full in ' + fullMonths.slice(0, 4).join(', ') + (fullMonths.length > 4 ? ' and ' + (fullMonths.length - 4) + ' more months' : '') + '.'
          : fullWeeks.length
            ? 'Weekly capacity is full in ' + fullWeeks.length + ' week' + (fullWeeks.length === 1 ? '' : 's') + ' before the target.'
            : 'Daily timebox capacity is full on some days before the target.'
        reason = fmtHours(needed) + 'h do not fit by ' + target + '. ' + detail +
          (order.indexOf(id) > 0 ? ' Higher-priority goals were allocated first.' : '') +
          (months.length === MAX_TERM_BOX_MONTHS && shiftMonth(startMonth, MAX_TERM_BOX_MONTHS - 1) < target ? ' Entire-term boxing is capped at ' + MAX_TERM_BOX_MONTHS + ' months.' : '')
      }
      pending.push({ id, cat, portable, from: startMonth + '-01' > today ? startMonth + '-01' : today })
    }
    plans.set(id, {
      ...(request.hoursPerDay !== undefined ? { hoursPerDay: request.hoursPerDay } : {}),
      boxRange,
      totalMinutes: effectiveTotalMinutes,
      targetMonth: target,
      near: mode,
      reservations,
      queuedMinutes: needed,
      ...(reason ? { reason } : {}),
    })
  }

  // Find the earliest expected start for queued overflow in priority order.
  for (const p of pending) {
    const plan = plans.get(p.id)!
    let earliest: string | undefined
    const searchEnd = shiftMonth(plan.targetMonth > currentMonth ? plan.targetMonth : currentMonth, 12)
    for (const m of monthRange(p.from.slice(0, 7), searchEnd, MAX_TERM_BOX_MONTHS + 12)) {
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
      for (const m of monthRange(earliest.slice(0, 7), shiftMonth(earliest.slice(0, 7), 12), 13)) {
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
    const page = getDay(hasRecurring ? applyRecurring({ ...base, days }, date) : { ...base, days }, date)
    days[date] = { ...page, blocks: [...page.blocks, ...blocks].sort((a, b) => a.startMinutes - b.startMinutes) }
  }
  base = rewriteGoals({ ...base, days }, plans)
  return base
}

/** Widen a saved term plan's boxRange to the entire term so all reserved hours become real time boxes. */
export function boxRestOfTerm(data: PlannerData, id: string, now = new Date()): PlannerData {
  const root = rootGoalId(data, id)
  const g = locatedGoals(data).find((l) => l.goal.id === root)?.goal
  if (!g?.termPlan) return data
  const hpd = g.termPlan.hoursPerDay ?? termPlanHoursPerDay(data, root, now)
  return planEntireTerm(data, [{ id: root, hoursPerDay: hpd, boxRange: { kind: 'term' } }], 'month', now, true)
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
    l.goal.termPlan?.hoursPerDay ?? 0, JSON.stringify(l.goal.termPlan?.boxRange ?? null), l.goal.termPlan?.totalMinutes ?? 0, l.goal.termPlan?.queuedMinutes ?? 0, l.goal.termPlan?.targetMonth ?? '',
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
    habits: data.habits.map((h) => [h.id, h.durationMinutes ?? 30, h.weekdays ?? [], h.portable ?? false]),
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
