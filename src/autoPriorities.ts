import { bookedBoxes } from './bookedPeriods'
import { allocationKey, parentAllocations } from './parentAllocation'
import { rankedPriorities, priorityKey, type PriorityScopeAll, type QueuePage } from './completedPriorities'
import { blockGoalId, goalNumber } from './goalNumbers'
import { effectiveGoalId, hierarchy, refKey, weekMonths, type PriorityRef } from './priorityHierarchy'
import { addDays, daysInMonth, emptyDay, monthKey, todayKey, weekStartKey } from './time'
import type { DayPage, DonePriority, GoalItem, MonthPage, PlannerData, PriorityItem, WeekPage } from './types'

export type AutoPriorityMeta = {
  initialized?: boolean
  manualOrder?: boolean
  dismissed?: string[]
}
type Page = QueuePage<PriorityItem> & {
  autoPriorities?: AutoPriorityMeta
  goals?: GoalItem[]
}
type Period = { scope: PriorityScopeAll; key: string }
type Located = { scope: PriorityScopeAll | 'year'; key: string; goal: GoalItem }
const SCOPES: PriorityScopeAll[] = ['year', 'month', 'week', 'day']
const collection = (scope: PriorityScopeAll) => scope === 'year' ? 'years' : scope === 'month' ? 'months' : scope === 'week' ? 'weeks' : 'days'

function getPage(data: PlannerData, p: Period): Page | undefined {
  return (data[collection(p.scope)] as Record<string, Page | DayPage | WeekPage | MonthPage>)[p.key] as Page | undefined
}
function putPage(data: PlannerData, p: Period, page: Page): PlannerData {
  if (p.scope === 'year') return { ...data, years: { ...data.years, [p.key]: { ...page, year: p.key, goals: page.goals ?? [] } } }
  if (p.scope === 'day') return { ...data, days: { ...data.days, [p.key]: page as DayPage } }
  if (p.scope === 'week') return { ...data, weeks: { ...data.weeks, [p.key]: page as WeekPage } }
  return { ...data, months: { ...data.months, [p.key]: page as MonthPage } }
}
function blank(p: Period): Page {
  if (p.scope === 'year') return { year: p.key, goals: [] } as Page
  if (p.scope === 'day') return emptyDay(p.key)
  if (p.scope === 'week') return { weekStart: p.key, goals: [], reviewWell: '', reviewImprove: '' } as WeekPage
  return { month: p.key, goals: [] } as MonthPage
}
function allItems(page?: Page): PriorityItem[] {
  if (!page) return []
  return [...rankedPriorities(page), ...(page.donePriorities ?? [])]
}
function periodId(p: Period) { return p.scope + '|' + p.key }
export function autoPriorityId(scope: PriorityScopeAll, key: string, goalId: string) {
  return 'auto-priority:' + scope + ':' + key + ':' + goalId
}
export function autoPrioritiesEnabled(data: PlannerData) {
  return data.settings.autoAddPriorities !== false
}

export function sanitizeAutoPriorityFields(value: unknown): Partial<PriorityItem> {
  if (!value || typeof value !== 'object') return {}
  const r = value as Record<string, unknown>
  return {
    ...(typeof r.autoGoalId === 'string' && r.autoGoalId ? { autoGoalId: r.autoGoalId } : {}),
    ...(typeof r.autoText === 'string' ? { autoText: r.autoText } : {}),
    ...(r.autoParentLocked === true ? { autoParentLocked: true } : {}),
    ...(r.priorityReopened === true ? { priorityReopened: true } : {}),
    ...(r.completedWithGoal === true ? { completedWithGoal: true } : {}),
  }
}

export function sanitizeAutoPriorityMeta(data: PlannerData, raw: unknown): PlannerData {
  if (!raw || typeof raw !== 'object') return data
  let next = data
  for (const scope of SCOPES) {
    const name = collection(scope)
    const source = (raw as Record<string, unknown>)[name]
    if (!source || typeof source !== 'object') continue
    for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const meta = (value as Record<string, unknown>).autoPriorities
      const p = { scope, key }
      const page = getPage(next, p)
      if (!page || !meta || typeof meta !== 'object') continue
      const m = meta as Record<string, unknown>
      const dismissed = Array.isArray(m.dismissed) ? [...new Set(m.dismissed.filter((x): x is string => typeof x === 'string' && !!x))] : []
      next = putPage(next, p, {
        ...page,
        autoPriorities: {
          ...(m.initialized === true ? { initialized: true } : {}),
          ...(m.manualOrder === true ? { manualOrder: true } : {}),
          ...(dismissed.length ? { dismissed } : {}),
        },
      })
    }
  }
  return next
}

function indexGoals(data: PlannerData): Map<string, Located> {
  const out = new Map<string, Located>()
  for (const scope of ['year', 'month', 'week'] as const) {
    const pages = scope === 'year' ? data.years : scope === 'month' ? data.months : data.weeks
    for (const [key, page] of Object.entries(pages ?? {})) {
      for (const goal of page.goals ?? []) if (!out.has(goal.id)) out.set(goal.id, { scope, key, goal })
    }
  }
  for (const [key, day] of Object.entries(data.days ?? {})) {
    for (const goal of day.dump ?? []) if (!out.has(goal.id)) out.set(goal.id, { scope: 'day', key, goal })
  }
  return out
}

function directGoal(p: PriorityItem): string | undefined {
  if (p.autoGoalId) return p.autoGoalId
  if (p.goalMode === 'none') return undefined
  if (p.goalMode !== 'inherit') return p.goalId || p.dumpId
  return undefined
}

function linkedGoal(data: PlannerData, p: Period, item: PriorityItem): string | undefined {
  const direct = directGoal(item)
  if (direct) return direct
  if (item.goalMode === 'none') return undefined
  return effectiveGoalId(data, { scope: p.scope, key: p.key, item, rank: 0 })
}

function chain(goals: Map<string, Located>, id?: string): string[] {
  const out: string[] = []
  while (id && !out.includes(id)) {
    out.push(id)
    id = goals.get(id)?.goal.parentId
  }
  return out
}

function deadline(goals: Map<string, Located>, id: string): string {
  const l = goals.get(id)
  if (!l) return '9999-12-31'
  const extra = l.goal as GoalItem & { dueDate?: string }
  if (extra.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(extra.dueDate)) return extra.dueDate
  let end = '9999-12-31'
  if (l.scope === 'day') end = l.key
  if (l.scope === 'week') end = addDays(l.key, 6)
  if (l.scope === 'month') end = daysInMonth(l.key).at(-1)!
  if (l.scope === 'year') end = l.key + '-12-31'
  for (const ancestor of chain(goals, id)) {
    const target = goals.get(ancestor)?.goal.targetMonth
    if (target && /^\d{4}-\d{2}$/.test(target)) {
      const t = daysInMonth(target).at(-1)!
      if (ancestor === id || l.scope === 'year') end = t
      else if (t < end && l.scope !== 'day') end = t
      break
    }
  }
  return end
}

type Index = {
  goals: Map<string, Located>
  children: Map<string, string[]>
  deadlines: Map<string, string>
}
function buildIndex(data: PlannerData): Index {
  const goals = indexGoals(data)
  const children = new Map<string, string[]>()
  for (const [id, l] of goals) {
    const parent = l.goal.parentId
    if (!parent || parent === id) continue
    if (l.scope === 'day') {
      // Plain brain-dump entries are only included when directly scheduled.
      if (!parent) continue
    }
    const list = children.get(parent)
    if (list) list.push(id)
    else children.set(parent, [id])
  }
  return { goals, children, deadlines: new Map() }
}
function due(index: Index, id: string): string {
  let d = index.deadlines.get(id)
  if (!d) { d = deadline(index.goals, id); index.deadlines.set(id, d) }
  return d
}

function comparator(data: PlannerData, index: Index) {
  const rank = (g?: GoalItem) => g?.priority === 'high' ? 0 : g?.priority === 'low' ? 2 : 1
  return (a: string, b: string): number => {
    const x = index.goals.get(a)?.goal, y = index.goals.get(b)?.goal
    return rank(x) - rank(y) ||
      due(index, a).localeCompare(due(index, b)) ||
      (goalNumber(data, a) ?? '~').localeCompare(goalNumber(data, b) ?? '~', undefined, { numeric: true }) ||
      a.localeCompare(b, undefined, { numeric: true })
  }
}

function higherPeriods(p: Period): Period[] {
  if (p.scope === 'month') return [{ scope: 'year', key: p.key.slice(0, 4) }]
  if (p.scope === 'week') {
    const months = weekMonths(p.key)
    return months.map((key) => ({ scope: 'month', key }))
  }
  if (p.scope === 'day') return [{ scope: 'week', key: weekStartKey(p.key) }]
  return []
}

function descendants(index: Index, root: string): string[] {
  const out: string[] = []
  const seen = new Set([root])
  const queue = [...(index.children.get(root) ?? [])]
  while (queue.length) {
    const id = queue.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
    queue.push(...(index.children.get(id) ?? []))
  }
  return out
}

const bookedCaches = new WeakMap<PlannerData, Map<string, Set<string>>>()
function bookedIndex(data: PlannerData): Map<string, Set<string>> {
  const hit = bookedCaches.get(data)
  if (hit) return hit
  const out = new Map<string, Set<string>>()
  for (const scope of ['month', 'week'] as const) {
    const pages = scope === 'month' ? data.months : data.weeks
    for (const [key, page] of Object.entries(pages)) {
      for (const goal of page.goals) {
        if (!goal.parentId || goal.done) continue
        for (const b of bookedBoxes(data, goal.id)) {
          const period = scope === 'month' ? monthKey(b.date) : weekStartKey(b.date)
          if (period === key) continue
          const k = scope + '|' + period
          if (!out.has(k)) out.set(k, new Set())
          out.get(k)!.add(goal.id)
        }
      }
    }
  }
  bookedCaches.set(data, out)
  return out
}

const SCOPE_RANK: Record<PriorityScopeAll, number> = { year: 0, month: 1, week: 2, day: 3 }

function candidates(data: PlannerData, index: Index, p: Period, today: string): Set<string> {
  const out = new Set<string>()
  const hasChildren = (id: string) => (index.children.get(id)?.length ?? 0) > 0
  const add = (id?: string) => {
    if (!id) return
    const l = index.goals.get(id)
    if (!l) return
    // A parent goal with children is a container for timeboxing only and must not appear in lower-level views.
    if (hasChildren(id) && SCOPE_RANK[l.scope] < SCOPE_RANK[p.scope]) return
    out.add(id)
  }
  const { goals } = index

  // A sub-goal booked across several periods also belongs to each of those periods.
  if (p.scope === 'month' || p.scope === 'week') {
    const booked = bookedIndex(data)
    for (const id of booked.get(p.scope + '|' + p.key) ?? []) add(id)
  }

  if (p.scope === 'year') {
    for (const [year, page] of Object.entries(data.years)) {
      for (const g of page.goals) {
        if (year === p.key) add(g.id)
        else if (year < p.key && !g.done && g.targetMonth && g.targetMonth >= p.key + '-01') add(g.id)
      }
    }
    return out
  }

  if (p.scope === 'month') {
    for (const g of data.months[p.key]?.goals ?? []) add(g.id)
    for (const [year, page] of Object.entries(data.years)) {
      for (const g of page.goals) {
        if (g.targetMonth === p.key) add(g.id)
        else if (!g.done && p.key === monthKey(today)) {
          const target = g.targetMonth ?? (year + '-12')
          if (target < p.key) add(g.id)
        }
      }
    }
    return out
  }

  const higher = higherPeriods(p)
  const parentGoals: Array<{ id: string; period: Period }> = []
  for (const h of higher) {
    // A completed higher-level priority does not need to create new child work.
    for (const item of rankedPriorities(getPage(data, h) ?? {})) {
      const id = linkedGoal(data, h, item)
      if (id && goals.has(id)) parentGoals.push({ id, period: h })
    }
  }

  if (p.scope === 'week') {
    const end = addDays(p.key, 6)
    for (const g of data.weeks[p.key]?.goals ?? []) add(g.id)
    for (const parent of parentGoals) {
      const pl = goals.get(parent.id)
      if (pl && pl.scope === 'month' && pl.key === parent.period.key && !(index.children.get(parent.id)?.length)) add(parent.id)
      for (const id of descendants(index, parent.id)) {
        const l = goals.get(id)!
        if (l.scope === 'week') {
          if (l.key === p.key) add(id)
        } else if (l.scope === 'day') {
          if (l.key >= p.key && l.key <= end) add(id)
        } else if (l.scope === 'month') {
          // A monthly child with no more specific breakdown is worked on during that month.
          if (l.key === parent.period.key && !(index.children.get(id)?.length) && goals.get(parent.id)?.scope === 'year') add(id)
        } else if (l.scope === 'year') {
          if (l.goal.targetMonth === parent.period.key && !(index.children.get(id)?.length)) add(id)
        }
      }
    }
    return out
  }

  const day = data.days[p.key]
  const week = weekStartKey(p.key)
  const allocations = day?.blocks.length ? parentAllocations(data) : undefined
  for (const block of day?.blocks ?? []) {
    if (block.travel) continue
    let id = block.goalId || blockGoalId(data, block, p.key)
    if (!id && block.sourceKind === 'priority' && block.sourceId) {
      const source = allItems(day as Page | undefined).find((x) => x.id === block.sourceId)
      if (source) id = linkedGoal(data, p, source)
    }
    if (!id && block.sourceKind === 'dump') id = block.sourceId
    if (id && hasChildren(id)) {
      const segs = allocations?.byBox.get(allocationKey(p.key, block.id)) ?? []
      for (const seg of segs) add(seg.goalId)
    } else {
      add(id)
    }
  }
  for (const d of day?.dump ?? []) if (d.parentId) add(d.id)

  for (const parent of parentGoals) {
    for (const id of descendants(index, parent.id)) {
      const l = goals.get(id)!
      if (l.scope === 'day') {
        if (l.key === p.key) add(id)
      } else if (l.scope === 'week' && l.key === p.key) {
        // Unscheduled weekly children are available on the current day.
        // Children with their own day or time box stay on those days.
        const branch = descendants(index, id)
        const scheduled = [
          ...branch.map((child) => goals.get(child)!).filter((c) => c.scope === 'day').map((c) => c.key),
          ...Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((date) =>
            (data.days[date]?.blocks ?? []).some((b) => b.goalId === id)),
        ]
        if (p.key === today && scheduled.length === 0 && !(index.children.get(id)?.length)) add(id)
      }
    }
  }

  for (const [id, l] of goals) {
    if (l.scope === 'day') continue
    if (due(index, id) === p.key) add(id)
  }
  return out
}

function findParent(data: PlannerData, index: Index, p: Period, goalId: string, preferredMonth?: string): PriorityRef | undefined {
  if (p.scope === 'year') return undefined
  const parents: Array<{ p: Period; item: PriorityItem; goal?: string }> = []
  const periods = higherPeriods(p)
  if (p.scope === 'month') {
    // A long-term goal may have started in an earlier year.
    for (const year of Object.keys(data.years).sort().reverse()) {
      if (year < p.key.slice(0, 4)) periods.push({ scope: 'year', key: year })
    }
  }
  if (preferredMonth) periods.sort((a, b) => Number(b.key === preferredMonth) - Number(a.key === preferredMonth))
  for (const h of periods) {
    for (const item of allItems(getPage(data, h))) parents.push({ p: h, item, goal: linkedGoal(data, h, item) })
  }
  for (const ancestor of chain(index.goals, goalId)) {
    const matches = parents.filter((x) => x.goal === ancestor)
    const found = matches.find((x) => !x.item.done) ?? matches[0]
    if (found) return { scope: found.p.scope === 'year' ? 'year' : found.p.scope === 'month' ? 'month' : 'week', key: found.p.key, id: found.item.id }
  }
  return undefined
}

function sameParent(a?: PriorityRef, b?: PriorityRef) {
  return a?.scope === b?.scope && a?.key === b?.key && a?.id === b?.id
}

function writeLists(page: Page, active: PriorityItem[], done: DonePriority[]): Page {
  const next: Page = {
    ...page,
    priorities: [active[0] ?? null, active[1] ?? null, active[2] ?? null],
    priorityQueue: active.slice(3),
  }
  delete next.priorityBacklog
  if (done.length || page.donePriorities) next.donePriorities = done
  return next
}

function cleanDone(p: PriorityItem): PriorityItem {
  const next = { ...p, done: false } as DonePriority
  delete next.doneAt
  delete next.originalSlot
  delete next.previousOrder
  delete next.completedWithGoal
  return next
}

function addDismissal(meta: AutoPriorityMeta | undefined, goal: string): AutoPriorityMeta {
  return { ...meta, dismissed: [...new Set([...(meta?.dismissed ?? []), goal])] }
}

/** Remember user removals and reordering across every priority control. */
export function rememberPriorityChoices(previous: PlannerData, data: PlannerData): PlannerData {
  let next = data
  const goals = indexGoals(data)
  for (const scope of SCOPES) {
    const name = collection(scope)
    if (previous[name] === data[name]) continue
    for (const key of Object.keys(data[name])) {
      const p = { scope, key }
      const before = getPage(previous, p)
      const page = getPage(data, p)
      if (!before || !page || before === page) continue
      const oldItems = allItems(before)
      const items = allItems(page)
      const oldById = new Map(oldItems.map((x) => [x.id, x]))
      const byId = new Map(items.map((x) => [x.id, x]))
      let meta = page.autoPriorities
      for (const old of oldItems) {
        if (byId.has(old.id)) continue
        const id = directGoal(old)
        if (id && goals.has(id)) meta = addDismissal(meta, id)
      }
      // Restoring an item from Trash cancels its dismissal.
      for (const item of items) {
        if (oldById.has(item.id)) continue
        if (item.autoGoalId && meta?.dismissed?.includes(item.autoGoalId)) {
          meta = { ...meta, dismissed: meta.dismissed.filter((id) => id !== item.autoGoalId) }
        }
      }
      const oldActive = new Set(rankedPriorities(before).map((x) => x.id))
      const active = new Set(rankedPriorities(page).map((x) => x.id))
      const a = rankedPriorities(before).filter((x) => active.has(x.id)).map((x) => x.id)
      const b = rankedPriorities(page).filter((x) => oldActive.has(x.id)).map((x) => x.id)
      if (a.join('\n') !== b.join('\n')) meta = { ...meta, manualOrder: true }

      let reopened = false
      const updateReopened = <T extends PriorityItem>(item: T): T => {
        const old = oldById.get(item.id)
        let result = item
        if (old && old !== item) {
          const explicit = (p: PriorityItem): string | undefined => {
            if (p.goalMode === 'none') return undefined
            if (p.goalMode === 'inherit') return effectiveGoalId(data, { scope, key, item: { ...p, autoGoalId: undefined }, rank: 0 })
            return p.goalId || p.dumpId
          }
          const goalChanged = explicit(old) !== explicit(item)
          const parentChanged = !sameParent(old.parent, item.parent)
          const parentWasDeleted = !!old.parent && !hierarchy(data).map.has(refKey(old.parent))
          if (old.autoGoalId) {
            if (goalChanged && explicit(item) !== old.autoGoalId) {
              const copy = { ...item, autoParentLocked: true }
              delete copy.autoGoalId
              delete copy.autoText
              result = copy
              if (goals.has(old.autoGoalId)) meta = addDismissal(meta, old.autoGoalId)
            } else if (!item.autoGoalId) {
              result = { ...item, ...sanitizeAutoPriorityFields(old), ...(item.done ? {} : { completedWithGoal: undefined }) }
              result = Object.fromEntries(Object.entries(result).filter(([, v]) => v !== undefined)) as T
            }
          }
          if (parentChanged && !(parentWasDeleted && !item.parent)) {
            result = { ...result, autoParentLocked: true }
          } else if (old.autoParentLocked && !result.autoParentLocked && !(old.autoGoalId && goalChanged)) {
            result = { ...result, autoParentLocked: true }
          }
        }
        if (result !== item) reopened = true
        const id = directGoal(result)
        if (old?.done && !item.done && id && goals.get(id)?.goal.done) {
          reopened = true
          const copy = { ...result, priorityReopened: true }
          delete copy.completedWithGoal
          return copy
        }
        return result
      }
      const priorities = page.priorities?.map((x) => x ? updateReopened(x) : null) as Page['priorities']
      const queue = page.priorityQueue?.map(updateReopened)
      const backlog = page.priorityBacklog?.map(updateReopened)
      if (meta !== page.autoPriorities || reopened) {
        next = putPage(next, p, {
          ...page,
          ...(meta ? { autoPriorities: meta } : {}),
          ...(reopened ? {
            ...(priorities ? { priorities } : {}),
            ...(queue ? { priorityQueue: queue } : {}),
            ...(backlog ? { priorityBacklog: backlog } : {}),
          } : {}),
        })
      }
    }
  }
  return next
}

export function restoreDismissedPriorities(data: PlannerData, scope: PriorityScopeAll, date: string): PlannerData {
  const p = { scope, key: priorityKey(scope, date) }
  const page = getPage(data, p)
  if (!page) return data
  const ids = dismissedGoals(data, scope, date)
  if (!ids.length) return data
  let next = putPage(data, p, { ...page, autoPriorities: { ...page.autoPriorities, dismissed: [] } })
  if (next.recovery) {
    const recovery = { ...next.recovery }
    for (const id of ids) {
      const key = 'priority|' + autoPriorityId(scope, p.key, id)
      const marker = recovery[key]
      if (marker?.deleted) recovery[key] = { key, at: Math.max(Date.now(), marker.at + 1), deleted: false }
    }
    next = { ...next, recovery }
  }
  return next
}

export function dismissedGoals(data: PlannerData, scope: PriorityScopeAll, date: string): string[] {
  const p = { scope, key: priorityKey(scope, date) }
  const page = getPage(data, p)
  const goals = indexGoals(data)
  const ids = new Set(page?.autoPriorities?.dismissed ?? [])
  const prefix = 'priority|' + autoPriorityId(scope, p.key, '')
  for (const [key, marker] of Object.entries(data.recovery ?? {})) {
    if (marker.deleted && !marker.automatic && key.startsWith(prefix)) ids.add(key.slice(prefix.length))
  }
  const existing = new Set(allItems(page).map((x) => directGoal(x)).filter(Boolean))
  return [...ids].filter((id) => goals.has(id) && !existing.has(id))
}

export type AutoPriorityOptions = {
  previous?: PlannerData
  dates?: string[]
  today?: string
  trackManual?: boolean
}

export function syncAutoPriorities(data: PlannerData, options: AutoPriorityOptions = {}): PlannerData {
  const today = options.today ?? todayKey()
  const previous = options.previous
  let next = options.trackManual && previous ? rememberPriorityChoices(previous, data) : data
  if (!autoPrioritiesEnabled(next)) return next
  const index = buildIndex(next)
  const periods = new Map<string, Period>()
  const include = (p: Period) => {
    if (periods.has(periodId(p))) return
    periods.set(periodId(p), p)
    for (const h of higherPeriods(p)) include(h)
  }
  for (const date of [today, ...(options.dates ?? [])]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    include({ scope: 'day', key: date })
    include({ scope: 'year', key: date.slice(0, 4) })
  }
  for (const year of Object.keys(next.years)) {
    if (year >= today.slice(0, 4)) include({ scope: 'year', key: year })
  }

  // Add newly created or moved goals to their own periods immediately.
  if (previous) {
    const changed = previous.years !== next.years || previous.months !== next.months ||
      previous.weeks !== next.weeks || previous.days !== next.days
    if (changed) {
      const oldGoals = indexGoals(previous)
      for (const [id, l] of index.goals) {
        const old = oldGoals.get(id)
        if (old && old.scope === l.scope && old.key === l.key &&
            old.goal.parentId === l.goal.parentId && old.goal.targetMonth === l.goal.targetMonth &&
            old.goal.done === l.goal.done) continue
        if (l.scope === 'year') {
          if (l.goal.targetMonth) include({ scope: 'month', key: l.goal.targetMonth })
        } else if (l.scope !== 'day' || l.goal.parentId) include({ scope: l.scope, key: l.key })
        if (old && old.scope !== 'year' && old.key !== l.key && (old.scope === 'month' || old.scope === 'week' || old.scope === 'day')) {
          include({ scope: old.scope, key: old.key })
        }
      }
      for (const [periodKey, ids] of bookedIndex(next)) {
        if (!ids.size) break
        const split = periodKey.indexOf('|')
        include({ scope: periodKey.slice(0, split) as PriorityScopeAll, key: periodKey.slice(split + 1) })
      }
      for (const [date, day] of Object.entries(next.days)) {
        const old = previous.days[date]
        if (old === day) continue
        if (day.blocks.some((b) => (b.goalId || b.sourceId) && !old?.blocks.some((o) => o.id === b.id && o.goalId === b.goalId && o.sourceId === b.sourceId))) {
          include({ scope: 'day', key: date })
        }
      }
    }
  }

  for (const scope of SCOPES) {
    for (const [key, raw] of Object.entries(next[collection(scope)])) {
      const page = raw as Page
      if (!page.autoPriorities?.initialized) continue
      const current = priorityKey(scope, today)
      if (key >= current) include({ scope, key })
    }
  }

  const compare = comparator(next, index)
  const previousGoals = previous ? indexGoals(previous) : undefined

  if (previous && previous.days !== next.days) {
    for (const periodKey of [...bookedIndex(previous).keys(), ...bookedIndex(next).keys()]) {
      const split = periodKey.indexOf('|')
      include({ scope: periodKey.slice(0, split) as PriorityScopeAll, key: periodKey.slice(split + 1) })
    }
  }

  // Keep every existing linked priority consistent, including past periods.
  for (const scope of SCOPES) {
    for (const key of Object.keys(next[collection(scope)])) {
      const p = { scope, key }
      const page = getPage(next, p)!
      let changed = false
      const active: PriorityItem[] = []
      const done: DonePriority[] = [...(page.donePriorities ?? [])]
      const maintain = <T extends PriorityItem>(item: T): T | null => {
        const id = directGoal(item)
        if (!id) return item
        const goal = index.goals.get(id)?.goal
        if (!goal) {
          if (item.autoGoalId) { changed = true; return null }
          return item
        }
        let copy = item
        const change = (patch: Partial<PriorityItem>) => {
          copy = { ...copy, ...patch }
          changed = true
        }
        if (item.autoGoalId && item.autoText !== undefined && item.text === item.autoText && goal.text !== item.autoText) {
          const text = goal.text.trim().slice(0, 500)
          change({ text, autoText: text })
        }
        if (!goal.done && item.priorityReopened) {
          copy = { ...copy }
          delete copy.priorityReopened
          changed = true
        }
        return copy
      }

      rankedPriorities(page).forEach((item, i) => {
        const m = maintain(item)
        if (!m) return
        const id = directGoal(m)
        const goal = id ? index.goals.get(id)?.goal : undefined
        // Only complete when the goal is done; an explicit priority reopen is respected.
        const transition = !!(id && previousGoals?.get(id) && !previousGoals.get(id)!.goal.done && goal?.done)
        if (goal?.done && (!m.priorityReopened || transition)) {
          const completed: DonePriority = { ...m, done: true, doneAt: Date.now(), originalSlot: i, completedWithGoal: true }
          delete completed.priorityReopened
          done.unshift(completed)
          changed = true
        } else active.push(m)
      })
      for (let i = done.length - 1; i >= 0; i--) {
        const item = done[i]!
        const wasActive = rankedPriorities(page).some((x) => x.id === item.id)
        if (wasActive) continue
        const m = maintain(item)
        if (!m) { done.splice(i, 1); continue }
        const id = directGoal(m)
        const goal = id ? index.goals.get(id)?.goal : undefined
        if (goal && !goal.done && m.completedWithGoal) {
          done.splice(i, 1)
          active.push(cleanDone(m))
          changed = true
        } else if (m !== item) done[i] = m
      }
      if (changed) next = putPage(next, p, writeLists(page, active, done))
    }
  }

  for (const scope of SCOPES) {
    for (const p of [...periods.values()].filter((x) => x.scope === scope).sort((a, b) => a.key.localeCompare(b.key))) {
      const original = getPage(next, p)
      const page = original ?? blank(p)
      const wanted = candidates(next, index, p, today)
      const dismissed = new Set(page.autoPriorities?.dismissed ?? [])
      for (const id of wanted) {
        const marker = next.recovery?.['priority|' + autoPriorityId(scope, p.key, id)]
        if (marker?.deleted && !marker.automatic) dismissed.add(id)
      }

      let changed = false
      let active = [...rankedPriorities(page)]
      let done = [...(page.donePriorities ?? [])]

      // Preserve manual priorities and remove generated duplicates or items no longer in this period.
      const manual = new Set<string>()
      for (const item of [...active, ...done]) {
        if (item.autoGoalId) continue
        const id = directGoal(item)
        if (id) manual.add(id)
        const effective = linkedGoal(next, p, item)
        if (effective) manual.add(effective)
      }
      const seen = new Set(manual)
      const retain = (item: PriorityItem): boolean => {
        if (!item.autoGoalId) return true
        const id = item.autoGoalId
        if (seen.has(id) || !index.goals.has(id) || dismissed.has(id)) { changed = true; return false }
        if (!wanted.has(id) && !item.done) {
          // Keep undated weekly work that was carried into a previous day until it is completed.
          const l = index.goals.get(id)!
          if (!(scope === 'day' && p.key < today && l.scope === 'week' && l.key === weekStartKey(p.key))) {
            changed = true
            return false
          }
        }
        seen.add(id)
        return true
      }
      active = active.filter(retain)
      done = done.filter(retain)

      const added = [...wanted].filter((id) => !seen.has(id) && !dismissed.has(id) && !index.goals.get(id)!.goal.done).sort(compare)
      for (const id of added) {
        const goal = index.goals.get(id)!.goal
        const text = goal.text.trim().slice(0, 500)
        if (!text) continue
        active.push({
          id: autoPriorityId(scope, p.key, id),
          text, done: false, goalId: id, autoGoalId: id, autoText: text,
          goalMode: 'own', hierarchyMigrated: true,
        })
        seen.add(id)
        changed = true
      }

      const locationMonth = scope === 'week'
        ? (weekMonths(p.key).includes(monthKey(today)) ? monthKey(today) : monthKey(addDays(p.key, 3)))
        : undefined
      const link = <T extends PriorityItem>(item: T): T => {
        if (scope === 'year' || item.autoParentLocked) return item
        const id = directGoal(item)
        if (!id || !index.goals.has(id)) return item
        if (!item.autoGoalId && item.parent) return item
        if (scope === 'month' && !item.autoGoalId && !directGoal(item)) return item
        const goalLocation = index.goals.get(id)!
        const preferred = goalLocation.scope === 'month' && weekMonths(scope === 'week' ? p.key : weekStartKey(p.key)).includes(goalLocation.key)
          ? goalLocation.key : locationMonth
        const parent = findParent(next, index, p, id, preferred)
        if (sameParent(item.parent, parent)) return item
        if (!parent && !item.parent) return item
        if (!item.autoGoalId && !parent) return item
        const copy = { ...item, hierarchyMigrated: true }
        if (parent) copy.parent = parent
        else delete copy.parent
        changed = true
        return copy
      }
      active = active.map(link)
      done = done.map(link)

      if (!page.autoPriorities?.manualOrder && (active.some((x) => x.autoGoalId) || added.length)) {
        // Preserve the relative order of existing manual entries only when the user has reordered.
        const sorted = active.map((item, i) => ({ item, i, id: directGoal(item) }))
        sorted.sort((a, b) => {
          const ag = a.id && index.goals.has(a.id)
          const bg = b.id && index.goals.has(b.id)
          if (ag && bg) return compare(a.id!, b.id!) || a.i - b.i
          if (ag) return -1
          if (bg) return 1
          return a.i - b.i
        })
        const ordered = sorted.map((x) => x.item)
        if (ordered.some((x, i) => x !== active[i])) changed = true
        active = ordered
      }

      if (changed) {
        next = putPage(next, p, {
          ...writeLists(page, active, done),
          autoPriorities: { ...page.autoPriorities, initialized: true },
        })
      } else if (!page.autoPriorities?.initialized && (active.length || done.length) && wanted.size) {
        next = putPage(next, p, { ...page, autoPriorities: { ...page.autoPriorities, initialized: true } })
      }
    }
  }
  return next
}
