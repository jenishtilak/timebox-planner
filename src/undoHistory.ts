import { canonical, collectItems, isGenerated, type ItemEntry } from './recovery'
import { emptyDay } from './time'
import type { PlannerData, PriorityItem } from './types'

// Planner state is traversed generically; commits still pass the result through normal tracking.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
type Segment = string | { id: string }
type Change =
  | { kind: 'set'; path: Segment[]; before: unknown; after: unknown; beforeIndex?: number; afterIndex?: number }
  | { kind: 'order'; path: Segment[]; before: string[]; after: string[] }

export type HistoryEntry = {
  label: string
  changes: Change[]
  before: PlannerData
  after: PlannerData
  at: number
  named: boolean
}

export const HISTORY_LIMIT = 30
const PERIODS = new Set(['days', 'weeks', 'months', 'years'])
const PRIORITIES = ['priorities', 'priorityQueue', 'priorityBacklog', 'donePriorities']
const IGNORED = new Set(['recovery', 'goalNumbers', 'version'])

const isObject = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const equal = (a: unknown, b: unknown) => a === b || (a !== undefined && b !== undefined && canonical(a) === canonical(b))

function collectionPath(path: Segment[]): boolean {
  if (path.length === 1) return ['habits', 'categories', 'recurring', 'queuedDayPriorities'].includes(String(path[0]))
  if (path.length === 2 && ['places', 'trips'].includes(String(path[0])) && path[1] === 'items') return true
  return path.length === 3 && PERIODS.has(String(path[0])) &&
    ['goals', 'dump', 'blocks', ...PRIORITIES].includes(String(path[2]))
}

function splitContainer(path: Segment[]): boolean {
  if (path.length === 0) return true
  if (path.length === 1) return ['days', 'weeks', 'months', 'years', 'settings', 'habitLog', 'places', 'trips'].includes(String(path[0]))
  if (path.length === 2 && PERIODS.has(String(path[0]))) return true
  return path.length === 2 && path[0] === 'settings' && path[1] === 'skipDays'
}

function identified(v: unknown): v is Array<Row | null> {
  if (v === undefined) return true
  if (!Array.isArray(v)) return false
  const ids = new Set<string>()
  for (const x of v) {
    if (x === null) continue
    if (!isObject(x) || typeof x.id !== 'string' || ids.has(x.id)) return false
    ids.add(x.id)
  }
  return true
}
const idsOf = (v: unknown): string[] => Array.isArray(v) ? v.flatMap((x) => isObject(x) && typeof x.id === 'string' ? [x.id] : []) : []
const byId = (v: unknown): Map<string, Row> => new Map((Array.isArray(v) ? v : []).flatMap((x) => isObject(x) ? [[String(x.id), x] as [string, Row]] : []))

export function diffPlanner(before: PlannerData, after: PlannerData): Change[] {
  const changes: Change[] = []
  const walk = (a: unknown, b: unknown, path: Segment[]) => {
    if (a === b) return
    if (path.length === 1 && IGNORED.has(String(path[0]))) return

    if (collectionPath(path) && identified(a) && identified(b)) {
      const left = byId(a), right = byId(b)
      const ai = idsOf(a), bi = idsOf(b)
      for (const id of new Set([...left.keys(), ...right.keys()])) {
        const x = left.get(id), y = right.get(id)
        if (x === y) continue
        const child = [...path, { id }]
        if (x && y) walk(x, y, child)
        else changes.push({ kind: 'set', path: child, before: x, after: y, beforeIndex: ai.indexOf(id), afterIndex: bi.indexOf(id) })
      }
      if (a === undefined || b === undefined) {
        // Preserve the original presence of an optional collection when convenient.
        if ((a === undefined || (Array.isArray(a) && a.length === 0)) &&
            (b === undefined || (Array.isArray(b) && b.length === 0))) {
          changes.push({ kind: 'set', path, before: a, after: b })
          return
        }
      }
      if (ai.join('\n') !== bi.join('\n')) changes.push({ kind: 'order', path, before: ai, after: bi })
      else if (a === undefined || b === undefined) changes.push({ kind: 'order', path, before: ai, after: bi })
      return
    }

    const bothObjects = isObject(a) && isObject(b)
    const split = splitContainer(path) &&
      (a === undefined || isObject(a)) && (b === undefined || isObject(b)) &&
      (isObject(a) || isObject(b))
    if (bothObjects || split) {
      const left = isObject(a) ? a : {}
      const right = isObject(b) ? b : {}
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        if (left[key] === undefined && right[key] === undefined) continue
        walk(left[key], right[key], [...path, key])
      }
      return
    }
    if (!equal(a, b)) changes.push({ kind: 'set', path, before: a, after: b })
  }
  walk(before, after, [])
  return changes
}

function defaultContainer(path: Segment[], child?: Segment): unknown {
  if (child !== undefined && typeof child !== 'string') return []
  if (path.length === 2 && typeof path[0] === 'string' && typeof path[1] === 'string') {
    if (path[0] === 'days') return emptyDay(path[1])
    if (path[0] === 'weeks') return { weekStart: path[1], goals: [], reviewWell: '', reviewImprove: '' }
    if (path[0] === 'months') return { month: path[1], goals: [] }
    if (path[0] === 'years') return { year: path[1], goals: [] }
  }
  if (path.length === 1 && path[0] === 'trips') return { items: [] }
  if (path.length === 1 && path[0] === 'places') return { items: [], routes: [], defaultMinutes: 0, updatedAt: 0 }
  if (collectionPath(path)) return []
  return {}
}

function updateAt(current: unknown, path: Segment[], fn: (v: unknown) => unknown, depth = 0): unknown {
  if (depth === path.length) return fn(current)
  const seg = path[depth]!
  if (typeof seg !== 'string') {
    if (!Array.isArray(current)) return current
    const index = current.findIndex((x) => isObject(x) && x.id === seg.id)
    if (index < 0) return current
    const nextItem = updateAt(current[index], path, fn, depth + 1)
    if (nextItem === current[index]) return current
    const copy = [...current]
    copy[index] = nextItem
    return copy
  }
  const obj = current === undefined ? defaultContainer(path.slice(0, depth), seg) as Row : current as Row
  if (!isObject(obj)) return current
  const childPath = path.slice(0, depth + 1)
  let old = obj[seg]
  if (old === undefined && depth + 1 < path.length) old = defaultContainer(childPath, path[depth + 1])
  const nextChild = updateAt(old, path, fn, depth + 1)
  if (nextChild === obj[seg]) return current
  const copy = { ...obj }
  if (nextChild === undefined) delete copy[seg]
  else copy[seg] = nextChild
  return copy
}

function ordered(current: unknown, target: string[]): unknown[] {
  const list = (Array.isArray(current) ? current : []).filter(Boolean) as Row[]
  const map = new Map(list.map((x) => [String(x.id), x]))
  const result: Row[] = []
  for (const id of target) {
    const item = map.get(id)
    if (item) { result.push(item); map.delete(id) }
  }
  // Keep items that arrived independently, such as changes from another device.
  list.forEach((item, index) => {
    if (map.has(String(item.id))) {
      result.splice(Math.min(index, result.length), 0, item)
      map.delete(String(item.id))
    }
  })
  return result
}

export function applyHistory(current: PlannerData, entry: HistoryEntry, direction: 'undo' | 'redo'): PlannerData {
  let next: unknown = current
  const undo = direction === 'undo'
  const affected = new Map<string, [string, string]>()
  const mark = (path: Segment[]) => {
    if (path.length >= 2 && typeof path[0] === 'string' && PERIODS.has(path[0]) && typeof path[1] === 'string') {
      affected.set(path[0] + '\n' + path[1], [path[0], path[1]])
    }
  }

  // Remove items first so moving an item between periods never leaves two copies.
  const sets = entry.changes.filter((c): c is Extract<Change, { kind: 'set' }> => c.kind === 'set')
  const rank = (c: Extract<Change, { kind: 'set' }>) => (undo ? c.before : c.after) === undefined ? 0 : 1
  for (const c of [...sets].sort((a, b) => rank(a) - rank(b))) {
    const value = undo ? c.before : c.after
    mark(c.path)
    const last = c.path.at(-1)!
    if (typeof last !== 'string') {
      const parent = c.path.slice(0, -1)
      next = updateAt(next, parent, (v) => {
        const list = Array.isArray(v) ? [...v] : []
        const index = list.findIndex((x) => isObject(x) && x.id === last.id)
        if (value === undefined) {
          if (index < 0) return v
          if (parent.at(-1) === 'priorities') list[index] = null
          else list.splice(index, 1)
          return list
        }
        if (index >= 0) list[index] = value
        else {
          const at = undo ? c.beforeIndex : c.afterIndex
          list.splice(at !== undefined && at >= 0 ? Math.min(at, list.length) : list.length, 0, value)
        }
        return list
      })
    } else {
      next = updateAt(next, c.path, () => value)
    }
  }

  for (const c of entry.changes) {
    if (c.kind !== 'order') continue
    mark(c.path)
    next = updateAt(next, c.path, (v) => {
      const result = ordered(v, undo ? c.before : c.after)
      if (c.path.at(-1) === 'priorities') {
        while (result.length < 3) result.push(null)
      }
      return result
    })
  }

  let data = next as PlannerData
  const root = structuredRoot(data)
  for (const [collection, key] of affected.values()) {
    const pages = { ...(root[collection] as Record<string, Row>) }
    const page = pages[key]
    if (!page) continue
    let copy = { ...(defaultContainer([collection, key]) as Row), ...page }
    const priorityChanged = entry.changes.some((c) => c.path[0] === collection && c.path[1] === key && PRIORITIES.includes(String(c.path[2])))
    if (priorityChanged && collection !== 'years') {
      const seen = new Set<string>()
      const active: PriorityItem[] = []
      for (const field of ['priorities', 'priorityQueue', 'priorityBacklog']) {
        for (const p of (copy[field] ?? []) as Array<PriorityItem | null>) {
          if (p && !seen.has(p.id)) { seen.add(p.id); active.push(p) }
        }
      }
      const overflow = active.slice(3)
      // Preserve backlog membership only by writing the normalized ranked queue.
      copy = { ...copy, priorities: [active[0] ?? null, active[1] ?? null, active[2] ?? null] }
      if (overflow.length || copy.priorityQueue) copy.priorityQueue = overflow
      if (copy.priorityBacklog) delete copy.priorityBacklog
      if (copy.priorities.every((p: unknown) => !p) && !copy.priorityQueue?.length && collection !== 'days') {
        const base = undo ? entry.before : entry.after
        const original = (base as unknown as Record<string, Record<string, Row>>)[collection]?.[key]
        if (!original?.priorities) delete copy.priorities
      }
    }
    pages[key] = copy
    root[collection] = pages
  }
  data = root as unknown as PlannerData

  // Keep the separate place and trip deletion lists consistent with restored items.
  const now = Date.now()
  for (const name of ['places', 'trips'] as const) {
    const book = data[name]
    if (!book || !entry.changes.some((c) => c.path[0] === name)) continue
    const present = new Set(book.items.map((x) => x.id))
    const deleted = new Set(book.deleted ?? [])
    for (const c of entry.changes) {
      if (c.kind !== 'set' || c.path[0] !== name || c.path[1] !== 'items' || c.path.length !== 3) continue
      const seg = c.path[2] as { id: string }
      if (present.has(seg.id)) deleted.delete(seg.id)
      else deleted.add(seg.id)
    }
    const changedIds = new Set(entry.changes.flatMap((c) => {
      const seg = c.path[2]
      return c.path[0] === name && c.path[1] === 'items' && seg && typeof seg !== 'string' ? [seg.id] : []
    }))
    const updated: Row = { ...book }
    if (deleted.size) updated.deleted = [...deleted]
    else delete updated.deleted
    if (name === 'trips') {
      updated.items = data.trips!.items.map((t) => changedIds.has(t.id) ? { ...t, updatedAt: Math.max(now, t.updatedAt + 1) } : t)
    } else {
      updated.updatedAt = Math.max(now, (data.places?.updatedAt ?? 0) + 1)
    }
    data = { ...data, [name]: updated } as PlannerData
  }
  if (data.settings.skipDays && Object.keys(data.settings.skipDays).length === 0) {
    const target = undo ? entry.before : entry.after
    if (target.settings.skipDays === undefined) {
      const settings = { ...data.settings }
      delete settings.skipDays
      data = { ...data, settings }
    }
  }
  return data
}

function structuredRoot(data: PlannerData): Row {
  return { ...data }
}

function short(value: unknown): string {
  const text = String(value ?? 'Untitled').replace(/\s+/g, ' ').trim() || 'Untitled'
  return text.length > 48 ? text.slice(0, 45) + '…' : text
}

function noun(e: ItemEntry): string {
  if (e.group === 'goal') return e.item.parentId ? 'sub-goal' : 'goal'
  if (e.group === 'dump') return e.item.parentId ? 'sub-goal' : 'note'
  if (e.group === 'block') return 'box'
  if (e.group === 'recurring') return 'repeating box'
  return e.group
}

function secondary(e: ItemEntry): boolean {
  return isGenerated(e) || (e.group === 'priority' && !!e.item.autoGoalId)
}

export function changeLabel(before: PlannerData, after: PlannerData, changes: Change[]): string {
  const a = collectItems(before), b = collectItems(after)
  type Delta = { kind: 'added' | 'deleted' | 'moved' | 'changed'; entry: ItemEntry; old?: ItemEntry }
  const deltas: Delta[] = []
  for (const [key, old] of a) {
    const next = b.get(key)
    if (!next) deltas.push({ kind: 'deleted', entry: old })
    else if (old.container !== next.container) deltas.push({ kind: 'moved', entry: next, old })
    else if (!equal(old.item, next.item)) deltas.push({ kind: 'changed', entry: next, old })
    else if (old.group === 'priority' && (old.field === 'donePriorities') !== (next.field === 'donePriorities')) {
      deltas.push({ kind: 'changed', entry: next, old })
    }
  }
  for (const [key, next] of b) if (!a.has(key)) deltas.push({ kind: 'added', entry: next })

  if (before.habitLog !== after.habitLog && !equal(before.habitLog, after.habitLog)) {
    for (const date of new Set([...Object.keys(before.habitLog ?? {}), ...Object.keys(after.habitLog ?? {})])) {
      const x = new Set(before.habitLog?.[date] ?? []), y = new Set(after.habitLog?.[date] ?? [])
      for (const id of new Set([...x, ...y])) {
        if (x.has(id) === y.has(id)) continue
        const habit = after.habits.find((h) => h.id === id) ?? before.habits.find((h) => h.id === id)
        if (habit && a.has('habit|' + id) && b.has('habit|' + id)) {
          return (y.has(id) ? 'Completed' : 'Reopened') + " habit '" + short(habit.name) + "'"
        }
      }
    }
  }

  const primary = deltas.filter((d) => !secondary(d.entry) && !(d.old && secondary(d.old)))
  const list = primary.length ? primary : deltas.filter((d) => !isGenerated(d.entry))
  const chosen = list.length ? list : deltas
  if (chosen.length) {
    const priority = (d: Delta) => d.entry.group === 'goal' ? 0 : d.entry.group === 'priority' ? 2 : 1
    const sorted = [...chosen].sort((x, y) => priority(x) - priority(y))
    const d = sorted[0]!
    const e = d.entry
    const title = noun(e) + " '" + short(e.item.text ?? e.item.title ?? e.item.name) + "'"
    let verb = d.kind === 'added' ? 'Added' : d.kind === 'deleted' ? 'Deleted' : d.kind === 'moved' ? 'Moved' : 'Edited'
    if (d.kind === 'changed' && d.old) {
      if (!!d.old.item.done !== !!e.item.done) verb = e.item.done ? 'Completed' : 'Reopened'
      else if (e.group === 'priority' && d.old.field !== e.field) return (e.field === 'donePriorities' ? 'Completed ' : 'Reopened ') + title
      else if (e.group === 'block' && d.old.item.startMinutes !== e.item.startMinutes) verb = 'Moved'
      if (e.group === 'priority' && (d.old.field === 'donePriorities') !== (e.field === 'donePriorities')) {
        verb = e.item.done ? 'Completed' : 'Reopened'
      }
    }
    if (chosen.length === 1) return verb + ' ' + title
    if (chosen.every((x) => x.kind === d.kind && x.kind === 'added')) {
      return 'Added ' + chosen.length + ' items'
    }
    if (chosen.every((x) => x.kind === 'deleted')) return 'Deleted ' + chosen.length + ' items'
    return verb + ' ' + title + ' (+' + (chosen.length - 1) + ' more)'
  }

  if (!equal(before.settings, after.settings)) {
    if (!equal(before.settings.skipDays, after.settings.skipDays)) return 'Changed skip days'
    return 'Changed settings'
  }
  if (changes.some((c) => PRIORITIES.includes(String(c.path[2])) && PERIODS.has(String(c.path[0])))) return 'Reordered priorities'
  if (changes.some((c) => c.path[2] === 'reviewWell' || c.path[2] === 'reviewImprove' || c.path[2] === 'aiReview')) return 'Edited weekly review'
  if (changes.some((c) => c.path[2] === 'capacity')) return 'Changed capacity settings'
  if (changes.some((c) => c.path[0] === 'places')) return 'Edited places'
  if (changes.some((c) => c.path[0] === 'trips')) return 'Edited trips'
  return 'Changed planner'
}

export class UndoHistory {
  past: HistoryEntry[] = []
  future: HistoryEntry[] = []

  record(before: PlannerData, after: PlannerData, label?: string, merge = false): boolean {
    const previous = this.past.at(-1)
    if (merge && previous && this.future.length === 0) {
      const start = previous.before
      const changes = diffPlanner(start, after)
      if (!changes.length) {
        this.past.pop()
        return true
      }
      const named = label !== undefined || previous.named
      this.past[this.past.length - 1] = {
        ...previous, after, changes, at: Date.now(), named,
        label: label ?? (previous.named ? previous.label : changeLabel(start, after, changes)),
      }
      return true
    }
    const changes = diffPlanner(before, after)
    if (!changes.length) return false
    this.past.push({
      label: label ?? changeLabel(before, after, changes),
      changes, before, after, at: Date.now(), named: label !== undefined,
    })
    if (this.past.length > HISTORY_LIMIT) this.past.splice(0, this.past.length - HISTORY_LIMIT)
    this.future = []
    return true
  }

  clear() {
    this.past = []
    this.future = []
  }
}
