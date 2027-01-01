import assert from 'node:assert/strict'
import { defaultData } from '../src/time.ts'
import { setPeriodPriorities } from '../src/periodPriorities.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import {
  addChildPriority, childProgress, childrenOf, completeHierarchyPriority, deleteHierarchyPriority,
  effectiveGoalId, findPriority, linkedGoalProgress, migratePriorityHierarchy, parentOptions,
  parentRef, priorityBreadcrumb, scopedGoalOptions, setPriorityLinks, timeboxGoalOptions,
} from '../src/priorityHierarchy.ts'
import { applyChildPriorities, suggestChildPriorities } from '../src/aiChildPriorities.ts'

function fixture() {
  let d = defaultData()
  d.habits = []; d.recurring = []; d.days = {}; d.weeks = {}; d.months = {}; d.years = {}
  d.years['2027'] = { year: '2027', goals: [{ id: 'g12', text: 'Learn Tamil', done: false, brief: 'Practice daily conversations' }] }
  d.years['2026'] = { year: '2026', goals: [{ id: 'old', text: 'Old year goal', done: false }] }
  d.months['2027-01'] = { month: '2027-01', goals: [
    { id: 'g12.1', text: 'Read Tamil', done: false, parentId: 'g12' },
    { id: 'g12.2', text: 'Speak Tamil', done: false, parentId: 'g12' },
  ] }
  d.months['2027-02'] = { month: '2027-02', goals: [{ id: 'feb', text: 'February topic', done: false, parentId: 'g12' }] }
  d.weeks['2027-01-04'] = { weekStart: '2027-01-04', goals: [{ id: 'g12.1.1', text: 'Read chapter one', done: false, parentId: 'g12.1' }], reviewWell: '', reviewImprove: '' }
  d.weeks['2027-01-11'] = { weekStart: '2027-01-11', goals: [{ id: 'later', text: 'Later week task', done: false }], reviewWell: '', reviewImprove: '' }
  d = setPeriodPriorities(d, 'month', '2027-01-01', [{ id: 'm', text: 'January reading', done: false, goalId: 'g12', hierarchyMigrated: true }, null, null])
  d = setPeriodPriorities(d, 'month', '2027-02-01', [{ id: 'm2', text: 'February reading', done: false, goalId: 'feb', hierarchyMigrated: true }, null, null])
  d = addChildPriority(d, findPriority(d, 'month', '2027-01', 'm')!, '2027-01-04', 'Read this week')
  return d
}

let d = fixture()
const original = structuredClone(d)
const month = () => findPriority(d, 'month', '2027-01', 'm')!
const week = () => childrenOf(d, month())[0]!
const wid = week().item.id
assert.equal(effectiveGoalId(d, week()), 'g12')
d = addChildPriority(d, week(), '2027-01-04', 'Read Monday')
d = addChildPriority(d, week(), '2027-01-05', 'Read Tuesday', 'g12.1.1')
d = addChildPriority(d, month(), '2027-01-11', 'Practice speaking', 'g12.2')
assert.equal(original.weeks['2027-01-04']!.priorities![0]!.text, 'Read this week')

const day = (text: string) => childrenOf(d, week()).find((n) => n.item.text === text)!
assert.equal(effectiveGoalId(d, day('Read Monday')), 'g12')
assert.equal(effectiveGoalId(d, day('Read Tuesday')), 'g12.1.1')
assert.match(priorityBreadcrumb(d, day('Read Monday')), /Month #1 › Week #1$/)

// Changing a parent goal changes only children that inherit it.
d = setPriorityLinks(d, 'month', '2027-01', 'm', { goalId: 'g12.1', mode: 'own' })
assert.equal(effectiveGoalId(d, day('Read Monday')), 'g12.1')
d = setPriorityLinks(d, 'day', '2027-01-04', day('Read Monday').item.id, { parent: parentRef(week()), goalId: '', mode: 'none' })
assert.equal(effectiveGoalId(d, day('Read Monday')), undefined)
d = setPriorityLinks(d, 'day', '2027-01-04', day('Read Monday').item.id, { parent: parentRef(week()), goalId: '', mode: 'inherit' })
assert.equal(effectiveGoalId(d, day('Read Monday')), 'g12.1')
d = setPriorityLinks(d, 'month', '2027-01', 'm', { goalId: 'g12', mode: 'own' })

// Completion rolls up without automatically ticking parents.
d = completeHierarchyPriority(d, day('Read Monday'))
assert.deepEqual(childProgress(d, week()), { done: 1, total: 2, ready: false })
assert.equal(linkedGoalProgress(d, 'g12')!.subgoals, 3)
assert.equal(linkedGoalProgress(d, 'g12')!.priorities, 1)

d = completeHierarchyPriority(d, day('Read Tuesday'))
assert.deepEqual(childProgress(d, week()), { done: 2, total: 2, ready: true })
assert.equal(week().item.done, false)
assert.equal(month().item.done, false)

// Saved and synced data preserve the hierarchy and inheritance.
const saved = sanitizePlanner(JSON.parse(JSON.stringify(d)))!
const cloud = plannerFromRecords(recordsFromData(d, stampLocalChanges(defaultData(), d, {}, 100), 100), '').data
for (const restored of [saved, cloud]) {
  const w = findPriority(restored, 'week', '2027-01-04', wid)!
  assert.equal(w.item.parent!.id, 'm')
  assert.equal(w.item.goalMode, 'inherit')
  assert.equal(effectiveGoalId(restored, w), 'g12')
  assert.equal(childProgress(restored, w).done, 2)
}

// Keeping children unlinks them and preserves inherited goals.
const beforeDelete = structuredClone(d)
const kept = deleteHierarchyPriority(d, 'month', '2027-01', 'm', false)
assert.deepEqual(d, beforeDelete)
assert.equal(findPriority(kept, 'month', '2027-01', 'm'), undefined)
const keptWeek = findPriority(kept, 'week', '2027-01-04', wid)!
assert.equal(keptWeek.item.parent, undefined)
assert.equal(effectiveGoalId(kept, keptWeek), 'g12')
assert.equal(childrenOf(kept, keptWeek).length, 2)
assert.equal(findPriority(migratePriorityHierarchy(kept), 'week', '2027-01-04', wid)!.item.parent, undefined)

const cascaded = deleteHierarchyPriority(d, 'month', '2027-01', 'm', true)
assert.equal(findPriority(cascaded, 'week', '2027-01-04', wid), undefined)
assert.equal(cascaded.days['2027-01-04']!.donePriorities?.length ?? 0, 0)
assert(findPriority(cascaded, 'month', '2027-02', 'm2'))

// Legacy migration links only unambiguous matches and runs once.
let legacy = fixture()
legacy = setPeriodPriorities(legacy, 'week', '2027-01-11', [
  { id: 'legacy', text: 'January reading', done: false },
  { id: 'unrelated', text: 'Something else', done: false }, null,
])
const migrated = migratePriorityHierarchy(legacy)
assert.equal(findPriority(migrated, 'week', '2027-01-11', 'legacy')!.item.parent!.id, 'm')
assert.equal(findPriority(migrated, 'week', '2027-01-11', 'unrelated')!.item.parent, undefined)
assert.equal(migratePriorityHierarchy(migrated), migrated)

// Scoped dropdowns.
const ids = (items: Array<{ id: string }>) => items.map((i) => i.id).sort()
const goalIds = (...args: Parameters<typeof scopedGoalOptions>) => ids(scopedGoalOptions(...args))
const f = fixture()
const fw = childrenOf(f, findPriority(f, 'month', '2027-01', 'm')!)[0]!
const fm = findPriority(f, 'month', '2027-01', 'm')!
assert.deepEqual(goalIds(f, 'week', '2027-01-04', parentRef(fm)), ['feb', 'g12.1', 'g12.1.1', 'g12.2'])
const sub = setPriorityLinks(f, 'week', '2027-01-04', fw.item.id, { parent: parentRef(fm), goalId: 'g12.1', mode: 'own' })
assert.deepEqual(goalIds(sub, 'day', '2027-01-04', parentRef(fw)), ['g12.1.1'])
assert.deepEqual(goalIds(f, 'month', '2027-01-04'), ['g12', 'g12.1', 'g12.2'])
assert.deepEqual(goalIds(f, 'week', '2027-01-04'), ['g12.1', 'g12.1.1', 'g12.2'])
assert.deepEqual(goalIds(f, 'day', '2027-01-04'), ['g12.1.1'])
assert.deepEqual(goalIds(f, 'day', '2027-01-11'), ['later'])
assert.equal(scopedGoalOptions(f, 'day', '2027-01-04', undefined, true).length, 7)

assert.deepEqual(parentOptions(f, 'week', '2027-01-04').map((n) => n.item.id), ['m'])
assert.deepEqual(parentOptions(f, 'week', '2027-02-08').map((n) => n.item.id), ['m2'])
assert.deepEqual(parentOptions(f, 'day', '2027-01-05').map((n) => n.item.id), [fw.item.id])
assert.deepEqual(parentOptions(f, 'day', '2027-01-11'), [])
assert.deepEqual(parentOptions(f, 'month', '2027-01-04'), [])
assert.equal(parentOptions(f, 'week', '2027-01-04', true).length, 2)
assert.equal(parentOptions(f, 'day', '2027-01-11', true).length, 1)
assert.deepEqual(ids(timeboxGoalOptions(f, '2027-01-04')), ['feb', 'g12.1', 'g12.1.1', 'g12.2'])
assert.deepEqual(ids(timeboxGoalOptions(sub, '2027-01-04', 'week')), ['g12.1.1'])
assert.equal(timeboxGoalOptions(sub, '2027-01-04', 'day', true).length, 7)

// AI child suggestions remain unsaved until applied.
const now = new Date(2027, 0, 4, 7, 0)
const snapshot = structuredClone(f)
const suggestions = await suggestChildPriorities(f, fw, 'mock', now)
assert(suggestions.length > 0)
assert.deepEqual(f, snapshot)
const applied = applyChildPriorities(f, fw, suggestions, now)
assert(childrenOf(applied, findPriority(applied, 'week', fw.key, fw.item.id)!).length > 0)
console.log('priority hierarchy and scoped dropdown unit tests passed')
