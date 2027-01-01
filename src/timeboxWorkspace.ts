import { syncAutoPriorities } from './autoPriorities'
import { parentAllocations, rootGoalId } from './parentAllocation'
import { needsTermSpread, spreadStepsToTarget, termMonthsList } from './termCoverage'
import { isDateKey } from './skipDays'
import { CapacityLedger, fmtHours } from './capacity'
import { isPastTime, minFutureStart } from './capacityTime'
import { WeekCapacityLedger } from './weekCapacity'
import { applyRecurring, habitDone } from './follow'
import { reserveHabits } from './habitSchedule'
import { isSkipDay } from './skipDays'
import { goalPortable, tripOn } from './trips'
import { overlap, plainBlocks, resolver, travelDay, withTravel } from './places'
import { effectiveGoalId, goalCatalog, hierarchy } from './priorityHierarchy'
import { blockGoalId, goalNumber } from './goalNumbers'
import { planningIndex, planningKey } from './goalHealth'
import { chatNemotronJson, AiError } from './nvidia'
import { recentChat } from './chatContext'
import { addDays, addMonths, daysInMonth, getDay, getMonth, getWeek, monthKey, todayKey, uid, weekStartKey } from './time'
import type { BlockColor, GoalItem, GoalPriority, PlannerData, TimeBlock, Trip } from './types'

export type WorkspaceScope = { kind: 'today' | 'day' | 'week' | 'month'; day?: string }
export type Level = 'year' | 'month' | 'week' | 'day' | 'priority'
type Period = 'morning' | 'afternoon' | 'evening'

export type WorkspaceCandidate = {
  unplannedMonths?: string[]
  id: string
  title: string
  level: Level
  period: string
  parentId?: string
  priority: GoalPriority
  auto: boolean
  unplanned: boolean
  relevant: boolean
  source?: { date: string; id: string }
}

export type CascadeNode = {
  id: string
  parent?: string
  parentId?: string
  level: Level
  period: string
  /** Calendar month a weekly sub-goal belongs to when a week crosses two months. */
  month?: string
  title: string
  minutes: number
  fresh: boolean
  include: boolean
  done?: boolean
  categoryId?: string
  priority?: GoalPriority
  source?: { date: string; id: string }
}

export type WorkspaceBox = {
  id: string
  node: string
  date: string
  startMinutes: number
  durationMinutes: number
  title: string
  include: boolean
  fresh: boolean
  placeId?: string
  portable?: boolean
  /** Sub-goal for which this parent box was initially scheduled. */
  origin?: string
}

export type WorkspacePlan = {
  id: string
  scope: WorkspaceScope
  roots: string[]
  nodes: CascadeNode[]
  boxes: WorkspaceBox[]
  notes: string[]
  mode: 'ai' | 'local'
  basis: PlannerData
  dailyLimits?: Record<string, number>
}

export type Suggestion = { text: string; hours: number; targetMonth?: string; weeklySteps?: string[] }
export type CascadeIdeas = {
  dailyMinutes?: number
  wholeGoals?: string[]
  breakdowns?: Record<string, Suggestion[]>
  preferences?: Record<string, { time?: Period; hours?: number }>
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const floor30 = (n: number) => Math.max(0, Math.floor((n + 0.00001) / 30) * 30)
const round30 = (hours: number) => Math.max(30, Math.round(hours * 2) * 30)
const rank: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }

export function scopeDates(scope: WorkspaceScope, now = new Date()): string[] {
  const today = todayKey(now)
  if (scope.kind === 'today') return [today]
  if (scope.kind === 'day') return scope.day ? [scope.day] : [today]
  if (scope.kind === 'week') {
    const start = weekStartKey(scope.day ?? today)
    return Array.from({ length: 7 }, (_, i) => addDays(start, i))
  }
  return daysInMonth(monthKey(today))
}

export function activeScopeDates(scope: WorkspaceScope, now = new Date()): string[] {
  const today = todayKey(now)
  return scopeDates(scope, now).filter((d) => d >= today)
}

type Located = { goal: GoalItem; level: Level; period: string }

function makeIndex(data: PlannerData) {
  const goals = new Map<string, Located>()
  const put = (level: Level, key: string, goal: GoalItem) => { if (!goals.has(goal.id)) goals.set(goal.id, { goal, level, period: key }) }
  for (const [k, p] of Object.entries(data.years)) for (const g of p.goals) put('year', k, g)
  for (const [k, p] of Object.entries(data.months)) for (const g of p.goals) put('month', k, g)
  for (const [k, p] of Object.entries(data.weeks)) for (const g of p.goals) put('week', k, g)
  for (const [k, p] of Object.entries(data.days)) for (const g of p.dump) if (g.parentId) put('day', k, { ...g })
  const children = new Map<string, string[]>()
  for (const [id, l] of goals) if (l.goal.parentId && l.goal.parentId !== id) {
    children.set(l.goal.parentId, [...(children.get(l.goal.parentId) ?? []), id])
  }
  const ancestors = (id: string): string[] => {
    const out: string[] = []
    let cur = goals.get(id)?.goal.parentId
    while (cur && cur !== id && !out.includes(cur)) { out.push(cur); cur = goals.get(cur)?.goal.parentId }
    return out
  }
  const subtree = (id: string): string[] => {
    const out = [id]
    for (let i = 0; i < out.length; i++) for (const c of children.get(out[i]!) ?? []) if (!out.includes(c)) out.push(c)
    return out
  }
  const periodOrder = (a: string, b: string) => {
    const x = goals.get(a)!, y = goals.get(b)!
    return x.period.localeCompare(y.period) || rank[x.goal.priority ?? 'medium'] - rank[y.goal.priority ?? 'medium']
  }
  for (const list of children.values()) list.sort(periodOrder)
  return { goals, children, ancestors, subtree }
}

export type WorkspaceDay = {
  date: string
  blocks: TimeBlock[]
  reservedHabits: TimeBlock[]
  trip?: Trip
  skipped: boolean
  freeStarts: number[]
}

export type WorkspaceEnvironment = ReturnType<typeof createEnvironment>

export function createEnvironment(data: PlannerData, now = new Date()) {
  const today = todayKey(now)
  const days = new Map<string, WorkspaceDay>()
  const day = (date: string): WorkspaceDay => {
    const hit = days.get(date)
    if (hit) return hit
    const blocks = [...getDay(applyRecurring(data, date), date).blocks]
    const trip = tripOn(data, date)
    if (trip?.plan) {
      for (const item of trip.plan.itinerary) {
        if (item.date === date && item.kind !== 'free' && !blocks.some((b) => b.id === 'trip-' + trip.id + '-' + item.id)) {
          blocks.push({ id: 'trip-' + trip.id + '-' + item.id, title: item.title, startMinutes: item.startMinutes, durationMinutes: item.durationMinutes, color: 'ink', done: false, priority: false, tripId: trip.id })
        }
      }
    }
    const skipped = !!data.settings.skipDays?.[date] || (isSkipDay(data, date) && !trip)
    let reservedHabits: TimeBlock[] = []
    if (date >= today && !skipped && data.habits.length) {
      const temp = { ...data, days: { ...data.days, [date]: { ...getDay(data, date), blocks } } }
      reservedHabits = reserveHabits(temp, date, {
        notBefore: minFutureStart(date, now),
      }).blocks.filter((b) => !b.habitId || (!getDay(data, date).skippedHabits?.includes(b.habitId) && !habitDone(data, date, b.habitId)))
    }
    blocks.push(...reservedHabits)
    const freeStarts: number[] = []
    if (date >= today && !skipped) {
      const start = Math.ceil(Math.max(data.settings.dayStartMinutes, minFutureStart(date, now)) / 30) * 30
      for (let s = start; s + 30 <= data.settings.dayEndMinutes; s += 30) {
        if (!blocks.some((b) => overlap(b, { startMinutes: s, durationMinutes: 30 }))) freeStarts.push(s)
      }
    }
    const out = { date, blocks, reservedHabits, trip, skipped, freeStarts }
    days.set(date, out)
    return out
  }
  const physical = (dates: string[]) => sum(dates.map((date) => {
    const d = day(date)
    const free = d.freeStarts.length * 30
    if (!d.trip) return free
    const used = sum(d.blocks.filter((b) => b.goalId && !b.habitId && !b.travel).map((b) => b.durationMinutes))
    return Math.min(free, Math.max(0, 60 - used))
  }))
  return { data, now, today, day, physical }
}

const environments = new WeakMap<PlannerData, WorkspaceEnvironment>()
export function workspaceEnvironment(data: PlannerData, now = new Date()): WorkspaceEnvironment {
  const hit = environments.get(data)
  if (hit && Math.floor(hit.now.getTime() / 60000) === Math.floor(now.getTime() / 60000)) return hit
  const env = createEnvironment(data, now)
  environments.set(data, env)
  return env
}

export function workspaceCapacity(data: PlannerData, scope: WorkspaceScope, now = new Date()) {
  const env = workspaceEnvironment(data, now)
  const dates = scopeDates(scope, now)
  const free = env.physical(dates)
  const months = new CapacityLedger(data, now)
  const weeks = new WeekCapacityLedger(data, now)
  const scopedMonths = [...new Set(dates.map(monthKey))]
  const scopedWeeks = [...new Set(dates.map(weekStartKey))]
  const monthLimit = sum(scopedMonths.map((m) => months.total(m)))
  const weekLimit = sum(scopedWeeks.map((w) => weeks.total(w)))
  const remaining = Math.min(free, monthLimit, scope.kind === 'month' ? Infinity : weekLimit)
  return { free, remaining, monthLimit, weekLimit, months, weeks }
}

export function workspaceCandidates(data: PlannerData, scope: WorkspaceScope, now = new Date()): WorkspaceCandidate[] {
  const idx = makeIndex(data)
  const today = todayKey(now)
  const dates = scopeDates(scope, now)
  const months = new Set(dates.map(monthKey))
  const weeks = new Set(dates.map(weekStartKey))
  const years = new Set(dates.map((d) => d.slice(0, 4)))
  years.add(today.slice(0, 4))
  const planned = planningIndex(data)
  const result = new Map<string, WorkspaceCandidate>()

  const relevantFor = (id: string): boolean => {
    const l = idx.goals.get(id)
    if (!l) return false
    const g = l.goal
    if (l.level === 'year') return years.has(l.period) || l.period < today.slice(0, 4)
    if (l.level === 'month') return months.has(l.period) || (l.period < monthKey(today) && !g.done)
    if (l.level === 'week') return weeks.has(l.period)
    return dates.includes(l.period)
  }
  const addGoal = (rawId: string, auto = false) => {
    const id = rootGoalId(data, rawId)
    const l = idx.goals.get(id)
    if (!l || l.goal.done) return
    // Only top-level parent goals are listed and selectable for timeboxing; sub-goals auto-allocate inside their parent.
    if (l.goal.parentId && idx.goals.has(l.goal.parentId)) return
    const old = result.get(id)
    if (old) { old.auto ||= auto; old.relevant ||= relevantFor(rawId) || auto; return }
    const priority = l.goal.priority
    result.set(id, {
      id, title: l.goal.text, level: l.level, period: l.period,
      priority: priority ?? 'medium', auto,
      unplanned: planned.get(planningKey.goal(id)) ?? false,
      relevant: relevantFor(id) || relevantFor(rawId) || auto,
    })
  }

  for (const n of hierarchy(data).nodes) {
    if (n.item.done) continue
    const relevant = n.scope === 'day' ? dates.includes(n.key) || n.key === today
      : n.scope === 'week' ? weeks.has(n.key)
      : months.has(n.key)
    if (!relevant) continue
    const goalId = n.item.autoGoalId ?? effectiveGoalId(data, n)
    if (goalId && idx.goals.has(goalId)) {
      const topId = rootGoalId(data, goalId)
      addGoal(topId, !!n.item.autoGoalId)
      const c = result.get(topId)
      if (c) c.relevant = true
    } else {
      const id = 'priority:timebox:' + n.scope + ':' + n.key + ':' + n.item.id
      const date = n.scope === 'day' ? n.key : dates.find((d) => d >= today) ?? dates[0] ?? today
      const boxed = Object.values(data.days).some((d) => d.blocks.some((b) => b.sourceKind === 'priority' && b.sourceId === n.item.id && (b.done || !isPastTime(d.date, b.startMinutes + b.durationMinutes - 1, now))))
      result.set(id, {
        id, title: n.item.text, level: 'priority', period: n.key, priority: n.rank > 0 && n.rank <= 3 ? 'high' : 'medium',
        auto: false, unplanned: !boxed, relevant: true, source: { date, id: n.item.id },
      })
    }
  }
  for (const id of idx.goals.keys()) {
    if (relevantFor(id)) addGoal(id)
  }
  // Remaining unfinished goals stay available behind the "all" filter.
  for (const id of idx.goals.keys()) addGoal(id)

  for (const c of result.values()) {
    if (c.level === 'year' && c.relevant) c.unplannedMonths = unplannedYearMonths(data, c.id, now)
  }
  return [...result.values()].sort((a, b) =>
    Number(b.relevant) - Number(a.relevant) ||
    Number(b.auto) - Number(a.auto) ||
    rank[a.priority] - rank[b.priority] ||
    (goalNumber(data, a.id) ?? 'zzz').localeCompare(goalNumber(data, b.id) ?? 'zzz', undefined, { numeric: true }))
}

/** Current and future months through a yearly goal's target that have no sub-goal. */
export function unplannedYearMonths(data: PlannerData, id: string, now = new Date()): string[] {
  const idx = makeIndex(data)
  const l = idx.goals.get(id)
  if (!l || l.level !== 'year' || l.goal.done) return []
  const current = monthKey(todayKey(now))
  let start = l.period > current.slice(0, 4) ? l.period + '-01' : current
  let end = l.goal.targetMonth ?? l.period + '-12'
  if (end.slice(0, 4) > l.period) end = l.period + '-12'
  if (end < start) end = start
  const covered = new Set<string>()
  for (const child of idx.subtree(id).slice(1)) {
    const c = idx.goals.get(child)!
    if (c.level === 'month') covered.add(c.period)
    else if (c.level === 'week') {
      const parent = c.goal.parentId ? idx.goals.get(c.goal.parentId) : undefined
      if (parent?.level !== 'month') {
        for (let i = 0; i < 7; i++) covered.add(monthKey(addDays(c.period, i)))
      }
    } else if (c.level === 'day') covered.add(monthKey(c.period))
  }
  for (const x of linkedBlocks(data)) if (x.goal === id && (x.block.done || x.date >= todayKey(now))) covered.add(monthKey(x.date))
  const out: string[] = []
  for (let m = start; m <= end && out.length < 24; m = addMonths(m, 1)) if (!covered.has(m)) out.push(m)
  // Avoid an unbounded loop for malformed targets by limiting the range above.
  return out
}

export function workspaceDailyCap(data: PlannerData, date: string, now = new Date(), custom?: number): number {
  const env = workspaceEnvironment(data, now)
  const free = env.physical([date])
  if (custom !== undefined && Number.isFinite(custom)) return floor30(Math.min(free, Math.max(0, custom)))
  const monthly = new CapacityLedger(data, now)
  const weekly = new WeekCapacityLedger(data, now)
  const customSaved = data.settings.timeboxDailyHours
  if (customSaved !== undefined && Number.isFinite(customSaved)) {
    return floor30(Math.min(free, Math.max(0, customSaved * 60), monthly.total(monthKey(date)), weekly.total(date)))
  }
  if (monthly.limited(monthKey(date)) || weekly.limited(date)) {
    // Use the remaining configured capacity; no arbitrary six-hour ceiling.
    return floor30(Math.min(free, monthly.total(monthKey(date)), weekly.total(date)))
  }
  const saved = data.settings.timeboxDailyHours
  return floor30(Math.min(free, typeof saved === 'number' ? saved * 60 : 360))
}

export function defaultWorkspaceSelection(data: PlannerData, candidates: WorkspaceCandidate[]): string[] {
  const idx = makeIndex(data)
  const whole = new Set(candidates.filter((c) => c.level === 'year' && c.relevant &&
    (c.unplannedMonths?.length ?? 0) > 0 &&
    (c.auto || c.unplanned || !!c.unplannedMonths?.length)).map((c) => c.id))
  const chosen = candidates.filter((c) => c.relevant && (whole.has(c.id) || c.auto || c.unplanned))
  const ids = new Set(chosen.map((c) => c.id))
  return chosen.filter((c) => {
    const ancestors = idx.ancestors(c.id)
    if (ancestors.some((a) => whole.has(a) && ids.has(a))) return false
    if (whole.has(c.id)) return true
    return ![...ids].some((other) => other !== c.id && idx.ancestors(other).includes(c.id))
  }).map((c) => c.id)
}

function linkedBlocks(data: PlannerData) {
  const out: Array<{ date: string; block: TimeBlock; goal?: string }> = []
  for (const [date, page] of Object.entries(data.days)) for (const block of page.blocks) {
    if (block.travel || block.habitId) continue
    out.push({ date, block, goal: blockGoalId(data, block, date) })
  }
  return out
}


function createBudget(data: PlannerData, now: Date, env: WorkspaceEnvironment, idx: ReturnType<typeof makeIndex>) {
  const months = new CapacityLedger(data, now)
  const weeks = new WeekCapacityLedger(data, now)
  const monthPhysicalUsed = new Map<string, number>()
  const weekPhysicalUsed = new Map<string, number>()
  const categoryOf = (id?: string): string | undefined => {
    const seen = new Set<string>()
    while (id && !seen.has(id)) {
      seen.add(id)
      const g = idx.goals.get(id)?.goal
      if (g?.categoryId) return g.categoryId
      id = g?.parentId
    }
    return undefined
  }
  const monthAvailable = (m: string, cat?: string) => floor30(Math.min(
    months.available(m, cat),
    env.physical(daysInMonth(m)) - (monthPhysicalUsed.get(m) ?? 0),
  ))
  const weekAvailable = (w: string, cat?: string) => floor30(Math.min(
    weeks.available(w, cat),
    env.physical(Array.from({ length: 7 }, (_, i) => addDays(w, i))) - (weekPhysicalUsed.get(w) ?? 0),
  ))
  return {
    categoryOf, monthAvailable, weekAvailable,
    takeMonth(m: string, cat: string | undefined, n: number) {
      if (n <= 0) return
      months.add(m, cat, n)
      monthPhysicalUsed.set(m, (monthPhysicalUsed.get(m) ?? 0) + n)
    },
    takeWeek(w: string, cat: string | undefined, n: number) {
      if (n <= 0) return
      weeks.add(w, cat, n)
      weekPhysicalUsed.set(w, (weekPhysicalUsed.get(w) ?? 0) + n)
    },
  }
}

export function buildWorkspacePlan(
  data: PlannerData,
  scope: WorkspaceScope,
  selected: string[],
  ideas: CascadeIdeas = {},
  now = new Date(),
  mode: WorkspacePlan['mode'] = 'ai',
): WorkspacePlan {
  const idx = makeIndex(data)
  const env = workspaceEnvironment(data, now)
  const today = todayKey(now)
  const currentMonth = monthKey(today)
  const dates = activeScopeDates(scope, now)
  const scopeMonths = [...new Set(dates.map(monthKey))]
  const candidates = new Map(workspaceCandidates(data, scope, now).map((c) => [c.id, c]))
  const normalizedSelected = [...new Set(selected.map((id) => idx.goals.has(id) ? rootGoalId(data, id) : id))]
  const roots = normalizedSelected.filter((id) =>
    candidates.has(id) && !idx.ancestors(id).some((a) => normalizedSelected.includes(a)))
  roots.sort((a, b) => rank[candidates.get(a)!.priority] - rank[candidates.get(b)!.priority])

  const blocks = linkedBlocks(data)
  const counts = (date: string, b: TimeBlock) => b.done || date > today || (date === today && b.startMinutes + b.durationMinutes > now.getHours() * 60 + now.getMinutes())
  const bookedCache = new Map<string, number>()
  const booked = (id: string): number => {
    if (bookedCache.has(id)) return bookedCache.get(id)!
    const ids = new Set(idx.subtree(id))
    const c = candidates.get(id)
    const n = sum(blocks.filter((x) => counts(x.date, x.block) && (
      (!!x.goal && ids.has(x.goal)) ||
      (!!c?.source && x.block.sourceKind === 'priority' && x.block.sourceId === c.source.id)
    )).map((x) => x.block.durationMinutes))
    bookedCache.set(id, n)
    return n
  }
  const estimates = new Map<string, number>()
  const estimate = (id: string, seen = new Set<string>()): number => {
    if (estimates.has(id)) return estimates.get(id)!
    if (seen.has(id)) return 0
    seen.add(id)
    const g = idx.goals.get(id)?.goal
    const n = g?.estimatedHours ? round30(g.estimatedHours)
      : sum((idx.children.get(id) ?? []).map((c) => estimate(c, seen)))
    estimates.set(id, n)
    return n
  }
  const unbooked = (id: string) => idx.goals.get(id)?.goal.done ? 0 : Math.max(0, estimate(id) - booked(id))

  const rootSet = new Set(roots)
  const excluded = (id: string) => rootSet.has(id) || idx.ancestors(id).some((a) => rootSet.has(a))
  const reserved = (id: string): number => {
    if (excluded(id)) return 0
    const selectedBelow = roots.filter((r) => idx.ancestors(r).includes(id))
    return Math.max(0, unbooked(id) - sum(selectedBelow.map(unbooked)))
  }
  const budget = createBudget(data, now, env, idx)
  const monthOfWeekGoal = (id: string, week: string): string => {
    const weekMonths = [...new Set(Array.from({ length: 7 }, (_, i) => addDays(week, i)).map(monthKey))]
    for (const a of idx.ancestors(id)) {
      const l = idx.goals.get(a)
      if (l?.level === 'month' && weekMonths.includes(l.period)) return l.period
    }
    return weekMonths.find((m) => scopeMonths.includes(m)) ?? weekMonths[0]!
  }

  // Keep capacity for existing goals that are not part of this selection.
  for (const [m, page] of Object.entries(data.months)) {
    if (m < currentMonth) continue
    for (const g of page.goals) {
      const parent = g.parentId ? idx.goals.get(g.parentId) : undefined
      if (parent?.level === 'month' && parent.period === m) continue
      budget.takeMonth(m, budget.categoryOf(g.id), reserved(g.id))
    }
  }
  for (const [w, page] of Object.entries(data.weeks)) {
    if (addDays(w, 6) < today) continue
    for (const g of page.goals) {
      const parent = g.parentId ? idx.goals.get(g.parentId) : undefined
      if (parent?.level === 'week' && parent.period === w) continue
      const n = reserved(g.id)
      budget.takeWeek(w, budget.categoryOf(g.id), n)
      const anc = idx.ancestors(g.id).map((a) => idx.goals.get(a))
      if (!anc.some((a) => a?.level === 'month')) {
        budget.takeMonth(monthOfWeekGoal(g.id, w), budget.categoryOf(g.id), n)
      }
    }
  }

  const nodes: CascadeNode[] = []
  const nodeMap = new Map<string, CascadeNode>()
  const notes: string[] = []
  const tasks: Array<{ node: CascadeNode; remaining: number }> = []

  const add = (node: CascadeNode) => {
    const existing = nodeMap.get(node.id)
    if (existing) return existing
    nodes.push(node); nodeMap.set(node.id, node)
    return node
  }
  const inherit = (parent: CascadeNode | undefined) => ({
    ...(parent?.categoryId ? { categoryId: parent.categoryId } : {}),
    ...(parent?.priority ? { priority: parent.priority } : {}),
  })
  const existingNode = (id: string, parent?: CascadeNode): CascadeNode => {
    const l = idx.goals.get(id)!
    const g = l.goal
    const cat = g.categoryId ?? budget.categoryOf(id) ?? parent?.categoryId
    return add({
      id, ...(parent ? { parent: parent.id } : {}), ...(g.parentId ? { parentId: g.parentId } : {}),
      level: l.level, period: l.period, title: g.text, minutes: estimate(id),
      fresh: false, include: true, done: g.done,
      ...(l.level === 'week' ? { month: monthOfWeekGoal(id, l.period) } : {}),
      ...(cat ? { categoryId: cat } : {}),
      ...(g.priority ?? parent?.priority ? { priority: g.priority ?? parent?.priority } : {}),
    })
  }
  const create = (parent: CascadeNode, level: 'month' | 'week', period: string, title: string, minutes: number, month?: string) =>
    add({
      id: uid(), parent: parent.id, parentId: parent.id, level, period,
      ...(month ? { month } : {}),
      title: title.slice(0, 140), minutes, fresh: true, include: true, ...inherit(parent),
    })

  /** Spread work over periods without exceeding any period's capacity. */
  function spread(total: number, periods: string[], available: (p: string) => number, sequential = false): Map<string, number> {
    const out = new Map<string, number>()
    let left = floor30(total)
    if (!periods.length || left <= 0) return out
    let chosen = periods
    if (!sequential) {
      const maxParts = Math.max(1, Math.min(periods.length, Math.ceil(left / 120)))
      if (maxParts < periods.length) {
        const usable = periods.filter((p) => available(p) >= 30)
        const count = Math.min(maxParts, usable.length)
        const picked: string[] = []
        for (let i = 0; i < count; i++) picked.push(usable[Math.floor(i * usable.length / count)]!)
        const preferred = usable.find((p) => dates.some((d) => weekStartKey(d) === p))
        if (preferred && picked.length && !picked.includes(preferred)) picked[0] = preferred
        chosen = [...new Set([...picked, ...usable])]
        // Use the picked subset first; other periods are overflow.
        const primary = [...new Set(picked)]
        let changed = true
        while (left > 0 && changed) {
          changed = false
          for (const p of primary) {
            if (left <= 0) break
            if (available(p) - (out.get(p) ?? 0) >= 30) {
              out.set(p, (out.get(p) ?? 0) + 30); left -= 30; changed = true
            }
          }
        }
      }
    }
    let changed = true
    while (left > 0 && changed) {
      changed = false
      for (const p of chosen) {
        if (left <= 0) break
        const free = floor30(available(p) - (out.get(p) ?? 0))
        if (free >= 30) {
          const take = sequential ? Math.min(left, free) : 30
          out.set(p, (out.get(p) ?? 0) + take); left -= take; changed = true
          if (!sequential) continue
        }
      }
    }
    return new Map([...out.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }

  const directBooked = (id: string) => sum(blocks.filter((b) => b.goal === id && counts(b.date, b.block)).map((b) => b.block.durationMinutes))

  function leaf(n: CascadeNode, reserveBudget = false) {
    if (n.done) return
    const pre = ideas.preferences?.[n.id]
    let target = n.minutes
    if (!target && pre?.hours) target = round30(pre.hours)
    if (!target) target = booked(n.id) > 0 ? booked(n.id) : n.level === 'priority' || n.level === 'day' ? 60 : 120
    if (!n.minutes) n.minutes = target
    let remaining = floor30(Math.max(0, target - (n.fresh ? 0 : booked(n.id))))
    const shared = !n.fresh ? parentAllocations(data, now).status.get(n.id) : undefined
    if (shared) remaining = floor30(shared.remainingMinutes)
    // Existing leaf estimates are rounded up; avoid creating another box for a sub-30-minute remainder.
    if (n.level === 'priority' && booked(n.id) > 0) remaining = 0
    if (reserveBudget && remaining > 0) {
      // Find a period for a standalone item and limit it to that period's remaining capacity.
      let possible = dates.filter((d) => fitsNode(n, d))
      if (!possible.length) possible = []
      const options = [...new Set(possible.map((d) => monthKey(d) + '|' + weekStartKey(d)))]
      let allocated = 0
      for (const option of options) {
        if (allocated >= remaining) break
        const [m, w] = option.split('|') as [string, string]
        const take = floor30(Math.min(remaining - allocated, budget.monthAvailable(m, n.categoryId), budget.weekAvailable(w, n.categoryId)))
        if (take > 0) {
          budget.takeMonth(m, n.categoryId, take)
          budget.takeWeek(w, n.categoryId, take)
          allocated += take
        }
      }
      if (allocated < remaining) notes.push(fmtHours(remaining - allocated) + 'h of “' + n.title + '” does not fit within the remaining capacity.')
      remaining = allocated
      if (allocated > 0 && n.level !== 'priority') {
        // Keep the existing goal unchanged; only the preview reflects what fits.
      }
    }
    if (remaining > 0) tasks.push({ node: n, remaining })
  }

  function splitWeek(n: CascadeNode) {
    for (const childId of idx.children.get(n.id) ?? []) {
      if (nodeMap.has(childId)) continue
      const c = existingNode(childId, n)
      const descendants = idx.subtree(childId).slice(1)
      if (descendants.length) {
        if (!c.done) splitWeek(c)
      } else leaf(c)
    }
  }

  function splitMonth(n: CascadeNode, steps: string[] = []) {
    const childIds = idx.children.get(n.id) ?? []
    for (const childId of childIds) {
      const c = existingNode(childId, n)
      if (c.done) continue
      reserveExistingChildren(c)
      if (idx.children.get(childId)?.length) splitWeek(c)
      else leaf(c)
    }
    if (n.done) return
    const childCoverage = sum(childIds.map((id) => estimate(id)))
    let gap = 0
    if (!childIds.length) {
      gap = n.minutes ? Math.max(0, n.minutes - directBooked(n.id)) : directBooked(n.id) ? 0 : round30(ideas.preferences?.[n.id]?.hours ?? 2)
    } else if (n.minutes > 0 && childCoverage > 0) {
      gap = Math.max(0, n.minutes - childCoverage - directBooked(n.id))
    } else if (n.fresh) {
      gap = n.minutes
    }
    if (n.fresh && !childIds.length) gap = n.minutes
    gap = floor30(gap)
    if (gap <= 0) return
    const month = n.period < currentMonth ? currentMonth : n.period
    const weeks = [...new Set(daysInMonth(month).filter((d) => d >= today).map(weekStartKey))]
    if (!n.fresh && !n.minutes) budget.takeMonth(month, n.categoryId, gap)
    const allocation = spread(gap, weeks, (w) => {
      const dayFree = env.physical(daysInMonth(month).filter((d) => weekStartKey(d) === w))
      const used = sum(nodes.filter((x) => x.fresh && x.level === 'week' && x.period === w && x.month === month).map((x) => x.minutes))
      return Math.min(budget.weekAvailable(w, n.categoryId), Math.max(0, dayFree - used))
    })
    let allocated = 0
    let i = 0
    for (const [w, minutes] of allocation) {
      const title = steps[i] ?? (childIds.length ? 'Continue: ' + n.title : allocation.size === 1 ? n.title :
        i === 0 ? 'Start: ' + n.title : i === allocation.size - 1 ? 'Finish: ' + n.title : 'Continue: ' + n.title)
      i++
      budget.takeWeek(w, n.categoryId, minutes)
      const c = create(n, 'week', w, title, minutes, month)
      allocated += minutes
      leaf(c)
    }
    if (allocated < gap) notes.push(fmtHours(gap - allocated) + 'h of “' + n.title + '” could not fit into weekly capacity.')
    if (!n.minutes) n.minutes = allocated
  }

  function reserveExistingChildren(n: CascadeNode) {
    if (n.done) return
    if (n.level === 'week') {
      budget.takeWeek(n.period, n.categoryId, unbooked(n.id))
      return
    }
    for (const id of idx.children.get(n.id) ?? []) {
      const l = idx.goals.get(id)!
      if (l.level === 'week') budget.takeWeek(l.period, budget.categoryOf(id), unbooked(id))
      else reserveNested(id)
    }
  }
  function reserveNested(id: string) {
    for (const child of idx.children.get(id) ?? []) {
      const l = idx.goals.get(child)!
      if (l.level === 'week') {
        // Nested weekly goals below a weekly parent are included in that parent's reservation.
        budget.takeWeek(l.period, budget.categoryOf(child), unbooked(child))
      } else reserveNested(child)
    }
  }

  const weeklySteps = new Map<string, string[]>()

  function cascadeMonths(year: CascadeNode, goal: GoalItem) {
    const existing = idx.children.get(year.id) ?? []
    const yearKey = year.period
    let start = yearKey > today.slice(0, 4) ? yearKey + '-01' : currentMonth
    let end = goal.targetMonth && /^\d{4}-\d{2}$/.test(goal.targetMonth) ? goal.targetMonth : yearKey + '-12'
    // Keep a yearly goal within its own year unless it is overdue.
    if (end.slice(0, 4) > yearKey) end = yearKey + '-12'
    if (end < start) {
      notes.push('“' + goal.text + '” is past its target month. Remaining work is planned as catch-up.')
      end = scopeMonths.at(-1) && scopeMonths.at(-1)! > start ? scopeMonths.at(-1)! : start
    }
    if (start < currentMonth) start = currentMonth
    const range: string[] = []
    for (let m = start; m <= end && range.length < 24; m = addMonths(m, 1)) range.push(m)

    for (const id of existing) {
      const c = existingNode(id, year)
      if (c.done) continue
      const n = unbooked(id)
      if (c.level === 'month') {
        budget.takeMonth(c.period < currentMonth ? currentMonth : c.period, c.categoryId, n)
      } else if (c.level === 'week') {
        budget.takeMonth(c.month ?? currentMonth, c.categoryId, n)
        budget.takeWeek(c.period, c.categoryId, n)
      }
    }

    const coverage = sum(existing.map((id) => estimate(id))) + directBooked(year.id)
    let suggestions: Suggestion[] = []
    if (!existing.length) {
      suggestions = ideas.breakdowns?.[year.id]?.length ? ideas.breakdowns[year.id]! : fallbackBreakdown(goal, range.length)
      if (goal.estimatedHours && suggestions.length) {
        const target = round30(goal.estimatedHours) - directBooked(year.id)
        suggestions = scaleSuggestions(suggestions, Math.max(0, target))
      }
      if (ideas.breakdowns?.[year.id]?.length && goal.targetMonth && suggestions.length && needsTermSpread(suggestions, currentMonth, goal.targetMonth)) {
        const spread = spreadStepsToTarget(data, goal, currentMonth, suggestions, { now })
        if (spread.spread) {
          suggestions = spread.items
          if (spread.note) notes.push(goal.text + ': ' + spread.note)
        }
      }
    } else if (ideas.wholeGoals !== undefined && !ideas.wholeGoals.includes(year.id)) {
      // Reuse existing children only.
    } else if (goal.estimatedHours && round30(goal.estimatedHours) > coverage) {
      const gap = floor30(round30(goal.estimatedHours) - coverage)
      if (gap > 0) {
        const missing = unplannedYearMonths(data, year.id, now).filter((m) => range.includes(m))
        suggestions = ideas.breakdowns?.[year.id]?.length
          ? scaleSuggestions(ideas.breakdowns[year.id]!, gap)
          : [{ text: 'Continue: ' + goal.text, hours: gap / 60, ...(missing[0] ? { targetMonth: missing[0] } : {}) }]
      }
    } else if (!goal.estimatedHours && ideas.wholeGoals?.includes(year.id)) {
      const missing = unplannedYearMonths(data, year.id, now).filter((m) => range.includes(m))
      if (missing.length) {
        suggestions = ideas.breakdowns?.[year.id]?.length
          ? ideas.breakdowns[year.id]!
          : missing.map((m) => ({ text: 'Continue: ' + goal.text, hours: 2, targetMonth: m }))
      }
    }

    suggestions.forEach((s, i) => {
      const total = round30(s.hours)
      const preferred = s.targetMonth && range.includes(s.targetMonth) ? s.targetMonth
        : range[Math.min(range.length - 1, Math.floor(i * range.length / Math.max(1, suggestions.length)))]!
      const at = Math.max(0, range.indexOf(preferred))
      const ordered = [...range.slice(at), ...range.slice(0, at).reverse()]
      let left = total
      let part = 0
      for (const m of ordered) {
        if (left <= 0) break
        const take = floor30(Math.min(left, budget.monthAvailable(m, year.categoryId)))
        if (take < 30) continue
        budget.takeMonth(m, year.categoryId, take)
        part++
        const c = create(year, 'month', m, part === 1 ? s.text : s.text + ' (part ' + part + ')', take, m)
        if (s.weeklySteps?.length) weeklySteps.set(c.id, s.weeklySteps)
        left -= take
      }
      if (left > 0) notes.push(fmtHours(left) + 'h of “' + s.text + '” could not fit into monthly capacity.')
    })
    if (!year.minutes) year.minutes = sum(nodes.filter((n) => n.parent === year.id).map((n) => n.minutes))

    for (const c of nodes.filter((n) => n.parent === year.id)) {
      if (c.done) continue
      if (c.level === 'month') {
        if (c.period === currentMonth || scopeMonths.includes(c.period)) splitMonth(c, weeklySteps.get(c.id))
        else if (c.period < currentMonth) {
          // Reuse overdue work and allow its remaining hours to be scheduled now.
          if (idx.children.get(c.id)?.length) {
            reserveExistingChildren(c)
            splitWeek(c)
          } else leaf(c)
        } else {
          // Show existing future-month children without creating additional weekly goals.
          if (!c.fresh) {
            reserveExistingChildren(c)
            for (const id of idx.subtree(c.id).slice(1)) {
              const parentId = idx.goals.get(id)?.goal.parentId
              existingNode(id, parentId ? nodeMap.get(parentId) ?? c : c)
            }
          }
        }
      } else if (c.level === 'week') {
        if (idx.children.get(c.id)?.length) splitWeek(c)
        else leaf(c)
      } else leaf(c)
    }
  }

  /** Check that a day belongs to the node and its parent periods. */
  function fitsNode(n: CascadeNode, date: string): boolean {
    let cur: CascadeNode | undefined = n
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      if (cur.level === 'month') {
        if (cur.period >= currentMonth && monthKey(date) !== cur.period) return false
        if (cur.period < currentMonth && monthKey(date) < currentMonth) return false
      } else if (cur.level === 'week') {
        if (addDays(cur.period, 6) >= today && weekStartKey(date) !== cur.period) return false
        if (cur.month && cur.fresh && monthKey(date) !== cur.month) return false
      } else if (cur.level === 'year') {
        if (cur.period > date.slice(0, 4)) return false
        const target = idx.goals.get(cur.id)?.goal.targetMonth
        if (target && target >= currentMonth && monthKey(date) > target) return false
      }
      cur = cur.parent ? nodeMap.get(cur.parent) : undefined
    }
    return true
  }

  for (const id of roots) {
    const c = candidates.get(id)!
    if (c.level === 'priority') {
      const n = add({ id, level: 'priority', period: c.period, title: c.title, minutes: round30(ideas.preferences?.[id]?.hours ?? 1), fresh: false, include: true, source: c.source, priority: c.priority })
      leaf(n, true)
      continue
    }
    const n = existingNode(id)
    const goal = idx.goals.get(id)!.goal
    if (n.level === 'year') cascadeMonths(n, goal)
    else if (n.level === 'month') {
      let amount = n.minutes ? unbooked(id) : idx.children.get(id)?.length ? 0 : booked(id) ? 0 : 120
      const m = n.period < currentMonth ? currentMonth : n.period
      if (!n.minutes && amount) {
        const fits = floor30(Math.min(amount, budget.monthAvailable(m, n.categoryId)))
        if (fits < amount) notes.push(fmtHours(amount - fits) + 'h of “' + n.title + '” could not fit into monthly capacity.')
        amount = fits
        if (!amount) continue
        n.minutes = amount
      }
      budget.takeMonth(m, n.categoryId, amount)
      if (n.period === currentMonth || scopeMonths.includes(n.period)) splitMonth(n, ideas.breakdowns?.[id]?.map((s) => s.text) ?? [])
      else if (n.period < currentMonth) {
        if (idx.children.get(id)?.length) { reserveExistingChildren(n); splitWeek(n) }
        else leaf(n)
      } else {
        reserveExistingChildren(n)
        for (const child of idx.subtree(id).slice(1)) {
          const p = idx.goals.get(child)?.goal.parentId
          existingNode(child, p ? nodeMap.get(p) ?? n : n)
        }
      }
    } else if (n.level === 'week' && idx.children.get(id)?.length) {
      const m = n.month ?? currentMonth
      budget.takeMonth(m < currentMonth ? currentMonth : m, n.categoryId, unbooked(id))
      budget.takeWeek(n.period, n.categoryId, unbooked(id))
      splitWeek(n)
    } else leaf(n, true)
  }

  const dailyLimits: Record<string, number> = Object.fromEntries(dates.map((d) => [d, workspaceDailyCap(data, d, now, ideas.dailyMinutes)]))
  const plan: WorkspacePlan = { id: uid(), scope, roots, nodes, boxes: [], notes, mode, basis: data, dailyLimits }

  // Include existing boxes in the tree so the user can see what is already planned.
  const includedGoals = new Set(nodes.map((n) => n.id))
  for (const x of blocks) {
    if (!counts(x.date, x.block)) continue
    let node = x.goal && includedGoals.has(x.goal) ? x.goal : undefined
    if (!node && x.block.sourceKind === 'priority') node = nodes.find((n) => n.source?.id === x.block.sourceId)?.id
    if (node) plan.boxes.push({
      id: x.block.id, node, date: x.date, startMinutes: x.block.startMinutes, durationMinutes: x.block.durationMinutes,
      title: x.block.title, include: true, fresh: false,
    })
  }

  const draft = insertCascadeGoals(data, plan)
  type DayState = { blocks: TimeBlock[]; route?: ReturnType<typeof travelDay>; added: number }
  const states = new Map<string, DayState>()
  const state = (date: string) => {
    let s = states.get(date)
    if (!s) {
      const dayBlocks = [...env.day(date).blocks]
      s = { blocks: dayBlocks, added: 0, route: draft.places?.items.length ? travelDay(draft, plainBlocks(dayBlocks)) : undefined }
      states.set(date, s)
    }
    return s
  }

  const r = resolver(draft)
  const tryPlace = (n: CascadeNode, date: string, duration: number, owner: CascadeNode = n): WorkspaceBox | null => {
    const d = env.day(date)
    if (d.skipped || date < today) return null
    const s = state(date)
    if (s.added + duration > (dailyLimits[date] ?? 360)) return null
    if (d.trip) {
      if (!portableForPlan(draft, owner.id, d.trip)) return null
      const used = sum(s.blocks.filter((b) => !b.habitId && !b.travel && b.goalId).map((b) => b.durationMinutes))
      if (used + duration > 60) return null
    }
    let preference = ideas.preferences?.[n.id]?.time
    let ancestor: CascadeNode | undefined = n
    for (let depth = 0; ancestor && depth < 10 && !preference; depth++) {
      preference = ideas.preferences?.[ancestor.id]?.time
      const g = idx.goals.get(ancestor.id)?.goal
      const brief = g?.brief?.toLowerCase() ?? ''
      const match = brief.match(/\b(morning|afternoon|evening)s?\b/)
      if (!preference && match) preference = match[1] as Period
      ancestor = ancestor.parent ? nodeMap.get(ancestor.parent) : undefined
    }
    const want = preference === 'afternoon' ? 14 * 60 : preference === 'evening' ? 18 * 60 : 9 * 60
    const start = Math.ceil(Math.max(data.settings.dayStartMinutes, minFutureStart(date, now)) / 30) * 30
    const starts: number[] = []
    for (let t = start; t + duration <= data.settings.dayEndMinutes; t += 30) starts.push(t)
    starts.sort((a, b) => Math.abs(a - want) - Math.abs(b - want) || a - b)
    for (const t of starts) {
      const candidate = { startMinutes: t, durationMinutes: duration }
      if (s.blocks.some((b) => overlap(b, candidate))) continue
      let place: string | undefined
      if (s.route && !d.trip) {
        const options: Array<string | undefined> = r.goalPlaces(owner.id)
        if (!options.length) options.push(undefined)
        const checks = options.map((p) => ({ p, ...s.route!.check({ ...candidate, goalId: isRealGoal(owner) ? owner.id : undefined }, p) }))
          .filter((x) => x.ok).sort((a, b) => a.added - b.added)
        if (!checks.length) continue
        place = checks[0]!.p
      }
      const box: WorkspaceBox = {
        id: uid(), node: owner.id, date, ...candidate, title: owner.title, ...(owner.id !== n.id ? { origin: n.id } : {}), include: true, fresh: true,
        ...(place ? { placeId: place } : {}), ...(d.trip ? { portable: true } : {}),
      }
      const block = workspaceBlock(draft, owner, box)
      s.blocks.push(block)
      s.route?.add(block, place)
      s.added += duration
      return box
    }
    return null
  }

  const bookingOwner = (n: CascadeNode): CascadeNode => {
    let top = n
    const seen = new Set<string>()
    while (top.parent && !seen.has(top.id)) {
      seen.add(top.id)
      const parent = nodeMap.get(top.parent)
      if (!parent) break
      top = parent
    }
    if (top !== n && (top.level === 'year' || top.level === 'month' || top.level === 'week')) return top
    const shared = parentAllocations(data, now).roots.get(n.id)
    if (shared && shared !== n.id) {
      const existing = nodeMap.get(shared)
      if (existing) return existing
      const owner = existingNode(shared)
      // Group this selected sub-goal under the parent that owns its time boxes.
      top.parent = owner.id
      return owner
    }
    return n
  }
  const owners = new Map(tasks.map((t) => [t.node.id, bookingOwner(t.node)]))

  let active = tasks
  while (active.length) {
    const next: typeof tasks = []
    for (const task of active) {
      const owner = owners.get(task.node.id) ?? task.node
      const possible = dates.filter((d) => fitsNode(task.node, d))
      possible.sort((a, b) => state(a).added - state(b).added || a.localeCompare(b))
      let placed: WorkspaceBox | null = null
      // Prefer a one-hour session, then use shorter gaps.
      const durations = [...new Set([Math.min(60, task.remaining), 30])].filter((d) => d > 0 && d <= task.remaining)
      for (const duration of durations) {
        for (const date of possible) {
          placed = tryPlace(task.node, date, duration, owner)
          if (placed) break
        }
        if (placed) break
      }
      if (placed) {
        plan.boxes.push(placed)
        task.remaining -= placed.durationMinutes
        if (task.remaining >= 30) next.push(task)
      }
    }
    active = next
  }
  const pending = sum(tasks.map((t) => Math.max(0, t.remaining)).filter((n) => n >= 30))
  const unscheduled = pending - 0
  if (unscheduled > 0) {
    const count = tasks.filter((t) => t.remaining >= 30).length
    notes.push(fmtHours(unscheduled) + 'h across ' + count + ' item' + (count === 1 ? '' : 's') + ' remains without a day box in this scope. Applying keeps the sub-goals so the rest can be planned later.')
  }
  plan.boxes.sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes)
  plan.notes = [...new Set(plan.notes)]
  return plan
}

export function fallbackBreakdown(goal: GoalItem, monthCount = 3): Suggestion[] {
  const count = Math.max(1, Math.min(3, monthCount))
  const total = goal.estimatedHours ? round30(goal.estimatedHours) : count * 120
  const labels = count === 1 ? ['Work on: '] : count === 2 ? ['Start: ', 'Finish and review: '] : ['Research and plan: ', 'Make progress on: ', 'Finish and review: ']
  return scaleSuggestions(labels.map((label) => ({ text: label + goal.text, hours: 1 })), total)
}

function scaleSuggestions(items: Suggestion[], total: number): Suggestion[] {
  if (!items.length || total < 30) return []
  const units = Math.floor(total / 30)
  const chosen = items.slice(0, Math.min(items.length, units))
  const weights = chosen.map((s) => Math.max(0.5, s.hours))
  const weight = sum(weights)
  const allocations = chosen.map((_, i) => 1 + Math.floor((units - chosen.length) * weights[i]! / weight))
  let left = units - sum(allocations)
  for (let i = 0; left > 0; i++, left--) allocations[i % allocations.length]!++
  return chosen.map((s, i) => ({ ...s, hours: allocations[i]! / 2 }))
}

function isRealGoal(n: CascadeNode) { return n.level !== 'priority' }

function portableForPlan(data: PlannerData, id: string, trip: Trip): boolean {
  if (id.startsWith('priority:timebox:')) return false
  return goalPortable(data, id, trip)
}

function includedNodes(plan: WorkspacePlan): Set<string> {
  const map = new Map(plan.nodes.map((n) => [n.id, n]))
  const out = new Set<string>()
  for (const n of plan.nodes) {
    let cur: CascadeNode | undefined = n
    let ok = true
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      if (!cur.include || cur.done) { ok = false; break }
      cur = cur.parent ? map.get(cur.parent) : undefined
    }
    if (ok) out.add(n.id)
  }
  return out
}

function insertCascadeGoals(data: PlannerData, plan: WorkspacePlan): PlannerData {
  const included = includedNodes(plan)
  let months = data.months
  let weeks = data.weeks
  const existing = new Set([...Object.values(data.years), ...Object.values(data.months), ...Object.values(data.weeks)].flatMap((p) => p.goals.map((g) => g.id)))
  for (const n of plan.nodes) {
    if (!n.fresh || !included.has(n.id) || existing.has(n.id)) continue
    const goal: GoalItem = {
      id: n.id, text: n.title.trim() || 'Untitled sub-goal', done: false,
      ...(n.parentId ? { parentId: n.parentId } : {}),
      ...(n.minutes > 0 ? { estimatedHours: n.minutes / 60 } : {}),
      ...(n.categoryId ? { categoryId: n.categoryId } : {}),
      ...(n.priority && n.priority !== 'medium' ? { priority: n.priority } : {}),
      ...(n.level === 'month' ? { targetMonth: n.period } : {}),
    }
    if (n.level === 'month') {
      if (months === data.months) months = { ...months }
      const p = months[n.period] ?? getMonth(data, n.period)
      months[n.period] = { ...p, goals: [...p.goals, goal] }
    } else if (n.level === 'week') {
      if (weeks === data.weeks) weeks = { ...weeks }
      const p = weeks[n.period] ?? getWeek(data, n.period)
      weeks[n.period] = { ...p, goals: [...p.goals, goal] }
    }
  }
  return months === data.months && weeks === data.weeks ? data : { ...data, months, weeks }
}

function workspaceBlock(data: PlannerData, n: CascadeNode, b: WorkspaceBox): TimeBlock {
  const color: BlockColor = data.categories.find((c) => c.id === n.categoryId)?.color ?? 'sage'
  return {
    id: b.id, title: b.title.trim() || n.title, startMinutes: b.startMinutes, durationMinutes: b.durationMinutes,
    color, done: false, priority: n.priority === 'high',
    ...(n.categoryId ? { categoryId: n.categoryId } : {}),
    ...(n.level !== 'priority' ? { goalId: n.id } : {}),
    ...(n.source ? { sourceKind: 'priority' as const, sourceId: n.source.id } : {}),
    ...(b.placeId ? { placeId: b.placeId } : {}),
    ...(b.portable ? { portable: true } : {}),
  }
}

const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}

export function workspaceAiContext(data: PlannerData, scope: WorkspaceScope, selected: string[], now = new Date(), wholeGoals: string[] = []) {
  const idx = makeIndex(data)
  const candidates = new Map(workspaceCandidates(data, scope, now).map((c) => [c.id, c]))
  const norm = [...new Set(selected.map((id) => idx.goals.has(id) ? rootGoalId(data, id) : id))]
  return norm.flatMap((id) => {
    if (idx.ancestors(id).some((a) => norm.includes(a))) return []
    const c = candidates.get(id)
    if (!c) return []
    const g = idx.goals.get(id)?.goal
    const children = (idx.children.get(id) ?? []).map((child) => {
      const l = idx.goals.get(child)!
      return { text: l.goal.text, period: l.period, hours: l.goal.estimatedHours, done: l.goal.done }
    })
    const existingHours = sum((idx.children.get(id) ?? []).map((child) => idx.goals.get(child)?.goal.estimatedHours ?? 0))
    const needsBreakdown = c.level === 'year' && (!children.length || (!!g?.estimatedHours && g.estimatedHours > existingHours) ||
      (!g?.estimatedHours && wholeGoals.includes(id) && (c.unplannedMonths?.length ?? 0) > 0))
    return [{
      id, title: c.title, level: c.level, period: c.period, needsBreakdown,
      targetMonth: g?.targetMonth ?? (c.level === 'year' ? c.period + '-12' : undefined),
      termMonths: c.level === 'year' && g?.targetMonth ? termMonthsList(monthKey(todayKey(now)), g.targetMonth) : undefined,
      unplannedMonths: c.level === 'year' ? c.unplannedMonths : undefined,
      estimatedHours: g?.estimatedHours,
      ...(g?.termPlan?.hoursPerDay ? { hoursPerDay: g.termPlan.hoursPerDay } : {}),
      brief: g?.brief?.slice(0, 1200),
      chat: recentChat(g?.chat, { maxMessages: 12, maxWords: 500, maxTokens: 900 }),
      existingChildren: children.slice(0, 20),
      parentContext: idx.ancestors(id).slice(0, 2).flatMap((a) => {
        const p = idx.goals.get(a)?.goal
        return p ? [{ title: p.text, brief: p.brief?.slice(0, 400), chat: recentChat(p.chat, { maxMessages: 4, maxWords: 150, maxTokens: 300 }) }] : []
      }),
    }]
  })
}

export async function generateWorkspacePlan(input: {
  data: PlannerData
  scope: WorkspaceScope
  selected: string[]
  apiKey: string
  notes?: string
  now?: Date
  dailyMinutes?: number
  wholeGoals?: string[]
  chat?: (system: string, user: string) => Promise<unknown>
}): Promise<WorkspacePlan> {
  const { data, scope, selected, apiKey } = input
  const context = workspaceAiContext(data, scope, selected, input.now ?? new Date(), input.wholeGoals)
  if (!context.length) throw new AiError('Select at least one goal or priority.')
  const system =
    'You plan a user’s goals. Reply with JSON only: {"breakdowns":[{"goalId":"","subgoals":[{"text":"","hours":2,"targetMonth":"YYYY-MM","weeklySteps":["",""]}]}],"preferences":[{"goalId":"","time":"morning|afternoon|evening","hours":1}]}. ' +
    'For each goal with needsBreakdown true, create ordered monthly sub-goals covering the ENTIRE term from now through its targetMonth (use termMonths; do not finish months early, and keep roughly 10% buffer/final review in targetMonth), and suggest weeklySteps for each. ' +
    'If it already has children, suggest only the missing work; never repeat existing children. Use goals’ briefs and chat; the latest user statement takes precedence. ' +
    'preferences are optional, but give hours for priorities or short tasks without estimates. Do not change existing goals.'
  const ideas: CascadeIdeas = { breakdowns: {}, preferences: {} }
  // Keep each request within the relay's context limit.
  const batches: typeof context[] = []
  let batch: typeof context = []
  for (const item of context) {
    const candidate = [...batch, item]
    if (batch.length && new TextEncoder().encode(JSON.stringify(candidate)).length > 18000) {
      batches.push(batch); batch = []
    }
    batch.push(item)
  }
  if (batch.length) batches.push(batch)

  for (const group of batches) {
    let raw: unknown
    if (apiKey.trim() === 'mock' && !input.chat) {
      raw = {
        breakdowns: group.filter((g) => g.needsBreakdown).map((g) => {
          const actual = goalCatalog(data).get(g.id)!
          const suggestions = fallbackBreakdown(actual, 3)
          if (g.existingChildren.length) suggestions.splice(0, suggestions.length, { text: 'Continue: ' + actual.text, hours: 2 })
          if (actual.chat?.length) {
            const last = [...actual.chat].reverse().find((m) => m.role === 'user')
            if (last && suggestions[0]) suggestions[0] = { ...suggestions[0], text: suggestions[0].text + ' — ' + last.text.slice(0, 50) }
          }
          return { goalId: g.id, subgoals: suggestions.map((s) => ({ ...s, weeklySteps: ['Begin ' + s.text, 'Continue ' + s.text, 'Review ' + s.text] })) }
        }),
        preferences: [],
      }
    } else {
      const user = JSON.stringify({ today: todayKey(input.now ?? new Date()), scope: scopeDates(scope, input.now ?? new Date()), notes: input.notes?.slice(0, 1500) ?? '', goals: group })
      raw = input.chat ? await input.chat(system, user)
        : await chatNemotronJson(data.settings, apiKey, [{ role: 'system', content: system }, { role: 'user', content: user }], 2048, data)
    }
    const row = obj(raw)
    if (!Array.isArray(row.breakdowns) && !Array.isArray(row.preferences)) throw new AiError('The AI reply could not be read as a plan.')
    for (const value of Array.isArray(row.breakdowns) ? row.breakdowns : []) {
      const b = obj(value)
      const id = String(b.goalId ?? '')
      if (!group.some((g) => g.id === id && g.needsBreakdown)) continue
      const list: Suggestion[] = []
      for (const entry of Array.isArray(b.subgoals) ? b.subgoals : []) {
        const s = obj(entry)
        const text = typeof s.text === 'string' ? s.text.trim().slice(0, 140) : ''
        if (!text) continue
        const rawHours = Number(s.hours ?? s.estimatedHours ?? 2)
        const hours = Number.isFinite(rawHours) && rawHours > 0 ? Math.min(200, Math.max(0.5, rawHours)) : 2
        list.push({
          text, hours,
          ...(typeof s.targetMonth === 'string' && /^\d{4}-\d{2}$/.test(s.targetMonth) ? { targetMonth: s.targetMonth } : {}),
          weeklySteps: Array.isArray(s.weeklySteps) ? s.weeklySteps.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 140)).slice(0, 8) : [],
        })
        if (list.length >= 14) break
      }
      ideas.breakdowns![id] = list
    }
    for (const value of Array.isArray(row.preferences) ? row.preferences : []) {
      const p = obj(value)
      const id = String(p.goalId ?? '')
      if (!group.some((g) => g.id === id)) continue
      const time = p.time === 'morning' || p.time === 'afternoon' || p.time === 'evening' ? p.time : undefined
      const hours = typeof p.hours === 'number' && Number.isFinite(p.hours) && p.hours > 0 ? Math.min(p.hours, 40) : undefined
      ideas.preferences![id] = { time, hours }
    }
    for (const g of group) {
      if (g.needsBreakdown && !ideas.breakdowns![g.id]?.length) throw new AiError('The AI did not suggest a breakdown for “' + g.title + '”. Try again.')
    }
  }
  if (input.dailyMinutes !== undefined) ideas.dailyMinutes = input.dailyMinutes
  if (input.wholeGoals) ideas.wholeGoals = input.wholeGoals
  return buildWorkspacePlan(data, scope, selected, ideas, input.now ?? new Date(), 'ai')
}

export type WorkspaceConflict = {
  kind: 'goal' | 'box'
  id: string
  title: string
  reason: string
}

/** Validate a preview against the current planner, excluding only conflicting items when asked. */
function resolveWorkspace(data: PlannerData, plan: WorkspacePlan, now: Date, partial: boolean): {
  data: PlannerData
  plan: WorkspacePlan
  conflicts: WorkspaceConflict[]
} {
  const included = includedNodes(plan)
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]))
  const catalog = goalCatalog(data)
  const conflicts: WorkspaceConflict[] = []
  const dropped = new Set<string>()

  if (partial) {
    const already = plan.nodes.some((n) => n.fresh && included.has(n.id) && catalog.has(n.id)) ||
      plan.boxes.some((b) => b.fresh && b.include && included.has(b.node) &&
        Object.values(data.days).some((d) => d.blocks.some((x) => x.id === b.id)))
    if (already) throw new WorkspaceConflictError('This plan has already been applied.')
  }

  const descendants = (id: string): Set<string> => {
    const out = new Set([id])
    let changed = true
    while (changed) {
      changed = false
      for (const n of plan.nodes) {
        if (n.parent && out.has(n.parent) && !out.has(n.id)) { out.add(n.id); changed = true }
      }
    }
    return out
  }
  const dropNode = (n: CascadeNode, reason: string) => {
    if (!partial) throw new WorkspaceConflictError(reason)
    if (!dropped.has(n.id)) conflicts.push({ kind: 'goal', id: n.id, title: n.title, reason })
    for (const id of descendants(n.id)) { dropped.add(id); included.delete(id) }
  }

  const validate = (n: CascadeNode) => {
    if (!n.title.trim()) throw new WorkspaceConflictError('Every included sub-goal needs a name.')
    if (n.fresh) {
      if (catalog.has(n.id)) throw new WorkspaceConflictError('This plan has already been applied.')
      if (n.parentId) {
        const parent = nodes.get(n.parentId)
        if ((!parent?.fresh && !catalog.has(n.parentId)) || catalog.get(n.parentId)?.done) {
          throw new WorkspaceConflictError('A parent goal was deleted or completed. Generate a new plan.')
        }
      }
      if (!Number.isFinite(n.minutes) || n.minutes <= 0 || n.minutes % 30 !== 0) throw new WorkspaceConflictError('Sub-goal hours must be positive half-hour amounts.')
      if (n.level === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(n.period)) throw new WorkspaceConflictError('A sub-goal has an invalid month.')
      if (n.level === 'week' && (!isDateKey(n.period) || weekStartKey(n.period) !== n.period)) throw new WorkspaceConflictError('A sub-goal has an invalid week.')
    } else if (n.level !== 'priority') {
      const current = catalog.get(n.id)
      if (!current || current.done) throw new WorkspaceConflictError('“' + n.title + '” was deleted or completed. Generate a new plan.')
    } else if (n.source) {
      const exists = hierarchy(data).nodes.some((p) => p.item.id === n.source!.id && !p.item.done)
      if (!exists) throw new WorkspaceConflictError('A priority was deleted or completed. Generate a new plan.')
    }
  }

  const monthLedger = new CapacityLedger(data, now)
  const weekLedger = new WeekCapacityLedger(data, now)
  const monthChecks = new CapacityLedger(data, now)
  const weekChecks = new WeekCapacityLedger(data, now)

  // Validate new sub-goal allocations independently from the day boxes that carry them out.
  const validateCapacity = (n: CascadeNode) => {
    const parent = n.parent ? nodes.get(n.parent) : undefined
    if (n.level === 'month') {
      if (monthLedger.available(n.period, n.categoryId) < n.minutes) throw new WorkspaceConflictError('“' + n.title + '” exceeds monthly capacity.')
      monthLedger.add(n.period, n.categoryId, n.minutes)
    } else if (n.level === 'week') {
      if (weekLedger.available(n.period, n.categoryId) < n.minutes) throw new WorkspaceConflictError('“' + n.title + '” exceeds weekly capacity.')
      if (parent?.level === 'month') {
        if (!daysInMonth(parent.period).some((d) => weekStartKey(d) === n.period) && parent.period >= monthKey(todayKey(now))) {
          throw new WorkspaceConflictError('“' + n.title + '” is outside its parent month.')
        }
      }
      weekLedger.add(n.period, n.categoryId, n.minutes)
    }
  };

  // Parents must be checked before their children.
  const visited = new Set<string>()
  const visit = (n: CascadeNode) => {
    if (visited.has(n.id)) return
    visited.add(n.id)
    const parent = n.parent ? nodes.get(n.parent) : undefined
    if (parent) visit(parent)
    if (!included.has(n.id)) return
    try {
      validate(n)
      if (n.fresh) validateCapacity(n)
    } catch (error) {
      if (!partial) {
        if (error instanceof WorkspaceConflictError) throw new Error(error.message)
        throw error
      }
      if (!(error instanceof WorkspaceConflictError)) throw error
      dropNode(n, error.message)
    }
  }
  for (const n of plan.nodes) visit(n)

  const filteredPlan = (): WorkspacePlan => ({
    ...plan,
    nodes: plan.nodes.map((n) => dropped.has(n.id) ? { ...n, include: false } : n),
    boxes: plan.boxes.map((b) => b.fresh && b.include &&
      (droppedBoxes.has(b.id) || dropped.has(b.node) || (!!b.origin && dropped.has(b.origin)))
        ? { ...b, include: false } : b),
  })
  const droppedBoxes = new Set<string>()
  let next = insertCascadeGoals(data, filteredPlan())

  const dailyAdded = new Map<string, number>()
  const applyBox = (b: WorkspaceBox) => {
    const n = nodes.get(b.node)!
    if (!isDateKey(b.date) || !activeScopeDates(plan.scope, now).includes(b.date)) throw new WorkspaceConflictError('“' + b.title + '” is outside the selected scope.')
    if (!Number.isInteger(b.startMinutes) || !Number.isFinite(b.durationMinutes) || b.durationMinutes < 30) throw new WorkspaceConflictError('“' + b.title + '” has an invalid time.')
    if (isPastTime(b.date, b.startMinutes, now)) throw new WorkspaceConflictError('The time for “' + b.title + '” has passed. Generate a new plan or move the box.')
    if (b.startMinutes < data.settings.dayStartMinutes || b.startMinutes + b.durationMinutes > data.settings.dayEndMinutes) throw new WorkspaceConflictError('“' + b.title + '” is outside your day hours.')
    const trip = tripOn(next, b.date)
    if (data.settings.skipDays?.[b.date] || (isSkipDay(data, b.date) && !trip)) throw new WorkspaceConflictError('“' + b.title + '” falls on a skip day.')
    if (trip && !portableForPlan(next, n.id, trip)) throw new WorkspaceConflictError('“' + b.title + '” conflicts with a trip.')

    next = applyRecurring(next, b.date)
    const reserved = workspaceEnvironment(data, now).day(b.date)
    let page = getDay(next, b.date)
    const additions = reserved.reservedHabits.filter((h) => !page.blocks.some((x) => x.habitId === h.habitId))
    if (additions.length) {
      page = { ...page, blocks: [...page.blocks, ...additions] }
      next = { ...next, days: { ...next.days, [b.date]: page } }
    }
    if (getDay(next, b.date).blocks.some((x) => x.id === b.id)) throw new WorkspaceConflictError('This plan has already been applied.')
    if (plainBlocks(getDay(next, b.date).blocks).some((x) => overlap(x, b))) throw new WorkspaceConflictError('“' + b.title + '” overlaps an existing box or habit.')
    if (trip) {
      const used = sum(getDay(next, b.date).blocks.filter((x) => x.goalId && !x.habitId && !x.travel).map((x) => x.durationMinutes))
      if (used + b.durationMinutes > 60) throw new WorkspaceConflictError('Only one hour of portable goal work can be planned on a trip day.')
    }
    const m = monthKey(b.date)
    const dailyLimit = plan.dailyLimits?.[b.date]
    const added = (dailyAdded.get(b.date) ?? 0) + b.durationMinutes
    if (dailyLimit !== undefined && added > dailyLimit) throw new WorkspaceConflictError('“' + b.title + '” exceeds the daily limit for new work.')
    dailyAdded.set(b.date, added)
    if (monthChecks.available(m, n.categoryId) < b.durationMinutes) throw new WorkspaceConflictError('“' + b.title + '” exceeds monthly capacity.')
    if (weekChecks.available(b.date, n.categoryId) < b.durationMinutes) throw new WorkspaceConflictError('“' + b.title + '” exceeds weekly capacity.')
    const block = workspaceBlock(next, n, { ...b, portable: trip ? true : undefined })
    if (next.places?.items.length) {
      const r = resolver(next)
      const place = trip ? undefined : block.placeId ?? r.goalPlace(block.goalId)
      if (!travelDay(next, plainBlocks(getDay(next, b.date).blocks)).check(block, place).ok) throw new WorkspaceConflictError('“' + b.title + '” does not leave enough travel time.')
    }
    monthChecks.add(m, n.categoryId, b.durationMinutes)
    weekChecks.add(b.date, n.categoryId, b.durationMinutes)
    const current = getDay(next, b.date)
    next = { ...next, days: { ...next.days, [b.date]: { ...current, blocks: [...current.blocks, block].sort((a, c) => a.startMinutes - c.startMinutes) } } }
  };

  for (const b of plan.boxes.filter((x) => x.fresh && x.include)) {
    if (!included.has(b.node) || (b.origin && !included.has(b.origin))) continue
    const saved = {
      next,
      daily: new Map(dailyAdded),
    }
    try {
      applyBox(b)
    } catch (error) {
      if (!partial && error instanceof WorkspaceConflictError) throw new Error(error.message)
      if (!partial || !(error instanceof WorkspaceConflictError)) throw error
      next = saved.next
      dailyAdded.clear()
      for (const [k, v] of saved.daily) dailyAdded.set(k, v)
      droppedBoxes.add(b.id)
      conflicts.push({ kind: 'box', id: b.id, title: b.title, reason: error.message })
    }
  }

  const finalPlan = filteredPlan()
  // New child goals inherit their parent's place.
  return { data: withTravel(next, data), plan: finalPlan, conflicts }
}

export function revalidateWorkspacePlan(data: PlannerData, plan: WorkspacePlan, now = new Date()): {
  plan: WorkspacePlan
  conflicts: WorkspaceConflict[]
} {
  const result = resolveWorkspace(data, plan, now, true)
  return { plan: conflictsChanged(plan, result.plan) ? result.plan : plan, conflicts: result.conflicts }
}

function conflictsChanged(a: WorkspacePlan, b: WorkspacePlan): boolean {
  return a.nodes.some((n, i) => n.include !== b.nodes[i]?.include) ||
    a.boxes.some((x, i) => x.include !== b.boxes[i]?.include)
}

class WorkspaceConflictError extends Error {}

/** Validate a preview against the current planner and apply all of its included items. */
export function applyWorkspacePlan(data: PlannerData, plan: WorkspacePlan, now = new Date()): PlannerData {
  const included = includedNodes(plan)
  if (!plan.nodes.some((n) => n.fresh && included.has(n.id)) &&
      !plan.boxes.some((b) => b.fresh && b.include && included.has(b.node))) {
    throw new Error('There is nothing new to apply.')
  }
  return resolveWorkspace(data, plan, now, false).data
}

export function workspacePreviewData(data: PlannerData, plan: WorkspacePlan, now = new Date()): PlannerData {
  const included = includedNodes(plan)
  const originIncluded = (b: WorkspaceBox) => !b.origin || included.has(b.origin)
  let next = insertCascadeGoals(data, plan)
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]))
  for (const b of plan.boxes) {
    if (!b.fresh || !b.include || !included.has(b.node) || !originIncluded(b)) continue
    const n = nodes.get(b.node)
    if (!n) continue
    const day = getDay(next, b.date)
    next = { ...next, days: { ...next.days, [b.date]: { ...day, blocks: [...day.blocks.filter((x) => x.id !== b.id), workspaceBlock(next, n, b)] } } }
  }
  return syncAutoPriorities(next, { previous: data, today: todayKey(now) })
}

export function workspaceHasChanges(plan: WorkspacePlan): boolean {
  const included = includedNodes(plan)
  return plan.nodes.some((n) => n.fresh && included.has(n.id)) || plan.boxes.some((b) => b.fresh && b.include && included.has(b.node))
}

export function workspaceTreeHours(plan: WorkspacePlan, id: string): { allocated: number; boxed: number } {
  const ids = new Set([id])
  let changed = true
  while (changed) {
    changed = false
    for (const n of plan.nodes) if (n.parent && ids.has(n.parent) && !ids.has(n.id)) { ids.add(n.id); changed = true }
  }
  const root = plan.nodes.find((n) => n.id === id)
  const included = includedNodes(plan)
  const children = plan.nodes.filter((n) => n.parent === id && included.has(n.id))
  const boxed = sum(plan.boxes.filter((b) => ids.has(b.node) && b.include && included.has(b.node)).map((b) => b.durationMinutes))
  if (!root) return { allocated: 0, boxed: 0 }
  const childTotal = sum(children.map((c) => workspaceTreeHours(plan, c.id).allocated))
  const allocated = root.fresh ? root.minutes : Math.max(root.minutes, childTotal, boxed && !childTotal ? boxed : 0)
  return { allocated, boxed }
}

/** Re-spread any year goal's fresh monthly sub-goals in a WorkspacePlan across the full term up to targetMonth. */
export function spreadWorkspacePlanToTarget(data: PlannerData, plan: WorkspacePlan, now = new Date()): WorkspacePlan {
  const idx = makeIndex(data)
  const currentMonth = monthKey(todayKey(now))
  const breakdowns: Record<string, Suggestion[]> = {}
  const wholeGoals: string[] = []
  let any = false
  for (const rootId of plan.roots) {
    const l = idx.goals.get(rootId)
    if (!l || l.level !== 'year' || !l.goal.targetMonth) continue
    if (termMonthsList(currentMonth, l.goal.targetMonth).length < 2) continue
    const monthNodes = plan.nodes.filter((n) => n.parent === rootId && n.level === 'month' && n.include && !n.done)
    if (!monthNodes.length) continue
    const steps: Suggestion[] = monthNodes.map((n) => ({
      text: n.title,
      hours: Math.max(0.5, n.minutes / 60),
      targetMonth: n.period,
    }))
    const spread = spreadStepsToTarget(data, l.goal, currentMonth, steps, { force: true, now })
    if (spread.spread) {
      breakdowns[rootId] = spread.items
      wholeGoals.push(rootId)
      any = true
    }
  }
  if (!any) return plan
  return buildWorkspacePlan(data, plan.scope, plan.roots, { breakdowns, wholeGoals }, now, plan.mode)
}
