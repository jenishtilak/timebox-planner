import { canonical, collectItems, enforceTombstones, mergeRecovery, type ItemEntry, type RecoveryBook } from '../recovery'
import { defaultData } from '../time'
import type { PlannerData } from '../types'
import type { ItemTimes } from './types'

// Records contain heterogeneous planner values.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

const obj = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const primitive = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v)

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  return canonical(a) === canonical(b)
}

function identified(v: unknown): boolean {
  if (!Array.isArray(v)) return false
  const ids = new Set<string>()
  for (const x of v) {
    if (x === null) continue
    if (!obj(x) || typeof x.id !== 'string' || ids.has(x.id)) return false
    ids.add(x.id)
  }
  return true
}

function hash(v: unknown): string {
  const s = canonical(v)
  let a = 2166136261, b = 5381
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619)
    b = Math.imul(b, 33) ^ s.charCodeAt(i)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

const ids = (v: unknown): string[] => Array.isArray(v) ? v.flatMap((x) => obj(x) && typeof x.id === 'string' ? [x.id] : []) : []

/** Merge independent changes since the last synchronized version. */
export function threeWay(base: unknown, local: unknown, remote: unknown, localWins: boolean, field = '', onConflict?: () => void): unknown {
  if (same(local, remote)) return local
  if (same(local, base)) return remote
  if (same(remote, base)) return local
  const primary = localWins ? local : remote
  const secondary = localWins ? remote : local

  if (obj(local) && obj(remote) && (obj(base) || base === undefined)) {
    const b = obj(base) ? base : {}
    const out: Row = {}
    for (const key of new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(b)])) {
      if (key === '__proto__') continue
      const value = threeWay(b[key], local[key], remote[key], localWins, key, onConflict)
      if (value !== undefined) out[key] = value
    }
    return out
  }

  if (Array.isArray(local) && Array.isArray(remote) && (Array.isArray(base) || base === undefined)) {
    const b: unknown[] = Array.isArray(base) ? base : []
    const hasIds = [...local, ...remote, ...b].some((x) => obj(x) && typeof x.id === 'string')
    if (hasIds && identified(local) && identified(remote) && identified(b)) {
      const map = (v: unknown[]) => new Map(v.filter(obj).map((x) => [String(x.id), x]))
      const lm = map(local), rm = map(remote), bm = map(b)
      const localChangedOrder = !same(ids(local), ids(b))
      const remoteChangedOrder = !same(ids(remote), ids(b))
      const order = localChangedOrder !== remoteChangedOrder ? (localChangedOrder ? local : remote) : primary as unknown[]
      const other = order === local ? remote : local
      const out: unknown[] = []
      for (const id of new Set([...ids(order), ...ids(other)])) {
        const l = lm.get(id), r = rm.get(id), old = bm.get(id)
        if (l && r) out.push(threeWay(old, l, r, localWins, field, onConflict))
        else if (l) {
          if (!old || !same(l, old)) out.push(l)
        } else if (r) {
          if (!old || !same(r, old)) out.push(r)
        }
      }
      return out
    }
    if ([...local, ...remote, ...b].every(primitive) || field === 'chat') {
      const k = (v: unknown) => canonical(v)
      const lm = new Map(local.map((v) => [k(v), v]))
      const rm = new Map(remote.map((v) => [k(v), v]))
      const bm = new Set(b.map(k))
      const out: unknown[] = []
      for (const key of new Set([...(primary as unknown[]).map(k), ...(secondary as unknown[]).map(k)])) {
        if (lm.has(key) && rm.has(key)) out.push(lm.get(key))
        else if (!bm.has(key)) out.push(lm.has(key) ? lm.get(key) : rm.get(key))
      }
      return out
    }
  }
  onConflict?.()
  return primary
}

const PERIODS: Record<string, string> = { day: 'days', week: 'weeks', month: 'months', year: 'years' }
const PERIOD_FIELDS = ['goals', 'dump', 'blocks', 'priorities', 'priorityQueue', 'priorityBacklog', 'donePriorities']

function period(key: string): [string, string] | undefined {
  const i = key.indexOf(':')
  if (i < 0) return undefined
  const name = PERIODS[key.slice(0, i)]
  return name ? [name, key.slice(i + 1)] : undefined
}

function record(data: PlannerData, key: string): unknown {
  const d = data as unknown as Row
  if (key.startsWith('habitLog:')) return data.habitLog[key.slice(9)]
  const p = period(key)
  return p ? d[p[0]][p[1]] : d[key]
}

function setRecord(data: PlannerData, key: string, value: unknown): void {
  const d = data as unknown as Row
  if (key.startsWith('habitLog:')) {
    d.habitLog = { ...d.habitLog, [key.slice(9)]: value }
    return
  }
  const p = period(key)
  if (p) d[p[0]] = { ...d[p[0]], [p[1]]: value }
  else d[key] = value
}

export function plannerFromBases(bases: Map<string, unknown>): PlannerData {
  const data = defaultData()
  data.categories = []
  data.habits = []
  for (const [key, value] of bases) if (key !== 'recovery' && value !== undefined) setRecord(data, key, value)
  return data
}

/** Extract identified items from one stored record, preserving their IDs across priority collections. */
export function itemsInRecord(key: string, value: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>()
  const add = (group: string, field: string, values: unknown) => {
    if (!Array.isArray(values)) return
    for (const item of values) {
      if (obj(item) && typeof item.id === 'string') out.set(group + '|' + item.id, { field, item })
    }
  }
  if (['habits', 'categories', 'recurring'].includes(key)) {
    add(key === 'habits' ? 'habit' : key === 'categories' ? 'category' : 'recurring', key, value)
  } else if ((key === 'places' || key === 'trips') && obj(value)) {
    add(key === 'places' ? 'place' : 'trip', 'items', value.items)
  } else if (period(key) && obj(value)) {
    for (const field of PERIOD_FIELDS) {
      const group = field === 'goals' ? 'goal' : field === 'dump' ? 'dump' : field === 'blocks' ? 'block' : 'priority'
      add(group, field, value[field])
    }
  }
  return out
}

export function changedItemTimes(key: string, before: unknown, after: unknown, previous: ItemTimes | undefined, at: number): ItemTimes | undefined {
  const a = itemsInRecord(key, before), b = itemsInRecord(key, after)
  if (!a.size && !b.size) return previous
  const out: ItemTimes = { ...previous }
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    if (!same(a.get(id), b.get(id))) out[id] = at
  }
  return out
}

function holder(data: PlannerData, container: string): Row | undefined {
  if (container === 'habits' || container === 'categories' || container === 'recurring') return data as unknown as Row
  const value = record(data, container)
  return obj(value) ? value : undefined
}

function setCollection(data: PlannerData, container: string, field: string, value: unknown[] | undefined, fallback?: PlannerData): void {
  if (['habits', 'categories', 'recurring'].includes(container)) {
    (data as unknown as Row)[field] = value ?? []
    return
  }
  const current = holder(data, container) ?? (fallback ? holder(fallback, container) : undefined)
  if (!current) return
  const copy = { ...current }
  if (value === undefined) delete copy[field]
  else copy[field] = value
  setRecord(data, container, copy)
}

function collectionFields(data: PlannerData): Map<string, { container: string; field: string }> {
  const out = new Map<string, { container: string; field: string }>()
  const add = (container: string, field: string) => out.set(container + '\n' + field, { container, field })
  for (const [kind, name] of Object.entries(PERIODS)) {
    for (const key of Object.keys((data as unknown as Row)[name] ?? {})) {
      for (const field of PERIOD_FIELDS) add(kind + ':' + key, field)
    }
  }
  for (const name of ['habits', 'categories', 'recurring']) add(name, name)
  if (data.places) add('places', 'items')
  if (data.trips) add('trips', 'items')
  return out
}

export function newestIsLocal(localTime: number, remoteTime: number, local: unknown, remote: unknown): boolean {
  if (localTime !== remoteTime) return localTime > remoteTime
  return canonical(local ?? null) >= canonical(remote ?? null)
}

export type MergeBasesOptions = {
  legacy: PlannerData
  local: PlannerData
  remote: PlannerData
  bases: Map<string, unknown>
  localTimes: Map<string, { updatedAt: number; itemTimes?: ItemTimes }>
  remoteTimes: Map<string, { updatedAt: number; itemTimes?: ItemTimes }>
  now: number
}

/** Keep the existing merge's recovery rules, while merging each item against its last synced value. */
export function mergeWithBases(options: MergeBasesOptions): { data: PlannerData; conflicts: RecoveryBook } {
  const { legacy, local, remote, bases, localTimes, remoteTimes, now } = options
  const conflicts: RecoveryBook = {}
  if (!bases.size) return { data: legacy, conflicts }

  const baseData = plannerFromBases(bases)
  const li = collectItems(local), ri = collectItems(remote), bi = collectItems(baseData)
  const result: PlannerData = { ...legacy }
  const candidates = new Map<string, unknown>()

  const itemTime = (side: Map<string, { updatedAt: number; itemTimes?: ItemTimes }>, entry: ItemEntry): number => {
    const info = side.get(entry.container)
    return info?.itemTimes?.[entry.key] ?? info?.updatedAt ?? 0
  }
  const wins = (l: ItemEntry, r: ItemEntry) =>
    newestIsLocal(itemTime(localTimes, l), itemTime(remoteTimes, r), { container: l.container, field: l.field, item: l.item }, { container: r.container, field: r.field, item: r.item })

  const saveConflict = (loser: ItemEntry, a: unknown, b: unknown) => {
    const id = loser.id + '-conflict-' + hash([loser.key, [canonical(a ?? null), canonical(b ?? null)].sort()])
    const key = loser.group + '|' + id
    if (legacy.recovery?.[key]) return
    conflicts[key] = {
      key,
      at: now,
      deleted: true,
      entry: { key, group: loser.group, id, container: loser.container, field: loser.field, item: { ...loser.item, id } },
    }
  }

  for (const [key, base] of bases) {
    if (key === 'recovery') continue
    const l = record(local, key), r = record(remote, key), previous = record(legacy, key)
    if (l === undefined || r === undefined || previous === undefined) continue
    let lv = l, rv = r
    if (key === 'settings') {
      lv = { ...(l as Row) }; rv = { ...(r as Row) }
      delete (lv as Row).nvidiaProxyUrl
      delete (rv as Row).nvidiaProxyUrl
    }
    const localWins = newestIsLocal(localTimes.get(key)?.updatedAt ?? 0, remoteTimes.get(key)?.updatedAt ?? 0, lv, rv)
    const value = threeWay(base, lv, rv, localWins, key)
    candidates.set(key, value)

    const name = key
    if (name === 'habits' || name === 'categories' || name === 'recurring') continue
    if (obj(value) && obj(previous)) {
      const next: Row = { ...value }
      const fields = period(key) ? PERIOD_FIELDS : key === 'places' || key === 'trips' ? ['items', 'deleted'] : []
      for (const field of fields) {
        if (previous[field] !== undefined) next[field] = previous[field]
        else delete next[field]
      }
      if (key === 'settings') next.nvidiaProxyUrl = local.settings.nvidiaProxyUrl
      if (key === 'places') {
        if (previous.routes !== undefined) next.routes = previous.routes
      }
      setRecord(result, key, next)
    } else {
      setRecord(result, key, value)
    }
  }

  const desired = new Map<string, ItemEntry>()
  for (const [key, entry] of collectItems(legacy)) {
    const l = li.get(key), r = ri.get(key), b = bi.get(key)
    let next = entry
    if (l && r && b && !same({ c: l.container, f: l.field, i: l.item }, { c: r.container, f: r.field, i: r.item })) {
      const localWins = wins(l, r)
      let conflict = false
      const item = threeWay(b.item, l.item, r.item, localWins, '', () => { conflict = true }) as Row
      const location = (e: ItemEntry) => e.container + '\n' + e.field
      let place = entry
      if (location(l) === location(r)) place = l
      else if (location(l) === location(b)) place = r
      else if (location(r) === location(b)) place = l
      else {
        place = localWins ? l : r
        conflict = true
      }
      next = { ...entry, container: place.container, field: place.field, item }
      if (conflict && !entry.item.autoHabit && !entry.item.travel?.auto) {
        saveConflict(localWins ? r : l, l.item, r.item)
      }
    }
    desired.set(key, next)
  }

  // Deletion wins, but an edit made concurrently with that deletion goes to Trash.
  for (const [key, marker] of Object.entries(legacy.recovery ?? {})) {
    if (!marker.deleted || desired.has(key)) continue
    const b = bi.get(key)
    if (!b) continue
    for (const surviving of [li.get(key), ri.get(key)]) {
      if (surviving && !same(surviving.item, b.item) && !marker.automatic) {
        saveConflict(surviving, surviving.item, { deleted: true, at: marker.at })
      }
    }
  }

  // Rebuild collections from the desired item locations. Preserve metadata from the legacy merge.
  const collections = collectionFields(legacy)
  for (const data of [local, remote, baseData]) {
    for (const [k, c] of collectionFields(data)) if (!collections.has(k)) collections.set(k, c)
  }
  const byCollection = new Map<string, Map<string, ItemEntry>>()
  for (const e of desired.values()) {
    const k = e.container + '\n' + e.field
    if (!byCollection.has(k)) byCollection.set(k, new Map())
    byCollection.get(k)!.set(e.id, e)
  }

  const groupFor = (container: string, field: string) => {
    if (container === 'habits') return 'habit'
    if (container === 'categories') return 'category'
    if (container === 'recurring') return 'recurring'
    if (container === 'places') return 'place'
    if (container === 'trips') return 'trip'
    if (field === 'goals') return 'goal'
    if (field === 'dump') return 'dump'
    if (field === 'blocks') return 'block'
    return 'priority'
  }

  for (const [k, c] of collections) {
    const oldHolder = holder(legacy, c.container)
    const old = oldHolder?.[c.field]
    const entries = byCollection.get(k) ?? new Map<string, ItemEntry>()
    if (!Array.isArray(old) && !entries.size) continue
    const oldValues: unknown[] = Array.isArray(old) ? old : []

    const candidateHolder = candidates.has(c.container)
      ? (['habits', 'categories', 'recurring'].includes(c.container) ? { [c.field]: candidates.get(c.container) } : candidates.get(c.container))
      : undefined
    const candidate = obj(candidateHolder) && Array.isArray(candidateHolder[c.field]) ? candidateHolder[c.field] as unknown[] : oldValues

    const used = new Set<string>()
    const group = groupFor(c.container, c.field)
    const fixed = c.field === 'priorities'
    let values: unknown[]

    const take = (v: unknown): unknown => {
      if (!obj(v) || typeof v.id !== 'string') return fixed ? null : undefined
      const e = entries.get(v.id)
      if (e && !used.has(v.id)) {
        used.add(v.id)
        return same(v, e.item) ? v : e.item
      }
      // Preserve pre-existing duplicate entries only in their original collection.
      return undefined
    }

    if (fixed) {
      // Keep slot positions from the side whose ordering the three-way merge retained.
      values = candidate.map((v) => {
        const x = take(v)
        return x === undefined ? null : x
      })
      for (const e of entries.values()) {
        if (used.has(e.id)) continue
        const oldIndex = oldValues.findIndex((v) => obj(v) && v.id === e.id)
        let index = oldIndex >= 0 && (values[oldIndex] === null || values[oldIndex] === undefined) ? oldIndex : values.findIndex((v) => v === null)
        if (index < 0) {
          if (values.length < 3) { values.push(e.item); used.add(e.id); continue }
          index = -1
        }
        if (index >= 0) {
          values[index] = e.item
          used.add(e.id)
        }
      }
      const overflow = [...entries.values()].filter((e) => !used.has(e.id))
      setCollection(result, c.container, c.field, values, legacy)
      for (const e of overflow) {
        const h = holder(result, c.container)
        if (h) setCollection(result, c.container, 'priorityQueue', [...(Array.isArray(h.priorityQueue) ? h.priorityQueue : []), e.item], legacy)
      }
      continue
    } else {
      values = []
      for (const v of [...candidate, ...oldValues]) {
        const x = take(v)
        if (x !== undefined) values.push(x)
        else if (!obj(v) && oldValues.includes(v) && !values.includes(v) && v !== null) values.push(v)
      }
      for (const e of entries.values()) if (!used.has(e.id)) { values.push(e.item); used.add(e.id) }
    }

    // Duplicate item IDs are unusual; retain any duplicates that the existing merge kept.
    for (const v of oldValues) {
      if (obj(v) && typeof v.id === 'string' && !values.some((x) => obj(x) && x.id === v.id)) {
        const e = desired.get(group + '|' + v.id)
        if (!e) values.push(v)
      }
    }

    if (c.field === 'priorityQueue') {
      const h = holder(result, c.container)
      const prior = Array.isArray(h?.priorityQueue) ? h.priorityQueue as unknown[] : []
      for (const v of prior) {
        if (obj(v) && typeof v.id === 'string' && entries.has(v.id) && !values.some((x) => obj(x) && x.id === v.id)) values.push(v)
      }
      // Overflow moved here from priority slots belongs to a different desired field,
      // but must remain available.
      for (const v of prior) {
        if (obj(v) && typeof v.id === 'string') {
          const e = desired.get('priority|' + v.id)
          if (e && e.container === c.container && e.field === 'priorities' && !values.some((x) => obj(x) && x.id === v.id)) {
            const slots = Array.isArray(h?.priorities) ? h.priorities as unknown[] : []
            if (!slots.some((x) => obj(x) && x.id === v.id)) values.push(v)
          }
        }
      }
    }
    setCollection(result, c.container, c.field, values, legacy)
  }

  let merged: PlannerData = result
  if (Object.keys(conflicts).length) merged = { ...merged, recovery: mergeRecovery(merged.recovery, conflicts, now) }
  merged = enforceTombstones(merged)
  return { data: merged, conflicts }
}
