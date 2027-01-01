import { priorityKey, priorityPage, rankedPriorities, updatePriorityPage, completePriorityById, type PriorityScopeAll } from './completedPriorities'
import { addDays, daysInMonth, monthKey, uid, weekStartKey } from './time'
import { goalNumber } from './goalNumbers'
import { isDateKey } from './skipDays'
import type { DayPage, DonePriority, GoalItem, PlannerData, PriorityItem } from './types'

export type PriorityRef = { scope: 'year' | 'month' | 'week'; key: string; id: string }
export type HierarchyNode = {
  scope: PriorityScopeAll
  key: string
  item: PriorityItem
  rank: number
}
export const scopeName = (scope: PriorityScopeAll) => scope[0]!.toUpperCase() + scope.slice(1)
export const nodeKey = (n: Pick<HierarchyNode, 'scope' | 'key'> & { id?: string; item?: PriorityItem }) =>
  n.scope + '|' + n.key + '|' + (n.id ?? n.item!.id)
export const refKey = (r?: PriorityRef) => r ? r.scope + '|' + r.key + '|' + r.id : ''

export function parentRef(n: HierarchyNode): PriorityRef {
  return { scope: n.scope === 'year' ? 'year' : n.scope === 'month' ? 'month' : 'week', key: n.key, id: n.item.id }
}

export function sanitizeHierarchyFields(value: unknown): Pick<PriorityItem, 'parent' | 'goalMode' | 'hierarchyMigrated'> {
  if (!value || typeof value !== 'object') return {}
  const row = value as Record<string, unknown>
  const out: Pick<PriorityItem, 'parent' | 'goalMode' | 'hierarchyMigrated'> = {}
  if (row.parent && typeof row.parent === 'object') {
    const p = row.parent as Record<string, unknown>
    if (typeof p.id === 'string' && p.id && typeof p.key === 'string' &&
      ((p.scope === 'year' && /^\d{4}$/.test(p.key)) || (p.scope === 'month' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p.key)) || (p.scope === 'week' && isDateKey(p.key)))) {
      out.parent = { scope: p.scope, key: p.key, id: p.id }
    }
  }
  if (row.goalMode === 'inherit' || row.goalMode === 'own' || row.goalMode === 'none') out.goalMode = row.goalMode
  if (row.hierarchyMigrated === true) out.hierarchyMigrated = true
  return out
}

const cache = new WeakMap<PlannerData, { nodes: HierarchyNode[]; map: Map<string, HierarchyNode>; children: Map<string, HierarchyNode[]> }>()
export function hierarchy(data: PlannerData) {
  const hit = cache.get(data)
  if (hit) return hit
  const nodes: HierarchyNode[] = []
  const map = new Map<string, HierarchyNode>()
  const children = new Map<string, HierarchyNode[]>()
  for (const scope of ['year', 'month', 'week', 'day'] as const) {
    const pages: Record<string, { priorities?: Array<PriorityItem | null>; priorityQueue?: PriorityItem[]; priorityBacklog?: PriorityItem[]; donePriorities?: DonePriority[] }> =
      scope === 'year' ? data.years : scope === 'month' ? data.months : scope === 'week' ? data.weeks : data.days
    for (const key of Object.keys(pages ?? {}).sort()) {
      const page = pages[key]!
      const active = rankedPriorities(page as Parameters<typeof rankedPriorities>[0])
      const seen = new Set<string>()
      active.forEach((item, i) => {
        seen.add(item.id)
        const n = { scope, key, item, rank: i + 1 }
        nodes.push(n); map.set(nodeKey(n), n)
      })
      for (const item of page.donePriorities ?? []) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        const n = { scope, key, item, rank: 0 }
        nodes.push(n); map.set(nodeKey(n), n)
      }
    }
  }
  for (const n of nodes) {
    if (!n.item.parent) continue
    const k = refKey(n.item.parent)
    const list = children.get(k)
    if (list) list.push(n)
    else children.set(k, [n])
  }
  const result = { nodes, map, children }
  cache.set(data, result)
  return result
}

export function findPriority(data: PlannerData, scope: PriorityScopeAll, date: string, id: string): HierarchyNode | undefined {
  return hierarchy(data).map.get(scope + '|' + priorityKey(scope, date) + '|' + id)
}

export function parentOf(data: PlannerData, n: HierarchyNode): HierarchyNode | undefined {
  return n.item.parent ? hierarchy(data).map.get(refKey(n.item.parent)) : undefined
}

export function childrenOf(data: PlannerData, n: HierarchyNode): HierarchyNode[] {
  return hierarchy(data).children.get(nodeKey(n)) ?? []
}

export function descendantsOf(data: PlannerData, n: HierarchyNode): HierarchyNode[] {
  const out: HierarchyNode[] = []
  const seen = new Set([nodeKey(n)])
  const walk = (p: HierarchyNode) => {
    for (const c of childrenOf(data, p)) {
      if (seen.has(nodeKey(c))) continue
      seen.add(nodeKey(c)); out.push(c); walk(c)
    }
  }
  walk(n)
  return out
}

export function goalCatalog(data: PlannerData): Map<string, GoalItem> {
  const out = new Map<string, GoalItem>()
  for (const pages of [data.years, data.months, data.weeks]) {
    for (const page of Object.values(pages ?? {})) for (const g of page.goals ?? []) out.set(g.id, g)
  }
  for (const day of Object.values(data.days ?? {})) {
    for (const d of day.dump ?? []) {
      if (!out.has(d.id) && (d.parentId || goalNumber(data, d.id))) {
        out.set(d.id, { id: d.id, text: d.text, done: d.done, ...(d.parentId ? { parentId: d.parentId } : {}), ...((d.placeId || d.placeIds) ? { placeId: d.placeId, ...(d.placeIds ? { placeIds: d.placeIds } : {}) } : {}) })
      }
    }
  }
  return out
}

/** Explicit links win. Missing explicit links inherit through the priority chain. */
export function effectiveGoalId(data: PlannerData, n: HierarchyNode, depth = 0): string | undefined {
  if (depth > 5) return undefined
  const p = n.item
  if (p.goalMode === 'none') return undefined
  if (p.goalMode !== 'inherit') {
    if (p.goalId) return p.goalId
    if (p.dumpId) {
      const dump = n.scope === 'day' ? data.days[n.key]?.dump.find((d) => d.id === p.dumpId) : undefined
      if (dump?.parentId) return p.dumpId
      if (!p.parent && goalNumber(data, p.dumpId)) return p.dumpId
    }
  }
  const parent = parentOf(data, n)
  return parent ? effectiveGoalId(data, parent, depth + 1) : undefined
}

export function priorityGoal(data: PlannerData, scope: PriorityScopeAll, date: string, item: PriorityItem): string | undefined {
  return effectiveGoalId(data, { scope, key: priorityKey(scope, date), item, rank: 0 })
}

export function weekMonths(week: string): string[] {
  const start = weekStartKey(week)
  return [...new Set([monthKey(start), monthKey(addDays(start, 6))])]
}

export function validParent(scope: PriorityScopeAll, date: string, parent: PriorityRef): boolean {
  if (scope === 'day') return parent.scope === 'week' && parent.key === weekStartKey(date)
  if (scope === 'week') return parent.scope === 'month' && weekMonths(date).includes(parent.key)
  if (scope === 'month') return parent.scope === 'year' && parent.key <= date.slice(0, 4)
  return false
}

export function parentOptions(data: PlannerData, scope: PriorityScopeAll, date: string, showAll = false): HierarchyNode[] {
  if (scope === 'year') return []
  const parentScope = scope === 'day' ? 'week' : scope === 'week' ? 'month' : 'year'
  return hierarchy(data).nodes.filter((n) => n.scope === parentScope && (showAll || validParent(scope, date, parentRef(n))))
}

export function childScope(scope: PriorityScopeAll): 'month' | 'week' | 'day' {
  return scope === 'year' ? 'month' : scope === 'month' ? 'week' : 'day'
}

export function childPeriods(parent: HierarchyNode): string[] {
  if (parent.scope === 'year') return Array.from({ length: 12 }, (_, i) => parent.key + '-' + String(i + 1).padStart(2, '0'))
  if (parent.scope === 'month') {
    return [...new Set(daysInMonth(parent.key).map(weekStartKey))]
  }
  if (parent.scope === 'week') return Array.from({ length: 7 }, (_, i) => addDays(parent.key, i))
  return []
}

export function defaultChildPeriod(parent: HierarchyNode, selected: string, today: string): string {
  const periods = childPeriods(parent)
  const chosen = parent.scope === 'year' ? monthKey(selected) : parent.scope === 'month' ? weekStartKey(selected) : selected
  if (periods.includes(chosen)) return chosen
  const now = parent.scope === 'year' ? monthKey(today) : parent.scope === 'month' ? weekStartKey(today) : today
  if (periods.includes(now)) return now
  return periods[0] ?? selected
}

export function childProgress(data: PlannerData, n: HierarchyNode) {
  const children = childrenOf(data, n)
  const done = children.filter((c) => c.item.done).length
  return { done, total: children.length, ready: !n.item.done && children.length > 0 && done === children.length }
}

export function priorityRankLabel(n: HierarchyNode): string {
  return scopeName(n.scope) + (n.rank ? ' #' + n.rank : ' (done)')
}

export function priorityBreadcrumb(data: PlannerData, n: HierarchyNode): string {
  const chain: HierarchyNode[] = []
  let current: HierarchyNode | undefined = parentOf(data, n)
  const seen = new Set([nodeKey(n)])
  while (current && !seen.has(nodeKey(current))) {
    seen.add(nodeKey(current))
    chain.unshift(current)
    current = parentOf(data, current)
  }
  const goal = effectiveGoalId(data, n)
  const code = goalNumber(data, goal)
  return [...(code ? [code] : []), ...chain.map(priorityRankLabel)].join(' › ')
}

function writePage(data: PlannerData, scope: PriorityScopeAll, key: string, page: unknown): PlannerData {
  if (scope === 'year') return { ...data, years: { ...data.years, [key]: page as PlannerData['years'][string] } }
  if (scope === 'day') return { ...data, days: { ...data.days, [key]: page as PlannerData['days'][string] } }
  if (scope === 'week') return { ...data, weeks: { ...data.weeks, [key]: page as PlannerData['weeks'][string] } }
  return { ...data, months: { ...data.months, [key]: page as PlannerData['months'][string] } }
}

function mapPage(data: PlannerData, scope: PriorityScopeAll, key: string, fn: (p: PriorityItem) => PriorityItem | null): PlannerData {
  const page = priorityPage(data, scope, key)
  let changed = false
  const one = <T extends PriorityItem>(p: T): T | null => {
    const next = fn(p) as T | null
    if (next !== p) changed = true
    return next
  }
  const priorities = (page.priorities?.map((p) => p ? one(p) : null) as typeof page.priorities)
  const next = { ...page, ...(priorities ? { priorities } : {}) }
  if (page.priorityQueue) next.priorityQueue = page.priorityQueue.map(one).filter((p): p is NonNullable<typeof p> => !!p)
  if (page.priorityBacklog) next.priorityBacklog = page.priorityBacklog.map(one).filter((p): p is NonNullable<typeof p> => !!p)
  if (page.donePriorities) next.donePriorities = page.donePriorities.map(one).filter((p): p is NonNullable<typeof p> => !!p)
  return changed ? writePage(data, scope, key, next) : data
}

export function updateHierarchyItem(data: PlannerData, n: HierarchyNode, fn: (p: PriorityItem) => PriorityItem): PlannerData {
  return mapPage(data, n.scope, n.key, (p) => p.id === n.item.id ? fn(p) : p)
}

export function setPriorityLinks(data: PlannerData, scope: PriorityScopeAll, date: string, id: string, links: { parent?: PriorityRef; goalId: string; mode?: PriorityItem['goalMode'] }): PlannerData {
  const n = findPriority(data, scope, date, id)
  if (!n) return data
  return updateHierarchyItem(data, n, (p) => {
    const next = { ...p, hierarchyMigrated: true }
    delete next.parent
    delete next.goalId
    if (links.parent && scope !== 'year') next.parent = links.parent
    if (links.mode === 'inherit' && links.parent) next.goalMode = 'inherit'
    else if (links.goalId) { next.goalId = links.goalId; next.goalMode = 'own' }
    else next.goalMode = 'none'
    return next
  })
}

export function addChildPriority(data: PlannerData, parent: HierarchyNode, period: string, text: string, goalId?: string): PlannerData {
  const scope = childScope(parent.scope)
  if (parent.scope === 'day' || !text.trim()) return data
  const actual = findPriority(data, parent.scope, parent.key, parent.item.id)
  if (!actual) return data
  const item: PriorityItem = {
    id: uid(), text: text.trim().slice(0, 500), done: false,
    parent: parentRef(actual),
    goalMode: goalId ? 'own' : 'inherit',
    ...(goalId ? { goalId } : {}),
    hierarchyMigrated: true,
  }
  return updatePriorityPage(data, scope, period, (page) => {
    const all = [...rankedPriorities(page), item]
    return { ...page, priorities: [all[0] ?? null, all[1] ?? null, all[2] ?? null], priorityQueue: all.slice(3) }
  })
}

export function completeHierarchyPriority(data: PlannerData, n: HierarchyNode): PlannerData {
  return completePriorityById(data, n.scope, n.key, n.item.id)
}

export function deleteHierarchyPriority(data: PlannerData, scope: PriorityScopeAll, date: string, id: string, cascade: boolean): PlannerData {
  const n = findPriority(data, scope, date, id)
  if (!n) return data
  const removed = [n, ...(cascade ? descendantsOf(data, n) : [])]
  const ids = new Set(removed.map(nodeKey))
  // Preserve inherited goals when a child stays but loses its parent.
  const inherited = new Map<string, string | undefined>()
  const changes = new Map<string, { node: HierarchyNode; remove: boolean }>()
  for (const r of removed) changes.set(nodeKey(r), { node: r, remove: true })
  for (const c of hierarchy(data).nodes) {
    if (ids.has(nodeKey(c)) || !c.item.parent || !ids.has(refKey(c.item.parent))) continue
    inherited.set(nodeKey(c), effectiveGoalId(data, c))
    changes.set(nodeKey(c), { node: c, remove: false })
  }
  const pages = new Map<string, { scope: PriorityScopeAll; key: string }>()
  for (const c of changes.values()) pages.set(c.node.scope + '|' + c.node.key, c.node)
  let next = data
  for (const p of pages.values()) {
    next = mapPage(next, p.scope, p.key, (item) => {
      const k = p.scope + '|' + p.key + '|' + item.id
      const change = changes.get(k)
      if (!change) return item
      if (change.remove) return null
      const copy = { ...item, hierarchyMigrated: true }
      delete copy.parent
      const goal = inherited.get(k)
      if (copy.goalMode === 'inherit' || (!copy.goalId && copy.goalMode !== 'none' && goal)) {
        if (goal) { copy.goalId = goal; copy.goalMode = 'own' }
        else { delete copy.goalId; copy.goalMode = 'none' }
      }
      return copy
    })
    const page = priorityPage(next, p.scope, p.key)
    const all = rankedPriorities(page)
    next = writePage(next, p.scope, p.key, {
      ...page,
      priorities: [all[0] ?? null, all[1] ?? null, all[2] ?? null],
      priorityQueue: all.slice(3),
    })
  }
  // Remove unfinished time boxes that belong exclusively to deleted priorities.
  if (cascade && removed.length > 1) {
    const days = { ...next.days }
    for (const r of removed) {
      if (r.scope !== 'day') continue
      const day: DayPage | undefined = days[r.key]
      if (!day) continue
      days[r.key] = { ...day, blocks: day.blocks.filter((b) => !(b.sourceKind === 'priority' && b.sourceId === r.item.id && !b.done)) }
    }
    next = { ...next, days }
  }
  return next
}

function goalAncestors(goals: Map<string, GoalItem>, id?: string): string[] {
  const out: string[] = []
  while (id && !out.includes(id)) {
    out.push(id)
    id = goals.get(id)?.parentId
  }
  return out
}

/**
 * Existing standalone priorities remain valid. Link legacy priorities only when
 * exactly one higher-level priority matches by linked goal or identical text.
 */
export function migratePriorityHierarchy(data: PlannerData): PlannerData {
  const h = hierarchy(data)
  if (!h.nodes.some((n) => !n.item.hierarchyMigrated)) return data
  let next = data
  const goals = goalCatalog(data)
  for (const original of h.nodes) {
    const n = findPriority(next, original.scope, original.key, original.item.id)
    if (!n || n.item.hierarchyMigrated) continue
    let parent: HierarchyNode | undefined
    if (!n.item.parent && n.scope !== 'year') {
      const candidates = parentOptions(next, n.scope, n.key)
      const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
      const exact = candidates.filter((c) => norm(c.item.text) === norm(n.item.text))
      if (exact.length === 1) parent = exact[0]
      else {
        const g = effectiveGoalId(next, n)
        if (g) {
          const direct = candidates.filter((c) => effectiveGoalId(next, c) === g)
          if (direct.length === 1) parent = direct[0]
          else if (!direct.length) {
            const ancestors = goalAncestors(goals, g)
            const related = candidates.filter((c) => {
              const cg = effectiveGoalId(next, c)
              return !!cg && ancestors.includes(cg)
            })
            if (related.length === 1) parent = related[0]
          }
        }
      }
    }
    next = updateHierarchyItem(next, n, (p) => ({
      ...p,
      hierarchyMigrated: true,
      ...(parent ? { parent: parentRef(parent) } : {}),
    }))
  }
  return next
}

/** Mark newly created, unlinked priorities so later loads never attach them automatically. */
export function stampNewPriorities(data: PlannerData, previous: PlannerData): PlannerData {
  let next = data
  for (const scope of ['year', 'month', 'week', 'day'] as const) {
    const pages = scope === 'year' ? data.years : scope === 'month' ? data.months : scope === 'week' ? data.weeks : data.days
    const before = scope === 'year' ? previous.years : scope === 'month' ? previous.months : scope === 'week' ? previous.weeks : previous.days
    for (const [key, page] of Object.entries(pages)) {
      if ((before as Record<string, unknown>)[key] === page) continue
      const p = page as PlannerData['weeks'][string]
      const list = [...(p.priorities ?? []), ...(p.priorityQueue ?? []), ...(p.donePriorities ?? []), ...(p.priorityBacklog ?? [])]
      if (list.some((item) => item && !item.hierarchyMigrated)) {
        next = mapPage(next, scope, key, (item) => item.hierarchyMigrated ? item : { ...item, hierarchyMigrated: true })
      }
    }
  }
  return next
}

export function goalDescendants(data: PlannerData, goalId: string): GoalItem[] {
  const goals = [...goalCatalog(data).values()]
  const seen = new Set([goalId])
  const out: GoalItem[] = []
  let changed = true
  while (changed) {
    changed = false
    for (const g of goals) {
      if (!seen.has(g.id) && g.parentId && seen.has(g.parentId)) {
        seen.add(g.id); out.push(g); changed = true
      }
    }
  }
  return out
}

export function goalPriorities(data: PlannerData, goalId: string, includeSubgoals = false): HierarchyNode[] {
  const ids = new Set([goalId, ...(includeSubgoals ? goalDescendants(data, goalId).map((g) => g.id) : [])])
  return hierarchy(data).nodes.filter((n) => {
    const g = effectiveGoalId(data, n)
    return !!g && ids.has(g)
  })
}

export function linkedGoalProgress(data: PlannerData, goalId: string): { value: number; done: number; total: number; priorities: number; subgoals: number; percent: number } | null {
  const goals = goalCatalog(data)
  const directSubs = [...goals.values()].filter((g) => g.parentId === goalId)
  const priorities = goalPriorities(data, goalId, true)
  const included = new Set(priorities.map(nodeKey))
  const roots = priorities.filter((n) => {
    let p = parentOf(data, n)
    const seen = new Set([nodeKey(n)])
    while (p && !seen.has(nodeKey(p))) {
      if (included.has(nodeKey(p))) return false
      seen.add(nodeKey(p)); p = parentOf(data, p)
    }
    return true
  })
  const priorityFraction = (n: HierarchyNode, seen = new Set<string>()): number => {
    if (n.item.done) return 1
    if (seen.has(nodeKey(n))) return 0
    const next = new Set(seen); next.add(nodeKey(n))
    const children = childrenOf(data, n)
    return children.length ? children.reduce((sum, c) => sum + priorityFraction(c, next), 0) / children.length : 0
  }
  const subFraction = (id: string, seen: Set<string>): number => {
    const g = goals.get(id)
    if (!g || seen.has(id)) return 0
    if (g.done) return 1
    const next = new Set(seen); next.add(id)
    if (id !== goalId) {
      const parts = [
        ...[...goals.values()].filter((x) => x.parentId === id).map((x) => subFraction(x.id, next)),
        ...goalPriorities(data, id).filter((n) => {
          const p = parentOf(data, n)
          return !p || effectiveGoalId(data, p) !== id
        }).map((n) => priorityFraction(n)),
      ]
      if (parts.length) return parts.reduce((a, b) => a + b, 0) / parts.length
    }
    return 0
  }
  // A sub-goal and a parent goal each contribute their direct priorities.
  const direct = roots.filter((n) => effectiveGoalId(data, n) === goalId)
  const fractions = [
    ...directSubs.map((g) => subFraction(g.id, new Set([goalId]))),
    ...direct.map((n) => priorityFraction(n)),
  ]
  if (!fractions.length) return null
  const sum = fractions.reduce((a, b) => a + b, 0)
  const done = directSubs.filter((g) => g.done).length + direct.filter((n) => n.item.done).length
  return {
    value: sum / fractions.length,
    percent: Math.round(sum / fractions.length * 100),
    done, total: fractions.length,
    priorities: direct.length, subgoals: directSubs.length,
  }
}

function uniqueGoals(items: GoalItem[]): GoalItem[] {
  return [...new Map(items.map((g) => [g.id, g])).values()]
}

/** Goals appropriate for a priority, before adding any already-selected value. */
export function scopedGoalOptions(data: PlannerData, scope: PriorityScopeAll, date: string, parent?: PriorityRef, showAll = false): GoalItem[] {
  const catalog = goalCatalog(data)
  if (showAll) return [...catalog.values()]
  if (parent) {
    const p = hierarchy(data).map.get(refKey(parent))
    const g = p ? effectiveGoalId(data, p) : undefined
    if (g) return goalDescendants(data, g)
  }
  if (scope === 'year') return [...(data.years[date.slice(0, 4)]?.goals ?? [])]
  const week = weekStartKey(scope === 'month' ? date.slice(0, 7) + '-01' : date)
  const month = monthKey(date)
  const weekItems = (w: string): GoalItem[] => [
    ...(data.weeks[w]?.goals ?? []),
    ...Array.from({ length: 7 }, (_, i) => addDays(w, i)).flatMap((d) =>
      (data.days[d]?.dump ?? []).flatMap((dump) => dump.parentId && catalog.has(dump.id) ? [catalog.get(dump.id)!] : [])),
  ]
  const hasChildren = (id: string) => goalDescendants(data, id).length > 0
  if (scope === 'month') {
    const years = (data.years[month.slice(0, 4)]?.goals ?? []).filter((g) => !hasChildren(g.id))
    const allYearIds = new Set((data.years[month.slice(0, 4)]?.goals ?? []).map((g) => g.id))
    const months = data.months[month]?.goals ?? []
    return uniqueGoals([...years, ...months.filter((g) => !g.parentId || allYearIds.has(g.parentId))])
  }
  if (scope === 'week') {
    const months = weekMonths(week).flatMap((m) => data.months[m]?.goals ?? []).filter((g) => !!g.parentId && !hasChildren(g.id))
    const weeks = weekItems(week)
    return uniqueGoals([...months, ...weeks])
  }
  return uniqueGoals(weekItems(week).filter((g) => !hasChildren(g.id)))
}

export function timeboxGoalOptions(data: PlannerData, date: string, period: 'day' | 'week' = 'day', showAll = false): GoalItem[] {
  const catalog = goalCatalog(data)
  const rootOf = (id: string): GoalItem | undefined => {
    const seen = new Set<string>()
    let cur = id
    while (!seen.has(cur)) {
      seen.add(cur)
      const p = catalog.get(cur)?.parentId
      if (!p || !catalog.has(p) || seen.has(p)) break
      cur = p
    }
    return catalog.get(cur)
  }
  const topLevel = [...catalog.values()].filter((g) => !g.parentId || !catalog.has(g.parentId))
  if (showAll) return topLevel
  const week = weekStartKey(date)
  const dayItems = rankedPriorities(priorityPage(data, 'day', date)).filter((p) => !p.done)
  const weekItems = rankedPriorities(priorityPage(data, 'week', week)).filter((p) => !p.done)
  const ids = [
    ...(period === 'day' ? dayItems.map((p) => priorityGoal(data, 'day', date, p)) : []),
    ...weekItems.map((p) => priorityGoal(data, 'week', week, p)),
  ].filter((g): g is string => !!g)
  const roots = uniqueGoals(ids.flatMap((id) => { const r = rootOf(id); return r ? [r] : [] }))
  if (roots.length) return roots
  const fallback = scopedGoalOptions(data, period, date).flatMap((g) => { const r = rootOf(g.id); return r ? [r] : [] })
  return fallback.length ? uniqueGoals(fallback) : topLevel
}
