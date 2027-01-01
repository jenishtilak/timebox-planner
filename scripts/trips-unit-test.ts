import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { planTrip } from '../src/aiTripPlan.ts'
import { addQuickTravel, applyTripPlan, deleteTrip, ensureTripPlaces, tripOn, upsertTrip } from '../src/trips.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { plannerFromRecords, recordsFromData } from '../src/sync/records.ts'
import { reserveHabits } from '../src/habitSchedule.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel, type TimeboxLevel } from '../src/aiTimebox.ts'
import type { PlannerData, Trip } from '../src/types.ts'

const trip: Trip = {
  id: 't1', title: 'Madurai schools', from: 'Chennai', to: 'Madurai',
  startDate: '2027-01-05', endDate: '2027-01-06', purpose: 'Meet school principals',
  goalIds: ['linked'], notes: 'Vegetarian meals', status: 'planned', updatedAt: 1,
}
let data: PlannerData = defaultData()
data.habits = [
  { id: 'read', name: 'Read', durationMinutes: 30 },
  { id: 'garden', name: 'Water the garden', durationMinutes: 30, portable: false },
]
data.months['2027-01'] = { month: '2027-01', goals: [
  { id: 'linked', text: 'Meet Madurai principals', done: false },
  { id: 'fixed', text: 'Renovate the office', done: false, portable: false },
] }
assert.equal(sanitizePlanner(data)!.trips, undefined)
data = ensureTripPlaces(upsertTrip(data, trip), [trip.from, trip.to])
data.days['2027-01-05'] = { ...emptyDay('2027-01-05'), blocks: [
  { id: 'existing', title: 'Existing call', startMinutes: 480, durationMinutes: 60, color: 'ink', done: false, priority: false },
] }

const plan = await planTrip(data, trip, 'mock', '2027-01-01')
assert(plan.itinerary.some(i => i.kind === 'travel'))
assert(plan.itinerary.some(i => i.kind === 'meal'))
assert(plan.itinerary.some(i => i.kind === 'free'))
assert(plan.packing.length > 0)
assert(plan.prep.length > 0 && plan.prep.every(p => p.date >= '2027-01-01' && p.date < trip.startDate))

const applied = applyTripPlan(data, trip.id, plan).data
assert.deepEqual(applied.days['2027-01-05'].blocks.find(b => b.id === 'existing'), data.days['2027-01-05'].blocks[0])
for (const [date, page] of Object.entries(applied.days)) {
  for (let i = 0; i < page.blocks.length; i++) for (let j = i + 1; j < page.blocks.length; j++) {
    const a = page.blocks[i], b = page.blocks[j]
    assert(a.startMinutes + a.durationMinutes <= b.startMinutes || b.startMinutes + b.durationMinutes <= a.startMinutes, 'overlap on ' + date + ': ' + a.title + ' / ' + b.title)
  }
}
const travel = applied.days['2027-01-05'].blocks.find(b => b.travel)
assert(travel && !travel.travel!.auto)
assert(Object.values(applied.days).some(d => d.dump.some(x => x.tripId === trip.id)))

const repeated = applyTripPlan(applied, trip.id, plan).data
const count = (d: PlannerData) => Object.values(d.days).reduce((n, p) => n + p.blocks.length + p.dump.length, 0)
assert.equal(count(repeated), count(applied))

const saved = sanitizePlanner(JSON.parse(JSON.stringify(applied)))!
assert.deepEqual(saved.trips, applied.trips)
assert.deepEqual(plannerFromRecords(recordsFromData(applied, {}, 10), '').data.trips, applied.trips)
assert.equal(saved.days['2027-01-05'].blocks.find(b => b.tripId)?.tripId, 't1')

const second = upsertTrip(defaultData(), { ...trip, id: 't2', title: 'Another trip' })
const merged = mergeTripsCheck(applied, second)
assert.equal(merged.trips!.items.length, 2)
function mergeTripsCheck(a: PlannerData, b: PlannerData) { return mergePlanners(a, b, new Set(['trips'])) }

const deleted = deleteTrip(applied, trip.id, true)
assert(!mergePlanners(deleted, applied, new Set(['trips'])).trips!.items.some(t => t.id === trip.id))
assert(!deleted.days['2027-01-05'].blocks.some(b => b.tripId === trip.id))

assert.deepEqual(reserveHabits(applied, '2027-01-05').blocks.map(b => b.habitId), [])
assert.deepEqual(reserveHabits(applied, '2027-01-05', { automatic: true }).blocks.map(b => b.habitId), ['garden'])
assert.equal(reserveHabits(applied, '2027-01-04').blocks.length, 2)

for (const [level, mode, anchor] of [
  ['day', 'full', '2027-01-05'], ['week', 'full', '2027-01-04'],
  ['month', 'full', '2027-01-04'], ['month', 'rough', '2027-01-04'],
] as Array<[TimeboxLevel, 'full' | 'rough', string]>) {
  let prompts = ''
  const build = () => buildTimeboxProposal({
    data: applied, level, anchor, goals: goalsForLevel(applied, level, anchor),
    options: { ...defaultTimeboxOptions(applied), monthMode: mode }, apiKey: '', today: '2027-01-04',
    chat: async messages => {
      prompts += JSON.stringify(messages)
      const user = JSON.parse(messages.find(m => m.role === 'user')!.content)
      if (user.weeks) return { weeks: user.weeks.map((w: any) => ({ weekStart: w.weekStart, items: [
        { goalId: 'g1', hours: 2, subGoal: 'First' }, { goalId: 'g2', hours: 2, subGoal: 'Second' },
      ] })) }
      const days = user.date ? [user.date] : user.days.map((d: any) => d.date)
      return { blocks: days.flatMap((date: string) => [
        { goalId: 'g1', date, start: '16:00', minutes: 60 },
        { goalId: 'g2', date, start: '17:00', minutes: 60 },
      ]) }
    },
  })
  if (level === 'day') {
    await assert.rejects(build, /skip day/)
    assert.equal(prompts, '')
    continue
  }
  const proposal = await build()
  assert(proposal.blocks.every(b => !tripOn(applied, b.date)), level + ' skipped trip days')
  assert(proposal.notes.some(n => /skip day/.test(n)))
}

// A whole week away must not allocate that week to a nonportable monthly goal.
const longTrip = { ...applied, trips: { items: [{ ...trip, startDate: '2027-01-11', endDate: '2027-01-17' }] } }
const rough = await buildTimeboxProposal({
  data: longTrip, level: 'month', anchor: '2027-01-01', goals: goalsForLevel(longTrip, 'month', '2027-01-01'),
  options: { ...defaultTimeboxOptions(longTrip), monthMode: 'rough' }, apiKey: 'mock', today: '2027-01-01',
  chat: async () => { throw new Error('mock should not call relay') },
})
assert(!rough.subGoals.some(g => g.weekStart === '2027-01-11' && g.goalId === 'fixed'))

const quick = addQuickTravel(applied, '2027-01-04', { from: 'Chennai', to: 'Airport', startMinutes: 600, durationMinutes: 30 })
assert(!('error' in quick))
const overlap = addQuickTravel(applied, '2027-01-05', { from: 'Chennai', to: 'Madurai', startMinutes: 490, durationMinutes: 30 })
assert('error' in overlap)

const original = globalThis.fetch
let calls = 0
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  calls++
  const body = JSON.parse(String(init?.body))
  const user = JSON.parse(body.messages[1].content)
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
    days: user.days.map((d: any) => ({ date: d.date, items: [{ start: '09:00', durationMinutes: 60, kind: 'meeting', title: 'School meeting', place: 'Madurai' }] })),
    packing: ['ID'],
    prep: [{ date: '2027-01-06', title: 'Check documents', destination: 'dump' }],
  }) } }] }), { status: 200 })
}) as typeof fetch
try {
  const real = await planTrip(data, { ...trip, endDate: '2027-01-08' }, '', '2027-01-01')
  assert.equal(calls, 2)
  assert.equal(real.itinerary.length, 6)
  assert(real.itinerary.some(i => i.kind === 'travel' && i.from === 'Chennai' && i.to === 'Madurai'))
  assert(real.itinerary.some(i => i.kind === 'travel' && i.from === 'Madurai' && i.to === 'Chennai'))
  assert(real.prep.every(p => p.date < trip.startDate))
} finally {
  globalThis.fetch = original
}
console.log('trips unit tests passed')
