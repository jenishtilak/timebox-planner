import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { applyTripPlan, findPlaceId, saveTripWithJourneys, setTripStatus, ensureTripPlaces } from '../src/trips.ts'
import { locationAt, migrateTrips, tripRouteLabel } from '../src/tripLocation.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { planTrip } from '../src/aiTripPlan.ts'
import { withTravel } from '../src/places.ts'
import { plannerFromRecords, recordsFromData } from '../src/sync/records.ts'
import type { PlannerData, Trip } from '../src/types.ts'

const trip: Trip = {
  id: 'route', title: 'Family visit', from: 'Chennai', to: 'Tirunelveli',
  startDate: '2027-02-05', endDate: '2027-02-07', departureMinutes: 8 * 60, journeyMinutes: 120,
  returnTrip: { date: '2027-02-07', startMinutes: 17 * 60, minutes: 120 },
  purpose: 'Visit family', goalIds: [], notes: '', status: 'planned', updatedAt: 1,
}
const legs = (d: PlannerData) => Object.entries(d.days).flatMap(([date, day]) => day.blocks.filter(b => b.tripLeg).map(block => ({ date, block })))

let result = saveTripWithJourneys(defaultData(), trip)
assert(result.data, result.error)
let d = result.data!
assert.equal(legs(d).length, 2)
const out = legs(d).find(x => x.block.tripLeg === 'outbound')!
const back = legs(d).find(x => x.block.tripLeg === 'return')!
assert.equal(out.date, '2027-02-05')
assert.deepEqual(out.block.travel, { from: findPlaceId(d, 'Chennai'), to: findPlaceId(d, 'Tirunelveli') })
assert.deepEqual(back.block.travel, { from: findPlaceId(d, 'Tirunelveli'), to: findPlaceId(d, 'Chennai') })
assert.equal(tripRouteLabel(d.trips!.items[0]!), 'Chennai → Tirunelveli → Chennai')
assert.equal(locationAt(d, '2027-02-06'), findPlaceId(d, 'Tirunelveli'))
assert.equal(locationAt(d, '2027-02-08'), findPlaceId(d, 'Chennai'))

const saved = sanitizePlanner(JSON.parse(JSON.stringify(d)))!
assert.deepEqual(saved.trips, d.trips)
assert.equal(legs(saved).length, 2)
assert.deepEqual(plannerFromRecords(recordsFromData(d, {}, 10), '').data.trips, d.trips)

let ai = await planTrip(d, d.trips!.items[0]!, 'mock', '2027-02-01')
assert.equal(ai.itinerary.filter(i => i.tripLeg === 'outbound').length, 1)
assert.equal(ai.itinerary.filter(i => i.tripLeg === 'return').length, 1)
assert(ai.packing.some(p => /return ticket/i.test(p.text)))
assert(ai.prep.some(p => /return journey/i.test(p.title)))
d = applyTripPlan(d, trip.id, ai).data
assert.equal(legs(d).length, 2, 'applying AI does not duplicate journeys')
d = applyTripPlan(d, trip.id, ai).data
assert.equal(legs(d).length, 2)

const other = { ...d.trips!.items[0]!, returnTrip: { ...trip.returnTrip!, to: 'Madurai' } }
result = saveTripWithJourneys(d, other)
assert(result.data, result.error)
assert.equal(tripRouteLabel(result.data!.trips!.items[0]!), 'Chennai → Tirunelveli → Madurai')
assert.equal(locationAt(result.data!, '2027-02-08'), findPlaceId(result.data!, 'Madurai'))

const oneWay: Trip = { ...trip }
delete oneWay.returnTrip
result = saveTripWithJourneys(d, oneWay)
assert(result.data, result.error)
let one = result.data!
assert.equal(legs(one).length, 1)
assert.equal(tripRouteLabel(one.trips!.items[0]!), 'Chennai → Tirunelveli')
assert.equal(locationAt(one, '2027-03-01'), findPlaceId(one, 'Tirunelveli'))

one = ensureTripPlaces(one, ['Chennai'])
one = { ...one, days: { ...one.days, '2027-03-01': { ...emptyDay('2027-03-01'), blocks: [
  { id: 'meeting', title: 'Meeting in Chennai', startMinutes: 600, durationMinutes: 60, color: 'sage', done: false, priority: false, placeId: findPlaceId(one, 'Chennai') },
] } } }
one = withTravel(one)
const later = one.days['2027-03-01']!.blocks.find(b => b.travel?.auto)
assert(later, 'later travel starts from the one-way destination')
assert.equal(later!.travel!.from, findPlaceId(one, 'Tirunelveli'))

ai = await planTrip(defaultData(), { ...oneWay, journeys: true }, 'mock', '2027-02-01')
assert(!ai.itinerary.some(i => i.tripLeg === 'return' || (i.kind === 'travel' && i.to === 'Chennai')))
assert(ai.packing.some(p => /staying in Tirunelveli/i.test(p.text)))

const cancelled = setTripStatus(one, trip.id, 'cancelled')
assert.equal(legs(cancelled.data!).length, 0)

const conflict = defaultData()
conflict.days['2027-02-05'] = { ...emptyDay('2027-02-05'), blocks: [
  { id: 'busy', title: 'Busy', startMinutes: 480, durationMinutes: 60, color: 'ink', done: false, priority: false },
] }
assert.match(saveTripWithJourneys(conflict, trip).error ?? '', /overlaps/)
assert.match(saveTripWithJourneys(defaultData(), { ...trip, returnTrip: { date: trip.startDate, startMinutes: 540 } }).error ?? '', /after the outbound/)

// Existing trips: destination becomes To; missing origin uses default or Home.
let legacy = defaultData()
legacy.places = { items: [{ id: 'home', name: 'Home' }, { id: 'base', name: 'Chennai' }], routes: [], defaultMinutes: 30, updatedAt: 1 }
const old: Record<string, unknown> = { ...oneWay, from: '', to: '' }
old.destination = 'Tirunelveli'
legacy = { ...legacy, trips: { items: [old as unknown as Trip] } }
let migrated = sanitizePlanner(legacy)!
assert.equal(migrated.trips!.items[0]!.to, 'Tirunelveli')
assert.equal(migrated.trips!.items[0]!.from, 'Home')
legacy = { ...legacy, places: { ...legacy.places!, defaultPlaceId: 'base' } }
migrated = sanitizePlanner(legacy)!
assert.equal(migrated.trips!.items[0]!.from, 'Chennai')
const preserved = sanitizePlanner({ ...legacy, trips: { items: [{ ...oneWay, from: 'Madurai' }] } })!
assert.equal(preserved.trips!.items[0]!.from, 'Madurai')
assert.equal(migrateTrips(migrated), migrated)

// Real-model response path uses the new route and fixes dates and places.
const originalFetch = globalThis.fetch
let prompt = ''
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  prompt = String(init?.body ?? '')
  const content = JSON.stringify({
    days: [{ date: trip.startDate, items: [{ start: '07:00', durationMinutes: 60, kind: 'visit', title: 'Visit the temple' }] }],
    packing: ['Clothes'], prep: [],
  })
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch
try {
  const real = await planTrip(defaultData(), { ...trip, journeys: true }, 'test-key', '2027-02-01')
  assert.match(prompt, /Tirunelveli/)
  assert.match(prompt, /returnTrip/)
  const visit = real.itinerary.find(i => i.title === 'Visit the temple')!
  assert(visit.startMinutes >= 600)
  assert.equal(visit.place, 'Tirunelveli')
  assert(real.itinerary.some(i => i.tripLeg === 'return'))
} finally {
  globalThis.fetch = originalFetch
}
console.log('trip route tests passed')
