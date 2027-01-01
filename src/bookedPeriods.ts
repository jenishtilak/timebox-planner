import { allocationKey, parentAllocations } from './parentAllocation'
import { blockGoalId } from './goalNumbers'
import { getDay, getMonth, getWeek, monthKey, parseDateKey, weekStartKey } from './time'
import type { DumpItem, GoalItem, PlannerData, TimeBlock } from './types'

export type BookedBox = { date: string; block: TimeBlock }
export type BookedPeriod = { scope: 'month' | 'week' | 'day'; key: string }
type Located = { scope: 'year' | 'month' | 'week' | 'day'; key: string; goal: GoalItem | DumpItem }
type Index = {
  goals: Map<string, Located>
  direct: Map<string, BookedBox[]>
  all: Map<string, BookedBox[]>
}
const cache = new WeakMap<PlannerData, Index & { minute: number }>()

function linked(data: PlannerData, date: string, b: TimeBlock): string | undefined {
  if (b.travel || b.habitId) return undefined
  if (b.goalId) return b.goalId
  if (b.sourceKind === 'dump' && b.sourceId) return b.sourceId
  return blockGoalId(data, b, date)
}

function index(data: PlannerData): Index {
  const minute = Math.floor(Date.now() / 60000)
  const hit = cache.get(data)
  if (hit && hit.minute === minute) return hit
  const allocations = parentAllocations(data, new Date())
  const goals = new Map<string, Located>()
  for (const [scope, pages] of [['year', data.years], ['month', data.months], ['week', data.weeks]] as const) {
    for (const [key, page] of Object.entries(pages)) for (const goal of page.goals) if (!goals.has(goal.id)) goals.set(goal.id, { scope, key, goal })
  }
  for (const [key, day] of Object.entries(data.days)) for (const goal of day.dump) {
    if (goal.parentId && !goals.has(goal.id)) goals.set(goal.id, { scope: 'day', key, goal })
  }
  const direct = new Map<string, BookedBox[]>()
  const all = new Map<string, BookedBox[]>()
  const push = (map: Map<string, BookedBox[]>, id: string, entry: BookedBox) => {
    const list = map.get(id)
    if (list) list.push(entry)
    else map.set(id, [entry])
  }
  for (const [date, day] of Object.entries(data.days)) {
    for (const block of day.blocks) {
      const id = linked(data, date, block)
      if (!id) continue
      const entry = { date, block }
      push(direct, id, entry)
      const key = allocationKey(date, block.id)
      if (allocations.parentBoxes.has(key)) {
        // Count each allocated portion once along its own branch.
        const segments = allocations.byBox.get(key) ?? []
        let allocated = 0
        for (const seg of segments) {
          allocated += seg.durationMinutes
          const part = { date, block: { ...block, startMinutes: seg.startMinutes, durationMinutes: seg.durationMinutes } }
          const seen = new Set<string>()
          let cur: string | undefined = seg.goalId
          while (cur && !seen.has(cur)) {
            seen.add(cur)
            if (cur !== id) push(all, cur, part)
            cur = goals.get(cur)?.goal.parentId
            if (cur === id) break
          }
        }
        const seen = new Set<string>()
        let cur: string | undefined = id
        while (cur && !seen.has(cur)) {
          seen.add(cur)
          // Preserve the full booking on the goal that owns the parent box.
          push(all, cur, cur === id || allocated === 0 ? entry : entry)
          cur = goals.get(cur)?.goal.parentId
        }
        continue
      }
      const seen = new Set<string>()
      let cur: string | undefined = id
      while (cur && !seen.has(cur)) {
        seen.add(cur)
        push(all, cur, entry)
        cur = goals.get(cur)?.goal.parentId
      }
    }
  }
  const order = (a: BookedBox, b: BookedBox) => a.date.localeCompare(b.date) || a.block.startMinutes - b.block.startMinutes
  for (const list of direct.values()) list.sort(order)
  for (const list of all.values()) list.sort(order)
  const out = { goals, direct, all, minute }
  cache.set(data, out)
  return out
}

export function bookedBoxes(data: PlannerData, id: string, descendants = true): BookedBox[] {
  const idx = index(data)
  return (descendants ? idx.all : idx.direct).get(id) ?? []
}

export function bookedPeriod(scope: BookedPeriod['scope'], date: string): string {
  return scope === 'month' ? monthKey(date) : scope === 'week' ? weekStartKey(date) : date
}

export function bookedGroups(data: PlannerData, id: string, scope: BookedPeriod['scope']): Array<{ key: string; minutes: number; boxes: BookedBox[] }> {
  const groups = new Map<string, { key: string; minutes: number; boxes: BookedBox[] }>()
  for (const b of bookedBoxes(data, id)) {
    const key = bookedPeriod(scope, b.date)
    const g = groups.get(key) ?? { key, minutes: 0, boxes: [] }
    g.minutes += b.block.durationMinutes
    g.boxes.push(b)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key))
}

/** Move only sub-goals whose linked or allocated boxes changed. */
export function syncBookedPeriods(previous: PlannerData, data: PlannerData, force: Iterable<string> = []): PlannerData {
  const changed = new Set<string>(force)
  const before = index(previous)
  const after = index(data)
  const signature = (list?: BookedBox[]) => (list ?? []).map((x) =>
    [x.date, x.block.id, x.block.startMinutes, x.block.durationMinutes].join(':')).join('|')
  for (const id of new Set([...before.all.keys(), ...after.all.keys()])) {
    if (signature(before.all.get(id)) !== signature(after.all.get(id))) changed.add(id)
  }
  if (!changed.size) return data

  const idx = index(data)
  const old = index(previous)
  const affected = new Set<string>()
  for (const id of changed) {
    for (const source of [idx, old]) {
      let cur: string | undefined = id
      const seen = new Set<string>()
      while (cur && !seen.has(cur)) {
        seen.add(cur)
        affected.add(cur)
        cur = source.goals.get(cur)?.goal.parentId
      }
    }
  }

  let next = data
  const copy = <K extends 'days' | 'weeks' | 'months'>(key: K): PlannerData[K] => {
    if (next === data) next = { ...data }
    if (next[key] === data[key]) next[key] = { ...data[key] }
    return next[key]
  }

  for (const id of affected) {
    const l = idx.goals.get(id)
    if (!l || l.scope === 'year' || !l.goal.parentId || l.goal.done) continue
    const boxes = idx.all.get(id) ?? []
    if (!boxes.length) continue
    const target = bookedPeriod(l.scope, boxes[0]!.date)
    if (target === l.key) continue

    if (l.scope === 'month') {
      const months = copy('months')
      const from = months[l.key] ?? getMonth(next, l.key)
      const to = months[target] ?? getMonth(next, target)
      const goal = from.goals.find((g) => g.id === id)
      if (!goal) continue
      const moved = { ...goal, ...(goal.targetMonth ? { targetMonth: target } : {}) }
      months[l.key] = { ...from, goals: from.goals.filter((g) => g.id !== id) }
      months[target] = { ...to, goals: [...to.goals, moved] }
    } else if (l.scope === 'week') {
      const weeks = copy('weeks')
      const from = weeks[l.key] ?? getWeek(next, l.key)
      const to = weeks[target] ?? getWeek(next, target)
      const goal = from.goals.find((g) => g.id === id)
      if (!goal) continue
      weeks[l.key] = { ...from, goals: from.goals.filter((g) => g.id !== id) }
      weeks[target] = { ...to, goals: [...to.goals, { ...goal }] }
    } else {
      const days = copy('days')
      const from = days[l.key] ?? getDay(next, l.key)
      const to = days[target] ?? getDay(next, target)
      const goal = from.dump.find((g) => g.id === id)
      if (!goal) continue
      days[l.key] = { ...from, dump: from.dump.filter((g) => g.id !== id) }
      days[target] = { ...to, dump: [...to.dump, { ...goal }] }
    }
  }
  return next
}

function shortTime(minutes: number): { text: string; suffix: string } {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  return { text: String(h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : ''), suffix: h < 12 ? 'AM' : 'PM' }
}

export function bookedTimeLabel(date: string, start: number, duration: number): string {
  const day = parseDateKey(date).toLocaleDateString('en-US', { weekday: 'short' })
  const a = shortTime(start)
  const b = shortTime(start + duration)
  return day + ' ' + a.text + (a.suffix === b.suffix ? '' : ' ' + a.suffix) + '–' + b.text + ' ' + b.suffix
}
