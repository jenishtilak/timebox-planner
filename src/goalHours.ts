import type { PlannerData } from './types'

/** Minutes scheduled and completed in time boxes linked to each goal (TimeBlock.goalId). */
export function goalHours(data: PlannerData): Map<string, { scheduled: number; done: number }> {
  const map = new Map<string, { scheduled: number; done: number }>()
  for (const page of Object.values(data.days)) {
    for (const block of page.blocks) {
      if (!block.goalId) continue
      const entry = map.get(block.goalId) ?? { scheduled: 0, done: 0 }
      entry.scheduled += block.durationMinutes
      if (block.done) entry.done += block.durationMinutes
      map.set(block.goalId, entry)
    }
  }
  return map
}
