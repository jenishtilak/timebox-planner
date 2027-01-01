import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { payloadsFromData, plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { applyQueueAction } from '../src/completedPriorities.ts'
import { rankedPriorities, priorityPage, restorePriority } from '../src/completedPriorities.ts'
import type { PriorityScopeAll } from '../src/completedPriorities.ts'
import { syncAutoPriorities, restoreDismissedPriorities, dismissedGoals } from '../src/autoPriorities.ts'
import { trackAutoPriorityChanges, trackLocalChanges, trashItems, mergeById } from '../src/recovery.ts'
import type { PlannerData, PriorityItem } from '../src/types.ts'

const today = '2027-01-01'
function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []
  d.years = { '2027': { year: '2027', goals: [
    { id: 'year', text: 'Finish home', done: false, targetMonth: '2027-01', priority: 'high' },
    { id: 'old', text: 'Overdue annual goal', done: false, targetMonth: '2026-11' },
    { id: 'old-done', text: 'Finished annual goal', done: true, targetMonth: '2026-11' },
    { id: 'later', text: 'Later annual goal', done: false, targetMonth: '2027-03' },
  ] } }
  d.months = { '2027-01': { month: '2027-01', goals: [
    { id: 'low', text: 'Low month goal', done: false, parentId: 'year', priority: 'low' },
    { id: 'high', text: 'High month goal', done: false, parentId: 'year', priority: 'high' },
  ], priorities: [{ id: 'manual', text: 'My renamed priority', done: false, goalId: 'high', goalMode: 'own', hierarchyMigrated: true }, null, null] } }
  d.weeks = {
    '2026-12-28': { weekStart: '2026-12-28', reviewWell: '', reviewImprove: '', goals: [
      { id: 'week-b', text: 'Second weekly goal', done: false, parentId: 'high' },
      { id: 'week-a', text: 'First weekly goal', done: false, parentId: 'high' },
    ] },
    '2027-01-04': { weekStart: '2027-01-04', reviewWell: '', reviewImprove: '', goals: [
      { id: 'future', text: 'Future weekly goal', done: false, parentId: 'high' },
    ] },
  }
  d.days = { [today]: {
    ...emptyDay(today),
    dump: [{ id: 'child', text: 'Daily child', done: false, parentId: 'week-a' }],
    blocks: [{ id: 'box', title: 'Work', startMinutes: 540, durationMinutes: 60, color: 'sage', done: false, priority: false, goalId: 'later' }],
  } }
  d.goalNumbers = { counter: 1, childCounters: {}, entries: {
    year: { code: 'G1' }, high: { code: 'G1.1' }, low: { code: 'G1.2' },
    'week-a': { code: 'G1.1.2' }, 'week-b': { code: 'G1.1.10' },
  } }
  return d
}
const active = (d: PlannerData, s: PriorityScopeAll, date = today) => rankedPriorities(priorityPage(d, s, date))
const goals = (items: PriorityItem[]) => items.map((p) => p.autoGoalId ?? p.goalId ?? p.dumpId)
const sync = (d: PlannerData) => syncAutoPriorities(d, { today })
function update(before: PlannerData, after: PlannerData): PlannerData {
  const tracked = trackLocalChanges(before, after)
  return trackAutoPriorityChanges(tracked, syncAutoPriorities(tracked, { previous: before, today, trackManual: true }))
}
function setGoal(d: PlannerData, fn: (goals: PlannerData['weeks'][string]['goals']) => PlannerData['weeks'][string]['goals']): PlannerData {
  const w = d.weeks['2026-12-28']!
  return { ...d, weeks: { ...d.weeks, [w.weekStart]: { ...w, goals: fn(w.goals) } } }
}

const start = sync(fixture())
assert.deepEqual(new Set(goals(active(start, 'month'))), new Set(['year', 'old', 'low', 'high']))
assert.deepEqual(new Set(goals(active(start, 'week'))), new Set(['week-a', 'week-b', 'child', 'low']))
assert.deepEqual(new Set(goals(active(start, 'day'))), new Set(['later', 'child']))
assert.equal(active(start, 'month').filter((p) => p.goalId === 'high').length, 1)
assert.equal(active(start, 'month').find((p) => p.goalId === 'high')!.id, 'manual')
assert.equal(active(start, 'month').find((p) => p.goalId === 'high')!.text, 'My renamed priority')
assert.ok(!start.weeks['2027-01-04']!.priorities)

// Priority first, then target date, then natural goal number.
const month = active(start, 'month')
assert.deepEqual(goals(month).slice(0, 2), ['year', 'high'])
assert.equal(goals(month).at(-1), 'low')
assert.deepEqual(goals(active(start, 'week')).filter((id) => id === 'week-a' || id === 'week-b'), ['week-a', 'week-b'])

assert.deepEqual(active(start, 'week').find((p) => p.goalId === 'week-a')!.parent,
  { scope: 'month', key: '2027-01', id: 'manual' })
const weekA = active(start, 'week').find((p) => p.goalId === 'week-a')!
const weekChild = active(start, 'week').find((p) => p.goalId === 'child')!
assert.deepEqual(active(start, 'day').find((p) => p.goalId === 'child')!.parent,
  { scope: 'week', key: '2026-12-28', id: weekChild.id })
assert.equal(sync(start), start, 'synchronization is idempotent')

// Sunday includes unfinished goals due at the end of the week.
const sunday = syncAutoPriorities(start, { today, dates: ['2027-01-03'] })
assert.ok(goals(active(sunday, 'day', '2027-01-03')).includes('week-a'))
assert.ok(goals(active(sunday, 'day', '2027-01-03')).includes('week-b'))

// New goals appear immediately, including in future periods.
const added = update(start, setGoal(start, (g) => [...g, { id: 'new', text: 'New sub-goal', done: false, parentId: 'high', priority: 'high' }]))
assert.equal(active(added, 'week')[0]!.goalId, 'new')
const futureData = { ...added, weeks: { ...added.weeks, '2027-01-11': {
  weekStart: '2027-01-11', reviewWell: '', reviewImprove: '',
  goals: [{ id: 'future-new', text: 'Future new goal', done: false, parentId: 'high' }],
} } }
assert.deepEqual(goals(active(update(added, futureData), 'week', '2027-01-11')), ['future-new', 'low'])

// Text edits preserve the auto tag; link edits preserve manual choices.
const edited = update(added, applyQueueAction(added, 'week', today, {
  type: 'save', item: { id: weekA.id, text: 'Edited weekly priority', done: false, goalId: 'week-a', goalMode: 'own', parent: weekA.parent, hierarchyMigrated: true },
}))
assert.equal(active(edited, 'week').find((p) => p.id === weekA.id)!.autoGoalId, 'week-a')
assert.equal(active(edited, 'week').find((p) => p.id === weekA.id)!.text, 'Edited weekly priority')
assert.ok((active(edited, 'week').find((p) => p.id === weekA.id)!.parent))

// Reordering and manual additions persist after reload.
const list = active(edited, 'week')
const moved = update(edited, applyQueueAction(edited, 'week', today, { type: 'move', id: list.at(-1)!.id, rank: 0 }))
assert.equal(moved.weeks['2026-12-28']!.autoPriorities?.manualOrder, true)
const manualAdded = update(moved, applyQueueAction(moved, 'week', today, { type: 'save', item: { id: 'own', text: 'Manual task', done: false } }))
assert.deepEqual(active(manualAdded, 'week').map((p) => p.id), [list.at(-1)!.id, ...list.slice(0, -1).map((p) => p.id), 'own'])
const reloaded = sanitizePlanner(JSON.parse(JSON.stringify(manualAdded)))!
assert.deepEqual(active(sync(reloaded), 'week').map((p) => p.id), active(manualAdded, 'week').map((p) => p.id))

// Removing an auto priority keeps it dismissed until restored.
const child = active(manualAdded, 'day').find((p) => p.goalId === 'child')!
const dismissed = update(manualAdded, applyQueueAction(manualAdded, 'day', today, { type: 'remove', id: child.id }))
assert.ok(!goals(active(dismissed, 'day')).includes('child'))
const dismissedReload = sync(sanitizePlanner(JSON.parse(JSON.stringify(dismissed)))!)
assert.ok(!goals(active(dismissedReload, 'day')).includes('child'))
assert.deepEqual(dismissedGoals(dismissedReload, 'day', today), ['child'])
const restored = update(dismissed, restoreDismissedPriorities(dismissed, 'day', today))
assert.equal(active(restored, 'day').filter((p) => p.goalId === 'child').length, 1)
assert.deepEqual(dismissedGoals(restored, 'day', today), [])
assert.equal(restored.recovery?.['priority|' + child.id]?.deleted, false)

// Completing and deleting goals updates every linked period.
const completed = update(restored, setGoal(restored, (g) => g.map((x) => x.id === 'week-a' ? { ...x, done: true } : x)))
assert.ok(completed.weeks['2026-12-28']!.donePriorities?.some((p) => p.goalId === 'week-a' && p.done))
const reopened = update(completed, restorePriority(completed, 'week', today, weekA.id).data)
assert.ok(active(reopened, 'week').some((p) => p.id === weekA.id))
assert.ok(active(sync(reopened), 'week').some((p) => p.id === weekA.id))
const reopenedGoal = update(completed, setGoal(completed, (g) => g.map((x) => x.id === 'week-a' ? { ...x, done: false } : x)))
assert.ok(active(reopenedGoal, 'week').some((p) => p.id === weekA.id))

const deleted = update(completed, setGoal(completed, (g) => g.filter((x) => x.id !== 'week-b')))
assert.ok(!goals(active(deleted, 'week')).includes('week-b'))
assert.deepEqual(trashItems(deleted).map((m) => m.key), ['goal|week-b'])

// Disabled setting survives storage and cloud sync; enabling backfills again.
const off = update(deleted, { ...deleted, settings: { ...deleted.settings, autoAddPriorities: false } })
const offAdded = update(off, setGoal(off, (g) => [...g, { id: 'disabled', text: 'Added while disabled', done: false }]))
assert.ok(!goals(active(offAdded, 'week')).includes('disabled'))
assert.equal((payloadsFromData(offAdded).settings as PlannerData['settings']).autoAddPriorities, false)
const cloud = plannerFromRecords(recordsFromData(offAdded, stampLocalChanges(null, offAdded, {}, Date.now())), '').data
assert.equal(cloud.settings.autoAddPriorities, false)
assert.deepEqual(cloud.weeks['2026-12-28']!.autoPriorities, sanitizePlanner(offAdded)!.weeks['2026-12-28']!.autoPriorities)
assert.equal(active(cloud, 'week').find((p) => p.id === 'new' || p.goalId === 'new')!.autoGoalId, 'new')
const on = update(offAdded, { ...offAdded, settings: { ...offAdded.settings, autoAddPriorities: true } })
assert.ok(goals(active(on, 'week')).includes('disabled'))

// Two devices backfilling the same goals produce the same IDs.
const other = sync(fixture())
const merged = sync(mergeById(start, other, () => 1))
assert.deepEqual(goals(active(merged, 'month')).sort(), goals(active(start, 'month')).sort())

console.log('auto priorities unit tests passed')
