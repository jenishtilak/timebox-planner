import { allocationKey, parentAllocations, rootGoalId } from './parentAllocation'

import { CapacityLedger, fmtHours } from './capacity'
import { WeekCapacityLedger } from './weekCapacity'
import { futureBlockMinutes, minFutureStart } from './capacityTime'
import { applyRecurring } from './follow'
import { reserveHabits } from './habitSchedule'
import { isSkipDay } from './skipDays'
import { plainBlocks, resolver, travelDay } from './places'
import { goalPortable, tripOn } from './trips'
import {
  descendantsOf, effectiveGoalId, goalCatalog, goalDescendants, goalPriorities, hierarchy, nodeKey, parentOf,
  childrenOf, type HierarchyNode,
} from './priorityHierarchy'
import { addDays, daysInMonth, getDay, monthKey, parseDateKey, todayKey, uid, weekStartKey } from './time'
import { defaultTimeboxOptions, type ProposedBlock, type TimeboxProposal } from './aiTimebox'
import { AiError, chatNemotronJson } from './nvidia'
import { recentChat } from './chatContext'
import type { GoalItem, PlannerData, TimeBlock } from './types'

export type Horizon = 'year' | 'month' | 'week'
export type Placement = { scope: Horizon | 'day'; key: string }

export function goalPlacements(data: PlannerData): Map<string, Placement> {
  const out = new Map<string, Placement>()
  for (const [key, p] of Object.entries(data.years)) for (const g of p.goals) out.set(g.id, { scope: 'year', key })
  for (const [key, p] of Object.entries(data.months)) for (const g of p.goals) out.set(g.id, { scope: 'month', key })
  for (const [key, p] of Object.entries(data.weeks)) for (const g of p.goals) out.set(g.id, { scope: 'week', key })
  return out
}

export type HealthStatus = 'on-track' | 'at-risk' | 'behind'
export type GoalHealth = {
  goal: GoalItem
  status: HealthStatus
  reason: string
  deadline: string
  targetMonth: string
  daysLeft: number
  doneMinutes: number
  plannedMinutes: number
  futureMinutes: number
  remainingMinutes: number
  unscheduledMinutes: number
  capacityMinutes: number
  progress: number
  expected: number
  subgoalsDone: number
  subgoals: number
  prioritiesDone: number
  priorities: number
  parentShortfallMinutes?: number
  parentGoalId?: string
  reservedMinutes?: number
  queuedMinutes?: number
  termPlanApplied?: boolean
}

type Cache = {
  minute: number
  days: Map<string, TimeBlock[]>
  health: Map<string, GoalHealth | null>
  monthly: CapacityLedger
  weekly: WeekCapacityLedger
}
const caches = new WeakMap<PlannerData, Cache>()
function cache(data: PlannerData, now: Date): Cache {
  const minute = Math.floor(now.getTime() / 60000)
  const hit = caches.get(data)
  if (hit && hit.minute === minute) return hit
  const next = { minute, days: new Map<string, TimeBlock[]>(), health: new Map<string, GoalHealth | null>(), monthly: new CapacityLedger(data, now), weekly: new WeekCapacityLedger(data, now) }
  caches.set(data, next)
  return next
}

export function healthDayBlocks(data: PlannerData, date: string, now = new Date()): TimeBlock[] {
  const c = cache(data, now)
  const hit = c.days.get(date)
  if (hit) return hit
  const blocks = [...plainBlocks(getDay(applyRecurring(data, date), date).blocks)]
  if (!isSkipDay(data, date) && data.habits.length) blocks.push(...reserveHabits(data, date, { notBefore: minFutureStart(date, now) }).blocks)
  c.days.set(date, blocks)
  return blocks
}

const dayDiff = (a: string, b: string) => {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by!, bm! - 1, bd!) - Date.UTC(ay!, am! - 1, ad!)) / 86400000)
}
const clamp = (n: number) => Math.max(0, Math.min(1, n))

function targetFor(data: PlannerData, goal: GoalItem): { start: string; deadline: string } {
  const places = goalPlacements(data)
  const catalog = goalCatalog(data)
  const p = places.get(goal.id)
  let start = todayKey()
  let deadline = todayKey()
  if (p?.scope === 'year') { start = p.key + '-01-01'; deadline = p.key + '-12-31' }
  if (p?.scope === 'month') { start = p.key + '-01'; deadline = daysInMonth(p.key).at(-1)! }
  if (p?.scope === 'week') { start = p.key; deadline = addDays(p.key, 6) }
  let g: GoalItem | undefined = goal
  const seen = new Set<string>()
  while (g && !seen.has(g.id)) {
    seen.add(g.id)
    if (g.targetMonth && /^\d{4}-\d{2}$/.test(g.targetMonth)) {
      // A sub-goal without its own target can have an earlier placement deadline.
      const inherited = daysInMonth(g.targetMonth).at(-1)!
      deadline = g.id === goal.id || p?.scope === 'year' || !p ? inherited : inherited < deadline ? inherited : deadline
      break
    }
    g = g.parentId ? catalog.get(g.parentId) : undefined
  }
  if (goal.createdAt) {
    const created = todayKey(new Date(goal.createdAt))
    if (created > start && created <= deadline) start = created
  }
  return { start, deadline }
}

export function goalBlocks(data: PlannerData, goalId: string): Array<{ date: string; block: TimeBlock }> {
  const ids = new Set([goalId, ...goalDescendants(data, goalId).map((g) => g.id)])
  const priorities = goalPriorities(data, goalId, true)
  const out: Array<{ date: string; block: TimeBlock }> = []
  for (const [date, day] of Object.entries(data.days)) {
    for (const block of day.blocks) {
      if (block.travel?.auto) continue
      if (block.goalId && ids.has(block.goalId)) { out.push({ date, block }); continue }
      if (block.sourceKind === 'priority' && priorities.some((p) => p.scope === 'day' && p.key === date && p.item.id === block.sourceId)) out.push({ date, block })
    }
  }
  return out
}

function freeMinutes(data: PlannerData, date: string, blocks: TimeBlock[], now: Date): number {
  let start = Math.max(data.settings.dayStartMinutes, date === todayKey(now) ? now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 : 0)
  const end = data.settings.dayEndMinutes
  let free = Math.max(0, end - start)
  for (const b of [...blocks].sort((a, b) => a.startMinutes - b.startMinutes)) {
    const s = Math.max(start, b.startMinutes)
    const e = Math.min(end, b.startMinutes + b.durationMinutes)
    if (e > s) { free -= e - s; start = e }
  }
  return Math.max(0, free)
}

function remainingCapacity(data: PlannerData, goal: GoalItem, deadline: string, now: Date): number {
  const today = todayKey(now)
  if (deadline < today) return 0
  const c = cache(data, now)
  const months = new Map<string, number>()
  const weeks = new Map<string, number>()
  let total = 0
  // Limit unreasonable far-future dates while covering normal yearly goals.
  const length = Math.min(dayDiff(today, deadline) + 1, 400)
  for (let i = 0; i < length; i++) {
    const date = addDays(today, i)
    const trip = tripOn(data, date)
    if (isSkipDay(data, date) && !(trip && !data.settings.skipDays?.[date] && goalPortable(data, goal.id, trip))) continue
    const m = monthKey(date), w = weekStartKey(date)
    const monthUsed = months.get(m) ?? 0, weekUsed = weeks.get(w) ?? 0
    const available = Math.max(0, Math.min(
      freeMinutes(data, date, healthDayBlocks(data, date, now), now),
      defaultTimeboxOptions(data).minutesPerDay,
      c.monthly.available(m, goal.categoryId) - monthUsed,
      c.weekly.available(date, goal.categoryId) - weekUsed,
    ))
    months.set(m, monthUsed + available)
    weeks.set(w, weekUsed + available)
    total += available
  }
  return total
}

function timeLeft(days: number): string {
  if (days < 0) return 'target passed'
  if (days === 0) return 'due today'
  if (days >= 14) { const w = Math.round(days / 7); return w + ' weeks left' }
  return days + (days === 1 ? ' day left' : ' days left')
}

function baseGoalHealth(data: PlannerData, goalId: string, now = new Date()): GoalHealth | null {
  const c = cache(data, now)
  if (c.health.has(goalId)) return c.health.get(goalId)!
  const goal = goalCatalog(data).get(goalId)
  if (!goal || goal.done) { c.health.set(goalId, null); return null }
  const today = todayKey(now)
  const { start, deadline } = targetFor(data, goal)
  const subs = goalDescendants(data, goalId)
  const priorities = goalPriorities(data, goalId, true)
  const allocations = parentAllocations(data, now)
  const blocks = [...goalBlocks(data, goalId)]
  const subtreeIds = new Set([goalId, ...subs.map((s) => s.id)])
  // Include portions of ancestor boxes assigned to this goal.
  for (const id of subtreeIds) {
    for (const seg of allocations.byGoal.get(id) ?? []) {
      if (subtreeIds.has(seg.parentId)) continue
      const original = data.days[seg.date]?.blocks.find((b) => allocationKey(seg.date, b.id) === allocationKey(seg.date, seg.boxId))
      if (original) blocks.push({ date: seg.date, block: { ...original, startMinutes: seg.startMinutes, durationMinutes: seg.durationMinutes } })
    }
  }
  const shortages = [...subtreeIds].flatMap((id) => {
    const s = allocations.status.get(id)
    return s && s.shortfallMinutes > 0 ? [s] : []
  })
  const parentShortfall = shortages.reduce((s, x) => s + x.shortfallMinutes, 0)
  const parentGoalId = shortages[0]?.rootId
  const doneMinutes = blocks.reduce((s, b) => s + (b.block.done ? b.block.durationMinutes : 0), 0)
  const futureMinutes = blocks.reduce((s, b) => s + (!b.block.done && !isSkipDay(data, b.date) ? futureBlockMinutes(b.block, b.date, now) : 0), 0)

  // Use the highest estimated descendants so nested estimates are not counted twice.
  const estimated = (g: GoalItem, seen = new Set<string>()): number => {
    if (seen.has(g.id)) return 0
    const next = new Set(seen); next.add(g.id)
    if (g.estimatedHours && g.estimatedHours > 0) return g.estimatedHours * 60
    return subs.filter((s) => s.parentId === g.id).reduce((sum, s) => sum + estimated(s, next), 0)
  }
  const estimates = estimated(goal)
  const plannedMinutes = estimates || blocks.reduce((s, b) => s + b.block.durationMinutes, 0)

  const roots = priorities.filter((p) => {
    let parent = parentOf(data, p)
    const seen = new Set([nodeKey(p)])
    while (parent && !seen.has(nodeKey(parent))) {
      if (priorities.some((x) => nodeKey(x) === nodeKey(parent!))) return false
      seen.add(nodeKey(parent))
      parent = parentOf(data, parent)
    }
    return true
  })
  const fraction = (n: HierarchyNode, seen = new Set<string>()): number => {
    if (n.item.done) return 1
    if (seen.has(nodeKey(n))) return 0
    const next = new Set(seen); next.add(nodeKey(n))
    const children = childrenOf(data, n)
    return children.length ? children.reduce((s, ch) => s + fraction(ch, next), 0) / children.length : 0
  }
  const directSubs = subs.filter((s) => s.parentId === goalId)
  const subFraction = (g: GoalItem, seen = new Set<string>()): number => {
    if (g.done) return 1
    if (seen.has(g.id)) return 0
    const next = new Set(seen); next.add(g.id)
    const children = subs.filter((s) => s.parentId === g.id)
    return children.length ? children.reduce((s, ch) => s + subFraction(ch, next), 0) / children.length : 0
  }

  const components: number[] = []
  if (plannedMinutes > 0) components.push(clamp(doneMinutes / plannedMinutes))
  if (directSubs.length) components.push(directSubs.reduce((s, g) => s + subFraction(g), 0) / directSubs.length)
  if (roots.length) components.push(roots.reduce((s, p) => s + fraction(p), 0) / roots.length)
  const progress = components.length ? components.reduce((a, b) => a + b, 0) / components.length : 0
  const span = Math.max(1, dayDiff(start, deadline) + 1)
  const dayFraction = clamp((now.getHours() * 60 + now.getMinutes() - data.settings.dayStartMinutes) / Math.max(1, data.settings.dayEndMinutes - data.settings.dayStartMinutes))
  const elapsedIndex = dayDiff(start, today)
  const expected = today > deadline ? 1 : today < start ? 0 : clamp((elapsedIndex + dayFraction) / span)
  const daysLeft = dayDiff(today, deadline)

  const unfinishedTasks = directSubs.filter((g) => !g.done).length + roots.filter((p) => !p.item.done).length
  const hoursRemaining = plannedMinutes > 0 ? Math.max(0, plannedMinutes - doneMinutes) : 0
  const completionRemaining = plannedMinutes > 0
    ? (components.length > 1 ? Math.max(hoursRemaining, (1 - progress) * plannedMinutes) : hoursRemaining)
    : Math.max(60, unfinishedTasks * 60) * (components.length && progress >= 1 ? 0 : 1)
  const remainingMinutes = Math.round(components.length ? completionRemaining : 60)
  const unscheduledMinutes = Math.max(0, remainingMinutes - futureMinutes)

  // Once enough future work is scheduled, only a little capacity needs scanning.
  const capacityMinutes = remainingCapacity(data, goal, deadline, now)
  let status: HealthStatus = 'on-track'
  const gap = expected - progress
  if (gap >= 0.25) status = 'behind'
  else if (gap >= 0.1) status = 'at-risk'
  if (daysLeft <= 3 && progress < 0.75 && status === 'on-track') status = 'at-risk'
  const capacityShort = unscheduledMinutes > 0 && unscheduledMinutes > capacityMinutes
  if (capacityShort) status = 'behind'
  else if (status === 'on-track' && capacityMinutes > 0 && unscheduledMinutes > capacityMinutes * 0.75) status = 'at-risk'
  if (daysLeft < 0) status = 'behind'
  if (daysLeft >= 0 && components.length && progress >= 1 && !capacityShort) status = 'on-track'
  if (parentShortfall > 0 && status === 'on-track') status = 'at-risk'

  const label = status === 'behind' ? 'Behind' : status === 'at-risk' ? 'At risk' : 'On track'
  const detail = plannedMinutes > 0
    ? fmtHours(doneMinutes) + ' h done of ' + fmtHours(plannedMinutes) + ' h'
    : components.length
      ? Math.round(progress * 100) + '% of sub-goals and priorities done'
      : 'no hours or sub-goals yet'
  const reason = label + ': ' + detail + ', ' + timeLeft(daysLeft) +
    (capacityShort && daysLeft >= 0 ? ', only ' + fmtHours(Math.floor(capacityMinutes / 30) * 30) + ' h capacity left' : '') +
    (parentShortfall > 0 ? ', parent time boxes are short by ' + fmtHours(parentShortfall) + ' h before the target' : '')
  const result: GoalHealth = {
    goal, status, reason, deadline, targetMonth: monthKey(deadline), daysLeft,
    doneMinutes, plannedMinutes, futureMinutes, remainingMinutes, unscheduledMinutes,
    capacityMinutes, progress, expected,
    subgoalsDone: subs.filter((g) => g.done).length, subgoals: subs.length,
    prioritiesDone: priorities.filter((p) => p.item.done).length, priorities: priorities.length,
    ...(parentShortfall > 0 ? { parentShortfallMinutes: parentShortfall, parentGoalId } : {}),
  }
  c.health.set(goalId, result)
  return result
}

export function goalHealth(data: PlannerData, goalId: string, now = new Date()): GoalHealth | null {
  const c = cache(data, now)
  const base = baseGoalHealth(data, goalId, now)
  if (!base || base.termPlanApplied) return base
  const catalog = goalCatalog(data)
  let owner: GoalItem | undefined = catalog.get(goalId)
  const seen = new Set<string>()
  while (owner && !owner.termPlan && !seen.has(owner.id)) {
    seen.add(owner.id)
    owner = owner.parentId ? catalog.get(owner.parentId) : undefined
  }
  if (!owner?.termPlan) return base
  const plan = owner.termPlan
  const today = todayKey(now)
  const reservedAll = plan.reservations.filter((r) => r.month >= today.slice(0, 7)).reduce((n, r) => n + r.minutes, 0)
  let reserved = reservedAll
  let queued = plan.queuedMinutes
  if (owner.id !== goalId) {
    // Distribute the parent's reserved hours to unfinished sub-goals by priority.
    const order = parentAllocations(data, now)
    const children = orderedTermSubgoals(data, owner.id)
    let left = reservedAll
    const assigned = new Map<string, number>()
    for (const child of children) {
      const status = order.status.get(child.id)
      const need = status ? status.remainingMinutes : Math.round((child.estimatedHours ?? 1) * 60)
      const take = Math.min(left, Math.max(0, need))
      assigned.set(child.id, take)
      left -= take
    }
    const subtree = new Set([goalId, ...goalDescendants(data, goalId).map((g) => g.id)])
    reserved = [...assigned].reduce((n, [id, value]) => n + (subtree.has(id) ? value : 0), 0)
    const allocated = reservedAll + Object.entries(data.days).reduce((n, [date, day]) => n + day.blocks
      .filter((b) => b.termGoalId === owner!.id && !b.done && date >= today).reduce((x, b) => x + b.durationMinutes, 0), 0)
    queued = plan.queuedMinutes > 0 ? Math.max(0, Math.round((base.goal.estimatedHours ?? 0) * 60) -
      base.doneMinutes - base.futureMinutes - reserved) : 0
    if (!base.goal.estimatedHours && plan.queuedMinutes > 0 && allocated >= 0) queued = 0
  }
  const deadline = owner.id === goalId ? daysInMonth(plan.targetMonth).at(-1)! : base.deadline
  const daysLeft = dayDiff(today, deadline)
  const futureMinutes = base.futureMinutes + reserved
  const plannedMinutes = owner.id === goalId ? plan.totalMinutes : base.plannedMinutes
  const remainingMinutes = owner.id === goalId
    ? Math.max(0, plan.totalMinutes - base.doneMinutes)
    : base.remainingMinutes
  let parentShortfall = base.parentShortfallMinutes ?? 0
  if (reserved > 0 || plan.totalMinutes > 0) parentShortfall = Math.max(0, parentShortfall - reservedAll)
  let status = base.status
  // Reassess time-based health with the saved term allocation.
  const gap = base.expected - base.progress
  status = gap >= 0.25 ? 'behind' : gap >= 0.1 ? 'at-risk' : 'on-track'
  if (daysLeft <= 3 && base.progress < 0.75 && status === 'on-track') status = 'at-risk'
  if (queued > 0 && status === 'on-track') status = 'at-risk'
  if (queued > 0 && owner.id === goalId && reservedAll + base.futureMinutes === 0) status = 'behind'
  if (parentShortfall > 0 && status === 'on-track') status = 'at-risk'
  if (daysLeft < 0) status = 'behind'
  const label = status === 'behind' ? 'Behind' : status === 'at-risk' ? 'At risk' : 'On track'
  const reason = label + ': ' + fmtHours(base.doneMinutes) + ' h done, ' + fmtHours(base.futureMinutes) +
    ' h booked, ' + fmtHours(reserved) + ' h reserved, ' + fmtHours(queued) + ' h queued, ' + timeLeft(daysLeft)
  const result: GoalHealth = {
    ...base, status, reason, deadline, targetMonth: monthKey(deadline), daysLeft,
    plannedMinutes, futureMinutes, remainingMinutes,
    unscheduledMinutes: Math.max(0, remainingMinutes - futureMinutes),
    reservedMinutes: reserved, queuedMinutes: queued, termPlanApplied: true,
    parentShortfallMinutes: parentShortfall || undefined,
  }
  c.health.set(goalId, result)
  return result
}

function orderedTermSubgoals(data: PlannerData, root: string): GoalItem[] {
  const ranks = { high: 0, medium: 1, low: 2 }
  return goalDescendants(data, root).filter((g) => !g.done && goalDescendants(data, g.id).length === 0)
    .sort((a, b) => ranks[a.priority ?? 'medium'] - ranks[b.priority ?? 'medium'])
}

export function goalsNeedingAttention(data: PlannerData, now = new Date()): GoalHealth[] {
  return [...goalPlacements(data).keys()]
    .map((id) => goalHealth(data, id, now))
    .filter((h): h is GoalHealth => !!h && h.status !== 'on-track')
    .sort((a, b) => Number(b.status === 'behind') - Number(a.status === 'behind') || a.deadline.localeCompare(b.deadline))
}

export type UnplannedItem = {
  key: string
  kind: 'goal' | 'priority'
  id: string
  text: string
  scope: Horizon | 'day'
  period: string
}

/** Build an index once per planner state so filtering cards does not rescan every day. */
const planningCache = new WeakMap<PlannerData, Map<string, boolean>>()

export const planningKey = {
  goal: (id: string) => 'goal|' + id,
  priority: (scope: string, key: string, id: string) => 'priority|' + scope + '|' + key + '|' + id,
}

export function planningIndex(data: PlannerData): Map<string, boolean> {
  const hit = planningCache.get(data)
  if (hit) return hit
  const out = new Map<string, boolean>()
  const catalog = goalCatalog(data)
  const children = new Map<string, GoalItem[]>()
  for (const g of catalog.values()) if (g.parentId) children.set(g.parentId, [...(children.get(g.parentId) ?? []), g])
  const desc = (id: string): string[] => {
    const seen = new Set<string>()
    const walk = (parent: string) => {
      for (const g of children.get(parent) ?? []) if (g.id !== id && !seen.has(g.id)) { seen.add(g.id); walk(g.id) }
    }
    walk(id)
    return [id, ...seen]
  }
  const places = goalPlacements(data)
  const boxes: Array<{ date: string; block: TimeBlock }> = []
  for (const [date, d] of Object.entries(data.days)) for (const block of d.blocks) if (!block.travel?.auto && !block.habitId) boxes.push({ date, block })
  const small = (g?: GoalItem) => !!g?.estimatedHours && g.estimatedHours <= 1
  const rank = { year: 0, month: 1, week: 2, day: 3 }
  const sharedAllocations = parentAllocations(data)

  for (const [id, p] of places) {
    const g = catalog.get(id)!
    const ids = desc(id)
    let needs = false
    if (!g.done && !small(g) && (p.scope === 'year' || p.scope === 'month' || p.scope === 'week')) {
      const lowerGoal = ids.slice(1).some((child) => rank[(places.get(child)?.scope ?? 'day')] > rank[p.scope])
      const hasBox = boxes.some(({ block }) => !!block.goalId && ids.includes(block.goalId)) ||
        ids.some((child) => (sharedAllocations.byGoal.get(child)?.length ?? 0) > 0)
      const linked = goalPriorities(data, id, true)
      const lowerPriority = linked.some((n) => rank[n.scope] > rank[p.scope])
      const priorityBox = boxes.some(({ date, block }) => block.sourceKind === 'priority' && linked.some((n) => n.scope === 'day' && n.key === date && n.item.id === block.sourceId))
      needs = !lowerGoal && !hasBox && !lowerPriority && !priorityBox
    }
    if (needs) {
      let owner: GoalItem | undefined = g
      const visited = new Set<string>()
      while (owner && !visited.has(owner.id)) {
        visited.add(owner.id)
        if (owner.termPlan?.reservations.length) { needs = false; break }
        owner = owner.parentId ? catalog.get(owner.parentId) : undefined
      }
    }
    out.set(planningKey.goal(id), needs)
  }

  for (const n of hierarchy(data).nodes) {
    const goalId = effectiveGoalId(data, n)
    const goal = goalId ? catalog.get(goalId) : undefined
    const sub = descendantsOf(data, n)
    const all = [n, ...sub]
    const ids = new Set(goalId ? desc(goalId) : [])
    const ownDays = n.scope === 'month' ? (d: string) => monthKey(d) === n.key
      : n.scope === 'week' ? (d: string) => weekStartKey(d) === n.key
      : (d: string) => d === n.key
    const direct = (date: string, b: TimeBlock) =>
      (b.sourceKind === 'priority' && all.some((x) => x.item.id === b.sourceId && (x.scope !== 'day' || x.key === date))) ||
      (b.sourceKind === 'dump' && all.some((x) => x.item.dumpId === b.sourceId && x.key === date))
    const hasBox = boxes.some(({ date, block: b }) => direct(date, b) || (ownDays(date) && !!b.goalId && ids.has(b.goalId))) ||
      [...ids].some((child) => (sharedAllocations.byGoal.get(child) ?? []).some((s) => ownDays(s.date)))
    let needs = false
    if (!n.item.done && !small(goal)) {
      if (n.scope === 'day') {
        // Daily tasks are leaves: a time box plans them, and they are not flagged for further breakdown.
        needs = false
      } else if (!(n.item.dumpId && !goalId)) {
        needs = sub.length === 0 && !hasBox
      }
    }
    out.set(planningKey.priority(n.scope, n.key, n.item.id), needs)
    out.set(planningKey.priority(n.scope, n.key, n.item.id) + '|boxed', hasBox)
  }
  planningCache.set(data, out)
  return out
}

export function dailyPriorityPlanned(data: PlannerData, date: string, id: string): boolean {
  return planningIndex(data).get(planningKey.priority('day', date, id) + '|boxed') === true
}

export function unplannedItems(data: PlannerData, scope?: Horizon, date?: string): UnplannedItem[] {
  const index = planningIndex(data)
  const key = scope && date ? scope === 'year' ? date.slice(0, 4) : scope === 'month' ? monthKey(date) : weekStartKey(date) : undefined
  const out: UnplannedItem[] = []
  for (const [id, p] of goalPlacements(data)) {
    if (scope && (p.scope !== scope || p.key !== key)) continue
    if (index.get(planningKey.goal(id))) {
      const g = goalCatalog(data).get(id)!
      out.push({ key: planningKey.goal(id), kind: 'goal', id, text: g.text, scope: p.scope, period: p.key })
    }
  }
  for (const n of hierarchy(data).nodes) {
    if (scope && (n.scope !== scope || n.key !== key)) continue
    const k = planningKey.priority(n.scope, n.key, n.item.id)
    if (index.get(k)) out.push({ key: k, kind: 'priority', id: n.item.id, text: n.item.text, scope: n.scope, period: n.key })
  }
  return out
}

function catchUpDates(data: PlannerData, health: GoalHealth, now: Date): string[] {
  const today = todayKey(now)
  // Overdue goals can catch up during the coming week.
  const end = health.deadline < today ? addDays(today, 6) : health.deadline
  const out: string[] = []
  for (let i = 0; i < 400; i++) {
    const d = addDays(today, i)
    if (d > end) break
    if (!isSkipDay(data, d)) out.push(d)
  }
  return out
}

export async function buildCatchUpProposal(
  data: PlannerData, goalId: string, apiKey: string, now = new Date(),
  chat?: (messages: Array<{ role: 'system' | 'user'; content: string }>) => Promise<unknown>,
): Promise<TimeboxProposal> {
  const health = goalHealth(data, goalId, now)
  if (!health) throw new AiError('This goal is already done or no longer exists.')
  const goal = health.goal
  const boxGoalId = rootGoalId(data, goalId)
  const dates = catchUpDates(data, health, now)
  if (!dates.length) throw new AiError('There are no available days before this goal’s target.')
  let needed = Math.ceil((health.unscheduledMinutes || health.remainingMinutes || 60) / 30) * 30
  const alreadyScheduled = health.unscheduledMinutes === 0 && health.futureMinutes > 0
  if (alreadyScheduled) throw new AiError('The remaining work for this goal already has future time boxes.')

  type Session = { title?: string; date?: string; startMinutes?: number; durationMinutes?: number }
  let sessions: Session[] = []
  const pending = [
    ...goalDescendants(data, goalId).filter((g) => !g.done).map((g) => g.text),
    ...goalPriorities(data, goalId, true).filter((p) => !p.item.done).map((p) => p.item.text),
  ]
  if (apiKey.trim() !== 'mock' || chat) {
    const c = cache(data, now)
    const months = [...new Set(dates.map(monthKey))]
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [
      { role: 'system', content: 'Plan catch-up time boxes for a goal that needs attention. Use the goal, its brief and chat. Return JSON only: {"sessions":[{"title":"short action","date":"YYYY-MM-DD","startMinutes":540,"durationMinutes":60}]}. Propose at most 12 sessions, each 30 to 120 minutes. Use only supplied available dates, avoid busy times and stay within capacity. startMinutes is minutes after midnight.' },
      { role: 'user', content: JSON.stringify({
        goal: { text: goal.text, brief: goal.brief?.slice(0, 1200), deadline: health.deadline, health: health.reason },
        chat: recentChat(goal.chat ?? [], { maxMessages: 8, maxWords: 500, maxTokens: 1000 }),
        pending: pending.slice(0, 12), minutesNeeded: needed,
        remainingCapacityMinutes: health.capacityMinutes,
        monthlyCapacity: months.slice(0, 13).map((m) => ({ month: m, remaining: Number.isFinite(c.monthly.available(m, goal.categoryId)) ? c.monthly.available(m, goal.categoryId) : null })),
        dayHours: { start: data.settings.dayStartMinutes, end: data.settings.dayEndMinutes },
        availableDays: dates.slice(0, 31).map((d) => ({ date: d, weekday: parseDateKey(d).getDay(), busy: healthDayBlocks(data, d, now).map((b) => [b.startMinutes, b.startMinutes + b.durationMinutes]) })),
      }) },
    ]
    const result = chat ? await chat(messages) : await chatNemotronJson(data.settings, apiKey, messages, 1800, data)
    if (!result || typeof result !== 'object' || !Array.isArray((result as { sessions?: unknown }).sessions)) {
      throw new AiError('The AI did not return catch-up time boxes. Please try again.')
    }
    sessions = ((result as { sessions: unknown[] }).sessions).filter((s): s is Session => !!s && typeof s === 'object').slice(0, 12)
    if (!sessions.length) throw new AiError('The AI did not return catch-up time boxes. Please try again.')
  }

  const options = defaultTimeboxOptions(data)
  const monthly = new CapacityLedger(data, now)
  const weekly = new WeekCapacityLedger(data, now)
  const blocks: ProposedBlock[] = []
  const daily = new Map<string, TimeBlock[]>()
  const r = resolver(data)
  const place = r.goalPlace(goalId)
  const color = data.categories.find((c) => c.id === goal.categoryId)?.color ?? 'sage'
  const initialNeeded = needed

  const placeSession = (session: Session, index: number): boolean => {
    const requested = typeof session.durationMinutes === 'number' && Number.isFinite(session.durationMinutes)
      ? Math.max(30, Math.min(120, Math.round(session.durationMinutes / 30) * 30)) : 60
    const preferredTime = typeof session.startMinutes === 'number' && Number.isFinite(session.startMinutes) ? session.startMinutes : Math.max(540, data.settings.dayStartMinutes)
    const offset = dates.length ? Math.floor(index * Math.min(dates.length, 14) / Math.max(1, Math.min(12, Math.ceil(initialNeeded / 60)))) % dates.length : 0
    const ordered = session.date && dates.includes(session.date)
      ? [session.date, ...dates.filter((d) => d !== session.date)]
      : [...dates.slice(offset), ...dates.slice(0, offset)]
    for (const duration of [...new Set([Math.min(requested, needed), 30])]) {
      if (duration < 30) continue
      for (const date of ordered) {
        const dayLoad = blocks.filter((b) => b.date === date).reduce((s, b) => s + b.durationMinutes, 0)
        if (dayLoad + duration > options.minutesPerDay) continue
        if (monthly.available(monthKey(date), goal.categoryId) < duration || weekly.available(date, goal.categoryId) < duration) continue
        const existing = daily.get(date) ?? [...healthDayBlocks(data, date, now)]
        const times: number[] = []
        for (let t = Math.max(data.settings.dayStartMinutes, minFutureStart(date, now)); t + duration <= data.settings.dayEndMinutes; t += 30) {
          if (t % 30 === 0) times.push(t)
        }
        times.sort((a, b) => Math.abs(a - preferredTime) - Math.abs(b - preferredTime) || a - b)
        const route = data.places?.items.length ? travelDay(data, existing) : null
        const start = times.find((t) =>
          !existing.some((b) => t < b.startMinutes + b.durationMinutes && b.startMinutes < t + duration) &&
          (!route || route.check({ startMinutes: t, durationMinutes: duration, ...(goalId ? { goalId } : {}) }, place).ok))
        if (start === undefined) continue
        const title = typeof session.title === 'string' && session.title.trim()
          ? session.title.trim().slice(0, 120)
          : 'Catch up: ' + (pending[index % Math.max(1, pending.length)] ?? goal.text)
        const block: ProposedBlock = {
          key: 'catchup-' + uid(), date, startMinutes: start, durationMinutes: duration, goalId,
          title: title.slice(0, 120), color, priority: goal.priority ?? 'medium', include: true,
          ...(goal.categoryId ? { categoryId: goal.categoryId } : {}),
          ...(place ? { placeId: place } : {}),
        }
        blocks.push(block)
        daily.set(date, [...existing, { id: block.key, title: block.title, startMinutes: start, durationMinutes: duration, color, done: false, priority: false, goalId, ...(place ? { placeId: place } : {}) }])
        monthly.add(monthKey(date), goal.categoryId, duration)
        weekly.add(date, goal.categoryId, duration)
        needed -= duration
        return true
      }
    }
    return false
  }

  if (!sessions.length) sessions = Array.from({ length: Math.min(12, Math.ceil(needed / 60)) }, () => ({}))
  for (let i = 0; i < sessions.length && needed >= 30; i++) {
    if (!placeSession(sessions[i]!, i)) break
  }
  if (!blocks.length) throw new AiError('There is no remaining capacity to schedule catch-up work before the target.')
  const notes = ['Catch-up plan for ' + goal.text + '. ' + health.reason + '.']
  if (health.deadline < todayKey(now)) notes.push('The original target has passed, so these boxes are planned for the next available days.')
  if (needed >= 30) notes.push(fmtHours(needed) + ' h remains unscheduled because of capacity or the size of this preview.')
  blocks.sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes)
  return { level: 'week', anchor: todayKey(now), blocks, subGoals: [], notes, catchUpDates: dates, catchUpGoalId: boxGoalId }
}
