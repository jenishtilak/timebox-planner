import { addDays, todayKey, weekStartKey } from './time'
import type { GoalItem, PlannerData } from './types'

export type PeriodScope = 'year' | 'month' | 'week' | 'day'
export type Destination = { scope: PeriodScope; key: string; dump?: boolean }
export type LocatedGoal = Destination & { goal: GoalItem }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function periodLabel(d: Destination): string {
  if (d.scope === 'year') return d.key
  const m = MON[Number(d.key.slice(5, 7)) - 1] ?? ''
  if (d.scope === 'month') return m + ' ' + d.key.slice(0, 4)
  const day = Number(d.key.slice(8, 10)) + ' ' + m
  const year = d.key.slice(0, 4) !== todayKey().slice(0, 4) ? ' ' + d.key.slice(0, 4) : ''
  return day + year + (d.scope === 'week' ? ' wk' : d.dump ? ' brain dump' : '')
}

export function destinationDate(d: Destination): string {
  if (d.scope === 'year') return d.key + '-01-01'
  if (d.scope === 'month') return d.key + '-01'
  return d.key
}

export function sameDestination(a: Destination, b: Destination): boolean {
  return a.scope === b.scope && a.key === b.key && !!a.dump === !!b.dump
}

const cache = new WeakMap<PlannerData, LocatedGoal[]>()

export function locatedGoals(data: PlannerData): LocatedGoal[] {
  const cached = cache.get(data)
  if (cached) return cached
  const out: LocatedGoal[] = []
  for (const [key, p] of Object.entries(data.years)) for (const goal of p.goals) out.push({ scope: 'year', key, goal })
  for (const [key, p] of Object.entries(data.months)) for (const goal of p.goals) out.push({ scope: 'month', key, goal })
  for (const [key, p] of Object.entries(data.weeks)) for (const goal of p.goals) out.push({ scope: 'week', key, goal })
  for (const [key, p] of Object.entries(data.days)) for (const goal of p.dump) {
    if (goal.parentId) out.push({ scope: 'day', key, dump: true, goal })
  }
  out.sort((a, b) => destinationDate(a).localeCompare(destinationDate(b)))
  cache.set(data, out)
  return out
}

const childCache = new WeakMap<PlannerData, Map<string, LocatedGoal[]>>()
export function childSubgoals(data: PlannerData, parentId: string): LocatedGoal[] {
  let map = childCache.get(data)
  if (!map) {
    map = new Map()
    for (const item of locatedGoals(data)) {
      const parent = item.goal.parentId
      if (!parent || parent === item.goal.id) continue
      const list = map.get(parent)
      if (list) list.push(item)
      else map.set(parent, [item])
    }
    childCache.set(data, map)
  }
  return map.get(parentId) ?? []
}

export type SubgoalTreeNode = {
  item: LocatedGoal
  children: SubgoalTreeNode[]
}

/** Recursive sub-goal tree under a parent across Month, Week, and Day periods (cycle-safe). */
export function subgoalTree(data: PlannerData, parentId: string, seen = new Set<string>([parentId])): SubgoalTreeNode[] {
  const out: SubgoalTreeNode[] = []
  for (const item of childSubgoals(data, parentId)) {
    if (seen.has(item.goal.id)) continue
    seen.add(item.goal.id)
    out.push({ item, children: subgoalTree(data, item.goal.id, seen) })
  }
  return out
}

export function flatSubgoalTree(nodes: SubgoalTreeNode[]): LocatedGoal[] {
  const out: LocatedGoal[] = []
  const walk = (list: SubgoalTreeNode[]) => {
    for (const node of list) {
      out.push(node.item)
      if (node.children.length) walk(node.children)
    }
  }
  walk(nodes)
  return out
}

export function countSubgoalTree(nodes: SubgoalTreeNode[]): { done: number; total: number } {
  const all = flatSubgoalTree(nodes)
  return { done: all.filter((c) => c.goal.done).length, total: all.length }
}

/** Later week-level sub-goals belonging to a month, including weeks that cross its boundaries. */
export function laterWeekSubgoals(data: PlannerData, month: string, today = todayKey()): LocatedGoal[] {
  const current = weekStartKey(today)
  const parents = new Set((data.months[month]?.goals ?? []).map((g) => g.id))
  const reference = month < today.slice(0, 7) ? current : month > today.slice(0, 7) ? '' : current
  return locatedGoals(data).filter((item) => {
    if (item.scope !== 'week') return false
    const overlaps = item.key <= month + '-31' && addDays(item.key, 6) >= month + '-01'
    const parentHere = !!item.goal.parentId && parents.has(item.goal.parentId)
    if (item.goal.parentId && !parentHere) {
      // A boundary week belongs to both months; prefer the month of the parent when known.
      const parentMonth = locatedGoals(data).find((g) => g.scope === 'month' && g.goal.id === item.goal.parentId)
      if (parentMonth || !overlaps) return false
    } else if (!parentHere && !overlaps) return false
    if (month < today.slice(0, 7)) return false
    return !reference || item.key > reference
  })
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return prev[b.length]!
}

function similarWord(a: string, b: string): boolean {
  if (a === b) return true
  if (/\d/.test(a) || /\d/.test(b)) return false
  const min = Math.min(a.length, b.length)
  if (min < 4) return false
  if ((a.length <= b.length && b.startsWith(a) && b.length - a.length <= 3) ||
      (b.length < a.length && a.startsWith(b) && a.length - b.length <= 3)) return true
  const max = Math.max(a.length, b.length)
  return distance(a, b) <= (max >= 8 ? 3 : max >= 5 ? 2 : 1)
}

const STOP = new Set(['a', 'an', 'the', 'to', 'and', 'for', 'of', 'in', 'on', 'with', 'my'])

export function nearDuplicate(a: string, b: string): boolean {
  const x = normalize(a), y = normalize(b)
  if (!x || !y) return false
  if (x === y) return true
  const nx = x.match(/\d+/g)?.join(',') ?? ''
  const ny = y.match(/\d+/g)?.join(',') ?? ''
  if (nx !== ny) return false
  const tx = x.split(' ').filter((t) => !STOP.has(t))
  const ty = y.split(' ').filter((t) => !STOP.has(t))
  if (!tx.length || !ty.length) return false
  const [small, large] = tx.length <= ty.length ? [tx, ty] : [ty, tx]
  const used = new Set<number>()
  let matches = 0
  for (const t of small) {
    const i = large.findIndex((u, index) => !used.has(index) && similarWord(t, u))
    if (i >= 0) { used.add(i); matches++ }
  }
  if (small.length >= 2 && matches === small.length) return true
  if (matches >= 1 && (2 * matches) / (tx.length + ty.length) >= 0.75) return true
  const max = Math.max(x.length, y.length)
  return max >= 8 && distance(x, y) / max <= 0.18
}

export type DuplicateWarning = { text: string; period?: string; inPreview?: boolean }

export function duplicateWarnings(
  data: PlannerData,
  parentId: string | undefined,
  text: string,
  preview: string[] = [],
): DuplicateWarning[] {
  if (!text.trim()) return []
  const out: DuplicateWarning[] = []
  const existing = parentId
    ? childSubgoals(data, parentId)
    : locatedGoals(data).filter((g) => g.scope === 'year' && !g.goal.parentId)
  for (const item of existing) {
    if (nearDuplicate(text, item.goal.text)) out.push({ text: item.goal.text, period: periodLabel(item) })
  }
  for (const other of preview) if (nearDuplicate(text, other)) out.push({ text: other, inPreview: true })
  return out
}

export type ApplySkipped = { text: string; reason: string }
export type ApplyResult = {
  kind: 'breakdown' | 'timebox'
  added: number
  destinations: Destination[]
  skipped: ApplySkipped[]
}

let latest: ApplyResult | null = null
const listeners = new Set<() => void>()
export function publishApplyResult(result: ApplyResult | null) {
  latest = result
  for (const l of listeners) l()
}
export function subscribeApplyResult(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
export function getApplyResult() { return latest }

export function uniqueDestinations(list: Destination[]): Destination[] {
  const out: Destination[] = []
  for (const d of list) if (!out.some((x) => sameDestination(x, d))) out.push({ scope: d.scope, key: d.key, ...(d.dump ? { dump: true } : {}) })
  return out
}
