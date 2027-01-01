import { dayDifference, endOfJourney } from './journeys'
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
      if (to) {
        const start = t.departureMinutes ?? 0
        const duration = t.journeyMinutes ?? journeyDuration(data, t.from, t.to)
        const arrival = start + duration > 1440 ? endOfJourney(t.startDate, start, duration) : { date: t.startDate, startMinutes: start }
        out.push({ date: arrival.date, start: arrival.startMinutes, place: to, trip: true })
      }
      if (t.returnTrip) {
        const back = id(returnPlace(t))
        if (back) {
          const b = t.returnTrip
          const duration = b.minutes ?? journeyDuration(data, t.to, returnPlace(t))
          const arrival = b.startMinutes + duration > 1440 ? endOfJourney(b.date, b.startMinutes, duration) : { date: b.date, startMinutes: b.startMinutes }
          out.push({ date: arrival.date, start: arrival.startMinutes, place: back, trip: true })
        }
      }
    }
    const first = trips.map((t) => t.startDate).sort()[0]!
    for (const [date, day] of Object.entries(data.days)) {
      if (date < first) continue
      for (const b of day.blocks) {
        if (b.travel && !b.travel.auto && !b.tripLeg && b.travel.to) {
          if (b.journey) {
            if (b.journey.part === b.journey.parts) {
              const end = endOfJourney(b.journey.date, b.journey.startMinutes, b.journey.durationMinutes)
              out.push({ date: end.date, start: end.startMinutes, place: b.travel.to })
            }
          } else out.push({ date, start: b.startMinutes, place: b.travel.to })
        }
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

/** A journey in progress at a given time, including its continuation after midnight. */
export function transitAt(data: PlannerData, date: string, minute: number) {
  for (const t of data.trips?.items ?? []) {
    if (t.status === 'cancelled') continue
    const legs: Array<{ date: string; start: number; minutes: number; from: string; to: string }> = []
    if (t.journeys) {
      legs.push({ date: t.startDate, start: t.departureMinutes ?? 0, minutes: t.journeyMinutes ?? journeyDuration(data, t.from, t.to), from: t.from, to: t.to })
      if (t.returnTrip) legs.push({ date: t.returnTrip.date, start: t.returnTrip.startMinutes,
        minutes: t.returnTrip.minutes ?? journeyDuration(data, t.to, returnPlace(t)), from: t.to, to: returnPlace(t) })
    }
    for (const i of t.plan?.itinerary ?? []) {
      if (i.kind === 'travel' && !(t.journeys && i.tripLeg) && i.startMinutes + i.durationMinutes > 1440) {
        legs.push({ date: i.date, start: i.startMinutes, minutes: i.durationMinutes, from: i.from ?? t.from, to: i.to ?? t.to })
      }
    }
    for (const l of legs) {
      if (l.start + l.minutes <= 1440) continue
      const at = dayDifference(l.date, date) * 1440 + minute
      if (at >= l.start && at < l.start + l.minutes) return { trip: t, from: l.from, to: l.to }
    }
  }
  for (const b of data.days[date]?.blocks ?? []) {
    if (b.journey && b.travel && !b.travel.auto && minute >= b.startMinutes && minute < b.startMinutes + b.durationMinutes) {
      const name = (pid: string) => data.places?.items.find((p) => p.id === pid)?.name ?? pid
      return { from: name(b.travel.from), to: name(b.travel.to) }
    }
  }
  return undefined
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
