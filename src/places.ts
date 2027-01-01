import { locationAt } from './tripLocation'
import type { DumpItem, GoalItem, Habit, PlaceBook, PlannerData, TimeBlock, TravelInfo, TravelRoute } from './types'

export const TRAVEL_CATEGORY = 'travel'
export const DEFAULT_TRAVEL_MINUTES = 30

export type PlaceBlock = {
  id?: string
  title?: string
  startMinutes: number
  durationMinutes: number
  placeId?: string
  habitId?: string
  goalId?: string
  portable?: boolean
  travel?: TravelInfo
}

export function isAutoTravel(block: { travel?: TravelInfo }): boolean {
  return block.travel?.auto === true
}

export function plainBlocks<T extends { travel?: TravelInfo }>(blocks: T[]): T[] {
  return blocks.some(isAutoTravel) ? blocks.filter((b) => !isAutoTravel(b)) : blocks
}

export function travelCategory(data: PlannerData): string {
  return data.categories.find((c) => c.id === TRAVEL_CATEGORY)?.id ??
    data.categories.find((c) => c.name.trim().toLowerCase() === 'travel')?.id ??
    TRAVEL_CATEGORY
}

export function emptyPlaces(): PlaceBook {
  return { items: [], routes: [], defaultMinutes: DEFAULT_TRAVEL_MINUTES, updatedAt: 0 }
}

const validMinutes = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

export function sanitizePlaces(value: unknown): PlaceBook | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const deleted = Array.isArray(row.deleted) ? [...new Set(row.deleted.filter((d): d is string => typeof d === 'string' && !!d))] : []
  const seen = new Set<string>()
  const items = Array.isArray(row.items) ? row.items.flatMap((p) => {
    if (!p || typeof p !== 'object') return []
    const r = p as Record<string, unknown>
    if (typeof r.id !== 'string' || !r.id || typeof r.name !== 'string' || !r.name.trim() || seen.has(r.id) || deleted.includes(r.id)) return []
    seen.add(r.id)
    return [{ id: r.id, name: r.name.trim().slice(0, 80) }]
  }) : []
  const pairs = new Set<string>()
  const routes: TravelRoute[] = []
  if (Array.isArray(row.routes)) {
    for (const route of row.routes) {
      if (!route || typeof route !== 'object') continue
      const r = route as Record<string, unknown>
      if (typeof r.from !== 'string' || typeof r.to !== 'string' || r.from === r.to || !seen.has(r.from) || !seen.has(r.to) || !validMinutes(r.minutes)) continue
      const key = pairKey(r.from, r.to)
      if (pairs.has(key)) continue
      pairs.add(key)
      routes.push({ from: r.from, to: r.to, minutes: Math.min(720, Math.round(r.minutes)) })
    }
  }
  return {
    items,
    routes,
    defaultMinutes: validMinutes(row.defaultMinutes) ? Math.min(720, Math.round(row.defaultMinutes)) : DEFAULT_TRAVEL_MINUTES,
    ...(typeof row.defaultPlaceId === 'string' && items.some((p) => p.id === row.defaultPlaceId) ? { defaultPlaceId: row.defaultPlaceId } : {}),
    updatedAt: typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
    ...(deleted.length ? { deleted } : {}),
  }
}

export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b].sort())
}

export function mergePlaces(local?: PlaceBook, remote?: PlaceBook): PlaceBook | undefined {
  if (!local) return remote
  if (!remote) return local
  const remoteWins = remote.updatedAt > local.updatedAt ||
    (remote.updatedAt === local.updatedAt && JSON.stringify(remote) > JSON.stringify(local))
  const newer = remoteWins ? remote : local
  const older = remoteWins ? local : remote
  const deleted = [...new Set([...(local.deleted ?? []), ...(remote.deleted ?? [])])].sort()
  const items = [...newer.items]
  for (const p of older.items) if (!items.some((x) => x.id === p.id)) items.push(p)
  const routes = [...newer.routes]
  const newerIds = new Set(newer.items.map((p) => p.id))
  for (const route of older.routes) {
    const key = pairKey(route.from, route.to)
    if (routes.some((r) => pairKey(r.from, r.to) === key)) continue
    // Preserve routes involving places that only the older device knew about.
    // A route missing between two known places was intentionally reset to the default.
    if (!newerIds.has(route.from) || !newerIds.has(route.to)) routes.push(route)
  }
  return sanitizePlaces({
    items: items.filter((p) => !deleted.includes(p.id)),
    routes,
    ...(newer.defaultPlaceId ? { defaultPlaceId: newer.defaultPlaceId } : {}),
    defaultMinutes: newer.defaultMinutes,
    updatedAt: newer.updatedAt,
    deleted,
  })
}

export function placeName(data: PlannerData, id?: string): string {
  if (!id) return ''
  return data.places?.items.find((p) => p.id === id)?.name ?? ''
}

export function travelMinutes(data: PlannerData, a?: string, b?: string): number {
  if (!a || !b || a === b) return 0
  const book = data.places
  if (!book) return 0
  if (!book.items.some((p) => p.id === a) || !book.items.some((p) => p.id === b)) return 0
  const route = book.routes.find((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a))
  return route ? route.minutes : book.defaultMinutes
}

export function syntheticPeriodPriority(data: PlannerData, id?: string) {
  if (!id || !id.startsWith('priority:')) return undefined
  const parts = id.split(':')
  const scope = parts[1]
  const key = parts[2]
  if (!key || (scope !== 'week' && scope !== 'month')) return undefined
  const itemId = parts.slice(3).join(':')
  const page = scope === 'week' ? data.weeks[key] : data.months[key]
  return page?.priorities?.find((p) => p?.id === itemId) ?? page?.priorityQueue?.find((p) => p?.id === itemId) ?? page?.donePriorities?.find((p) => p?.id === itemId) ?? page?.priorityBacklog?.find((p) => p?.id === itemId) ?? undefined
}

export type MultiPlaceItem = { placeId?: string; placeIds?: string[] }

export function placeFields(ids: readonly (string | undefined)[]): MultiPlaceItem {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id))]
  return unique.length ? { placeId: unique[0], placeIds: unique } : {}
}

/** Reads migrated places and legacy single-place data. */
export function ownPlaces(item?: MultiPlaceItem | null): string[] {
  if (!item) return []
  const legacy = typeof item.placeId === 'string' && item.placeId ? item.placeId : undefined
  if (Array.isArray(item.placeIds)) {
    const ids = [...new Set(item.placeIds.filter((id): id is string => typeof id === 'string' && !!id))]
    if (ids.length) {
      // An older client may have changed only the primary place.
      if (legacy && legacy !== ids[0]) return [legacy]
      return ids
    }
  }
  return legacy ? [legacy] : []
}

export function setPlaces<T extends MultiPlaceItem>(item: T, ids: readonly (string | undefined)[]): T {
  const next = { ...item }
  delete next.placeId
  delete next.placeIds
  return Object.assign(next, placeFields(ids))
}

/** Migrate single-place goals, brain dump items, habits and period priorities. */
export function migratePlaces(data: PlannerData): PlannerData {
  function item<T extends MultiPlaceItem>(value: T): T {
    const ids = ownPlaces(value)
    if (!ids.length) {
      if (value.placeIds !== undefined) return setPlaces(value, [])
      return value
    }
    if (value.placeId === ids[0] && Array.isArray(value.placeIds) && value.placeIds.length === ids.length &&
        value.placeIds.every((id, i) => id === ids[i])) return value
    return setPlaces(value, ids)
  }
  function list<T extends MultiPlaceItem>(values: T[]): T[] {
    let changed = false
    const next = values.map((v) => {
      const n = v ? item(v) : v
      if (n !== v) changed = true
      return n
    })
    return changed ? next : values
  }
  function pages<P extends { goals?: GoalItem[]; dump?: DumpItem[]; priorities?: unknown }>(source: Record<string, P>, kind: 'period' | 'day'): Record<string, P> {
    let next = source
    for (const [key, page] of Object.entries(source)) {
      const copy: P = { ...page }
      let changed = false
      if (kind === 'period' && page.goals) {
        const goals = list(page.goals)
        if (goals !== page.goals) { copy.goals = goals; changed = true }
        if (Array.isArray(page.priorities)) {
          const priorities = list(page.priorities as MultiPlaceItem[])
          if (priorities !== page.priorities) { copy.priorities = priorities; changed = true }
        }
      }
      if (kind === 'day' && page.dump) {
        const dump = list(page.dump)
        if (dump !== page.dump) { copy.dump = dump; changed = true }
      }
      if (changed) {
        if (next === source) next = { ...source }
        next[key] = copy
      }
    }
    return next
  }
  const years = pages(data.years, 'period')
  const months = pages(data.months, 'period')
  const weeks = pages(data.weeks, 'period')
  const days = pages(data.days, 'day')
  const habits = list(data.habits)
  if (years === data.years && months === data.months && weeks === data.weeks && days === data.days && habits === data.habits) return data
  return { ...data, years, months, weeks, days, habits }
}

export function makeResolver(data: PlannerData) {
  const goals = new Map<string, GoalItem>()
  const habits = new Map<string, Habit>()
  const known = new Set((data.places?.items ?? []).map((p) => p.id))
  if (known.size) {
    for (const pages of [data.years, data.months, data.weeks]) {
      for (const page of Object.values(pages)) for (const g of page.goals as GoalItem[]) goals.set(g.id, g)
    }
    for (const h of data.habits) habits.set(h.id, h)
  }
  const valid = (id?: string) => id && known.has(id) ? id : undefined
  const validPlaces = (item?: MultiPlaceItem | null): string[] => known.size ? ownPlaces(item).filter((id) => known.has(id)) : []
  const goalPlaces = (id?: string): string[] => {
    if (known.size && id?.startsWith('priority:') && !goals.has(id)) {
      const priority = syntheticPeriodPriority(data, id)
      if (priority) {
        const own = validPlaces(priority)
        return own.length ? own : goalPlaces(priority.goalId)
      }
    }
    const seen = new Set<string>()
    let cur = id
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const g = goals.get(cur)
      if (!g) return []
      const p = validPlaces(g)
      if (p.length) return p
      cur = g.parentId
    }
    return []
  }
  const habitPlaces = (id?: string): string[] => {
    const h = id ? habits.get(id) : undefined
    if (!h) return []
    const own = validPlaces(h)
    return own.length ? own : goalPlaces(h.goalId)
  }
  const goalPlace = (id?: string): string | undefined => goalPlaces(id)[0]
  const habitPlace = (id?: string): string | undefined => habitPlaces(id)[0]
  const blockPlaces = (b: PlaceBlock): string[] => {
    if (!known.size || b.travel || b.portable) return []
    const explicit = valid(b.placeId)
    if (explicit) return [explicit]
    return b.habitId ? habitPlaces(b.habitId) : goalPlaces(b.goalId)
  }
  const blockPlace = (b: PlaceBlock): string | undefined => blockPlaces(b)[0]
  return { goalPlace, habitPlace, blockPlace, goalPlaces, habitPlaces, blockPlaces, validPlaces, valid }
}

export function dumpPlaces(data: PlannerData, item: DumpItem): string[] {
  const places = resolver(data)
  const own = places.validPlaces(item)
  return own.length ? own : places.goalPlaces(item.parentId)
}

export function dumpPlace(data: PlannerData, item: DumpItem): string | undefined {
  return dumpPlaces(data, item)[0]
}

/**
 * Give every time box a single physical place. Explicit box places win.
 * An unassigned box linked to several places uses the choice needing the least travel.
 */
export function dayPlacesMap<T extends PlaceBlock>(data: PlannerData, blocks: T[]): Map<T, string | undefined> {
  const r = resolver(data)
  const result = new Map<T, string | undefined>()
  const base = plainBlocks(blocks).slice().sort((a, b) => a.startMinutes - b.startMinutes || a.durationMinutes - b.durationMinutes)
  let previous: string | undefined
  for (let i = 0; i < base.length; i++) {
    const b = base[i]!
    if (b.travel) {
      previous = b.travel.to
      result.set(b, undefined)
      continue
    }
    const options = r.blockPlaces(b)
    let chosen = options[0]
    if (options.length > 1) {
      let after: string | undefined
      for (let j = i + 1; j < base.length; j++) {
        const n = base[j]!
        if (n.travel) { after = n.travel.from || n.travel.to; break }
        const next = r.blockPlaces(n)
        if (next.length) {
          after = next.find((id) => options.includes(id)) ?? next[0]
          break
        }
      }
      let best = Infinity
      for (const option of options) {
        const cost = (previous ? travelMinutes(data, previous, option) : 0) + (after ? travelMinutes(data, option, after) : 0)
        if (cost < best) { best = cost; chosen = option }
      }
    }
    result.set(b, chosen)
    if (chosen) previous = chosen
  }
  return result
}

export function choosePlaceAt(data: PlannerData, options: string[], date: string, startMinutes: number, durationMinutes = 30): string | undefined {
  if (options.length <= 1) return options[0]
  const r = resolver(data)
  const blocks = plainBlocks(data.days[date]?.blocks ?? []).slice().sort((a, b) => a.startMinutes - b.startMinutes)
  const map = dayPlacesMap(data, blocks)
  let before: string | undefined
  let after: string | undefined
  for (const b of blocks) {
    const p = b.travel ? b.travel.to : map.get(b) ?? r.blockPlace(b)
    if (!p) continue
    if (b.startMinutes + b.durationMinutes <= startMinutes) before = p
    else if (b.startMinutes >= startMinutes + durationMinutes && !after) after = b.travel ? b.travel.from : p
  }
  let best = Infinity
  let chosen = options[0]
  for (const id of options) {
    const cost = (before ? travelMinutes(data, before, id) : 0) + (after ? travelMinutes(data, id, after) : 0)
    if (cost < best) { best = cost; chosen = id }
  }
  return chosen
}

const resolvers = new WeakMap<PlannerData, ReturnType<typeof makeResolver>>()
export function resolver(data: PlannerData) {
  let r = resolvers.get(data)
  if (!r) {
    r = makeResolver(data)
    resolvers.set(data, r)
  }
  return r
}

export type TravelTransition = {
  key: string
  from: string
  to: string
  minutes: number
  /** Start of the travel box; null when there is not enough free time. */
  start: number | null
  destinationStart: number
  destinationEnd: number
}

/** Only the own/inherited place is needed; the caller may preprocess blocks into explicit places. */
export function travelTransitions(data: PlannerData, blocks: PlaceBlock[], resolved?: (b: PlaceBlock) => string | undefined, initialPlace?: string): TravelTransition[] {
  if (!data.places?.items.length) return []
  const dayMap = resolved ? null : dayPlacesMap(data, blocks)
  const resolve = resolved ?? ((b: PlaceBlock) => dayMap?.get(b))
  const base = plainBlocks(blocks).slice().sort((a, b) => a.startMinutes - b.startMinutes || a.durationMinutes - b.durationMinutes)
  const out: TravelTransition[] = []
  let previous: { block: PlaceBlock; place: string } | null = initialPlace
    ? { block: { id: 'trip-location', startMinutes: data.settings.dayStartMinutes, durationMinutes: 0 }, place: initialPlace }
    : null
  for (const block of base) {
    // Explicit trip legs already provide their own travel time and end at their destination.
    if (block.travel) {
      const leg = (block as PlaceBlock & { tripLeg?: string }).tripLeg
      // A later trip may start somewhere other than the place where an earlier journey ended.
      const continuation = ((block as PlaceBlock & { journey?: { part: number } }).journey?.part ?? 1) > 1
      if (leg && !continuation && previous && previous.place !== block.travel.from && block.travel.from) {
        const minutes = travelMinutes(data, previous.place, block.travel.from)
        if (minutes > 0) {
          const start = block.startMinutes - minutes
          const free = start >= 0 && !base.some((b) => b !== block && overlap(b, { startMinutes: start, durationMinutes: minutes }))
          out.push({
            key: (previous.block.id ?? String(previous.block.startMinutes)) + ':' + (block.id ?? String(block.startMinutes)),
            from: previous.place, to: block.travel.from, minutes,
            start: free ? start : null,
            destinationStart: block.startMinutes, destinationEnd: block.startMinutes + block.durationMinutes,
          })
        }
      }
      previous = { block, place: block.travel.to }
      continue
    }
    const place = resolve(block)
    if (!place) continue
    if (previous && previous.place !== place) {
      const minutes = travelMinutes(data, previous.place, place)
      if (minutes > 0) {
        const fromEnd = previous.block.startMinutes + previous.block.durationMinutes
        const toStart = block.startMinutes
        let start: number | null = null
        // Prefer arriving just as the destination box begins; otherwise use the latest free gap.
        let cursor = toStart
        const obstacles = base
          .filter((b) => b.startMinutes < toStart && b.startMinutes + b.durationMinutes > fromEnd)
          .sort((a, b) => b.startMinutes - a.startMinutes)
        for (const obstacle of obstacles) {
          const gapStart = Math.min(cursor, Math.max(fromEnd, obstacle.startMinutes + obstacle.durationMinutes))
          if (cursor - gapStart >= minutes) {
            start = cursor - minutes
            break
          }
          cursor = Math.min(cursor, obstacle.startMinutes)
        }
        if (start === null && cursor - fromEnd >= minutes) start = cursor - minutes
        out.push({
          key: (previous.block.id ?? String(previous.block.startMinutes)) + ':' + (block.id ?? String(block.startMinutes)),
          from: previous.place,
          to: place,
          minutes,
          start,
          destinationStart: block.startMinutes,
          destinationEnd: block.startMinutes + block.durationMinutes,
        })
      }
    }
    previous = { block, place }
  }
  return out
}

export function travelLabel(data: PlannerData, from: string, to: string): string {
  return 'Travel: ' + (placeName(data, from) || 'Place') + ' → ' + (placeName(data, to) || 'Place')
}

export function travelWarning(data: PlannerData, t: TravelTransition): string {
  return 'Not enough time to travel from ' + (placeName(data, t.from) || 'Place') + ' to ' +
    (placeName(data, t.to) || 'Place') + ': ' + t.minutes + ' min needed before ' + clock(t.destinationStart) + '.'
}

function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM')
}

export function dayTravel(data: PlannerData, date: string, blocks: TimeBlock[]): TimeBlock[] {
  const old = blocks.filter(isAutoTravel)
  if (!data.places && old.length === 0) return blocks
  const base = plainBlocks(blocks)
  const categoryId = travelCategory(data)
  const generated: TimeBlock[] = travelTransitions(data, base, undefined, locationAt(data, date)).flatMap((t) => {
    if (t.start === null) return []
    const id = 'travel-' + date + '-' + t.key
    const previous = old.find((b) => b.id === id)
    return [{
      id,
      title: travelLabel(data, t.from, t.to),
      startMinutes: t.start,
      durationMinutes: t.minutes,
      color: 'ink' as const,
      done: previous?.done ?? false,
      priority: false,
      categoryId,
      travel: { from: t.from, to: t.to, auto: true },
    }]
  })
  if (JSON.stringify(old) === JSON.stringify(generated)) return blocks
  return [...base, ...generated]
}

/** Recompute automatic travel boxes. Days that did not change are left untouched. */
export function withTravel(next: PlannerData, previous?: PlannerData): PlannerData {
  if (!next.places && !previous?.places) {
    if (!Object.values(next.days).some((d) => d.blocks.some(isAutoTravel))) return next
  }
  const sharedChanged = !previous || previous.places !== next.places || previous.years !== next.years ||
    previous.months !== next.months || previous.weeks !== next.weeks || previous.habits !== next.habits ||
    previous.categories !== next.categories || previous.trips !== next.trips
  let days = next.days
  for (const [date, page] of Object.entries(next.days)) {
    if (!sharedChanged && previous?.days[date] === page) continue
    const blocks = dayTravel(next, date, page.blocks)
    if (blocks !== page.blocks) {
      if (days === next.days) days = { ...next.days }
      days[date] = { ...page, blocks }
    }
  }
  return days === next.days ? next : { ...next, days }
}

export function overlap(a: { startMinutes: number; durationMinutes: number }, b: { startMinutes: number; durationMinutes: number }): boolean {
  return a.startMinutes < b.startMinutes + b.durationMinutes && b.startMinutes < a.startMinutes + a.durationMinutes
}

/**
 * Precomputed day scheduler. Checks that inserting a candidate neither overlaps another box
 * nor creates a transition without enough travel time.
 */
export function travelDay(data: PlannerData, blocks: PlaceBlock[]) {
  const r = resolver(data)
  const dayMap = dayPlacesMap(data, blocks)
  const base: Array<PlaceBlock & { resolved?: string }> = blocks
    .filter((b) => !isAutoTravel(b))
    .map((b) => ({ ...b, resolved: dayMap.get(b) ?? r.blockPlace(b) }))
  const explicit = new Map<string, number>()
  for (const route of data.places?.routes ?? []) explicit.set(pairKey(route.from, route.to), route.minutes)
  const fallback = data.places?.defaultMinutes ?? DEFAULT_TRAVEL_MINUTES
  const cost = (a?: string, b?: string) => !a || !b || a === b ? 0 : explicit.get(pairKey(a, b)) ?? (data.places?.items.some((p) => p.id === a) && data.places?.items.some((p) => p.id === b) ? fallback : 0)

  // Travel must not overlap anything. Analyse the full day for the final check, but keep a fast local check.
  function check(candidate: PlaceBlock, place?: string): { ok: boolean; added: number } {
    if (base.some((b) => overlap(b, candidate))) return { ok: false, added: 0 }
    const start = candidate.startMinutes
    const end = start + candidate.durationMinutes
    let before: (PlaceBlock & { resolved?: string }) | undefined
    let after: (PlaceBlock & { resolved?: string }) | undefined
    for (const b of base) {
      const p = b.travel ? b.travel.to : b.resolved
      if (!p) continue
      if (b.startMinutes + b.durationMinutes <= start) {
        if (!before || b.startMinutes >= before.startMinutes) before = b
      } else if (b.startMinutes >= end) {
        if (!after || b.startMinutes < after.startMinutes) after = b
      }
    }
    const bp = before ? (before.travel ? before.travel.to : before.resolved) : undefined
    const ap = after ? (after.travel ? after.travel.to : after.resolved) : undefined
    const incoming = before && place ? cost(bp, place) : 0
    const outgoing = after && place ? cost(place, ap) : 0
    const replaced = before && after ? cost(bp, ap) : 0

    if (!place) {
      if (!before || !after || replaced === 0) return { ok: true, added: 0 }
    } else {
      if (before && start - (before.startMinutes + before.durationMinutes) < incoming) return { ok: false, added: incoming + outgoing - replaced }
      if (after && after.startMinutes - end < outgoing) return { ok: false, added: incoming + outgoing - replaced }
    }
    const windowStart = before ? before.startMinutes + before.durationMinutes : -Infinity
    const windowEnd = after ? after.startMinutes : Infinity
    const relevant = base.filter((b) =>
      b === before || b === after ||
      (b.startMinutes >= windowStart && b.startMinutes < windowEnd) )
    const inserted = { ...candidate, resolvedPlace: place }
    const list = [...relevant.map((b) => ({ ...b, resolvedPlace: b.resolved })), inserted]
    const transitions = travelTransitions(data, list, (b) => (b as typeof inserted).resolvedPlace)
    const ok = transitions.every((t) => t.start !== null)
    return { ok, added: place ? incoming + outgoing - replaced : 0 }
  }
  return {
    check,
    add(block: PlaceBlock, place?: string) {
      base.push({ ...block, placeId: place, resolved: place })
    },
    total(): number {
      return travelTransitions(data, base, (b) => (b as PlaceBlock & { resolved?: string }).resolved).reduce((s, t) => s + t.minutes, 0)
    },
  }
}

export function formatTravel(minutes: number): string {
  if (minutes < 60) return minutes + ' min'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h + 'h' + (m ? ' ' + m + 'm' : '')
}

export function dailyTravelMinutes(data: PlannerData, date: string): number {
  return (data.days[date]?.blocks ?? []).reduce((sum, b) => sum + (b.travel ? b.durationMinutes : 0), 0)
}
