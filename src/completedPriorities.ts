import { sanitizeAutoPriorityFields } from './autoPriorities'
import { getDay, getMonth, getWeek, getYear, weekStartKey, monthKey } from './time'
import type { DayPage, DonePriority, PeriodPriority, PlannerData, PriorityItem } from './types'

export type PriorityScopeAll = 'day' | 'week' | 'month' | 'year'
type Slots<T> = [T | null, T | null, T | null]
export type QueuePage<T extends PriorityItem = PeriodPriority> = {
  priorities?: Slots<T>
  priorityQueue?: T[]
  donePriorities?: DonePriority<T>[]
  priorityBacklog?: T[]
}

export function priorityKey(scope: PriorityScopeAll, date: string): string {
  if (scope === 'day') return date
  if (scope === 'year') return date.slice(0, 4)
  return scope === 'week' ? weekStartKey(date) : monthKey(date)
}

export function priorityPage(data: PlannerData, scope: PriorityScopeAll, date: string): QueuePage {
  const key = priorityKey(scope, date)
  if (scope === 'day') return getDay(data, key)
  if (scope === 'year') return getYear(data, key)
  return scope === 'week' ? getWeek(data, key) : getMonth(data, key)
}

export function updatePriorityPage(data: PlannerData, scope: PriorityScopeAll, date: string, update: (page: QueuePage) => QueuePage): PlannerData {
  const key = priorityKey(scope, date)
  const page = priorityPage(data, scope, date)
  const next = update(page)
  if (next === page) return data
  if (scope === 'day') return { ...data, days: { ...data.days, [key]: next as DayPage } }
  if (scope === 'week') return { ...data, weeks: { ...data.weeks, [key]: next as PlannerData['weeks'][string] } }
  if (scope === 'year') return { ...data, years: { ...data.years, [key]: next as PlannerData['years'][string] } }
  return { ...data, months: { ...data.months, [key]: next as PlannerData['months'][string] } }
}

export function rankedPriorities<T extends PriorityItem>(page: QueuePage<T>): T[] {
  const seen = new Set<string>()
  return [...(page.priorities ?? []), ...(page.priorityQueue ?? []), ...(page.priorityBacklog ?? [])].flatMap((p) => {
    if (!p || seen.has(p.id)) return []
    seen.add(p.id)
    return [p]
  })
}

function withRanking<T extends PriorityItem, P extends QueuePage<T>>(page: P, items: T[]): P {
  const next: P = {
    ...page,
    priorities: [items[0] ?? null, items[1] ?? null, items[2] ?? null],
    priorityQueue: items.slice(3),
  }
  if ('priorityBacklog' in next) {
    const copy = { ...next }
    delete copy.priorityBacklog
    return copy
  }
  return next
}

/** Existing active priorities become the first entries of the ranked queue. */
export function archiveCompletedPriorities<T extends PriorityItem, P extends QueuePage<T>>(page: P): P {
  const all = rankedPriorities(page)
  if (!all.length && page.priorityQueue === undefined && page.priorityBacklog === undefined) return page
  const done = [...(page.donePriorities ?? [])]
  let archived = false
  const active: T[] = []
  all.forEach((p, index) => {
    if (!p.done) { active.push(p); return }
    archived = true
    if (!done.some((d) => d.id === p.id)) done.unshift({ ...p, done: true, originalSlot: index })
  })
  const current = page.priorities ?? [null, null, null]
  const same = (a: readonly (T | null)[], b: readonly (T | null)[]) => a.length === b.length && a.every((v, i) => v === b[i])
  if (!archived && page.priorityBacklog === undefined && page.priorityQueue !== undefined &&
      same(current, [active[0] ?? null, active[1] ?? null, active[2] ?? null]) &&
      same(page.priorityQueue, active.slice(3))) return page
  const next = withRanking(page, active)
  return archived ? { ...next, donePriorities: done } : next
}

export function normalizePriorityPlanner(data: PlannerData, previous?: PlannerData): PlannerData {
  function pages<P extends QueuePage<PriorityItem>>(source: Record<string, P>, before?: Record<string, P>): Record<string, P> {
    let next = source
    for (const [key, page] of Object.entries(source)) {
      if (before && before[key] === page) continue
      const normalized = archiveCompletedPriorities(page)
      if (normalized !== page) {
        if (next === source) next = { ...source }
        next[key] = normalized
      }
    }
    return next
  }
  const days = pages(data.days, previous?.days)
  const weeks = pages(data.weeks, previous?.weeks)
  const months = pages(data.months, previous?.months)
  const years = pages(data.years, previous?.years)
  return days === data.days && weeks === data.weeks && months === data.months && years === data.years ? data : { ...data, days, weeks, months, years }
}

function syncLinked(page: QueuePage, scope: PriorityScopeAll, priority: PeriodPriority, done: boolean): QueuePage {
  if (scope !== 'day') return page
  const day = page as DayPage
  const linked: DayPage = {
    ...day,
    dump: priority.dumpId ? day.dump.map((d) => d.id === priority.dumpId ? { ...d, done } : d) : day.dump,
    blocks: day.blocks.map((b) => b.sourceKind === 'priority' && b.sourceId === priority.id ? { ...b, done } : b),
  }
  return linked
}

export function completePriority(data: PlannerData, scope: PriorityScopeAll, date: string, index: number, now = Date.now()): PlannerData {
  const priority = priorityPage(data, scope, date).priorities?.[index]
  return priority ? completePriorityById(data, scope, date, priority.id, now) : data
}

export function completePriorityById(data: PlannerData, scope: PriorityScopeAll, date: string, id: string, now = Date.now()): PlannerData {
  return updatePriorityPage(data, scope, date, (page) => {
    const all = rankedPriorities(page)
    const index = all.findIndex((p) => p.id === id)
    if (index < 0) return page
    const priority = all[index]!
    const next = withRanking(syncLinked(page, scope, priority, true), all.filter((p) => p.id !== id))
    return {
      ...next,
      donePriorities: [
        { ...priority, done: true, doneAt: now, originalSlot: index, previousOrder: all.map((p) => p.id) },
        ...(page.donePriorities ?? []).filter((p) => p.id !== id),
      ],
    }
  })
}

function activePriority(priority: DonePriority<PeriodPriority>): PeriodPriority {
  const next = { ...priority, done: false }
  delete next.doneAt
  delete next.originalSlot
  delete next.previousOrder
  return next
}

export type RestoreResult = { data: PlannerData; destination: 'priority' | 'backlog' | 'missing' }

export function restorePriority(data: PlannerData, scope: PriorityScopeAll, date: string, id: string): RestoreResult {
  const page = priorityPage(data, scope, date)
  const completed = page.donePriorities?.find((p) => p.id === id)
  if (!completed) return { data, destination: 'missing' }
  const priority = activePriority(completed)
  const current = rankedPriorities(page).filter((p) => p.id !== id)
  let restored: PeriodPriority[]
  if (completed.previousOrder) {
    const available = new Map(current.map((p) => [p.id, p]))
    available.set(id, priority)
    restored = []
    for (const previousId of completed.previousOrder) {
      const item = available.get(previousId)
      if (item) {
        restored.push(item)
        available.delete(previousId)
      }
    }
    // Keep priorities added after this item was completed.
    for (const item of current) if (available.has(item.id)) restored.push(item)
    if (!restored.some((p) => p.id === id)) restored.push(priority)
  } else {
    restored = [...current]
    restored.splice(Math.min(completed.originalSlot ?? 0, restored.length), 0, priority)
  }
  const next = withRanking(syncLinked(page, scope, priority, false), restored)
  next.donePriorities = (page.donePriorities ?? []).filter((p) => p.id !== id)
  const rank = restored.findIndex((p) => p.id === id)
  return {
    data: updatePriorityPage(data, scope, date, () => next),
    destination: rank < 3 ? 'priority' : 'backlog',
  }
}

export type QueueAction =
  | { type: 'save'; item: PeriodPriority }
  | { type: 'remove'; id: string }
  | { type: 'complete'; id: string }
  | { type: 'swap'; id: string; targetId: string }
  /** Move to a zero-based rank in the final list. */
  | { type: 'move'; id: string; rank: number; label?: string }

export function applyQueueAction(data: PlannerData, scope: PriorityScopeAll, date: string, action: QueueAction): PlannerData {
  if (action.type === 'complete') return completePriorityById(data, scope, date, action.id)
  return updatePriorityPage(data, scope, date, (page) => {
    const all = [...rankedPriorities(page)]
    if (action.type === 'save') {
      const text = action.item.text.trim().slice(0, 500)
      if (!text) return page
      const item = { ...action.item, text, done: false }
      const index = all.findIndex((p) => p.id === item.id)
      if (index >= 0) {
        const old = all[index]!
        all[index] = old.autoGoalId && !item.autoGoalId
          ? { ...item, ...sanitizeAutoPriorityFields({ autoGoalId: old.autoGoalId, autoText: old.autoText, autoParentLocked: old.autoParentLocked, priorityReopened: old.priorityReopened }) }
          : item
      } else all.push(item)
      const next = withRanking(page, all)
      if (scope === 'day') {
        const day = next as DayPage
        const updated: DayPage = {
          ...day,
          dump: item.dumpId ? day.dump.map((d) => d.id === item.dumpId ? { ...d, text } : d) : day.dump,
          blocks: day.blocks.map((b) => b.sourceKind === 'priority' && b.sourceId === item.id ? { ...b, title: text } : b),
        }
        return updated
      }
      return next
    }
    const index = all.findIndex((p) => p.id === action.id)
    if (index < 0) return page
    if (action.type === 'swap') {
      const target = all.findIndex((p) => p.id === action.targetId)
      if (target < 0 || target === index) return page
      const item = all[index]!
      all[index] = all[target]!
      all[target] = item
      return withRanking(page, all)
    }
    if (action.type === 'remove') {
      all.splice(index, 1)
      return withRanking(page, all)
    }
    const rank = Math.max(0, Math.min(all.length - 1, action.rank))
    if (rank === index) return page
    const [item] = all.splice(index, 1)
    all.splice(rank, 0, item!)
    return withRanking(page, all)
  })
}

export function mergePriorityQueues<T extends PriorityItem>(local: QueuePage<T>, remote: QueuePage<T>) {
  const active: T[] = []
  const done: DonePriority<T>[] = []
  const ids = new Set<string>()
  const texts = new Set<string>()
  const textKey = (p: PriorityItem) => p.text.trim().toLowerCase()
  for (const page of [archiveCompletedPriorities(local), archiveCompletedPriorities(remote)]) {
    const pageActive = rankedPriorities(page)
    const pageDone = page.donePriorities ?? []
    const previousIds = new Set(ids)
    for (const p of pageActive) {
      if (previousIds.has(p.id) || ids.has(p.id) || texts.has(textKey(p))) continue
      ids.add(p.id)
      texts.add(textKey(p))
      active.push({ ...p })
    }
    for (const p of pageDone) {
      if (previousIds.has(p.id) || ids.has(p.id)) continue
      ids.add(p.id)
      done.push({ ...p })
    }
  }
  return {
    priorities: [active[0] ?? null, active[1] ?? null, active[2] ?? null] as Slots<T>,
    priorityQueue: active.slice(3),
    ...((local.donePriorities || remote.donePriorities || done.length) ? { donePriorities: done.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)) } : {}),
  }
}
