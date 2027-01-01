import { addDays, emptyDay, getDay, uid, weekStartKey } from './time'
import { effectiveGoalId } from './priorityHierarchy'
import type { DayPage, PlannerData, PriorityItem } from './types'

export function withDay(data: PlannerData, date: string, update: (day: DayPage) => DayPage): PlannerData {
  const current = getDay(data, date)
  return {
    ...data,
    days: {
      ...data.days,
      [date]: update({
        ...current,
        dump: [...current.dump],
        priorities: [...current.priorities],
        blocks: [...current.blocks],
        skippedRecurring: [...(current.skippedRecurring ?? [])],
      }),
    },
  }
}

export function carryUnfinished(data: PlannerData, fromDate: string): { data: PlannerData; copied: number } {
  const toDate = addDays(fromDate, 1)
  const from = getDay(data, fromDate)
  const existing = getDay(data, toDate)
  const next: DayPage = {
    ...existing,
    dump: [...existing.dump],
    priorities: [...existing.priorities],
    blocks: [...existing.blocks],
    skippedRecurring: [...(existing.skippedRecurring ?? [])],
  }

  const seen = new Set(next.dump.map((item) => item.text.trim().toLowerCase()))
  let copied = 0

  for (const item of from.dump) {
    if (item.done) continue
    const key = item.text.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    next.dump.push({ ...item, id: uid(), done: false, ...(item.parentId || data.goalNumbers?.entries[item.id] ? { numberFrom: item.numberFrom ?? item.id } : {}) })
    seen.add(key)
    copied += 1
  }

  for (const priority of from.priorities) {
    if (!priority || priority.done) continue
    const key = priority.text.trim().toLowerCase()
    const alreadyPriority = next.priorities.some((slot) => slot?.text.trim().toLowerCase() === key)
    if (alreadyPriority) continue
    const emptyIndex = next.priorities.findIndex((slot) => slot === null)
    if (emptyIndex >= 0) {
      const moved: PriorityItem = {
        ...priority,
        id: uid(),
        text: priority.text,
        done: false,
        hierarchyMigrated: true,
      }
        delete moved.dumpId
        delete moved.autoGoalId
        delete moved.autoText
        delete moved.autoParentLocked
      if (moved.parent && (moved.parent.scope !== 'week' || moved.parent.key !== weekStartKey(toDate))) {
        const goal = effectiveGoalId(data, { scope: 'day', key: fromDate, item: priority, rank: 0 })
        delete moved.parent
        if (goal && moved.goalMode !== 'none') { moved.goalId = goal; moved.goalMode = 'own' }
      }
      next.priorities[emptyIndex] = moved
      copied += 1
    } else if (key && !seen.has(key)) {
      next.dump.push({ id: uid(), text: priority.text, done: false })
      seen.add(key)
      copied += 1
    }
  }

  return {
    copied,
    data: {
      ...data,
      days: {
        ...data.days,
        [fromDate]: from.date ? from : emptyDay(fromDate),
        [toDate]: next,
      },
    },
  }
}
