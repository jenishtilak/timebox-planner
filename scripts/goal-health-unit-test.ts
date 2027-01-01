import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { setPeriodPriorities } from '../src/periodPriorities.ts'
import { buildCatchUpProposal, dailyPriorityPlanned, goalHealth, goalsNeedingAttention, planningIndex, planningKey, unplannedItems } from '../src/goalHealth.ts'
import { groupItems, revisePreview } from '../src/aiTweak.ts'
import { defaultTimeboxOptions } from '../src/aiTimebox.ts'
import type { PlannerData, TimeBlock } from '../src/types.ts'

const now = new Date(2027, 0, 15, 12, 0)
const block = (id: string, goalId: string | undefined, durationMinutes: number, done = false, startMinutes = 540): TimeBlock =>
  ({ id, title: id, ...(goalId ? { goalId } : {}), startMinutes, durationMinutes, done, color: 'sage', priority: false })
function add(d: PlannerData, date: string, b: TimeBlock) {
  d.days[date] ??= emptyDay(date)
  d.days[date]!.blocks.push(b)
}
function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []; d.days = {}; d.weeks = {}; d.months = {}; d.years = {}
  delete d.places; delete d.trips
  delete d.settings.monthlyCapacity; delete d.settings.weeklyCapacity
  d.settings.skipDays = {}
  d.settings.dayStartMinutes = 480; d.settings.dayEndMinutes = 1320
  d.years['2027'] = { year: '2027', goals: [{ id: 'year', text: 'Learn data science', done: false, targetMonth: '2027-06' }] }
  d.months['2027-01'] = { month: '2027-01', goals: [
    { id: 'on', text: 'Study Python', done: false, estimatedHours: 20, targetMonth: '2027-01', parentId: 'year' },
    { id: 'risk', text: 'Study SQL', done: false, estimatedHours: 20, targetMonth: '2027-01' },
    { id: 'behind', text: 'Build portfolio', done: false, estimatedHours: 20, targetMonth: '2027-01' },
    { id: 'done', text: 'Finished goal', done: true, estimatedHours: 2 },
  ] }
  add(d, '2027-01-05', block('on-done', 'on', 600, true))
  add(d, '2027-01-06', block('risk-done', 'risk', 400, true, 540))
  add(d, '2027-01-07', block('behind-done', 'behind', 120, true))
  return d
}

let d = fixture()
assert.equal(goalHealth(d, 'on', now)!.status, 'on-track')
assert.equal(goalHealth(d, 'risk', now)!.status, 'at-risk')
const behind = goalHealth(d, 'behind', now)!
assert.equal(behind.status, 'behind')
assert.equal(behind.reason, 'Behind: 2 h done of 20 h, 2 weeks left')
assert.equal(goalHealth(d, 'done', now), null)
assert.equal(goalHealth(d, 'year', now)!.doneMinutes, 600, 'Parent goals include descendant time')
assert.deepEqual(goalsNeedingAttention(d, now).map((h) => h.goal.id), ['behind', 'risk'])

// Capacity uses only time that remains; elapsed unused capacity does not count.
const limited = structuredClone(d)
limited.settings.monthlyCapacity = { hours: 20, categories: {} }
const limitedHealth = goalHealth(limited, 'behind', now)!
assert(limitedHealth.capacityMinutes <= 11 * 60 + 1)
assert(limitedHealth.capacityMinutes < behind.capacityMinutes)
assert.match(limitedHealth.reason, /capacity left/)
assert.equal(goalHealth(limited, 'behind', new Date(2027, 0, 29, 12))!.status, 'behind')
assert.match(goalHealth(d, 'behind', new Date(2027, 1, 1, 9))!.reason, /target passed/)

const skipped = structuredClone(d)
for (let day = 16; day <= 31; day++) skipped.settings.skipDays!['2027-01-' + day] = 'holiday'
assert(goalHealth(skipped, 'on', now)!.capacityMinutes < goalHealth(d, 'on', now)!.capacityMinutes)

// Sub-goal and priority completion affect health alongside hours.
d = fixture()
d.weeks['2027-01-11'] = { weekStart: '2027-01-11', goals: [
  { id: 'sub1', text: 'First lesson', done: true, parentId: 'behind' },
  { id: 'sub2', text: 'Second lesson', done: true, parentId: 'behind' },
], reviewWell: '', reviewImprove: '' }
d = setPeriodPriorities(d, 'month', '2027-01-01', [{ id: 'mp', text: 'Publish project', done: true, goalId: 'behind' }, null, null])
const completed = goalHealth(d, 'behind', now)!
assert.equal(completed.subgoalsDone, 2)
assert.equal(completed.prioritiesDone, 1)
assert(completed.progress > behind.progress)
assert.notEqual(completed.status, 'behind')

// Catch-up proposals respect capacity, skips and existing boxes, and save nothing.
d = fixture()
d.settings.monthlyCapacity = { hours: 30, categories: {} }
d.settings.weeklyCapacity = { hours: 4 }
d.settings.skipDays = { '2027-01-16': 'holiday' }
add(d, '2027-01-15', block('busy', undefined, 120, false, 720))
const before = structuredClone(d)
const proposal = await buildCatchUpProposal(d, 'behind', 'mock', now)
assert.deepEqual(d, before)
assert(proposal.blocks.length > 0)
assert.equal(proposal.catchUpGoalId, 'behind')
for (const b of proposal.blocks) {
  assert.equal(b.goalId, 'behind')
  assert(b.date >= '2027-01-15' && b.date <= '2027-01-31')
  assert.notEqual(b.date, '2027-01-16')
  if (b.date === '2027-01-15') assert(b.startMinutes >= 720)
  for (const existing of d.days[b.date]?.blocks ?? []) {
    assert(b.startMinutes + b.durationMinutes <= existing.startMinutes || existing.startMinutes + existing.durationMinutes <= b.startMinutes)
  }
}
const byWeek = new Map<string, number>()
for (const b of proposal.blocks) {
  const dt = new Date(b.date + 'T12:00:00')
  const monday = new Date(dt); monday.setDate(dt.getDate() - (dt.getDay() + 6) % 7)
  const key = monday.toDateString()
  byWeek.set(key, (byWeek.get(key) ?? 0) + b.durationMinutes)
}
for (const minutes of byWeek.values()) assert(minutes <= 240)

const revised = await revisePreview({
  current: groupItems('blocks', proposal.blocks), request: 'drop ' + proposal.blocks[0]!.title,
  history: [], apiKey: 'mock', groups: ['blocks'],
  context: { kind: 'timebox', data: d, now, level: proposal.level, options: defaultTimeboxOptions(d), allowed: { blocks: proposal.catchUpDates! } },
})
assert(revised.items.length < proposal.blocks.length)

const ai = await buildCatchUpProposal(d, 'behind', 'real', now, async (messages) => {
  assert.match(messages[1]!.content, /Build portfolio/)
  return { sessions: [{ title: 'Finish portfolio draft', date: '2027-01-15', startMinutes: 720, durationMinutes: 60 }] }
})
assert.equal(ai.blocks[0]!.title, 'Finish portfolio draft')
assert(!(ai.blocks[0]!.date === '2027-01-15' && ai.blocks[0]!.startMinutes < 840))
await assert.rejects(buildCatchUpProposal(d, 'done', 'mock', now), /already done/)
const none = structuredClone(d)
none.settings.monthlyCapacity = { hours: 0, categories: {} }
await assert.rejects(buildCatchUpProposal(none, 'behind', 'mock', now), /no remaining capacity/)

// Unplanned detection across the hierarchy.
let u = defaultData()
u.habits = []; u.recurring = []; u.days = {}; u.weeks = {}; u.months = {}; u.years = {}
u.years['2027'] = { year: '2027', goals: [
  { id: 'y-empty', text: 'Empty year goal', done: false },
  { id: 'y-child', text: 'Year with month', done: false },
  { id: 'y-box', text: 'Year with box', done: false },
  { id: 'y-done', text: 'Done year', done: true },
  { id: 'y-small', text: 'Small year task', done: false, estimatedHours: 0.5 },
] }
u.months['2027-01'] = { month: '2027-01', goals: [
  { id: 'm-empty', text: 'Empty month goal', done: false, parentId: 'y-child' },
  { id: 'm-week', text: 'Month with week', done: false },
  { id: 'm-box', text: 'Month with box', done: false },
] }
u.weeks['2027-01-11'] = { weekStart: '2027-01-11', goals: [{ id: 'w-leaf', text: 'Weekly leaf task', done: false, parentId: 'm-week' }], reviewWell: '', reviewImprove: '' }
const p = (id: string, extra = {}) => ({ id, text: id, done: false, hierarchyMigrated: true as const, ...extra })
u = setPeriodPriorities(u, 'month', '2027-01-01', [p('month-empty'), p('month-parent'), p('month-done', { done: true })])
u = setPeriodPriorities(u, 'week', '2027-01-11', [
  p('week-empty'),
  p('week-parent', { parent: { scope: 'month', key: '2027-01', id: 'month-parent' } }),
  p('week-box'),
])
u.days['2027-01-15'] = { ...emptyDay('2027-01-15'), priorities: [
  p('day-parent', { parent: { scope: 'week', key: '2027-01-11', id: 'week-parent' } }),
  p('day-box', { goalId: undefined }),
  null,
]} as ReturnType<typeof emptyDay>
add(u, '2027-01-15', block('yb', 'y-box', 30))
add(u, '2027-01-15', block('mb', 'm-box', 30, false, 600))
add(u, '2027-01-15', { ...block('wb', undefined, 30, false, 660), sourceKind: 'priority', sourceId: 'week-box' })
add(u, '2027-01-15', { ...block('db', undefined, 30, false, 720), sourceKind: 'priority', sourceId: 'day-box' })
assert.deepEqual(unplannedItems(u, 'year', '2027-01-15').map((x) => x.id), ['y-empty'])
assert.deepEqual(unplannedItems(u, 'month', '2027-01-15').map((x) => x.id), ['m-empty', 'month-empty'])
assert.deepEqual(unplannedItems(u, 'week', '2027-01-15').map((x) => x.id), ['w-leaf', 'week-empty'])
assert.equal(unplannedItems(u).length, 5)
assert.equal(planningIndex(u).get(planningKey.goal('w-leaf')), true)
assert.equal(dailyPriorityPlanned(u, '2027-01-15', 'day-box'), true)
assert.equal(dailyPriorityPlanned(u, '2027-01-15', 'day-parent'), false)

// Adding a plan removes the highlight.
const planned = structuredClone(u)
add(planned, '2027-01-18', block('new', 'y-empty', 60))
assert.equal(unplannedItems(planned, 'year', '2027-01-18').length, 0)
console.log('goal health and unplanned unit tests passed')
