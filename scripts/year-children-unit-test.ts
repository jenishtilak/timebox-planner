import assert from 'node:assert/strict'
import { setTestClock } from './test-clock.ts'
setTestClock('2027-01-01T10:00:00')
import { defaultData } from '../src/time.ts'
import { childSubgoals, countSubgoalTree, flatSubgoalTree, subgoalTree } from '../src/subgoalVisibility.ts'
import { planEntireTerm } from '../src/termPlan.ts'
import { parentAllocations } from '../src/parentAllocation.ts'
import { syncAutoPriorities } from '../src/autoPriorities.ts'
import { assignGoalNumbers, goalNumber } from '../src/goalNumbers.ts'
import type { PlannerData } from '../src/types.ts'

const now = new Date('2027-01-01T10:00:00')

function fixture(): PlannerData {
  const d = defaultData()
  d.places = { items: [{ id: 'pl-chennai', name: 'Chennai', createdAt: now.getTime() }] }
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'hw', text: 'Host Chennai housewarming event on Jan 15', done: false, targetMonth: '2027-01', priority: 'high', placeId: 'pl-chennai', createdAt: now.getTime() },
      { id: 'cfa', text: 'CFA Level 1 Exam', done: false, targetMonth: '2027-06', priority: 'high', createdAt: now.getTime() + 1 },
    ],
  }
  d.months['2027-01'] = {
    month: '2027-01',
    goals: [
      { id: 'hw-m1', text: 'Finalize guest list and invitations', done: false, parentId: 'hw', priority: 'high', placeId: 'pl-chennai' },
      { id: 'cfa-m1', text: 'Quantitative Methods', done: false, parentId: 'cfa', priority: 'high', estimatedHours: 20 },
    ],
  }
  d.weeks['2026-12-28'] = {
    weekStart: '2026-12-28',
    goals: [
      { id: 'hw-w1', text: 'Book caterer in Chennai', done: true, parentId: 'hw', priority: 'high', placeId: 'pl-chennai' },
      { id: 'hw-w2', text: 'Send WhatsApp invites', done: false, parentId: 'hw-m1', priority: 'medium' },
    ],
    reviewWell: '',
    reviewImprove: '',
  }
  d.weeks['2027-01-04'] = {
    weekStart: '2027-01-04',
    goals: [
      { id: 'hw-w3', text: 'Order flowers and decorations', done: false, parentId: 'hw', priority: 'medium' },
      { id: 'hw-w4', text: 'Confirm cleaning crew', done: false, parentId: 'hw', priority: 'low' },
    ],
    reviewWell: '',
    reviewImprove: '',
  }
  d.weeks['2027-01-11'] = {
    weekStart: '2027-01-11',
    goals: [
      { id: 'hw-w5', text: 'Set up seating and audio', done: false, parentId: 'hw', priority: 'high' },
    ],
    reviewWell: '',
    reviewImprove: '',
  }
  d.days['2027-01-04'] = {
    date: '2027-01-04',
    priorities: [null, null, null],
    blocks: [],
    skippedRecurring: [],
    dump: [{ id: 'hw-d1', text: 'Call priest to confirm timing', done: false, parentId: 'hw-w3' }],
  }
  return assignGoalNumbers(syncAutoPriorities(d, { today: '2027-01-01', dates: ['2027-01-01'] }))
}

const d = fixture()

// 1. Direct children + recursive tree for Year goal
const direct = childSubgoals(d, 'hw')
assert.equal(direct.length, 5, '5 direct children of Year goal across Month and Weeks')

const tree = subgoalTree(d, 'hw')
const flat = flatSubgoalTree(tree)
assert.equal(flat.length, 7, 'all 7 descendants (5 direct + 1 Week under Month + 1 Day under Week) visible in Year tree')
assert.ok(flat.some((x) => x.goal.id === 'hw-w2'), 'Week grandchild under Month child is included')
assert.ok(flat.some((x) => x.goal.id === 'hw-d1'), 'Day grandchild under Week child is included')
assert.deepEqual(countSubgoalTree(tree), { done: 1, total: 7 })

// Goal numbers exist for parent, direct children, and grandchildren
assert.ok(goalNumber(d, 'hw'))
assert.ok(goalNumber(d, 'hw-m1')?.startsWith(goalNumber(d, 'hw')! + '.'))
assert.ok(goalNumber(d, 'hw-w2')?.startsWith(goalNumber(d, 'hw-m1')! + '.'))

// 2. Month and Week views still see their own children
assert.deepEqual(flatSubgoalTree(subgoalTree(d, 'hw-m1')).map((x) => x.goal.id), ['hw-w2'])
assert.deepEqual(flatSubgoalTree(subgoalTree(d, 'hw-w3')).map((x) => x.goal.id), ['hw-d1'])

// 3. Cycle safety
const cyclic = defaultData()
cyclic.years['2027'] = {
  year: '2027',
  goals: [
    { id: 'x', text: 'X', done: false, parentId: 'y' },
    { id: 'y', text: 'Y', done: false, parentId: 'x' },
  ],
}
assert.equal(flatSubgoalTree(subgoalTree(cyclic, 'x')).length, 1, 'cycle terminates safely')

// 4. Term-planned parent still auto-allocates children into parent boxes
const planned = planEntireTerm(d, [{ id: 'cfa', hoursPerDay: 2 }], 'month', now)
const alloc = parentAllocations(planned, now)
const segs = [...alloc.byBox.values()].flat().filter((s) => s.parentId === 'cfa')
assert.ok(segs.some((s) => s.goalId === 'cfa-m1'), 'child auto-allocated inside parent timeboxes')

console.log('year children regression unit tests passed')
