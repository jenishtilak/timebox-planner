import { emptyDay, emptyWeekSafe } from './recoveryDefaults'
import type { PlannerData } from './types'

export type ItemGroup = 'goal' | 'dump' | 'priority' | 'block' | 'habit' | 'category' | 'recurring' | 'place' | 'trip'
// Planner records are heterogeneous; this module only moves stored items between their containers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

export type ItemEntry = {
  key: string
  group: ItemGroup
  id: string
  container: string
  field: string
  item: Row
}

export type ItemMarker = {
  key: string
  at: number
  deleted: boolean
  entry?: ItemEntry
  automatic?: boolean
}

export type RecoveryBook = Record<string, ItemMarker>

export const TRASH_DAYS = 30
export const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000

export function canonical(value: unknown): string {
  return JSON.stringify(sorted(value)) ?? 'null'
}
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value && typeof value === 'object') {
    const out: Row = {}
    for (const k of Object.keys(value).sort()) {
      const v = (value as Row)[k]
      if (v !== undefined) out[k] = sorted(v)
    }
    return out
  }
  return value
}

function pages(data: PlannerData): Array<[string, Row]> {
  const out: Array<[string, Row]> = []
  for (const [k, p] of Object.entries(data.years ?? {})) out.push(['year:' + k, p as unknown as Row])
  for (const [k, p] of Object.entries(data.months ?? {})) out.push(['month:' + k, p as unknown as Row])
  for (const [k, p] of Object.entries(data.weeks ?? {})) out.push(['week:' + k, p as unknown as Row])
  for (const [k, p] of Object.entries(data.days ?? {})) out.push(['day:' + k, p as unknown as Row])
  return out
}

const cache = new WeakMap<PlannerData, Map<string, ItemEntry>>()

export function collectItems(data: PlannerData): Map<string, ItemEntry> {
  const hit = cache.get(data)
  if (hit) return hit
  const map = new Map<string, ItemEntry>()
  const add = (group: ItemGroup, container: string, field: string, values: unknown) => {
    if (!Array.isArray(values)) return
    for (const value of values) {
      if (!value || typeof value !== 'object' || typeof value.id !== 'string') continue
      const key = group + '|' + value.id
      if (!map.has(key)) map.set(key, { group, id: value.id, key, container, field, item: value as Row })
    }
  }
  for (const [key, p] of pages(data)) {
    add('goal', key, 'goals', p.goals)
    add('dump', key, 'dump', p.dump)
    add('block', key, 'blocks', p.blocks)
    for (const field of ['priorities', 'priorityQueue', 'priorityBacklog', 'donePriorities']) add('priority', key, field, p[field])
  }
  add('habit', 'habits', 'habits', data.habits)
  add('category', 'categories', 'categories', data.categories)
  add('recurring', 'recurring', 'recurring', data.recurring)
  add('place', 'places', 'items', data.places?.items)
  add('trip', 'trips', 'items', data.trips?.items)
  cache.set(data, map)
  return map
}

export function itemTitle(entry: ItemEntry): string {
  return String(entry.item.text ?? entry.item.title ?? entry.item.name ?? 'Untitled')
}

export function isAutoPriorityBoxEntry(entry: ItemEntry): boolean {
  return entry.group === 'block' && (entry.item.autoPriorityBox === true || entry.id.startsWith('dpbox:'))
}

export function isGenerated(entry: ItemEntry): boolean {
  return entry.group === 'block' && (entry.item.travel?.auto === true || entry.item.autoHabit === true || isAutoPriorityBoxEntry(entry))
}

export function sanitizeRecovery(value: unknown, now = Date.now()): RecoveryBook | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: RecoveryBook = {}
  const groups = new Set(['goal', 'dump', 'priority', 'block', 'habit', 'category', 'recurring', 'place', 'trip'])
  for (const [key, raw] of Object.entries(value as Row)) {
    if (key.startsWith('block|dpbox:')) continue
    if (!raw || typeof raw !== 'object' || typeof raw.at !== 'number' || !Number.isFinite(raw.at)) continue
    const marker: ItemMarker = { key, at: raw.at, deleted: raw.deleted === true }
    const e = raw.entry
    if (marker.deleted && now - marker.at < TRASH_MS && e && typeof e === 'object' && groups.has(e.group) &&
        typeof e.id === 'string' && typeof e.container === 'string' && typeof e.field === 'string' &&
        e.item && typeof e.item === 'object' && e.group + '|' + e.id === key) {
      marker.entry = { key, group: e.group, id: e.id, container: e.container, field: e.field, item: e.item }
    }
    if (raw.automatic === true) marker.automatic = true
    out[key] = marker
  }
  return out
}

export function mergeRecovery(a?: RecoveryBook, b?: RecoveryBook, now = Date.now()): RecoveryBook | undefined {
  if (!a && !b) return undefined
  const out: RecoveryBook = {}
  for (const book of [a, b]) {
    for (const [key, marker] of Object.entries(book ?? {})) {
      if (key.startsWith('block|dpbox:')) continue
      const old = out[key]
      if (!old || marker.at > old.at || (marker.at === old.at && marker.deleted && !old.deleted)) out[key] = marker
      else if (marker.at === old.at && marker.deleted === old.deleted && !old.entry && marker.entry) out[key] = marker
    }
  }
  let expired = false
  for (const m of Object.values(out)) if (m.entry && now - m.at >= TRASH_MS) expired = true
  return expired ? sanitizeRecovery(out, now) : out
}

function split(container: string): [string, string] {
  const i = container.indexOf(':')
  return i < 0 ? [container, ''] : [container.slice(0, i), container.slice(i + 1)]
}

const COLLECTION: Record<string, 'days' | 'weeks' | 'months' | 'years'> = {
  day: 'days', week: 'weeks', month: 'months', year: 'years',
}

function defaultPage(kind: string, key: string): Row {
  if (kind === 'day') return emptyDay(key) as unknown as Row
  if (kind === 'week') return emptyWeekSafe(key)
  if (kind === 'month') return { month: key, goals: [] }
  return { year: key, goals: [] }
}

export function emptyPage(container: string): Row | null {
  const [kind, key] = split(container)
  return COLLECTION[kind] ? defaultPage(kind, key) : null
}

/** Remove and insert items in one immutable pass. */
export function rewriteItems(data: PlannerData, remove: Set<string>, insert: ItemEntry[]): PlannerData {
  if (!remove.size && !insert.length) return data
  const next = { ...data } as PlannerData
  const groupFor = (field: string): ItemGroup =>
    field === 'goals' ? 'goal' : field === 'dump' ? 'dump' : field === 'blocks' ? 'block' : 'priority'

  const removeFrom = (values: unknown, group: ItemGroup, nullable = false): unknown => {
    if (!Array.isArray(values) || !remove.size) return values
    const matches = (v: unknown) => !!v && typeof v === 'object' && remove.has(group + '|' + (v as Row).id)
    if (!values.some(matches)) return values
    return nullable ? values.map((v) => matches(v) ? null : v) : values.filter((v) => !matches(v))
  }

  const ensureCollection = (name: 'days' | 'weeks' | 'months' | 'years') => {
    if (next[name] === data[name]) (next as unknown as Row)[name] = { ...data[name] }
    return next[name] as unknown as Record<string, Row>
  }

  if (remove.size) {
    for (const [container, page] of pages(data)) {
      let copy = page
      for (const field of ['goals', 'dump', 'blocks', 'priorities', 'priorityQueue', 'priorityBacklog', 'donePriorities']) {
        if (!Array.isArray(page[field])) continue
        const values = removeFrom(page[field], groupFor(field), field === 'priorities')
        if (values !== page[field]) {
          if (copy === page) copy = { ...page }
          copy[field] = values
        }
      }
      if (copy !== page) {
        if (copy.priorityQueue?.length && Array.isArray(copy.priorities)) compactPriorities(copy)
        const [kind, key] = split(container)
        ensureCollection(COLLECTION[kind]!)[key] = copy
      }
    }
    for (const [name, group] of [['habits', 'habit'], ['categories', 'category'], ['recurring', 'recurring']] as const) {
      ;(next as unknown as Row)[name] = removeFrom(data[name], group)
    }
    for (const [name, group] of [['places', 'place'], ['trips', 'trip']] as const) {
      const book = data[name]
      if (!book) continue
      const items = removeFrom(book.items, group) as typeof book.items
      const deleted = new Set(book.deleted ?? [])
      for (const item of book.items) if (remove.has(group + '|' + item.id)) deleted.add(item.id)
      if (items !== book.items) {
        ;(next as unknown as Row)[name] = { ...book, items, deleted: [...deleted].sort(), ...(name === 'places' ? { updatedAt: (data.places?.updatedAt ?? 0) } : {}) }
      }
    }
  }

  for (const entry of insert) {
    const item = entry.item
    const [kind, key] = split(entry.container)
    if (COLLECTION[kind]) {
      const collection = ensureCollection(COLLECTION[kind]!)
      const page = { ...(collection[key] ?? defaultPage(kind, key)) }
      if (entry.group === 'priority') {
        if (item.done) {
          const done = [...(page.donePriorities ?? [])]
          done.push(item)
          page.donePriorities = done
        } else {
          const slots = [0, 1, 2].map((i) => page.priorities?.[i] ?? null)
          const free = slots.findIndex((p) => !p)
          if (free >= 0) slots[free] = item
          else page.priorityQueue = [...(page.priorityQueue ?? []), item]
          page.priorities = slots
        }
      } else {
        const field = entry.group === 'goal' ? 'goals' : entry.group === 'dump' ? 'dump' : 'blocks'
        page[field] = [...(page[field] ?? []), item]
      }
      collection[key] = page
    } else if (entry.group === 'habit' || entry.group === 'category' || entry.group === 'recurring') {
      const name = entry.group === 'habit' ? 'habits' : entry.group === 'category' ? 'categories' : 'recurring'
      ;(next as unknown as Row)[name] = [...((next as unknown as Row)[name] ?? []), item]
    } else if (entry.group === 'place') {
      const book = next.places ?? { items: [], routes: [], defaultMinutes: 30, updatedAt: 0 }
      const deleted = (book.deleted ?? []).filter((id) => id !== entry.id)
      next.places = { ...book, items: [...book.items, item as never], updatedAt: Math.max(Date.now(), book.updatedAt + 1), deleted }
    } else if (entry.group === 'trip') {
      const book = next.trips ?? { items: [] }
      next.trips = { ...book, items: [...book.items, item as never], deleted: (book.deleted ?? []).filter((id) => id !== entry.id) }
    }
  }
  return next
}

function compactPriorities(page: Row) {
  const all = [...(page.priorities ?? []), ...(page.priorityQueue ?? [])].filter(Boolean)
  page.priorities = [all[0] ?? null, all[1] ?? null, all[2] ?? null]
  page.priorityQueue = all.slice(3)
}

export function enforceTombstones(data: PlannerData, book = data.recovery): PlannerData {
  if (!book) return data
  const items = collectItems(data)
  const remove = new Set<string>()
  for (const [key, marker] of Object.entries(book)) {
    if (!marker.deleted) continue
    const entry = items.get(key)
    if (!entry || isAutoPriorityBoxEntry(entry)) continue
    remove.add(key)
  }
  let next = remove.size ? rewriteItems(data, remove, []) : data
  if ((next.recovery ?? undefined) !== book && canonical(next.recovery ?? null) !== canonical(book)) next = { ...next, recovery: book }
  return next
}

/** Record local additions and removals. Incoming remote data must not create tombstones. */
export function trackLocalChanges(previous: PlannerData, next: PlannerData, now = Date.now()): PlannerData {
  const before = collectItems(previous)
  const after = collectItems(next)
  let book: RecoveryBook | undefined = mergeRecovery(previous.recovery, next.recovery, now)
  let changed = false
  const touch = () => {
    if (!changed) { book = { ...(book ?? {}) }; changed = true }
    return book!
  }
  for (const [key, entry] of before) {
    if (after.has(key)) continue
    if (isAutoPriorityBoxEntry(entry)) continue
    const old = book?.[key]
    if (old?.deleted) continue
    const automatic = isGenerated(entry)
    touch()[key] = {
      key, at: Math.max(now, (old?.at ?? 0) + 1), deleted: true,
      ...(automatic ? { automatic: true } : { entry }),
    }
  }
  for (const key of after.keys()) {
    const old = book?.[key]
    if (old?.deleted) {
      // A local undo or an explicit restore brought the item back.
      if (!before.has(key) || !previous.recovery?.[key]?.deleted) {
        touch()[key] = { key, at: Math.max(now, old.at + 1), deleted: false }
      }
    }
  }
  if (!book) return next
  if (canonical(book) === canonical(next.recovery ?? null)) return next
  return { ...next, recovery: book }
}

/** Record changes derived from goals without filling Trash with generated priorities. */
export function trackAutoPriorityChanges(previous: PlannerData, next: PlannerData, now = Date.now()): PlannerData {
  if (previous === next) return next
  const before = collectItems(previous)
  const after = collectItems(next)
  let book = mergeRecovery(previous.recovery, next.recovery, now)
  const set = (key: string, marker: ItemMarker) => {
    book = { ...(book ?? {}), [key]: marker }
  }
  let changed = false
  for (const key of before.keys()) {
    if (after.has(key)) continue
    const old = book?.[key]
    if (old?.deleted) continue
    set(key, { key, at: Math.max(now, (old?.at ?? 0) + 1), deleted: true, automatic: true })
    changed = true
  }
  for (const key of after.keys()) {
    const old = book?.[key]
    if (!before.has(key) && old?.deleted) {
      set(key, { key, at: Math.max(now, old.at + 1), deleted: false })
      changed = true
    }
  }
  return changed && book ? { ...next, recovery: book } : next
}

export function trashItems(data: PlannerData, now = Date.now()): ItemMarker[] {
  return Object.values(data.recovery ?? {})
    .filter((m) => m.deleted && !m.automatic && m.entry && now - m.at < TRASH_MS)
    .sort((a, b) => b.at - a.at)
}

export type RestoreDiff = {
  missing: ItemEntry[]
  changed: Array<{ current: ItemEntry; previous: ItemEntry }>
}

export function restoreDiff(current: PlannerData, previous: PlannerData): RestoreDiff {
  const now = collectItems(current)
  const missing: ItemEntry[] = []
  const changed: RestoreDiff['changed'] = []
  for (const [key, entry] of collectItems(previous)) {
    const existing = now.get(key)
    if (!existing) {
      if (!(entry.group === 'block' && entry.item.travel?.auto === true)) missing.push(entry)
    } else if (existing.container !== entry.container || canonical(existing.item) !== canonical(entry.item)) {
      changed.push({ current: existing, previous: entry })
    }
  }
  return { missing, changed }
}

/** Add only absent items. Existing items and settings are never overwritten. */
export function restoreEntries(current: PlannerData, entries: ItemEntry[], now = Date.now()): PlannerData {
  const existing = collectItems(current)
  const insert: ItemEntry[] = []
  const seen = new Set<string>()
  let book = current.recovery
  for (const entry of entries) {
    if (existing.has(entry.key) || seen.has(entry.key)) continue
    seen.add(entry.key)
    insert.push(entry)
    const marker = book?.[entry.key]
    if (marker?.deleted) {
      if (book === current.recovery) book = { ...book }
      book![entry.key] = { key: entry.key, at: Math.max(now, marker.at + 1), deleted: false }
    }
  }
  if (!insert.length) return current
  const next = rewriteItems(current, new Set(), insert)
  return book ? { ...next, recovery: book } : next
}

export type VersionLookup = (side: 'local' | 'remote', container: string) => number

function chooseSide(localTime: number, remoteTime: number, local: unknown, remote: unknown): 'local' | 'remote' {
  if (localTime !== remoteTime) return localTime > remoteTime ? 'local' : 'remote'
  return canonical(local) >= canonical(remote) ? 'local' : 'remote'
}

/** Union by stable IDs. Only tombstones remove items. */
export function mergeById(
  local: PlannerData,
  remote: PlannerData,
  time: VersionLookup,
  now = Date.now(),
): PlannerData {
  const recovery = mergeRecovery(local.recovery, remote.recovery, now)
  let base: PlannerData = { ...local, days: { ...local.days }, weeks: { ...local.weeks }, months: { ...local.months }, years: { ...local.years } }

  for (const [kind, name] of Object.entries(COLLECTION)) {
    const l = local[name] as unknown as Record<string, Row>
    const r = remote[name] as unknown as Record<string, Row>
    const target = base[name] as unknown as Record<string, Row>
    for (const key of new Set([...Object.keys(l), ...Object.keys(r)])) {
      const a = l[key], b = r[key]
      if (!a) { target[key] = b!; continue }
      if (!b) continue
      if (canonical(a) === canonical(b)) continue
      const container = kind + ':' + key
      const side = chooseSide(time('local', container), time('remote', container), a, b)
      const winner = side === 'local' ? a : b
      const loser = side === 'local' ? b : a
      const page: Row = { ...winner }
      for (const [field, value] of Object.entries(loser)) {
        if (page[field] === undefined) page[field] = value
        else if ((field === 'reviewWell' || field === 'reviewImprove') && typeof value === 'string' && value && typeof page[field] === 'string' && page[field] !== value) {
          if (!page[field]) page[field] = value
          else if (!page[field].includes(value)) page[field] = page[field] + '\n' + value
        }
      }
      for (const field of ['skippedRecurring', 'skippedHabits']) {
        if (Array.isArray(a[field]) || Array.isArray(b[field])) {
          page[field] = [...new Set([...(winner[field] ?? []), ...(loser[field] ?? [])])]
        }
      }
      target[key] = page
    }
  }

  const settingsSide = chooseSide(time('local', 'settings'), time('remote', 'settings'), local.settings, remote.settings)
  base.settings = { ...(settingsSide === 'local' ? local.settings : remote.settings), nvidiaProxyUrl: local.settings.nvidiaProxyUrl }

  if (local.places || remote.places) {
    const a = local.places, b = remote.places
    const winner = !a ? b! : !b ? a : chooseSide(a.updatedAt, b.updatedAt, a, b) === 'local' ? a : b
    const loser = winner === a ? b : a
    const routes = [...winner.routes]
    for (const route of loser?.routes ?? []) {
      if (!routes.some((r) => r.from === route.from && r.to === route.to)) routes.push(route)
    }
    base.places = { ...winner, routes }
  }
  if (!base.trips && remote.trips) base.trips = remote.trips

  const habitLog: Record<string, string[]> = { ...local.habitLog }
  for (const [date, values] of Object.entries(remote.habitLog ?? {})) {
    if (!habitLog[date]) habitLog[date] = values
    else if (canonical(habitLog[date]) !== canonical(values)) {
      habitLog[date] = chooseSide(time('local', 'habitLog:' + date), time('remote', 'habitLog:' + date), habitLog[date], values) === 'local'
        ? habitLog[date]! : values
    }
  }
  base.habitLog = habitLog

  const li = collectItems(local), ri = collectItems(remote), bi = collectItems(base)
  const remove = new Set<string>()
  const insert: ItemEntry[] = []
  for (const key of new Set([...li.keys(), ...ri.keys()])) {
    const a = li.get(key), b = ri.get(key)
    let chosen: ItemEntry
    if (!a) chosen = b!
    else if (!b) chosen = a
    else if (a.container === b.container && canonical(a.item) === canonical(b.item)) chosen = bi.get(key) ?? a
    else {
      let lt: number, rt: number
      if (a.container === b.container) {
        lt = time('local', a.container); rt = time('remote', b.container)
      } else {
        lt = Math.max(time('local', a.container), time('local', b.container))
        rt = Math.max(time('remote', a.container), time('remote', b.container))
      }
      if (a.group === 'trip' || a.group === 'habit') {
        const au = typeof a.item.updatedAt === 'number' ? a.item.updatedAt : 0
        const bu = typeof b.item.updatedAt === 'number' ? b.item.updatedAt : 0
        if (au && bu && au !== bu) { lt = au; rt = bu }
      }
      chosen = chooseSide(lt, rt, { container: a.container, item: a.item }, { container: b.container, item: b.item }) === 'local' ? a : b
    }
    const current = bi.get(key)
    if (recovery?.[key]?.deleted) {
      if (current) remove.add(key)
      continue
    }
    if (!current) insert.push(chosen)
    else if (current.container !== chosen.container || canonical(current.item) !== canonical(chosen.item)) {
      remove.add(key)
      insert.push(chosen)
    }
  }

  // Also enforce tombstones against items that exist only in the constructed base.
  for (const [key, marker] of Object.entries(recovery ?? {})) {
    if (marker.deleted && bi.has(key)) remove.add(key)
  }

  // Respect deletions recorded by versions before the shared recovery book.
  const legacyRemoved = new Set<string>()
  for (const [name, group] of [['places', 'place'], ['trips', 'trip']] as const) {
    for (const id of new Set([...(local[name]?.deleted ?? []), ...(remote[name]?.deleted ?? [])])) {
      const key = group + '|' + id
      const marker = recovery?.[key]
      if (!marker || marker.deleted) legacyRemoved.add(key)
    }
  }
  for (const key of legacyRemoved) if (bi.has(key)) remove.add(key)
  const finalInsert = insert.filter((e) => !legacyRemoved.has(e.key))
  base = replaceItems(base, remove, finalInsert)

  for (const [name, group] of [['places', 'place'], ['trips', 'trip']] as const) {
    const book = base[name]
    if (!book) continue
    const present = new Set<string>(book.items.map((item: { id: string }) => item.id))
    const deleted = new Set<string>([...(local[name]?.deleted ?? []), ...(remote[name]?.deleted ?? [])])
    for (const marker of Object.values(recovery ?? {})) {
      if (marker.key.startsWith(group + '|')) {
        const id = marker.key.slice(group.length + 1)
        if (marker.deleted) deleted.add(id)
        else deleted.delete(id)
      }
    }
    for (const id of present) deleted.delete(id)
    const list = [...deleted].sort()
    const candidate = { ...book } as Row
    if (list.length) candidate.deleted = list
    else delete candidate.deleted
    if (name === 'places') candidate.routes = (book as import('./types').PlaceBook).routes.filter((r) => present.has(r.from) && present.has(r.to))
    if (canonical(candidate) !== canonical(book)) (base as unknown as Row) = base as unknown as Row
    if (canonical(candidate) !== canonical(book)) base = { ...base, [name]: candidate } as PlannerData
  }
  if (recovery) base = { ...base, recovery }
  return base
}

function replaceItems(data: PlannerData, remove: Set<string>, insert: ItemEntry[]): PlannerData {
  // Replace an existing item in place when it remains in the same container and field.
  const current = collectItems(data)
  const remainingRemove = new Set(remove)
  const remainingInsert: ItemEntry[] = []
  let next = data
  for (const entry of insert) {
    const old = current.get(entry.key)
    if (old && remove.has(entry.key) && old.container === entry.container) {
      const [kind, key] = split(entry.container)
      const collectionName = COLLECTION[kind]
      let values: unknown
      let holder: Row | undefined
      if (collectionName) holder = (next[collectionName] as unknown as Record<string, Row>)[key]
      else if (entry.group === 'place' || entry.group === 'trip') holder = (next as unknown as Row)[entry.container]
      else if (entry.group === 'habit' || entry.group === 'category' || entry.group === 'recurring') holder = next as unknown as Row
      const field = old.field
      if (holder) values = holder[field]
      const compatible = entry.group !== 'priority' || !!old.item.done === !!entry.item.done
      if (holder && Array.isArray(values) && compatible) {
        const updated = values.map((v: unknown) => v && typeof v === 'object' && (v as Row).id === entry.id ? entry.item : v)
        if (next === data) next = { ...data }
        if (collectionName) {
          if (next[collectionName] === data[collectionName]) (next as unknown as Row)[collectionName] = { ...data[collectionName] }
          ;((next[collectionName] as unknown as Record<string, Row>)[key]) = { ...holder, [field]: updated }
        } else if (entry.group === 'place' || entry.group === 'trip') {
          ;(next as unknown as Row)[entry.container] = { ...holder, [field]: updated }
        } else {
          ;(next as unknown as Row)[field] = updated
        }
        remainingRemove.delete(entry.key)
        continue
      }
    }
    remainingInsert.push(entry)
  }
  return rewriteItems(next, remainingRemove, remainingInsert)
}

export function restorePreviewData(current: PlannerData, previous: PlannerData, selected?: Set<string>): PlannerData {
  const missing = restoreDiff(current, previous).missing.filter((e) => !selected || selected.has(e.key))
  return restoreEntries(current, missing)
}
