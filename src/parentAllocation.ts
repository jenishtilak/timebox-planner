import { effectiveGoalId } from './priorityHierarchy'
import { blockGoalId, goalNumber } from './goalNumbers'
import { rankedPriorities } from './completedPriorities'
import { addDays, daysInMonth, monthKey, todayKey, weekStartKey } from './time'
import type { GoalItem, PlannerData, TimeBlock } from './types'

export type AllocationSegment = {
  goalId: string
  parentId: string
  boxId: string
  date: string
  startMinutes: number
  durationMinutes: number
  rank: number
  queued: boolean
  fromMinutes: number
  toMinutes: number
  totalMinutes: number
  done: boolean
}

export type AllocationStatus = {
  goalId: string
  parentId: string
  rootId: string
  totalMinutes: number
  allocatedMinutes: number
  remainingMinutes: number
  deadline: string
  beforeDeadlineMinutes: number
  shortfallMinutes: number
}

export type ParentAllocation = {
  byBox: Map<string, AllocationSegment[]>
  byGoal: Map<string, AllocationSegment[]>
  status: Map<string, AllocationStatus>
  parentBoxes: Set<string>
  roots: Map<string, string>
}

const levels = { high: 0, medium: 1, low: 2 }
const cache = new WeakMap<PlannerData, { minute: number; value: ParentAllocation }>()
export const allocationKey = (date: string, id: string) => date + '|' + id

export function parentAllocations(data: PlannerData, now = new Date()): ParentAllocation {
  const minute = Math.floor(now.getTime() / 60000)
  const hit = cache.get(data)
  if (hit?.minute === minute) return hit.value

  type Located = { goal: GoalItem; scope: 'year' | 'month' | 'week' | 'day'; key: string }
  const goals = new Map<string, Located>()
  for (const [scope, pages] of [['year', data.years], ['month', data.months], ['week', data.weeks]] as const) {
    for (const [key, page] of Object.entries(pages)) for (const goal of page.goals) if (!goals.has(goal.id)) goals.set(goal.id, { scope, key, goal })
  }
  for (const [key, day] of Object.entries(data.days)) for (const g of day.dump) {
    if (g.parentId && !goals.has(g.id)) goals.set(g.id, { goal: g, scope: 'day', key })
  }
  const children = new Map<string, string[]>()
  for (const [id, l] of goals) {
    const p = l.goal.parentId
    if (p && p !== id && goals.has(p)) children.set(p, [...(children.get(p) ?? []), id])
  }
  const rootOf = (id: string) => {
    const seen = new Set<string>()
    let cur = id
    while (!seen.has(cur)) {
      seen.add(cur)
      const p = goals.get(cur)?.goal.parentId
      if (!p || !goals.has(p) || seen.has(p)) break
      cur = p
    }
    return cur
  }
  const isBelow = (id: string, parent: string) => {
    let cur = goals.get(id)?.goal.parentId
    const seen = new Set<string>()
    while (cur && !seen.has(cur)) {
      if (cur === parent) return true
      seen.add(cur)
      cur = goals.get(cur)?.goal.parentId
    }
    return false
  }

  const today = todayKey(now)
  const nowMinute = now.getHours() * 60 + now.getMinutes()
  const result: ParentAllocation = { byBox: new Map(), byGoal: new Map(), status: new Map(), parentBoxes: new Set(), roots: new Map() }

  type QueueRank = { rank: number; scope: 'day' | 'week' | 'month'; key: string; relevance: number }
  const queues = new Map<string, QueueRank[]>()
  for (const scope of ['month', 'week', 'day'] as const) {
    const pages = scope === 'month' ? data.months : scope === 'week' ? data.weeks : data.days
    for (const [key, page] of Object.entries(pages)) {
      rankedPriorities(page).forEach((item, i) => {
        if (item.done) return
        const id = item.autoGoalId ?? effectiveGoalId(data, { scope, key, item, rank: i + 1 })
        if (!id || !goals.has(id)) return
        const g = goals.get(id)!
        const current = scope === 'month' ? monthKey(today) : scope === 'week' ? weekStartKey(today) : today
        const relevance = g.scope === scope && g.key === key ? 0
          : key === current && g.scope === scope ? 1
          : g.scope === scope && key >= current ? 2
          : key === current ? 3
          : key >= current ? 4 : 5
        queues.set(id, [...(queues.get(id) ?? []), { rank: i + 1, scope, key, relevance }])
      })
    }
  }
  for (const list of queues.values()) list.sort((a, b) => a.relevance - b.relevance || a.key.localeCompare(b.key) || a.rank - b.rank)

  const deadline = (id: string): string => {
    const l = goals.get(id)!
    if (l.goal.targetMonth) return daysInMonth(l.goal.targetMonth).at(-1)!
    if (l.scope === 'month') return daysInMonth(l.key).at(-1)!
    if (l.scope === 'week') return addDays(l.key, 6)
    if (l.scope === 'day') return l.key
    return l.key + '-12-31'
  }
  const compare = (a: string, b: string): number => {
    const qa = queues.get(a)?.[0]
    const qb = queues.get(b)?.[0]
    if (qa && qb) {
      if (qa.rank !== qb.rank) return qa.rank - qb.rank
      if (qa.key !== qb.key && qa.scope === qb.scope) return qa.key.localeCompare(qb.key)
    } else if (qa) return -1
    else if (qb) return 1
    const ga = goals.get(a)!.goal, gb = goals.get(b)!.goal
    return levels[ga.priority ?? 'medium'] - levels[gb.priority ?? 'medium'] ||
      deadline(a).localeCompare(deadline(b)) ||
      (goalNumber(data, a) ?? '').localeCompare(goalNumber(data, b) ?? '', undefined, { numeric: true })
  }

  type Box = { date: string; block: TimeBlock; goal: string }
  const boxes: Box[] = []
  for (const [date, day] of Object.entries(data.days)) for (const block of day.blocks) {
    if (block.travel || block.habitId) continue
    const goal = blockGoalId(data, block, date) ?? (block.sourceKind === 'dump' ? block.sourceId : undefined)
    if (goal && goals.has(goal)) boxes.push({ date, block, goal })
  }
  boxes.sort((a, b) => a.date.localeCompare(b.date) || a.block.startMinutes - b.block.startMinutes)

  const parentBoxes = boxes.filter((b) => (children.get(b.goal)?.length ?? 0) > 0)
  const activeRoots = new Set(parentBoxes.map((b) => rootOf(b.goal)))

  type Work = {
    id: string
    total: number
    used: number
    done: boolean
    segments: AllocationSegment[]
  }
  const work = new Map<string, Work>()

  for (const root of activeRoots) {
    const ordered: string[] = []
    const seen = new Set<string>()
    const walk = (id: string) => {
      if (seen.has(id)) return
      seen.add(id)
      const kids = [...(children.get(id) ?? [])].sort(compare)
      if (!kids.length && id !== root) ordered.push(id)
      for (const k of kids) walk(k)
    }
    walk(root)

    for (const id of ordered) {
      const l = goals.get(id)!
      let done = l.goal.done
      let p = l.goal.parentId
      const ancestors = new Set<string>()
      while (p && !ancestors.has(p)) {
        ancestors.add(p)
        done ||= !!goals.get(p)?.goal.done
        p = goals.get(p)?.goal.parentId
      }
      const direct = boxes.filter((b) => b.goal === id && (b.block.done || b.date > today ||
        (b.date === today && b.block.startMinutes + b.block.durationMinutes > nowMinute)))
      const total = l.goal.estimatedHours ? Math.round(l.goal.estimatedHours * 60) : 60
      const used = Math.min(total, direct.reduce((s, b) => s + b.block.durationMinutes, 0))
      work.set(id, { id, total, used, done, segments: [] })
      result.roots.set(id, root)
    }

    const own = parentBoxes.filter((b) => rootOf(b.goal) === root)
    // Historical completed boxes retain progress; unfinished past boxes are skipped.
    for (const b of own) {
      const key = allocationKey(b.date, b.block.id)
      result.parentBoxes.add(key)
      const segments: AllocationSegment[] = []
      result.byBox.set(key, segments)
      const missed = !b.block.done && (b.date < today || (b.date === today && b.block.startMinutes + b.block.durationMinutes <= nowMinute))
      const skipped = data.settings.skipDays?.[b.date]
      if (missed || (!b.block.done && skipped)) continue
      let left = b.block.durationMinutes
      let cursor = b.block.startMinutes
      // Each box uses one relevant queue, preferring a queue the user has reordered.
      const candidates = ordered.filter((id) => isBelow(id, b.goal) &&
        (!work.get(id)!.done || b.block.done) && work.get(id)!.used < work.get(id)!.total)
      type Q = { scope: 'day' | 'week' | 'month'; key: string }
      const relevant: Q[] = [
        { scope: 'week', key: weekStartKey(b.date) },
        { scope: 'day', key: b.date },
        { scope: 'month', key: monthKey(b.date) },
      ]
      const entry = (id: string, q: Q): QueueRank | undefined =>
        queues.get(id)?.find((x) => x.scope === q.scope && x.key === q.key)
      const inherited = (id: string, q: Q): QueueRank | undefined => {
        let cur: string | undefined = id
        const visited = new Set<string>()
        while (cur && cur !== b.goal && !visited.has(cur)) {
          const found = entry(cur, q)
          if (found) return found
          visited.add(cur)
          cur = goals.get(cur)?.goal.parentId
        }
        return undefined
      }
      const manual = (q: Q): boolean => {
        const page = q.scope === 'day' ? data.days[q.key] : q.scope === 'week' ? data.weeks[q.key] : data.months[q.key]
        return !!page?.autoPriorities?.manualOrder
      }
      const scored = relevant.map((q, i) => {
        const direct = candidates.filter((id) => entry(id, q)).length
        const covered = candidates.filter((id) => inherited(id, q)).length
        return { q, i, direct, covered, manual: manual(q) }
      }).filter((x) => x.covered > 0)
      scored.sort((a, c) => Number(c.manual) - Number(a.manual) ||
        Number(c.direct > 0) - Number(a.direct > 0) ||
        c.direct - a.direct || c.covered - a.covered ||
        (a.manual && c.manual
          ? ['day', 'week', 'month'].indexOf(a.q.scope) - ['day', 'week', 'month'].indexOf(c.q.scope)
          : a.i - c.i))
      const primary = scored[0]?.q
      const chosen = new Map<string, { rank: number; group: number }>()
      for (const id of candidates) {
        const first = primary ? inherited(id, primary) : undefined
        if (first) { chosen.set(id, { rank: first.rank, group: 0 }); continue }
        const other = relevant.map((q) => entry(id, q)).find(Boolean) ?? queues.get(id)?.[0]
        if (other) chosen.set(id, { rank: other.rank, group: 1 })
      }
      const secondary = (id: string): number => {
        for (const q of relevant) {
          if (q === primary) continue
          const e = entry(id, q)
          if (e) return e.rank
        }
        return Number.MAX_SAFE_INTEGER
      }
      const fallback = (a: string, c: string): number => {
        const ga = goals.get(a)!.goal, gc = goals.get(c)!.goal
        return levels[ga.priority ?? 'medium'] - levels[gc.priority ?? 'medium'] ||
          deadline(a).localeCompare(deadline(c)) ||
          (goalNumber(data, a) ?? '').localeCompare(goalNumber(data, c) ?? '', undefined, { numeric: true })
      }
      candidates.sort((a, c) => {
        const qa = chosen.get(a), qc = chosen.get(c)
        if (qa && qc) return qa.group - qc.group || qa.rank - qc.rank || secondary(a) - secondary(c)
        if (qa) return -1
        if (qc) return 1
        return fallback(a, c)
      })
      for (const id of candidates) {
        if (left <= 0) break
        const w = work.get(id)!
        if (!isBelow(id, b.goal)) continue
        if (w.done && !b.block.done) continue
        const take = Math.min(left, Math.max(0, w.total - w.used))
        if (take <= 0) continue
        const q = chosen.get(id)
        const segment: AllocationSegment = {
          goalId: id, parentId: b.goal, boxId: b.block.id, date: b.date,
          startMinutes: cursor, durationMinutes: take,
          rank: q?.rank ?? candidates.indexOf(id) + 1, queued: !!q,
          fromMinutes: w.used, toMinutes: w.used + take, totalMinutes: w.total,
          done: b.block.done,
        }
        segments.push(segment)
        w.segments.push(segment)
        result.byGoal.set(id, [...(result.byGoal.get(id) ?? []), segment])
        w.used += take
        cursor += take
        left -= take
      }
    }

    for (const id of ordered) {
      const w = work.get(id)!
      // Health target should reflect the user's target, not repeatedly shift with allocation.
      const l = goals.get(id)!
      let due = deadline(id)
      for (let p = l.goal.parentId; p; ) {
        const ancestor = goals.get(p)
        if (!ancestor) break
        if (ancestor.goal.targetMonth) {
          const end = daysInMonth(ancestor.goal.targetMonth).at(-1)!
          if (end < due) due = end
          break
        }
        const parent = ancestor.goal.parentId
        if (!parent || parent === p) break
        p = parent
      }
      const direct = boxes.filter((b) => b.goal === id && (b.block.done || b.date > today ||
        (b.date === today && b.block.startMinutes + b.block.durationMinutes > nowMinute)) && b.date <= due)
        .reduce((s, b) => s + b.block.durationMinutes, 0)
      const before = Math.min(w.total, direct + w.segments.filter((s) => s.date <= due).reduce((s, x) => s + x.durationMinutes, 0))
      result.status.set(id, {
        goalId: id, parentId: l.goal.parentId ?? root, rootId: root,
        totalMinutes: w.total, allocatedMinutes: w.used,
        remainingMinutes: w.done ? 0 : Math.max(0, w.total - w.used),
        deadline: due, beforeDeadlineMinutes: before,
        shortfallMinutes: w.done ? 0 : Math.max(0, w.total - before),
      })
    }
  }
  cache.set(data, { minute, value: result })
  return result
}

/** Parent box for an ancestor of this goal, if that parent's time is shared by its sub-goals. */
export function sharedParentFor(data: PlannerData, goalId: string, now = new Date()): string | undefined {
  return parentAllocations(data, now).roots.get(goalId)
}
