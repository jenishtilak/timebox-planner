import { goalNumber } from './goalNumbers'
import type { DonePriority, GoalItem, PeriodPriority, PlannerData } from './types'

export type GoalScope = 'year' | 'month' | 'week'

export type GoalDescendant = {
  id: string
  text: string
  code?: string
  scope: 'year' | 'month' | 'week' | 'day'
  periodKey: string
  direct: boolean
}

export type GoalDeleteSummary = {
  parent?: { id: string; text: string; code?: string; scope: GoalScope; periodKey: string }
  subGoals: GoalDescendant[]
  directChildIds: Set<string>
  allGoalIds: Set<string>
}

export function collectGoalDescendants(data: PlannerData, goalId: string): GoalDeleteSummary {
  type Node = { id: string; text: string; parentId?: string; scope: 'year' | 'month' | 'week' | 'day'; periodKey: string }
  const all = new Map<string, Node>()
  for (const [k, p] of Object.entries(data.years ?? {})) {
    for (const g of p.goals) all.set(g.id, { id: g.id, text: g.text, parentId: g.parentId, scope: 'year', periodKey: k })
  }
  for (const [k, p] of Object.entries(data.months ?? {})) {
    for (const g of p.goals) all.set(g.id, { id: g.id, text: g.text, parentId: g.parentId, scope: 'month', periodKey: k })
  }
  for (const [k, p] of Object.entries(data.weeks ?? {})) {
    for (const g of p.goals) all.set(g.id, { id: g.id, text: g.text, parentId: g.parentId, scope: 'week', periodKey: k })
  }
  for (const [k, p] of Object.entries(data.days ?? {})) {
    for (const d of p.dump ?? []) {
      if (d.parentId) all.set(d.id, { id: d.id, text: d.text, parentId: d.parentId, scope: 'day', periodKey: k })
    }
  }

  const root = all.get(goalId)
  const parent = root && root.scope !== 'day'
    ? { id: root.id, text: root.text, code: goalNumber(data, root.id), scope: root.scope as GoalScope, periodKey: root.periodKey }
    : undefined

  const allGoalIds = new Set<string>([goalId])
  const directChildIds = new Set<string>()
  const subGoals: GoalDescendant[] = []

  const queue = [goalId]
  while (queue.length) {
    const cur = queue.shift()!
    for (const node of all.values()) {
      if (node.parentId === cur && !allGoalIds.has(node.id)) {
        allGoalIds.add(node.id)
        const direct = cur === goalId
        if (direct) directChildIds.add(node.id)
        subGoals.push({
          id: node.id,
          text: node.text,
          code: goalNumber(data, node.id),
          scope: node.scope,
          periodKey: node.periodKey,
          direct,
        })
        queue.push(node.id)
      }
    }
  }

  return { parent, subGoals, directChildIds, allGoalIds }
}

type PriorityHolder = {
  priorities?: Array<PeriodPriority | null>
  priorityQueue?: PeriodPriority[]
  priorityBacklog?: PeriodPriority[]
  donePriorities?: DonePriority<PeriodPriority>[]
}

function stripGoalPriorities<T extends PriorityHolder>(
  page: T,
  removeGoalIds: Set<string>,
  removedPriorityIds: Set<string>,
): T {
  const drop = (p: PeriodPriority) =>
    (!!p.goalId && removeGoalIds.has(p.goalId)) ||
    (!!p.autoGoalId && removeGoalIds.has(p.autoGoalId))

  const collectDrop = (list?: Array<PeriodPriority | null>) => {
    for (const p of list ?? []) {
      if (p && drop(p)) removedPriorityIds.add(p.id)
    }
  }
  collectDrop(page.priorities)
  collectDrop(page.priorityQueue)
  collectDrop(page.priorityBacklog)
  collectDrop(page.donePriorities)

  let grew = true
  while (grew) {
    grew = false
    for (const list of [page.priorities, page.priorityQueue, page.priorityBacklog, page.donePriorities]) {
      for (const p of list ?? []) {
        if (p && p.parent && removedPriorityIds.has(p.parent.id) && !removedPriorityIds.has(p.id)) {
          removedPriorityIds.add(p.id)
          grew = true
        }
      }
    }
  }

  const keep = (p: PeriodPriority) => !removedPriorityIds.has(p.id)
  return {
    ...page,
    ...(page.priorities ? { priorities: page.priorities.map((p) => (p && keep(p) ? p : null)) } : {}),
    ...(page.priorityQueue ? { priorityQueue: page.priorityQueue.filter(keep) } : {}),
    ...(page.priorityBacklog ? { priorityBacklog: page.priorityBacklog.filter(keep) } : {}),
    ...(page.donePriorities ? { donePriorities: page.donePriorities.filter(keep) } : {}),
  }
}

export function deleteGoalWithChoice(
  data: PlannerData,
  _scope: GoalScope,
  id: string,
  choice: 'delete' | 'keep',
): PlannerData {
  const { allGoalIds } = collectGoalDescendants(data, id)
  const removeGoalIds = choice === 'delete' ? allGoalIds : new Set([id])
  const removedPriorityIds = new Set<string>()
  const removedDumpIds = new Set<string>()

  const updateGoals = (goals: GoalItem[]): GoalItem[] =>
    goals.flatMap((g) => {
      if (removeGoalIds.has(g.id)) return []
      if (choice === 'keep' && g.parentId === id) {
        const unlinked = { ...g }
        delete unlinked.parentId
        return [unlinked]
      }
      return [g]
    })

  const years: PlannerData['years'] = {}
  for (const [k, p] of Object.entries(data.years)) {
    years[k] = stripGoalPriorities({ ...p, goals: updateGoals(p.goals) }, removeGoalIds, removedPriorityIds)
  }
  const months: PlannerData['months'] = {}
  for (const [k, p] of Object.entries(data.months)) {
    months[k] = stripGoalPriorities({ ...p, goals: updateGoals(p.goals) }, removeGoalIds, removedPriorityIds)
  }
  const weeks: PlannerData['weeks'] = {}
  for (const [k, p] of Object.entries(data.weeks)) {
    weeks[k] = stripGoalPriorities({ ...p, goals: updateGoals(p.goals) }, removeGoalIds, removedPriorityIds)
  }

  const days: PlannerData['days'] = {}
  for (const [k, p] of Object.entries(data.days)) {
    const cleanedPage = stripGoalPriorities(p, removeGoalIds, removedPriorityIds)
    const nextDump = cleanedPage.dump.flatMap((d) => {
      if (removeGoalIds.has(d.id)) {
        removedDumpIds.add(d.id)
        return []
      }
      if (choice === 'keep' && d.parentId === id) {
        const unlinked = { ...d }
        delete unlinked.parentId
        return [unlinked]
      }
      return [d]
    })
    const nextBlocks = cleanedPage.blocks.filter((b) => {
      if (b.goalId && removeGoalIds.has(b.goalId)) return false
      if (b.termGoalId && removeGoalIds.has(b.termGoalId)) return false
      if (b.sourceKind === 'priority' && b.sourceId && removedPriorityIds.has(b.sourceId)) return false
      if (b.sourceKind === 'dump' && b.sourceId && removedDumpIds.has(b.sourceId)) return false
      return true
    })
    days[k] = { ...cleanedPage, dump: nextDump, blocks: nextBlocks }
  }

  const queuedDayPriorities = data.queuedDayPriorities?.filter((q) => {
    if (q.goalId && removeGoalIds.has(q.goalId)) return false
    if (removedPriorityIds.has(q.priorityId)) return false
    return true
  })

  const habits = data.habits.map((h) => {
    if (h.goalId && removeGoalIds.has(h.goalId)) {
      const next = { ...h }
      delete next.goalId
      return next
    }
    return h
  })

  return {
    ...data,
    years,
    months,
    weeks,
    days,
    habits,
    ...(queuedDayPriorities ? { queuedDayPriorities } : {}),
  }
}
