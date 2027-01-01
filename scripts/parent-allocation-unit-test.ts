import assert from 'node:assert/strict'
import { setTestClock } from './test-clock.ts'
setTestClock('2027-01-04T08:00:00')

import { defaultData, emptyDay, weekStartKey } from '../src/time.ts'
import type { PlannerData, TimeBlock, PriorityItem } from '../src/types.ts'
import { parentAllocations, allocationKey } from '../src/parentAllocation.ts'
import { bookedBoxes, bookedGroups, bookedTimeLabel, syncBookedPeriods } from '../src/bookedPeriods.ts'
import { syncAutoPriorities } from '../src/autoPriorities.ts'
import { goalHealth } from '../src/goalHealth.ts'
import { buildWorkspacePlan } from '../src/timeboxWorkspace.ts'
import { UndoHistory, applyHistory } from '../src/undoHistory.ts'

const mon = '2027-01-04'
const now = () => new Date()
const box = (id: string, goalId: string, durationMinutes = 120, startMinutes = 1140): TimeBlock =>
  ({ id, title: id, startMinutes, durationMinutes, color: 'sage', done: false, priority: false, goalId })
const priority = (id: string, auto = false): PriorityItem =>
  ({ id: 'p-' + id, text: id, done: false, goalId: id, goalMode: 'own', ...(auto ? { autoGoalId: id } : {}) })
function put(d: PlannerData, date: string, b: TimeBlock) {
  d.days[date] = { ...(d.days[date] ?? emptyDay(date)), blocks: [...(d.days[date]?.blocks ?? []), b] }
}
function queue(d: PlannerData, week: string, ids: string[]) {
  const p = d.weeks[week] ?? { weekStart: week, goals: [], reviewWell: '', reviewImprove: '' }
  const items = ids.map((id, i) => priority(id, i % 2 === 1))
  d.weeks[week] = { ...p, priorities: [items[0] ?? null, items[1] ?? null, items[2] ?? null], priorityQueue: items.slice(3), autoPriorities: { initialized: true, manualOrder: true } }
}
function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []
  d.years = { '2027': { year: '2027', goals: [{ id: 'y', text: 'CFA', done: false }] } }
  d.months = { '2027-01': { month: '2027-01', goals: [] } }
  d.weeks = { [mon]: { weekStart: mon, reviewWell: '', reviewImprove: '', goals: [
    { id: 'a', text: 'Ethics', done: false, parentId: 'y', estimatedHours: 1, priority: 'high' },
    { id: 'b', text: 'Quant', done: false, parentId: 'y', estimatedHours: 2, priority: 'low' },
    { id: 'c', text: 'Economics', done: false, parentId: 'y', estimatedHours: 2, priority: 'medium' },
  ] } }
  d.days = {}
  return d
}
const segs = (d: PlannerData, date: string, id: string) =>
  (parentAllocations(d, now()).byBox.get(allocationKey(date, id)) ?? []).map((s) => [s.goalId, s.durationMinutes])

// Manual queue order, including auto items, overrides the goals' own priorities.
{
  const d = fixture()
  put(d, mon, box('one', 'y', 120))
  put(d, '2027-01-05', box('two', 'y', 120))
  queue(d, mon, ['b', 'c', 'a'])
  assert.deepEqual(segs(d, mon, 'one'), [['b', 120]])
  assert.deepEqual(segs(d, '2027-01-05', 'two'), [['c', 120]])
  const first = parentAllocations(d, now()).byBox.get(allocationKey(mon, 'one'))![0]!
  assert.equal(first.rank, 1)
  assert.equal(first.queued, true)
  assert.equal(parentAllocations(d, now()).status.get('a')!.shortfallMinutes, 60)
  const health = goalHealth(d, 'a', now())!
  assert.notEqual(health.status, 'on-track')
  assert.equal(health.parentGoalId, 'y')
  assert.match(health.reason, /parent time boxes are short/)

  const changed = structuredClone(d)
  queue(changed, mon, ['a', 'c', 'b'])
  assert.deepEqual(segs(changed, mon, 'one'), [['a', 60], ['c', 60]])
  assert.deepEqual(segs(changed, '2027-01-05', 'two'), [['c', 60], ['b', 60]])
  assert.deepEqual(parentAllocations(changed, now()).byBox.get(allocationKey(mon, 'one'))!.map((s) => s.rank), [1, 2])
  const history = new UndoHistory()
  history.record(d, changed, 'Reordered priorities', false)
  const undone = applyHistory(changed, history.past[0]!, 'undo')
  assert.deepEqual(segs(undone, mon, 'one'), [['b', 120]])

  const completed = structuredClone(d)
  completed.weeks[mon]!.goals.find((g) => g.id === 'b')!.done = true
  assert.deepEqual(segs(completed, mon, 'one'), [['c', 120]])

  const resized = structuredClone(d)
  resized.weeks[mon]!.goals.find((g) => g.id === 'b')!.estimatedHours = 0.5
  assert.deepEqual(segs(resized, mon, 'one'), [['b', 30], ['c', 90]])
}

// A manually reordered daily queue controls that day's parent boxes.
{
  const d = fixture()
  put(d, mon, box('one', 'y', 120))
  queue(d, mon, ['a', 'b'])
  assert.deepEqual(segs(d, mon, 'one'), [['a', 60], ['b', 60]])
  const next = structuredClone(d)
  next.days[mon] = { ...next.days[mon]!, priorityQueue: [], priorities: [priority('c'), priority('b'), priority('a')], autoPriorities: { initialized: true, manualOrder: true } }
  next.weeks[mon]!.autoPriorities = { initialized: true }
  assert.deepEqual(segs(next, mon, 'one'), [['c', 120]])
}

// Queued items come first; unqueued items use priority, target date, then goal number.
{
  const d = fixture()
  d.weeks[mon]!.goals = [
    { id: 'late', text: 'Late', done: false, parentId: 'y', estimatedHours: .5, priority: 'high', targetMonth: '2027-03' },
    { id: 'n10', text: 'Ten', done: false, parentId: 'y', estimatedHours: .5, priority: 'high', targetMonth: '2027-01' },
    { id: 'n2', text: 'Two', done: false, parentId: 'y', estimatedHours: .5, priority: 'high', targetMonth: '2027-01' },
    { id: 'low', text: 'Low', done: false, parentId: 'y', estimatedHours: .5, priority: 'low', targetMonth: '2027-01' },
    { id: 'queued', text: 'Queued', done: false, parentId: 'y', estimatedHours: .5, priority: 'low' },
  ]
  d.goalNumbers = { counter: 1, childCounters: {}, entries: {
    y: { code: 'G1' }, late: { code: 'G1.1' }, n10: { code: 'G1.10' }, n2: { code: 'G1.2' }, low: { code: 'G1.3' }, queued: { code: 'G1.5' },
  } }
  queue(d, mon, ['queued'])
  put(d, mon, box('one', 'y', 150))
  assert.deepEqual(segs(d, mon, 'one').map((s) => s[0]), ['queued', 'n2', 'n10', 'late', 'low'])
}

// Missed parent time spills into later boxes automatically, without creating boxes.
{
  const d = fixture()
  queue(d, mon, ['a', 'b', 'c'])
  put(d, mon, box('one', 'y', 60))
  put(d, '2027-01-05', box('two', 'y', 120))
  assert.deepEqual(segs(d, '2027-01-05', 'two'), [['b', 120]])
  const later = new Date('2027-01-04T22:00:00')
  assert.deepEqual(parentAllocations(d, later).byBox.get(allocationKey('2027-01-05', 'two'))!.map((s) => [s.goalId, s.durationMinutes]), [['a', 60], ['b', 60]])
  assert.equal(Object.values(d.days).flatMap((x) => x.blocks).length, 2)

  const done = structuredClone(d)
  done.days[mon]!.blocks[0]!.done = true
  assert.deepEqual(parentAllocations(done, later).byBox.get(allocationKey('2027-01-05', 'two'))!.map((s) => [s.goalId, s.durationMinutes]), [['b', 120]])
}

// Sub-goals follow their booked boxes across weeks and months, and undo restores them.
{
  const base = fixture()
  base.months['2027-01']!.goals.push({ id: 'm', text: 'Monthly child', done: false, parentId: 'y', estimatedHours: 3, targetMonth: '2027-01' })
  base.days[mon] = { ...emptyDay(mon), dump: [{ id: 'daychild', text: 'Daily child', done: false, parentId: 'a' }] }

  const added = structuredClone(base)
  put(added, '2027-01-12', box('ma', 'm', 60))
  put(added, '2027-01-12', box('da', 'daychild', 60, 1260))
  const first = syncBookedPeriods(base, added)
  assert.ok(first.months['2027-01']!.goals.some((g) => g.id === 'm'))
  assert.ok(first.days['2027-01-12']!.dump.some((g) => g.id === 'daychild'))
  assert.equal(bookedTimeLabel(mon, 1140, 120), 'Mon 7–9 PM')
  assert.equal(bookedTimeLabel(mon, 1140, 120), bookedTimeLabel('2027-01-04', 1140, 120))
  assert.equal(bookedTimeLabel('2027-01-05', 1140, 120), 'Tue 7–9 PM')

  const moved = structuredClone(first)
  moved.days['2027-01-12']!.blocks = moved.days['2027-01-12']!.blocks.filter((b) => b.id !== 'ma')
  put(moved, '2027-02-02', box('ma', 'm', 60))
  put(moved, '2027-02-09', box('mb', 'm', 120))
  const second = syncBookedPeriods(first, moved)
  assert.ok(!second.months['2027-01']!.goals.some((g) => g.id === 'm'))
  assert.ok(second.months['2027-02']!.goals.some((g) => g.id === 'm'))
  assert.deepEqual(bookedGroups(second, 'm', 'week').map((g) => [g.key, g.minutes]), [['2027-02-01', 60], ['2027-02-08', 120]])
  const prioritized = syncAutoPriorities(second, { previous: first, today: mon })
  const monthPriorities = (key: string) => [...(prioritized.months[key]?.priorities ?? []), ...(prioritized.months[key]?.priorityQueue ?? [])]
  assert.ok(monthPriorities('2027-02').some((p) => p?.autoGoalId === 'm'))
  assert.ok(!monthPriorities('2027-01').some((p) => p?.autoGoalId === 'm'))

  const history = new UndoHistory()
  history.record(first, prioritized, 'Moved box', false)
  const undone = applyHistory(prioritized, history.past[0]!, 'undo')
  assert.ok(undone.months['2027-01']!.goals.some((g) => g.id === 'm'))
  assert.equal(bookedBoxes(undone, 'm')[0]!.date, '2027-01-12')

  const unrelated = structuredClone(second)
  unrelated.settings = { ...unrelated.settings, autoAddPriorities: false }
  assert.equal(syncBookedPeriods(second, unrelated), unrelated)
}

// Reordering priorities moves weekly sub-goals between weeks through their parent boxes.
{
  const d = fixture()
  d.weeks[mon]!.goals[0]!.estimatedHours = 2
  put(d, mon, box('one', 'y', 120))
  put(d, '2027-01-11', box('two', 'y', 120))
  queue(d, mon, ['a', 'b', 'c'])
  queue(d, '2027-01-11', ['a', 'b', 'c'])
  const empty = structuredClone(d)
  empty.days = {}
  const initial = syncBookedPeriods(empty, d)
  assert.ok(initial.weeks['2027-01-11']!.goals.some((g) => g.id === 'b'))

  const reordered = structuredClone(initial)
  queue(reordered, mon, ['b', 'a', 'c'])
  queue(reordered, '2027-01-11', ['b', 'a', 'c'])
  const next = syncBookedPeriods(initial, reordered)
  assert.ok(next.weeks[mon]!.goals.some((g) => g.id === 'b'))
  assert.ok(next.weeks[weekStartKey('2027-01-11')]!.goals.some((g) => g.id === 'a'))
  assert.equal(Object.values(next.days).flatMap((x) => x.blocks).length, 2)
}

// Selecting a sub-goal redirects timeboxing to its top-level parent goal.
{
  const d = fixture()
  const p = buildWorkspacePlan(d, { kind: 'today' }, ['a'], {}, now(), 'local')
  assert.ok(p.boxes.some((b) => b.fresh && b.node === 'y'))
  put(d, '2027-01-05', box('parent', 'y', 60))
  queue(d, mon, ['a', 'b', 'c'])
  const shared = buildWorkspacePlan({ ...d }, { kind: 'week' }, ['b'], {}, now(), 'local')
  assert.ok(shared.boxes.some((b) => b.fresh))
  assert.ok(shared.boxes.filter((b) => b.fresh).every((b) => b.node === 'y'))
}

console.log('parent allocation and booked period tests passed')
