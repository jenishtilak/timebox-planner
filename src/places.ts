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
  return page?.priorities?.find((p) => p?.id === itemId) ?? undefined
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
  const goalPlace = (id?: string): string | undefined => {
    if (known.size && id?.startsWith('priority:') && !goals.has(id)) {
      const priority = syntheticPeriodPriority(data, id)
      if (priority) return valid(priority.placeId) ?? goalPlace(priority.goalId)
    }
    const seen = new Set<string>()
    let cur = id
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const g = goals.get(cur)
      if (!g) return undefined
      const p = valid(g.placeId)
      if (p) return p
      cur = g.parentId
    }
    return undefined
  }
  const habitPlace = (id?: string): string | undefined => {
    const h = id ? habits.get(id) : undefined
    return h ? valid(h.placeId) ?? goalPlace(h.goalId) : undefined
  }
  const blockPlace = (b: PlaceBlock): string | undefined => {
    if (!known.size || b.travel || b.portable) return undefined
    return valid(b.placeId) ?? (b.habitId ? habitPlace(b.habitId) : goalPlace(b.goalId))
  }
  return { goalPlace, habitPlace, blockPlace, valid }
}

export function dumpPlace(data: PlannerData, item: DumpItem): string | undefined {
  const places = resolver(data)
  return places.valid(item.placeId) ?? places.goalPlace(item.parentId)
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
export function travelTransitions(data: PlannerData, blocks: PlaceBlock[], resolved?: (b: PlaceBlock) => string | undefined): TravelTransition[] {
  if (!data.places?.items.length) return []
  const resolve = resolved ?? resolver(data).blockPlace
  const base = plainBlocks(blocks).slice().sort((a, b) => a.startMinutes - b.startMinutes || a.durationMinutes - b.durationMinutes)
  const out: TravelTransition[] = []
  let previous: { block: PlaceBlock; place: string } | null = null
  for (const block of base) {
    // Explicit trip legs already provide their own travel time and end at their destination.
    if (block.travel) {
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
  const generated: TimeBlock[] = travelTransitions(data, base).flatMap((t) => {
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
    previous.categories !== next.categories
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
  const base: Array<PlaceBlock & { resolved?: string }> = blocks
    .filter((b) => !isAutoTravel(b))
    .map((b) => ({ ...b, resolved: r.blockPlace(b) }))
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
