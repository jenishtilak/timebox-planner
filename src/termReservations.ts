import type { GoalItem, PlannerData } from './types'

export function reservationRows(data: PlannerData): Array<{ goal: GoalItem; month: string; week: string; date: string; minutes: number; categoryId?: string }> {
  const out: Array<{ goal: GoalItem; month: string; week: string; date: string; minutes: number; categoryId?: string }> = []
  let catalog: Map<string, GoalItem> | undefined
  for (const pages of [data.years, data.months, data.weeks]) {
    for (const page of Object.values(pages ?? {})) for (const goal of page.goals as GoalItem[]) {
      if (!goal.termPlan || goal.done || !goal.termPlan.reservations.length) continue
      let categoryId = goal.categoryId
      if (!categoryId && goal.parentId) {
        if (!catalog) {
          catalog = new Map([...Object.values(data.years), ...Object.values(data.months), ...Object.values(data.weeks)]
            .flatMap((p) => p.goals).map((g) => [g.id, g]))
        }
        const seen = new Set<string>([goal.id])
        let p: string | undefined = goal.parentId
        while (p && !seen.has(p)) {
          seen.add(p)
          const parent = catalog.get(p)
          if (parent?.categoryId) { categoryId = parent.categoryId; break }
          p = parent?.parentId
        }
      }
      for (const r of goal.termPlan.reservations) out.push({ goal, ...r, ...(categoryId ? { categoryId } : {}) })
    }
  }
  return out
}
