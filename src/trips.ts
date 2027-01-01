import { dayDifference, journeyBlocks, lastJourneyDay, MAX_JOURNEY_MINUTES } from './journeys'
import { journeyDuration, returnPlace } from './tripLocation'
import { applyRecurring } from './follow'
import { withDay } from './model'
import { emptyPlaces, ownPlaces, overlap, plainBlocks, resolver, syntheticPeriodPriority, TRAVEL_CATEGORY, travelCategory, withTravel } from './places'
import { addDays, getDay, parseDateKey, todayKey, uid } from './time'
import type { PlannerData, TimeBlock, Trip, TripBook, TripItem, TripItemKind, TripPlan, TripPrep } from './types'

type Row = Record<string, unknown>
const row = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const str = (v: unknown, max = 120): string => typeof v === 'string' ? v.trim().slice(0, max) : ''
export const samePlace = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()

export function validDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)) return false
  return todayKey(parseDateKey(v)) === v
}

export function dateRange(start: string, end: string, max = 60): string[] {
  const out: string[] = []
  if (!validDate(start) || !validDate(end)) return out
  for (let d = start; d <= end && out.length < max; d = addDays(d, 1)) out.push(d)
  return out
}

export function tripDates(trip: Trip): string[] {
  return dateRange(trip.startDate, trip.endDate)
}

export const TRIP_KINDS: TripItemKind[] = ['travel', 'meeting', 'visit', 'free', 'meal', 'habit']

export function sanitizeTripPlan(value: unknown, trip: Pick<Trip, 'startDate' | 'endDate'>): TripPlan | undefined {
  if (!value || typeof value !== 'object') return undefined
  const p = row(value)
  const seen = new Set<string>()
  const id = (v: unknown) => {
    let key = str(v, 100) || uid()
    if (seen.has(key)) key = uid()
    seen.add(key)
    return key
  }
  const itinerary: TripItem[] = list(p.itinerary).slice(0, 600).flatMap((v) => {
    const i = row(v)
    const title = str(i.title, 140)
    const start = i.startMinutes
    const duration = i.durationMinutes
    if (!title || !validDate(i.date) || i.date < trip.startDate || i.date > trip.endDate) return []
    if (typeof start !== 'number' || !Number.isFinite(start) || typeof duration !== 'number' || !Number.isFinite(duration)) return []
    const overnight = i.kind === 'travel' && start + duration > 1440
    if (start < 0 || start >= 1440 || duration <= 0 || (start + duration > 1440 && !overnight)) return []
    if (overnight) {
      if (duration > MAX_JOURNEY_MINUTES ||
          lastJourneyDay(i.date, start, duration) > addDays(trip.startDate, 59)) return []
    }
    const kind = TRIP_KINDS.includes(i.kind as TripItemKind) ? i.kind as TripItemKind : 'visit'
    return [{
      id: id(i.id), date: i.date, title, kind,
      ...(i.tripLeg === 'outbound' || i.tripLeg === 'return' ? { tripLeg: i.tripLeg as 'outbound' | 'return' } : {}),
      startMinutes: Math.round(start), durationMinutes: Math.max(1, Math.round(duration)),
      ...(str(i.place, 80) ? { place: str(i.place, 80) } : {}),
      ...(str(i.from, 80) ? { from: str(i.from, 80) } : {}),
      ...(str(i.to, 80) ? { to: str(i.to, 80) } : {}),
      ...(str(i.goalId) ? { goalId: str(i.goalId) } : {}),
    }]
  })
  const prep: TripPrep[] = list(p.prep).slice(0, 60).flatMap((v) => {
    const i = row(v)
    const title = str(i.title, 140)
    if (!title || !validDate(i.date) || i.date >= trip.startDate) return []
    return [{ id: id(i.id), date: i.date, title, destination: i.destination === 'box' ? 'box' as const : 'dump' as const }]
  })
  return {
    itinerary: itinerary.filter((i) => i.startMinutes + i.durationMinutes <= 1440 || (i.kind === 'travel' && i.durationMinutes <= MAX_JOURNEY_MINUTES)),
    prep,
    packing: list(p.packing).slice(0, 100).flatMap((v) => {
      const i = typeof v === 'string' ? { text: v } : row(v)
      const text = str(i.text, 140)
      return text ? [{ id: id((i as Row).id), text, done: (i as Row).done === true }] : []
    }),
  }
}

export function sanitizeTrips(value: unknown): TripBook | undefined {
  if (!value || typeof value !== 'object') return undefined
  const b = row(value)
  const deleted = [...new Set(list(b.deleted).filter((d): d is string => typeof d === 'string' && !!d))]
  const seen = new Set(deleted)
  const items: Trip[] = list(b.items).flatMap((v) => {
    const t = row(v)
    const id = str(t.id, 100)
    const title = str(t.title, 140)
    if (!id || !title || seen.has(id) || !validDate(t.startDate) || !validDate(t.endDate) || t.endDate < t.startDate) return []
    seen.add(id)
    const dates = { startDate: t.startDate, endDate: t.endDate }
    const plan = sanitizeTripPlan(t.plan, dates)
    const minute = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 1440
    const duration = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= MAX_JOURNEY_MINUTES
    const back = row(t.returnTrip)
    const returnTrip = validDate(back.date) && back.date >= t.startDate && back.date <= t.endDate && minute(back.startMinutes)
      ? {
          date: back.date, startMinutes: back.startMinutes,
          ...(str(back.to, 80) ? { to: str(back.to, 80) } : {}),
          ...(duration(back.minutes) ? { minutes: back.minutes } : {}),
        }
      : undefined
    return [{
      id, title, ...dates,
      from: str(t.from, 80), to: str(t.to, 80) || str(t.destination, 80),
      ...(t.journeys === true ? { journeys: true } : {}),
      ...(minute(t.departureMinutes) ? { departureMinutes: t.departureMinutes } : {}),
      ...(duration(t.journeyMinutes) ? { journeyMinutes: t.journeyMinutes } : {}),
      ...(returnTrip ? { returnTrip } : {}),
      purpose: str(t.purpose, 500), notes: str(t.notes, 2000),
      goalIds: [...new Set(list(t.goalIds).filter((g): g is string => typeof g === 'string' && !!g))],
      status: t.status === 'booked' || t.status === 'completed' || t.status === 'cancelled' ? t.status : 'planned' as const,
      updatedAt: typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) ? t.updatedAt : 0,
      ...(plan ? { plan } : {}),
    }]
  })
  return { items, ...(deleted.length ? { deleted } : {}) }
}

export function mergeTrips(local?: TripBook, remote?: TripBook): TripBook | undefined {
  if (!local) return remote
  if (!remote) return local
  const deleted = [...new Set([...(local.deleted ?? []), ...(remote.deleted ?? [])])].sort()
  const map = new Map<string, Trip>()
  for (const t of [...local.items, ...remote.items]) {
    if (deleted.includes(t.id)) continue
    const old = map.get(t.id)
    if (!old || t.updatedAt > old.updatedAt || (t.updatedAt === old.updatedAt && JSON.stringify(t) > JSON.stringify(old))) map.set(t.id, t)
  }
  return { items: [...map.values()], ...(deleted.length ? { deleted } : {}) }
}

export function tripOn(data: PlannerData, date: string): Trip | undefined {
  return data.trips?.items.find((t) => t.status !== 'cancelled' && t.status !== 'completed' && t.startDate <= date && date <= t.endDate)
}

export function findPlaceId(data: PlannerData, name?: string): string | undefined {
  return name ? data.places?.items.find((p) => samePlace(p.name, name))?.id : undefined
}

export function ensureTripPlaces(data: PlannerData, names: Array<string | undefined>): PlannerData {
  const book = data.places ?? emptyPlaces()
  const items = [...book.items]
  for (const name of names) {
    const n = (name ?? '').trim().slice(0, 80)
    if (n && !items.some((p) => samePlace(p.name, n))) items.push({ id: uid(), name: n })
  }
  let categories = data.categories
  if (names.some((n) => !!n?.trim()) && !categories.some((c) => c.id === travelCategory(data))) {
    categories = [...categories, { id: TRAVEL_CATEGORY, name: 'Travel', color: 'ink' }]
  }
  if (items.length === book.items.length) return categories === data.categories ? data : { ...data, categories }
  return {
    ...data, categories,
    places: { ...book, items, updatedAt: Math.max(Date.now(), book.updatedAt + 1) },
  }
}

export function upsertTrip(data: PlannerData, trip: Trip): PlannerData {
  const previous = data.trips?.items.find((t) => t.id === trip.id)
  const saved = { ...trip, updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1) }
  return {
    ...data,
    trips: {
      ...data.trips,
      items: previous ? data.trips!.items.map((t) => t.id === trip.id ? saved : t) : [...(data.trips?.items ?? []), saved],
    },
  }
}

const PORTABLE_WORDS = /\b(read|reading|journal|journaling|meditat\w*|pray|prayer|bible|stretch\w*|breath\w*|write|writing|study|planning|plan tomorrow|learn\w*|listen\w*|podcast|walk\w*|call)\b/i

export function goalPortable(data: PlannerData, goalId: string | undefined, trip: Trip): boolean {
  if (!goalId) return false
  const priority = syntheticPeriodPriority(data, goalId)
  if (priority) {
    const priorityPlaces = resolver(data).validPlaces(priority)
    if (priorityPlaces.some((place) => samePlace(data.places?.items.find((p) => p.id === place)?.name, trip.to))) return true
    if (priority.goalId && priority.goalId !== goalId) return goalPortable(data, priority.goalId, trip)
  }
  let id: string | undefined = goalId
  const seen = new Set<string>()
  const goals = [...Object.values(data.years), ...Object.values(data.months), ...Object.values(data.weeks)].flatMap((p) => p.goals)
  while (id && !seen.has(id)) {
    seen.add(id)
    const g = goals.find((x) => x.id === id)
    if (!g) break
    if (g.portable !== undefined) return g.portable
    if (trip.goalIds.includes(g.id)) return true
    id = g.parentId
  }
  const places = resolver(data).goalPlaces(goalId)
  if (places.length) {
    return places.some((place) => samePlace(data.places?.items.find((p) => p.id === place)?.name, trip.to))
  }
  const g = goals.find((x) => x.id === goalId)
  return !!g && PORTABLE_WORDS.test(g.text + ' ' + (g.brief ?? ''))
}

export function habitPortable(data: PlannerData, habitId: string, trip: Trip): boolean {
  const h = data.habits.find((x) => x.id === habitId)
  if (!h) return false
  if (h.portable !== undefined) return h.portable
  const places = resolver(data).habitPlaces(h.id)
  if (places.some((place) => samePlace(data.places?.items.find((p) => p.id === place)?.name, trip.to))) return true
  const own = ownPlaces(h)
  if (!own.length && h.goalId && trip.goalIds.includes(h.goalId)) return true
  if (own.length && !own.some((place) => samePlace(data.places?.items.find((p) => p.id === place)?.name, trip.to))) {
    // A habit normally done at home can still travel if its own activity is portable.
    return PORTABLE_WORDS.test(h.name)
  }
  return PORTABLE_WORDS.test(h.name) || (h.goalId ? goalPortable(data, h.goalId, trip) : false)
}

/** Portable work on a trip happens at the destination, except on the final return day use no fixed place. */
export function portablePlace(data: PlannerData, date: string): string | undefined {
  const trip = tripOn(data, date)
  return trip ? findPlaceId(data, trip.to) : undefined
}

export function nearestSlot(
  blocks: Array<{ startMinutes: number; durationMinutes: number }>,
  want: number,
  duration: number,
  start: number,
  end: number,
  step = 5,
): number | null {
  const candidates = new Set<number>()
  if (Number.isFinite(want)) candidates.add(Math.round(want))
  candidates.add(start)
  for (const b of blocks) {
    candidates.add(b.startMinutes + b.durationMinutes)
    candidates.add(b.startMinutes - duration)
  }
  for (let s = Math.ceil(start / 30) * 30; s + duration <= end; s += 30) candidates.add(s)
  const origin = Number.isFinite(want) ? want : start
  const sorted = [...candidates].filter((s) => s >= start && s + duration <= end && s % step === 0)
    .sort((a, b) => Math.abs(a - origin) - Math.abs(b - origin) || a - b)
  for (const s of sorted) if (!blocks.some((b) => overlap(b, { startMinutes: s, durationMinutes: duration }))) return s
  // Fall back to boundaries that are not aligned.
  if (step > 1) return nearestSlot(blocks, want, duration, start, end, 1)
  return null
}

export function removeAppliedTrip(data: PlannerData, tripId: string): PlannerData {
  const days = { ...data.days }
  for (const [date, page] of Object.entries(days)) {
    const blocks = page.blocks.filter((b) => b.tripId !== tripId || b.done)
    const dump = page.dump.filter((d) => d.tripId !== tripId || d.done)
    if (blocks.length !== page.blocks.length || dump.length !== page.dump.length) days[date] = { ...page, blocks, dump }
  }
  return { ...data, days }
}

export function deleteTrip(data: PlannerData, id: string, removeScheduled: boolean): PlannerData {
  const next = removeScheduled ? removeAppliedTrip(data, id) : data
  return {
    ...next,
    trips: {
      ...next.trips,
      items: (next.trips?.items ?? []).filter((t) => t.id !== id),
      deleted: [...new Set([...(next.trips?.deleted ?? []), id])],
    },
  }
}

export function tripJourneys(data: PlannerData, trip: Trip): TripItem[] {
  const start = trip.departureMinutes ?? Math.max(data.settings.dayStartMinutes, 8 * 60)
  const duration = trip.journeyMinutes ?? journeyDuration(data, trip.from, trip.to)
  const out: TripItem[] = [{
    id: 'journey-outbound', date: trip.startDate, startMinutes: start,
    durationMinutes: Math.max(1, duration),
    title: ('Travel: ' + trip.from + ' → ' + trip.to).slice(0, 140),
    kind: 'travel', from: trip.from, to: trip.to, tripLeg: 'outbound',
  }]
  if (trip.returnTrip) {
    const back = trip.returnTrip
    const to = returnPlace(trip)
    out.push({
      id: 'journey-return', date: back.date, startMinutes: back.startMinutes,
      durationMinutes: Math.max(1, back.minutes ?? journeyDuration(data, trip.to, to)),
      title: ('Travel: ' + trip.to + ' → ' + to).slice(0, 140),
      kind: 'travel', from: trip.to, to, tripLeg: 'return',
    })
  }
  return out
}

function clearJourneys(data: PlannerData, id: string): PlannerData {
  let days = data.days
  const completed = new Set<string>()
  for (const day of Object.values(data.days)) for (const b of day.blocks) {
    if (b.tripId === id && b.done && b.journey) completed.add(b.journey.id)
  }
  for (const [date, day] of Object.entries(data.days)) {
    const blocks = day.blocks.filter((b) => !(b.tripId === id && b.tripLeg && !b.done && !(b.journey && completed.has(b.journey.id))))
    if (blocks.length !== day.blocks.length) {
      if (days === data.days) days = { ...days }
      days[date] = { ...day, blocks }
    }
  }
  return days === data.days ? data : { ...data, days }
}

/** Save a trip and create or replace its outbound and return travel boxes. */
export function saveTripWithJourneys(data: PlannerData, input: Trip): { data: PlannerData; error?: never } | { error: string; data?: never } {
  const trip: Trip = { ...input, journeys: true }
  if (trip.returnTrip) {
    const back = { ...trip.returnTrip }
    if (!back.to?.trim() || samePlace(back.to, trip.from)) delete back.to
    trip.returnTrip = back
    trip.endDate = back.date
  }
  if (!validDate(trip.startDate) || !validDate(trip.endDate) || trip.endDate < trip.startDate) return { error: 'The end date must be on or after the start date.' }
  if (addDays(trip.startDate, tripDates(trip).length - 1) < trip.endDate) return { error: 'Choose a trip of up to 60 days.' }
  const legs = tripJourneys(data, trip)
  for (const leg of legs) {
    if (Number.isInteger(leg.startMinutes) && leg.startMinutes >= 0 && leg.startMinutes < 1440 &&
        Number.isInteger(leg.durationMinutes) && leg.durationMinutes >= 1 && leg.durationMinutes <= MAX_JOURNEY_MINUTES) {
      const last = lastJourneyDay(leg.date, leg.startMinutes, leg.durationMinutes)
      if (last > trip.endDate) trip.endDate = last
    }
  }
  if (addDays(trip.startDate, tripDates(trip).length - 1) < trip.endDate) return { error: 'Choose a trip of up to 60 days.' }
  if (trip.returnTrip && samePlace(returnPlace(trip), trip.to)) return { error: 'The return destination must be different from the trip destination.' }

  for (const leg of legs) {
    const requested = leg.tripLeg === 'return'
      ? trip.returnTrip?.minutes ?? journeyDuration(data, leg.from!, leg.to!)
      : trip.journeyMinutes ?? journeyDuration(data, leg.from!, leg.to!)
    if (!Number.isInteger(leg.startMinutes) || leg.startMinutes < 0 || leg.startMinutes >= 1440 ||
        !Number.isInteger(requested) || requested < 1 || requested > MAX_JOURNEY_MINUTES) {
      return { error: 'Enter a valid departure time and a journey duration of up to 14 days.' }
    }
  }
  if (legs.length === 2 &&
      dayDifference(legs[0]!.date, legs[1]!.date) * 1440 + legs[1]!.startMinutes < legs[0]!.startMinutes + legs[0]!.durationMinutes) {
    return { error: 'The return journey must start after the outbound journey ends.' }
  }

  let next = clearJourneys(data, trip.id)
  const legacyTrip = data.trips?.items.find((t) => t.id === trip.id)
  if (legacyTrip && !legacyTrip.journeys) {
    const fromId = findPlaceId(data, legacyTrip.from) ?? legacyTrip.from
    const toId = findPlaceId(data, legacyTrip.to) ?? legacyTrip.to
    const removed = new Set<string>()
    const days = { ...next.days }
    for (const [date, day] of Object.entries(next.days)) {
      const blocks = day.blocks.filter((b) => {
        const main = b.tripId === trip.id && !b.done && !!b.travel &&
          ((b.travel.from === fromId && b.travel.to === toId) || (b.travel.from === toId && b.travel.to === fromId))
        if (main) removed.add(b.id)
        return !main
      })
      if (blocks.length !== day.blocks.length) days[date] = { ...day, blocks }
    }
    next = { ...next, days }
  }
  next = ensureTripPlaces(next, [trip.from, trip.to, ...(trip.returnTrip ? [returnPlace(trip)] : [])])
  if (trip.status !== 'cancelled') {
    for (const leg of legs) {
      const id = 'trip-' + trip.id + '-' + leg.id
      const completed = Object.values(next.days).some((d) => d.blocks.some((b) => (b.id === id || b.journey?.id === id) && b.done))
      if (completed) continue
      const base: TimeBlock = {
        id, title: leg.title, startMinutes: leg.startMinutes, durationMinutes: leg.durationMinutes,
        color: 'ink', done: false, priority: false, tripId: trip.id, tripLeg: leg.tripLeg,
        categoryId: travelCategory(next),
        travel: { from: findPlaceId(next, leg.from)!, to: findPlaceId(next, leg.to)! },
      }
      for (const { date, block } of journeyBlocks(base, leg.date)) {
        next = applyRecurring(next, date)
        const page = getDay(next, date)
        const conflict = plainBlocks(page.blocks).find((b) => overlap(b, block))
        if (conflict) return { error: (leg.tripLeg === 'return' ? 'The return journey' : 'The outbound journey') + ' on ' + date + ' overlaps “' + conflict.title + '”. Choose another time or duration.' }
        next = withDay(next, date, (d) => ({ ...d, blocks: [...d.blocks, block].sort((a, b) => a.startMinutes - b.startMinutes) }))
      }
    }
  }
  const previous = data.trips?.items.find((t) => t.id === trip.id)
  if (previous?.plan) {
    const old = sanitizeTripPlan(previous.plan, trip)
    if (old) trip.plan = {
      ...old,
      itinerary: [...old.itinerary.filter((i) => !i.tripLeg && (previous.journeys || !(i.kind === 'travel' &&
          ((samePlace(i.from, previous.from) && samePlace(i.to, previous.to)) ||
           (samePlace(i.from, previous.to) && samePlace(i.to, previous.from)))))), ...legs]
        .sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes),
    }
  }
  next = upsertTrip(next, trip)
  return { data: withTravel(next) }
}

export function setTripStatus(data: PlannerData, id: string, status: Trip['status']): { data: PlannerData; error?: never } | { error: string; data?: never } {
  const trip = data.trips?.items.find((t) => t.id === id)
  if (!trip) return { data }
  if (trip.journeys && status === 'cancelled') {
    return { data: withTravel(upsertTrip(clearJourneys(data, id), { ...trip, status })) }
  }
  if (trip.journeys && trip.status === 'cancelled') return saveTripWithJourneys(data, { ...trip, status })
  return { data: upsertTrip(data, { ...trip, status }) }
}

export function applyTripPlan(data: PlannerData, tripId: string, plan: TripPlan): { data: PlannerData; boxes: number; dumps: number; moved: number } {
  const trip = data.trips?.items.find((t) => t.id === tripId)
  if (!trip) throw new Error('This trip no longer exists.')
  let cleaned = removeAppliedTrip(data, tripId)
  if (trip.journeys) {
    // Keep the journeys created with the trip; AI applies only the rest of its plan.
    const keep: Array<{ date: string; block: TimeBlock }> = []
    for (const [date, day] of Object.entries(data.days)) for (const block of day.blocks) {
      if (block.tripId === tripId && block.tripLeg && !block.done) keep.push({ date, block })
    }
    for (const { date, block } of keep) cleaned = withDay(cleaned, date, (d) => ({ ...d, blocks: [...d.blocks, block] }))
  }
  let next = cleaned
  next = ensureTripPlaces(next, [
    trip.from, trip.to, ...(trip.returnTrip ? [returnPlace(trip)] : []),
    ...plan.itinerary.flatMap((i) => i.kind === 'travel' ? [i.from || trip.from, i.to || trip.to] : [i.place]),
  ])
  const place = (name?: string) => findPlaceId(next, name)
  let boxes = 0
  let dumps = 0
  let moved = 0
  const applied: TripPlan = { packing: plan.packing, itinerary: [], prep: [] }
  if (trip.journeys) {
    applied.itinerary.push(...plan.itinerary.filter((i) => i.tripLeg))
  }

  for (const date of [...new Set([...plan.itinerary.map((i) => i.date), ...plan.prep.map((i) => i.date)])].sort()) {
    next = withTravel(applyRecurring(next, date))
    const items = plan.itinerary.filter((i) => i.date === date && !(trip.journeys && i.tripLeg)).sort((a, b) => a.startMinutes - b.startMinutes)
    for (const item of items) {
      const existing = getDay(next, date).blocks
      const doneId = 'trip-' + trip.id + '-' + item.id
      if (existing.some((b) => b.id === doneId)) {
        applied.itinerary.push(item)
        continue
      }
      const matchingHabit = item.kind === 'habit'
        ? next.habits.find((h) => h.name.trim().toLowerCase() === item.title.trim().toLowerCase())
        : undefined
      const bookedHabit = matchingHabit ? existing.find((b) => b.habitId === matchingHabit.id) : undefined
      if (bookedHabit && (!bookedHabit.autoHabit || bookedHabit.done)) {
        applied.itinerary.push({ ...item, startMinutes: bookedHabit.startMinutes, durationMinutes: bookedHabit.durationMinutes })
        continue
      }
      const available = bookedHabit ? existing.filter((b) => b.id !== bookedHabit.id) : existing
      const from = item.from || trip.from
      const to = item.to || trip.to
      const travel = item.kind === 'travel'
      const duration = travel ? item.durationMinutes : Math.max(30, item.durationMinutes)
      if (travel && item.startMinutes + duration > 1440) {
        const base: TimeBlock = {
          id: doneId, title: item.title, startMinutes: item.startMinutes, durationMinutes: duration,
          color: 'ink', done: false, priority: false, tripId: trip.id,
          categoryId: travelCategory(next),
          travel: { from: place(from) ?? from, to: place(to) ?? to },
          ...(item.goalId ? { goalId: item.goalId } : {}),
        }
        const parts = journeyBlocks(base, date)
        for (const p of parts) next = withTravel(applyRecurring(next, p.date))
        const conflict = parts.some((p) => p.date > addDays(trip.startDate, 59) ||
          plainBlocks(getDay(next, p.date).blocks).some((b) => overlap(b, p.block)))
        if (conflict) {
          next = withDay(next, date, (d) => ({ ...d, dump: [...d.dump, { id: doneId, text: item.title, done: false, tripId: trip.id }] }))
          dumps++
          continue
        }
        for (const p of parts) {
          next = withDay(next, p.date, (d) => ({ ...d, blocks: [...d.blocks, p.block].sort((a, b) => a.startMinutes - b.startMinutes) }))
        }
        boxes += parts.length
        applied.itinerary.push(item)
        continue
      }
      const loc = travel ? undefined : place(item.place || (trip.journeys ? trip.to : undefined))
      const start = nearestSlot(plainBlocks(available), item.startMinutes, duration, next.settings.dayStartMinutes, next.settings.dayEndMinutes)
      if (start === null) {
        next = withDay(next, date, (d) => ({ ...d, dump: [...d.dump, { id: doneId, text: item.title, done: false, tripId: trip.id }] }))
        dumps++
        continue
      }
      if (start !== item.startMinutes) moved++
      const block: TimeBlock = {
        id: doneId, title: item.title, startMinutes: start, durationMinutes: duration,
        color: travel ? 'ink' : item.kind === 'meal' ? 'ochre' : item.kind === 'free' ? 'teal' : 'sage',
        done: false, priority: false, tripId: trip.id,
        ...(bookedHabit && matchingHabit ? { habitId: matchingHabit.id } : {}),
        ...(travel ? { categoryId: travelCategory(next), travel: { from: place(from) ?? from, to: place(to) ?? to } } : {}),
        ...(loc ? { placeId: loc } : {}),
        ...(item.goalId ? { goalId: item.goalId } : {}),
      }
      next = withDay(next, date, (d) => ({ ...d, blocks: [...d.blocks.filter((b) => b.id !== bookedHabit?.id), block] }))
      boxes++
      applied.itinerary.push({ ...item, startMinutes: start, durationMinutes: duration })
    }
    for (const item of plan.prep.filter((p) => p.date === date)) {
      const id = 'trip-' + trip.id + '-' + item.id
      const page = getDay(next, date)
      if (page.blocks.some((b) => b.id === id) || page.dump.some((d) => d.id === id)) {
        applied.prep.push(item)
        continue
      }
      const start = item.destination === 'box'
        ? nearestSlot(withTravel(next).days[date]?.blocks ?? page.blocks, Math.max(18 * 60, next.settings.dayStartMinutes), 30, next.settings.dayStartMinutes, next.settings.dayEndMinutes)
        : null
      if (start !== null) {
        next = withDay(next, date, (d) => ({
          ...d,
          blocks: [...d.blocks, { id, title: item.title, startMinutes: start, durationMinutes: 30, color: 'ochre', done: false, priority: false, tripId: trip.id, categoryId: travelCategory(next) }],
        }))
        boxes++
      } else {
        next = withDay(next, date, (d) => ({ ...d, dump: [...d.dump, { id, text: item.title, done: false, tripId: trip.id }] }))
        dumps++
      }
      applied.prep.push(item)
    }
  }
  let endDate = trip.endDate
  for (const i of applied.itinerary) {
    if (i.kind === 'travel' && i.startMinutes + i.durationMinutes > 1440) {
      const last = lastJourneyDay(i.date, i.startMinutes, i.durationMinutes)
      if (last > endDate) endDate = last
    }
  }
  next = upsertTrip(next, { ...trip, endDate, plan: applied })
  return { data: withTravel(next), boxes, dumps, moved }
}

export function addQuickTravel(data: PlannerData, date: string, input: { from: string; to: string; startMinutes: number; durationMinutes: number }): { data: PlannerData } | { error: string } {
  const from = input.from.trim().slice(0, 80)
  const to = input.to.trim().slice(0, 80)
  if (!from || !to) return { error: 'Enter where you start and where you are going.' }
  if (samePlace(from, to)) return { error: 'Choose two different places.' }
  if (!Number.isFinite(input.startMinutes) || !Number.isFinite(input.durationMinutes) || input.durationMinutes < 1 || input.startMinutes < 0) return { error: 'Enter a valid start time and travel duration.' }
  const candidate = { startMinutes: Math.round(input.startMinutes), durationMinutes: Math.round(input.durationMinutes) }
  if (candidate.startMinutes + candidate.durationMinutes > 1440) {
    if (candidate.startMinutes >= 1440 || candidate.durationMinutes > MAX_JOURNEY_MINUTES) return { error: 'Enter a valid start time and a travel duration of up to 14 days.' }
    let next = ensureTripPlaces(data, [from, to])
    const base: TimeBlock = {
      id: uid(), title: 'Travel: ' + from + ' → ' + to, ...candidate,
      color: 'ink', done: false, priority: false, categoryId: travelCategory(next),
      travel: { from: findPlaceId(next, from)!, to: findPlaceId(next, to)! },
    }
    for (const part of journeyBlocks(base, date)) {
      next = applyRecurring(next, part.date)
      if (plainBlocks(getDay(next, part.date).blocks).some((b) => overlap(b, part.block))) return { error: 'This overlaps another time box on ' + part.date + '. Choose another time or a shorter duration.' }
      next = withDay(next, part.date, (d) => ({ ...d, blocks: [...d.blocks, part.block].sort((a, b) => a.startMinutes - b.startMinutes) }))
    }
    return { data: withTravel(next, data) }
  }
  if (candidate.startMinutes < data.settings.dayStartMinutes || candidate.startMinutes + candidate.durationMinutes > data.settings.dayEndMinutes) return { error: 'This travel time is outside your day hours.' }
  const base = applyRecurring(data, date)
  if (plainBlocks(getDay(base, date).blocks).some((b) => overlap(b, candidate))) return { error: 'This overlaps another time box. Choose another time or a shorter duration.' }
  const next = ensureTripPlaces(base, [from, to])
  const block: TimeBlock = {
    id: uid(), title: 'Travel: ' + from + ' → ' + to, ...candidate,
    color: 'ink', done: false, priority: false, categoryId: travelCategory(next),
    travel: { from: findPlaceId(next, from)!, to: findPlaceId(next, to)! },
  }
  return { data: withTravel(withDay(next, date, (d) => ({ ...d, blocks: [...d.blocks, block] }))) }
}
