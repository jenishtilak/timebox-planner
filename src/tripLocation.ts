import type { PlannerData, Trip } from './types'

const same = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()

export function defaultTripPlace(data: Pick<PlannerData, 'places'>): string {
  const items = data.places?.items ?? []
  const chosen = data.places?.defaultPlaceId ? items.find((p) => p.id === data.places?.defaultPlaceId) : undefined
  return chosen?.name ?? items.find((p) => same(p.name, 'home'))?.name ?? ''
}

export function returnPlace(trip: Trip): string {
  return trip.returnTrip?.to?.trim() || trip.from
}

export function tripRouteLabel(trip: Trip): string {
  const parts = [trip.from, trip.to].filter(Boolean)
  if (trip.returnTrip) parts.push(returnPlace(trip))
  return parts.join(' → ')
}

export function journeyDuration(data: PlannerData, from: string, to: string): number {
  const a = data.places?.items.find((p) => same(p.name, from))
  const b = data.places?.items.find((p) => same(p.name, to))
  const route = a && b ? data.places?.routes.find((r) => (r.from === a.id && r.to === b.id) || (r.from === b.id && r.to === a.id)) : undefined
  return Math.max(1, route?.minutes ?? data.places?.defaultMinutes ?? 30)
}

type Event = { date: string; start: number; place: string; trip?: boolean }

const cache = new WeakMap<PlannerData, Event[]>()
function events(data: PlannerData): Event[] {
  const hit = cache.get(data)
  if (hit) return hit
  const out: Event[] = []
  const id = (name: string) => data.places?.items.find((p) => same(p.name, name))?.id
  const trips = (data.trips?.items ?? []).filter((t) => t.journeys && t.status !== 'cancelled')
  if (trips.length) {
    for (const t of trips) {
      const to = id(t.to)
      if (to) out.push({ date: t.startDate, start: t.departureMinutes ?? 0, place: to, trip: true })
      if (t.returnTrip) {
        const back = id(returnPlace(t))
        if (back) out.push({ date: t.returnTrip.date, start: t.returnTrip.startMinutes, place: back, trip: true })
      }
    }
    const first = trips.map((t) => t.startDate).sort()[0]!
    for (const [date, day] of Object.entries(data.days)) {
      if (date < first) continue
      for (const b of day.blocks) {
        if (b.travel && !b.travel.auto && !b.tripLeg && b.travel.to) out.push({ date, start: b.startMinutes, place: b.travel.to })
      }
    }
    out.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
  }
  cache.set(data, out)
  return out
}

/** Location carried into the start of a day, or at a specific time, from saved trip journeys. */
export function locationAt(data: PlannerData, date: string, minute = 0): string | undefined {
  const list = events(data)
  let place: string | undefined
  for (const e of list) {
    if (e.date > date || (e.date === date && e.start > minute)) break
    place = e.place
  }
  return place
}

export function awayPlace(data: PlannerData, date: string): string | undefined {
  const active = data.trips?.items.find((t) => t.status !== 'cancelled' && t.status !== 'completed' && t.startDate <= date && date <= t.endDate)
  return active?.to
}

export function migrateTrips(data: PlannerData): PlannerData {
  if (!data.trips?.items.length) return data
  const home = defaultTripPlace(data)
  let changed = false
  const items = data.trips.items.map((t) => {
    let next = t
    const legacy = t as Trip & { destination?: unknown }
    if (!t.to && typeof legacy.destination === 'string' && legacy.destination.trim()) {
      next = { ...next, to: legacy.destination.trim().slice(0, 80) }
    }
    if (!next.from && home) next = { ...next, from: home }
    if ('destination' in next) {
      const copy = { ...next } as Trip & { destination?: unknown }
      delete copy.destination
      next = copy
    }
    if (next !== t) changed = true
    return next
  })
  return changed ? { ...data, trips: { ...data.trips, items } } : data
}
