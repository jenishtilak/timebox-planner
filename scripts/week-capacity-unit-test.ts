
import { setTestClock } from './test-clock.ts'
import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { weekCapacitySummary, effectiveWeekCapacity, WeekCapacityLedger } from '../src/weekCapacity.ts'
import { capacitySummary, CapacityLedger } from '../src/capacity.ts'
import { blockedHours } from '../src/blockedHours.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { recordsFromData, plannerFromRecords, stampLocalChanges } from '../src/sync/records.ts'
import { reconcileRecords } from '../src/sync/reconcile.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel, proposalCapacityIssues } from '../src/aiTimebox.ts'
import { isPastTime } from '../src/capacityTime.ts'
import type { PlannerData, TimeBlock } from '../src/types.ts'

setTestClock(new Date(2027, 0, 6, 15, 0))
const now = new Date()
const block = (id: string, startMinutes: number, durationMinutes: number, extra: Partial<TimeBlock> = {}): TimeBlock =>
  ({ id, title: id, startMinutes, durationMinutes, color: 'ink', done: false, priority: false, ...extra })

function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []
  d.settings.dayStartMinutes = 480
  d.settings.dayEndMinutes = 1320
  d.settings.weeklyCapacity = { hours: 28, updatedAt: 10 }
  d.weeks['2027-01-04'] = { weekStart: '2027-01-04', goals: [{ id: 'g', text: 'Write report', done: false, priority: 'high' }], reviewWell: '', reviewImprove: '' }
  d.days['2027-01-04'] = { ...emptyDay('2027-01-04'), blocks: [
    block('past', 540, 120, { done: true }),
    block('habit', 700, 60, { habitId: 'h' }),
    block('travel', 780, 30, { travel: { from: 'home', to: 'office' } as TimeBlock['travel'] }),
  ] }
  d.days['2027-01-06'] = { ...emptyDay('2027-01-06'), blocks: [block('crossing', 870, 60)] }
  d.days['2027-01-07'] = { ...emptyDay('2027-01-07'), blocks: [block('future', 600, 60)] }
  return d
}

let d = fixture()
let w = weekCapacitySummary(d, '2027-01-10')
assert.equal(w.weekStart, '2027-01-04')
assert.equal(w.source, 'default')
assert.equal(w.available, 28 * 60)
assert.equal(w.planned, 240)
assert.equal(w.futureCapacity, 18 * 60)
assert.equal(w.futurePlanned, 90)
assert.equal(w.remaining, 18 * 60 - 90)
assert.equal(w.elapsed, 10 * 60 - 150)

// Override belongs only to its ISO week, including weeks crossing a year boundary.
d.weeks['2027-01-04']!.capacity = { hours: 14, updatedAt: 20 }
w = weekCapacitySummary(d, '2027-01-04')
assert.equal(w.source, 'week')
assert.equal(w.base, 14 * 60)
assert.equal(weekCapacitySummary(d, '2027-01-11').base, 28 * 60)
assert.equal(weekCapacitySummary(d, '2027-01-01').weekStart, '2026-12-28')

// Skip days, including overlapping trip days, reduce capacity once per day.
d.settings.skipDays = { '2027-01-08': 'holiday', '2027-01-09': 'sick' }
d.trips = { items: [{ id: 't', title: 'Trip', from: 'A', to: 'B', startDate: '2027-01-09', endDate: '2027-01-09', status: 'planned' }] } as unknown as PlannerData['trips']
w = weekCapacitySummary(d, '2027-01-04')
assert.deepEqual(w.skipped, ['2027-01-08', '2027-01-09'])
assert.equal(w.available, 10 * 60)
assert.equal(w.skippedMinutes, 4 * 60)
assert.equal(w.futureCapacity, 5 * 60)
assert.equal(w.remaining, 5 * 60 - 90)

// Future and past periods.
d = fixture()
assert.equal(weekCapacitySummary(d, '2027-01-04', new Date(2027, 0, 4, 7)).elapsed, 0)
assert.equal(weekCapacitySummary(d, '2027-01-04', new Date(2027, 0, 11, 7)).remaining, 0)
assert.equal(weekCapacitySummary(d, '2027-01-04', new Date(2027, 0, 11, 7)).planned, 240)

// Monthly proration.
d.settings.monthlyCapacity = { hours: 31 * 14 }
let m = capacitySummary(d, '2027-01')
assert.equal(m.futureCapacity, (7 + 25 * 14) * 60)
assert.equal(m.remaining, (7 + 25 * 14) * 60 - 90)
d.settings.skipDays = { '2027-01-31': 'holiday' }
m = capacitySummary(d, '2027-01')
assert.equal(m.available, 30 * 14 * 60)
assert.equal(new CapacityLedger(d).total('2027-01'), m.remaining)

// Daily free hours exclude elapsed time and blocks outside the day.
const day = blockedHours(d, ['2027-01-06'], now)
assert.equal(day.available, 840)
assert.equal(day.pastBlocked, 30)
assert.equal(day.futureBlocked, 30)
assert.equal(day.free, 390)
assert.equal(day.elapsed, 390)
assert.equal(blockedHours(d, ['2027-01-31'], now).free, 0)
assert.equal(blockedHours(d, ['2027-01-07'], now).free, 780)

// Persistence and Firestore synchronization.
d = fixture()
d.weeks['2027-01-04']!.capacity = { hours: 20, categories: { work: 5 }, updatedAt: 30 }
const saved = sanitizePlanner(JSON.parse(JSON.stringify(d)))!
assert.deepEqual(saved.weeks['2027-01-04']!.capacity, d.weeks['2027-01-04']!.capacity)
assert.deepEqual(saved.settings.weeklyCapacity, d.settings.weeklyCapacity)
const initial = fixture()
const stamps = stampLocalChanges(initial, d, {}, 100)
const records = recordsFromData(d, stamps, 100)
const cloud = plannerFromRecords(records, '').data
assert.deepEqual(cloud.weeks['2027-01-04']!.capacity, d.weeks['2027-01-04']!.capacity)
assert.deepEqual(cloud.settings.weeklyCapacity, d.settings.weeklyCapacity)
const reconciled = reconcileRecords(initial, stampLocalChanges(null, initial, {}, 50), records, 150).data
assert.deepEqual(reconciled.weeks['2027-01-04']!.capacity, d.weeks['2027-01-04']!.capacity)
assert.deepEqual(reconciled.settings.weeklyCapacity, d.settings.weeklyCapacity)
const merged = mergePlanners(initial, d, new Set(['settings', 'week:2027-01-04']))
assert.equal(effectiveWeekCapacity(merged, '2027-01-04').capacity?.hours, 20)

d.weeks['2027-01-04']!.capacity = { hours: 0, useDefault: true, updatedAt: 40 }
assert.equal(effectiveWeekCapacity(mergePlanners(saved, d, new Set()), '2027-01-04').source, 'default')

// AI plans only future time and respects both limits.
const prompts: string[] = []
const chat = async (messages: Array<{ role: 'system' | 'user'; content: string }>) => {
  prompts.push(JSON.stringify(messages))
  const user = JSON.parse(messages.find((m) => m.role === 'user')!.content)
  if (user.weeks) return { weeks: user.weeks.map((x: { weekStart: string }) => ({ weekStart: x.weekStart, items: [{ goalId: 'g1', hours: 4, subGoal: 'Write' }] })) }
  if (user.days) return { blocks: user.days.map((x: { date: string }) => ({ goalId: 'g1', date: x.date, start: '9:00AM', minutes: 120 })) }
  return { blocks: [{ goalId: 'g1', start: '9:00AM', minutes: 120 }] }
}

async function plan(data: PlannerData, level: 'day' | 'week' | 'month', monthMode: 'full' | 'rough' = 'full') {
  return buildTimeboxProposal({
    data, level, anchor: '2027-01-06', goals: goalsForLevel(data, level, '2027-01-06'),
    options: { ...defaultTimeboxOptions(data), monthMode }, apiKey: '', chat,
  })
}
const total = (blocks: Array<{ durationMinutes: number; habitId?: string }>) =>
  blocks.filter((b) => !b.habitId).reduce((sum, b) => sum + b.durationMinutes, 0)

d = fixture()
// 5/7 of future week remains after now. Custom capacity chosen for a small future budget.
d.weeks['2027-01-04']!.capacity = { hours: 7, updatedAt: 50 }
// Future capacity = 4.5h; already scheduled future = 1.5h; remaining = 3h.
assert.equal(weekCapacitySummary(d, '2027-01-06').remaining, 180)
let p = await plan(d, 'week')
assert.equal(total(p.blocks), 180)
assert(p.blocks.every((b) => !isPastTime(b.date, b.startMinutes)))
assert(prompts.some((x) => x.includes('weeklyCapacity')))
assert.deepEqual(proposalCapacityIssues(d, p), [])

// Monthly limit is smaller than weekly limit.
d = fixture()
d.days = {}
d.weeks['2027-01-04']!.capacity = { hours: 70 }
d.months['2027-01'] = { month: '2027-01', goals: [], capacity: { hours: 31 } }
// Each monthly day gets 1h. Future month share is less than 26h.
const monthlyWeek = new CapacityLedger(d)
d.settings.weeklyCapacity = { hours: 70 }
const beforeMonth = monthlyWeek.total('2027-01')
assert(beforeMonth > 0)

// Consume most remaining monthly capacity on another week.
d.days['2027-01-20'] = { ...emptyDay('2027-01-20'), blocks: [block('later', 480, 0)] }
const remainingMonth = capacitySummary(d, '2027-01').remaining!
// Set monthly capacity directly; distribute existing usage over future days.
let leftToUse = remainingMonth - 60
for (let dayNo = 11; dayNo <= 31 && leftToUse > 0; dayNo++) {
  const date = '2027-01-' + String(dayNo)
  const duration = Math.min(720, leftToUse)
  d.days[date] = { ...emptyDay(date), blocks: [block('m' + dayNo, 480, duration)] }
  leftToUse -= duration
}
assert(Math.abs((capacitySummary(d, '2027-01').remaining ?? 0) - 60) <= 1)
p = await plan(d, 'week')
assert(total(p.blocks) <= 60)
assert(total(p.blocks) >= 30)

// Day and month planning also stay in the future.
d = fixture()
d.months['2027-01'] = { month: '2027-01', goals: [{ id: 'mg', text: 'Monthly report', done: false, priority: 'high' }] }
for (const level of ['day', 'month', 'week'] as const) {
  const proposal = await plan(d, level)
  assert(proposal.blocks.length > 0)
  for (const b of proposal.blocks) assert(!isPastTime(b.date, b.startMinutes), level + ' planned in the past')
}
const rough = await plan(d, 'month', 'rough')
assert(rough.subGoals.every((s) => s.weekStart >= '2027-01-04'))

d.weeks['2027-01-04']!.capacity = { hours: 0 }
await assert.rejects(() => plan(d, 'week'), /weekly goal hours/)

// Category limits.
d = fixture()
d.days = {}
const category = d.categories[0]!.id
const other = d.categories[1]!.id
d.weeks['2027-01-04']!.capacity = { hours: 14, categories: { [category]: 7 } }
const ledger = new WeekCapacityLedger(d, new Date(2027, 0, 4, 7))
assert.equal(ledger.available('2027-01-04', category), 420)
assert.equal(ledger.available('2027-01-04', other), 420)
ledger.add('2027-01-04', category, 420)
assert.equal(ledger.available('2027-01-04', category), 0)

console.log('week capacity unit tests passed')
