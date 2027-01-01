import assert from 'node:assert/strict'
import { defaultData, emptyDay, addDays } from '../src/time.ts'
import { computeReviewStats } from '../src/weeklyReview.ts'
import { applyRecurring } from '../src/follow.ts'
import { applyMoves, findMissed, planReschedule } from '../src/reschedule.ts'
import { isSkipDay, sanitizeSkipDays, skipDayInfo } from '../src/skipDays.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { reconcileRecords } from '../src/sync/reconcile.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, freeSlots, goalsForLevel } from '../src/aiTimebox.ts'
import { suggestDayPlan } from '../src/nvidia.ts'
import { planTrip } from '../src/aiTripPlan.ts'
import type { PlannerData, RecurringBox, TimeBlock, Trip } from '../src/types.ts'

const box = (id: string, extra: Partial<TimeBlock> = {}): TimeBlock => ({
  id, title: id, startMinutes: 600, durationMinutes: 30, color: 'ink', done: false, priority: false, ...extra,
})
const recurring: RecurringBox = {
  id: 'repeat', title: 'Daily reading', startMinutes: 720, durationMinutes: 30,
  color: 'ink', recurrence: 'daily', weekday: 1, priority: false, createdOn: '2026-12-30',
}
const trip: Trip = {
  id: 'trip', title: 'Madurai', from: 'Chennai', to: 'Madurai',
  startDate: '2026-12-31', endDate: '2026-12-31', purpose: '', goalIds: [], notes: '',
  status: 'planned', updatedAt: 1,
}
const ids = (items: ReturnType<typeof findMissed>) => items.map(i => i.block.id).sort()
const now = new Date(2027, 0, 1, 12, 0)

let data: PlannerData = defaultData()
data.habits = []
data.recurring = [recurring]

// Unopened days and generated recurring instances must not count as missed.
assert.equal(computeReviewStats(data, '2026-12-28', '2027-01-01', 720).missedCount, 0)
assert.deepEqual(applyRecurring(data, '2026-12-29').days['2026-12-29']?.blocks ?? [], [])
assert.equal(applyRecurring(data, '2026-12-30').days['2026-12-30'].blocks[0].recurringId, 'repeat')

data.days['2026-12-28'] = { ...emptyDay('2026-12-28'), blocks: [
  box('missed'),
  box('done', { done: true, startMinutes: 640 }),
  box('before-creation', { recurringId: 'repeat', startMinutes: 720 }),
] }
data.days['2026-12-29'] = { ...emptyDay('2026-12-29'), blocks: [box('sick')] }
data.days['2026-12-30'] = { ...emptyDay('2026-12-30'), blocks: [box('repeat-1', { recurringId: 'repeat', startMinutes: 720 })] }
data.days['2026-12-31'] = { ...emptyDay('2026-12-31'), blocks: [box('trip-box')] }
data.days['2027-01-01'] = { ...emptyDay('2027-01-01'), blocks: [
  box('today-ended'),
  box('today-later', { startMinutes: 840 }),
] }
data.days['2027-01-02'] = { ...emptyDay('2027-01-02'), blocks: [box('future'), box('future-trip')] }
data.trips = { items: [trip, { ...trip, id: 'cancelled', startDate: '2026-12-28', endDate: '2026-12-28', status: 'cancelled' }] }
data.settings.skipDays = { '2026-12-29': 'sick' }

const review = computeReviewStats(data, '2026-12-28', '2027-01-01', 720)
assert.equal(review.missedCount, 3)
assert.equal(review.missedMinutes, 90)
assert.deepEqual(ids(findMissed(data, now)), ['missed', 'repeat-1', 'today-ended'])
assert.equal(computeReviewStats(data, '2026-12-28', '2027-01-01', 600).missedCount, 2)

// Removing a manual skip restores its missed count; cancelling a trip does too.
const restored = structuredClone(data)
delete restored.settings.skipDays!['2026-12-29']
restored.trips!.items[0].status = 'cancelled'
assert.equal(computeReviewStats(restored, '2026-12-28', '2027-01-01', 720).missedCount, 5)
delete data.days['2027-01-02']
data.days['2027-01-02'] = emptyDay('2027-01-02')

// Rescheduling avoids manual skip days and trip days.
data.settings.skipDays['2027-01-01'] = 'holiday'
data.settings.skipDays['2027-01-02'] = 'travel'
data.trips.items.push({ ...trip, id: 'upcoming', startDate: '2027-01-03', endDate: '2027-01-04' })
assert.equal(skipDayInfo(data, '2027-01-03')?.trip, true)
assert.equal(isSkipDay(data, '2026-12-28'), false)
const missed = findMissed(data, now)
assert.deepEqual(ids(missed), ['missed', 'repeat-1'])
const moves = planReschedule(data, missed, [], now)
assert(moves.length > 0)
for (const move of moves) {
  assert(move.toDate)
  assert(!isSkipDay(data, move.toDate!), 'rescheduled onto ' + move.toDate)
}
assert.equal(applyMoves(data, moves).moved, 2)

// A preview created before a day was skipped cannot later place work on that day.
const stale = moves.map(m => ({ ...m, toDate: '2027-01-02', toStart: 600, include: true }))
assert.equal(applyMoves(data, stale).moved, 0)

// Storage and cloud sync preserve manual days, recurring creation dates and removals.
assert.deepEqual(sanitizeSkipDays({ '2027-02-30': 'sick', bad: 'holiday', '2027-01-05': 'unknown', '2027-01-06': 'holiday' }), { '2027-01-06': 'holiday' })
const saved = sanitizePlanner(JSON.parse(JSON.stringify(data)))!
assert.deepEqual(saved.settings.skipDays, data.settings.skipDays)
assert.equal(saved.recurring[0].createdOn, '2026-12-30')
const stamps = stampLocalChanges(null, data, {}, 10)
const records = recordsFromData(data, stamps, 10)
const cloud = plannerFromRecords(records, '')
assert.deepEqual(cloud.data.settings.skipDays, data.settings.skipDays)
assert.equal(cloud.data.recurring[0].createdOn, '2026-12-30')

const other = defaultData()
other.settings.skipDays = { '2027-01-20': 'holiday' }
assert.deepEqual(mergePlanners(other, cloud.data, cloud.present).settings.skipDays, { ...data.settings.skipDays, '2027-01-20': 'holiday' })

const removed = structuredClone(data)
removed.settings.skipDays = {}
const removedStamps = stampLocalChanges(data, removed, stamps, 20)
const synced = reconcileRecords(data, stamps, recordsFromData(removed, removedStamps, 20), 20)
assert.deepEqual(synced.data.settings.skipDays, {})

// AI planning for week and month avoids manual skips; trips themselves remain plannable.
const planning = defaultData()
planning.habits = []
planning.weeks['2027-01-04'] = { weekStart: '2027-01-04', goals: [{ id: 'goal', text: 'Write proposal', done: false }], reviewWell: '', reviewImprove: '' }
planning.months['2027-01'] = { month: '2027-01', goals: [{ id: 'monthly', text: 'Prepare launch', done: false }] }
planning.settings.skipDays = {}
for (let i = 0; i < 7; i++) {
  if (i !== 3) planning.settings.skipDays[addDays('2027-01-04', i)] = 'holiday'
}
assert.deepEqual(freeSlots(planning, '2027-01-04', defaultTimeboxOptions(planning)), [])
for (const level of ['week', 'month'] as const) {
  const proposal = await buildTimeboxProposal({
    data: planning, level, anchor: '2027-01-04',
    goals: goalsForLevel(planning, level, '2027-01-04'),
    options: { ...defaultTimeboxOptions(planning), monthMode: 'full' }, apiKey: 'mock', today: '2027-01-04',
    chat: async () => { throw new Error('mock should not call relay') },
  })
  assert(proposal.blocks.length > 0, level + ' should schedule available days')
  assert(proposal.blocks.every(b => !isSkipDay(planning, b.date)))
}
await assert.rejects(() => buildTimeboxProposal({
  data: planning, level: 'day', anchor: '2027-01-04',
  goals: goalsForLevel(planning, 'day', '2027-01-04'),
  options: { ...defaultTimeboxOptions(planning), monthMode: 'full' }, apiKey: 'mock', today: '2027-01-04',
  chat: async () => { throw new Error('unexpected') },
}), /skip day/)
await assert.rejects(() => suggestDayPlan(planning, '2027-01-04', 'mock'), /skip day/)

const overlapping = { ...trip, startDate: '2027-01-04', endDate: '2027-01-05' }
planning.trips = { items: [overlapping] }
const tripPlan = await planTrip(planning, overlapping, 'mock', '2027-01-01')
assert(tripPlan.itinerary.length > 0)
console.log('skip days unit tests passed')
