import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { dailyTravelMinutes } from '../src/places.ts'
import { dayStats, hoursByCategory } from '../src/follow.ts'
import { skipDayInfo, isSkipDay } from '../src/skipDays.ts'
import { awayPlace, locationAt, transitAt } from '../src/tripLocation.ts'
import { saveTripWithJourneys, addQuickTravel, applyTripPlan } from '../src/trips.ts'
import { planTrip } from '../src/aiTripPlan.ts'
import { deleteJourney, editJourney, linkedJourney, setJourneyDone, splitJourney } from '../src/journeys.ts'
import { UndoHistory, applyHistory } from '../src/undoHistory.ts'
import { sanitizePlanner } from '../src/storage.ts'
import type { PlannerData, Trip } from '../src/types.ts'

function baseData(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []
  d.places = {
    items: [
      { id: 'chn', name: 'Chennai', updatedAt: 1 },
      { id: 'tnv', name: 'Tirunelveli', updatedAt: 1 },
    ],
    routes: [{ from: 'chn', to: 'tnv', minutes: 600, updatedAt: 1 }],
    defaultPlaceId: 'chn',
    defaultMinutes: 30,
  }
  return d
}

// 1. splitJourney splits an overnight 10h train (22:00 -> 08:00 next day) accurately without losing or doubling minutes.
{
  const segs = splitJourney('2027-01-10', 22 * 60, 600)
  assert.equal(segs.length, 2)
  assert.deepEqual(segs[0], { date: '2027-01-10', startMinutes: 1320, durationMinutes: 120, part: 0 })
  assert.deepEqual(segs[1], { date: '2027-01-11', startMinutes: 0, durationMinutes: 480, part: 1 })
  assert.equal(segs.reduce((s, x) => s + x.durationMinutes, 0), 600)
}

// 2. Overnight trip outbound + return creates linked daily boxes, counts hours once, updates skip/away/transit/location.
{
  let d = baseData()
  const trip: Trip = {
    id: 'trip-1', title: 'Tirunelveli Visit', from: 'Chennai', to: 'Tirunelveli',
    startDate: '2027-01-10', endDate: '2027-01-13',
    departureMinutes: 22 * 60, journeyMinutes: 600,
    returnTrip: { date: '2027-01-12', startMinutes: 21 * 60, minutes: 600 },
    journeys: true, purpose: 'Family', goalIds: [], notes: '', status: 'planned', updatedAt: 1,
  }
  d = saveTripWithJourneys(d, trip).data

  // Outbound split across Jan 10 (120m) and Jan 11 (480m)
  assert.equal(dailyTravelMinutes(d, '2027-01-10'), 120)
  assert.equal(dailyTravelMinutes(d, '2027-01-11'), 480)
  assert.equal(dailyTravelMinutes(d, '2027-01-10') + dailyTravelMinutes(d, '2027-01-11'), 600)

  // Return split across Jan 12 (180m) and Jan 13 (420m)
  assert.equal(dailyTravelMinutes(d, '2027-01-12'), 180)
  assert.equal(dailyTravelMinutes(d, '2027-01-13'), 420)
  assert.equal(dailyTravelMinutes(d, '2027-01-12') + dailyTravelMinutes(d, '2027-01-13'), 600)

  // dayStats & hoursByCategory do not double-count
  const boxedTotal = ['2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13'].reduce((s, dt) => s + dayStats(d, dt).boxedMinutes, 0)
  assert.equal(boxedTotal, 1200)
  const catTravel = hoursByCategory(d, ['2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13']).find((c) => c.id === 'travel')
  assert.equal(catTravel?.minutes, 1200)

  // Skip days, transitAt, locationAt, awayPlace
  assert.ok(isSkipDay(d, '2027-01-10') && isSkipDay(d, '2027-01-11') && isSkipDay(d, '2027-01-12') && isSkipDay(d, '2027-01-13'))
  assert.equal(skipDayInfo(d, '2027-01-13')?.reason, 'travel')
  assert.equal(transitAt(d, '2027-01-11', 6 * 60)?.to, 'Tirunelveli')
  assert.equal(locationAt(d, '2027-01-11', 9 * 60), 'tnv')
  assert.equal(locationAt(d, '2027-01-13', 9 * 60), 'chn')
  assert.equal(awayPlace(d, '2027-01-11'), 'Tirunelveli')

  // Persistence round-trip via sanitizePlanner keeps journey metadata
  const reloaded = sanitizePlanner(JSON.parse(JSON.stringify(d)))!
  assert.equal(dailyTravelMinutes(reloaded, '2027-01-10') + dailyTravelMinutes(reloaded, '2027-01-11'), 600)
  assert.ok(reloaded.days['2027-01-11']!.blocks[0]!.journey?.part === 2)

  // Whole-journey edit, toggle done, delete, and Undo/Redo
  const part2 = d.days['2027-01-11']!.blocks[0]!
  assert.equal(linkedJourney(d, part2).length, 2)

  const marked = setJourneyDone(d, part2, true)
  assert.ok(linkedJourney(marked, part2).every((x) => x.block.done))

  const edited = editJourney(d, part2.id, { title: 'Nellai Express', date: '2027-01-10', startMinutes: 21 * 60, durationMinutes: 660 })
  assert.ok(edited.data)
  assert.equal(dailyTravelMinutes(edited.data!, '2027-01-10'), 180)
  assert.equal(dailyTravelMinutes(edited.data!, '2027-01-11'), 480)
  assert.equal(edited.data!.days['2027-01-10']!.blocks[0]!.title, 'Nellai Express')

  const history = new UndoHistory()
  const deleted = deleteJourney(edited.data!, edited.data!.days['2027-01-11']!.blocks[0]!.id)
  history.record(edited.data!, deleted, 'Journey deleted', false)
  assert.equal(dailyTravelMinutes(deleted, '2027-01-10'), 0)
  assert.equal(dailyTravelMinutes(deleted, '2027-01-11'), 0)

  const undone = applyHistory(deleted, history.past[0]!, 'undo')
  assert.equal(dailyTravelMinutes(undone, '2027-01-10'), 180)
  assert.equal(dailyTravelMinutes(undone, '2027-01-11'), 480)
}

// 3. Quick travel overnight journey splits into linked daily boxes and marks transitAt & skipDayInfo.
{
  const d = baseData()
  const res = addQuickTravel(d, '2027-01-20', { from: 'Chennai', to: 'Tirunelveli', startMinutes: 22 * 60, durationMinutes: 600 })
  assert.ok('data' in res)
  const next = res.data
  assert.equal(dailyTravelMinutes(next, '2027-01-20'), 120)
  assert.equal(dailyTravelMinutes(next, '2027-01-21'), 480)
  assert.ok(isSkipDay(next, '2027-01-21'))
  assert.equal(transitAt(next, '2027-01-21', 3 * 60)?.to, 'Tirunelveli')
}

// 4. AI trip plan with overnight travel works end-to-end.
{
  let d = baseData()
  const trip: Trip = {
    id: 'trip-ai', title: 'Overnight AI Trip', from: 'Chennai', to: 'Tirunelveli',
    startDate: '2027-02-01', endDate: '2027-02-03',
    departureMinutes: 22 * 60, journeyMinutes: 600,
    journeys: true, purpose: 'Work', goalIds: [], notes: '', status: 'planned', updatedAt: 1,
  }
  d = saveTripWithJourneys(d, trip).data
  const plan = await planTrip(d, trip, 'mock', '2027-01-04')
  const applied = applyTripPlan(d, trip.id, plan).data
  assert.equal(dailyTravelMinutes(applied, '2027-02-01') + dailyTravelMinutes(applied, '2027-02-02'), 600)
}

console.log('overnight journeys unit tests passed')
