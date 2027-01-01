import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { allocationKey, isTopLevelGoal, migrateSubgoalTimeboxes, parentAllocations, rootGoalId } from '../src/parentAllocation.ts'
import { workspaceCandidates, buildWorkspacePlan } from '../src/timeboxWorkspace.ts'
import { termCandidates, planEntireTerm } from '../src/termPlan.ts'
import { goalsForLevel, buildTimeboxProposal, defaultTimeboxOptions } from '../src/aiTimebox.ts'
import { scopedGoalOptions, timeboxGoalOptions } from '../src/priorityHierarchy.ts'
import { syncAutoPriorities } from '../src/autoPriorities.ts'
import { rankedPriorities, priorityPage } from '../src/completedPriorities.ts'
import { CapacityLedger } from '../src/capacity.ts'
import type { PlannerData } from '../src/types.ts'

const now = new Date('2027-01-04T08:00:00')
const today = '2027-01-04'

function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'y-cfa', text: 'CFA Level I', done: false, targetMonth: '2027-08', estimatedHours: 120, priority: 'high' },
      { id: 'y-leaf', text: 'Read 12 books', done: false, targetMonth: '2027-01', estimatedHours: 10, priority: 'medium' },
    ],
  }
  d.months['2027-01'] = {
    month: '2027-01',
    goals: [
      { id: 'm-ethics', text: 'Ethics Module', done: false, parentId: 'y-cfa', estimatedHours: 10, priority: 'high' },
      { id: 'm-quant', text: 'Quant Module', done: false, parentId: 'y-cfa', estimatedHours: 10, priority: 'medium' },
      { id: 'm-standalone', text: 'Standalone Month Goal', done: false, estimatedHours: 4 },
    ],
  }
  d.weeks[today] = {
    weekStart: today, reviewWell: '', reviewImprove: '',
    goals: [
      { id: 'w-standards', text: 'Read Standards', done: false, parentId: 'm-ethics', estimatedHours: 2, priority: 'high' },
      { id: 'w-practice', text: 'Practice Questions', done: false, parentId: 'm-ethics', estimatedHours: 2, priority: 'low' },
    ],
  }
  return d
}

// 1. Only top-level parent goals are listed/selectable for timeboxing everywhere.
{
  const d = fixture()
  assert.equal(rootGoalId(d, 'w-standards'), 'y-cfa')
  assert.equal(isTopLevelGoal(d, 'y-cfa'), true)
  assert.equal(isTopLevelGoal(d, 'm-ethics'), false)
  assert.equal(isTopLevelGoal(d, 'w-standards'), false)

  const wsIds = workspaceCandidates(d, { kind: 'week' }, now).map((c) => c.id)
  assert.ok(wsIds.includes('y-cfa') && wsIds.includes('y-leaf') && wsIds.includes('m-standalone'))
  assert.ok(!wsIds.includes('m-ethics') && !wsIds.includes('w-standards'), 'no sub-goals in Timebox workspace candidates')

  const termIds = termCandidates(d, today).map((l) => l.goal.id)
  assert.ok(termIds.includes('y-cfa') && termIds.includes('y-leaf') && termIds.includes('m-standalone'))
  assert.ok(!termIds.includes('m-ethics') && !termIds.includes('w-standards'), 'no sub-goals in termCandidates')

  const aiIds = goalsForLevel(d, 'week', today).map((g) => g.id)
  assert.ok(aiIds.includes('y-cfa'))
  assert.ok(!aiIds.includes('m-ethics') && !aiIds.includes('w-standards'), 'no sub-goals in goalsForLevel')

  const sheetIds = timeboxGoalOptions(d, today, 'day', true).map((g) => g.id)
  assert.ok(sheetIds.includes('y-cfa'))
  assert.ok(!sheetIds.includes('m-ethics') && !sheetIds.includes('w-standards'), 'no sub-goals in BlockSheet timeboxGoalOptions')

  // Redirecting a sub-goal selection in buildWorkspacePlan or planEntireTerm books on the top-level parent!
  const wsPlan = buildWorkspacePlan(d, { kind: 'week' }, ['w-standards'], {}, now, 'local')
  assert.ok(wsPlan.boxes.length > 0 && wsPlan.boxes.every((b) => b.node === 'y-cfa'))

  const termPlanned = planEntireTerm(d, [{ id: 'w-standards', hours: 4 }], 'week', now)
  assert.ok(termPlanned.years['2027']!.goals.find((g) => g.id === 'y-cfa')!.termPlan)
  assert.ok(!termPlanned.weeks[today]!.goals.find((g) => g.id === 'w-standards')!.termPlan)
}

// 2. Existing sub-goal timeboxes migrate safely to top-level parent without losing data.
{
  const d = fixture()
  d.days[today] = {
    ...emptyDay(today),
    blocks: [
      { id: 'b-sub', title: 'Read Standards', startMinutes: 540, durationMinutes: 120, color: 'sage', done: false, priority: true, goalId: 'w-standards', termGoalId: 'w-standards' },
    ],
  }
  const migrated = migrateSubgoalTimeboxes(d)
  const block = migrated.days[today]!.blocks[0]!
  assert.equal(block.goalId, 'y-cfa')
  assert.equal(block.termGoalId, 'y-cfa')
  assert.equal(block.title, 'CFA Level I')
  assert.equal(block.durationMinutes, 120)
  // Running migration again is a no-op (same reference).
  assert.equal(migrateSubgoalTimeboxes(migrated), migrated)
}

// 3. Auto-allocation: (a) when a parent is timeboxed, children auto-allocate in priority order;
//    (b) when a NEW child is added under an already-timeboxed parent, it auto-allocates immediately!
{
  const d = fixture()
  d.days[today] = {
    ...emptyDay(today),
    blocks: [
      { id: 'p1', title: 'CFA Level I', startMinutes: 540, durationMinutes: 180, color: 'teal', done: false, priority: true, goalId: 'y-cfa' },
    ],
  }
  const alloc1 = parentAllocations(d, now).byBox.get(allocationKey(today, 'p1')) ?? []
  assert.ok(alloc1.length > 0)
  assert.equal(alloc1[0]!.goalId, 'w-standards', 'high-priority child gets allocated first')

  // Add a NEW high-priority child under already-timeboxed parent -> auto-allocates with zero manual step!
  const withNewChild = structuredClone(d)
  withNewChild.weeks[today]!.goals.unshift({ id: 'w-urgent', text: 'Urgent Formula Sheet', done: false, parentId: 'm-ethics', estimatedHours: 1, priority: 'high' })
  const alloc2 = parentAllocations(withNewChild, now).byBox.get(allocationKey(today, 'p1')) ?? []
  assert.ok(alloc2.some((s) => s.goalId === 'w-urgent'), 'newly added child auto-allocates into existing parent box')

  // Capacity & blocked hours count the parent box ONCE (no double counting parent + children).
  withNewChild.settings.monthlyCapacity = { hours: 20 }
  const withoutBox = structuredClone(withNewChild)
  withoutBox.days[today] = emptyDay(today)
  const availBefore = new CapacityLedger(withoutBox, now).available('2027-01')
  const availAfter = new CapacityLedger(withNewChild, now).available('2027-01')
  assert.equal(availBefore - availAfter, 180, '3h parent box counted once, not parent + children')
}

// 4. Parent-not-in-lower-views rule (recursive): Year parent with children never shows in Month/Week/Day;
//    Month parent with children never shows in Week/Day; leaf goals behave as today.
{
  const d = fixture()
  d.days[today] = {
    ...emptyDay(today),
    blocks: [
      { id: 'p1', title: 'CFA Level I', startMinutes: 540, durationMinutes: 120, color: 'teal', done: false, priority: true, goalId: 'y-cfa' },
    ],
  }
  const synced = syncAutoPriorities(d, { today })
  const goalIdsOf = (scope: 'year' | 'month' | 'week' | 'day') =>
    rankedPriorities(priorityPage(synced, scope, today)).map((p) => p.autoGoalId ?? p.goalId)

  // Year view still shows y-cfa and y-leaf
  assert.ok(goalIdsOf('year').includes('y-cfa'))
  // Month auto-priorities: y-cfa (has children) must NOT appear; y-leaf (no children) DOES appear; m-ethics & m-quant appear
  assert.ok(!goalIdsOf('month').includes('y-cfa'), 'Year parent with children must not appear in Month')
  assert.ok(goalIdsOf('month').includes('y-leaf'), 'Leaf Year goal still appears in Month')
  assert.ok(goalIdsOf('month').includes('m-ethics'))
  // Week auto-priorities: y-cfa and m-ethics (both have children) must NOT appear; w-standards & m-quant (leaf) appear
  assert.ok(!goalIdsOf('week').includes('y-cfa'), 'Year parent must not appear in Week')
  assert.ok(!goalIdsOf('week').includes('m-ethics'), 'Month parent with children must not appear in Week')
  assert.ok(goalIdsOf('week').includes('w-standards'))
  // Day auto-priorities: parent box p1 allocates w-standards, NOT y-cfa!
  assert.ok(!goalIdsOf('day').includes('y-cfa'), 'Year parent must not appear in Day priorities')
  assert.ok(!goalIdsOf('day').includes('m-ethics'), 'Month parent must not appear in Day priorities')
  assert.ok(goalIdsOf('day').includes('w-standards'), 'Allocated leaf child appears in Day priorities')

  // scopedGoalOptions excludes higher-level parents with children
  assert.ok(!scopedGoalOptions(d, 'month', today).some((g) => g.id === 'y-cfa'))
  assert.ok(scopedGoalOptions(d, 'month', today).some((g) => g.id === 'y-leaf'))
  assert.ok(!scopedGoalOptions(d, 'week', today).some((g) => g.id === 'm-ethics'))
}

console.log('parent-only timebox and hierarchy isolation unit tests passed')
