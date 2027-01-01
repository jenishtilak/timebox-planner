import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { applyHistory, diffPlanner, UndoHistory, HISTORY_LIMIT } from '../src/undoHistory.ts'
import { trackLocalChanges, mergeById, canonical, collectItems } from '../src/recovery.ts'
import { reconcileRecords, changedCloudRecords } from '../src/sync/reconcile.ts'
import { recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { syncAutoPriorities } from '../src/autoPriorities.ts'
import { applyQueueAction } from '../src/completedPriorities.ts'
import type { PlannerData } from '../src/types.ts'

function fixture(): PlannerData {
  const d = defaultData()
  d.habits = [{ id: 'h', name: 'Read' }]
  d.recurring = []
  d.days = { '2027-01-01': {
    ...emptyDay('2027-01-01'),
    blocks: [{ id: 'b', title: 'CFA study', startMinutes: 540, durationMinutes: 60, color: 'sage', done: false, priority: false }],
  } }
  d.months = { '2027-01': { month: '2027-01', goals: [{ id: 'm', text: 'Study', done: false }] } }
  d.weeks = { '2026-12-28': { weekStart: '2026-12-28', goals: [{ id: 'w', text: 'Chapter one', done: false, parentId: 'm' }], reviewWell: '', reviewImprove: '' } }
  d.years = {}
  return d
}
function content(d: PlannerData) {
  return [...collectItems(d).values()].map((e) => e.key + '@' + e.container + ':' + canonical({ ...e.item, updatedAt: undefined })).sort()
}
function roundtrip(before: PlannerData, after: PlannerData): { entryLabel: string; undone: PlannerData; redone: PlannerData } {
  const h = new UndoHistory()
  assert.equal(h.record(before, after), true)
  const e = h.past[0]!
  const undone = applyHistory(after, e, 'undo')
  assert.deepEqual(content(undone), content(before))
  const redone = applyHistory(undone, e, 'redo')
  assert.deepEqual(content(redone), content(after))
  return { entryLabel: e.label, undone, redone }
}

const base = fixture()
const del = trackLocalChanges(base, { ...base, days: { ...base.days, '2027-01-01': { ...base.days['2027-01-01']!, blocks: [] } } })
assert.equal(del.recovery?.['block|b']?.deleted, true)
const h = new UndoHistory()
h.record(base, del)
assert.equal(h.past[0]!.label, "Deleted box 'CFA study'")
const restored = trackLocalChanges(del, applyHistory(del, h.past[0]!, 'undo'))
assert.equal(restored.days['2027-01-01']!.blocks[0]!.title, 'CFA study')
assert.equal(restored.recovery?.['block|b']?.deleted, false)

// The restored item and its cleared tombstone are what gets uploaded.
const now = Date.now() + 10
const delStamps = stampLocalChanges(null, del, {}, now)
const remote = recordsFromData(del, delStamps, now)
const localStamps = stampLocalChanges(del, restored, delStamps, now + 10)
const uploads = changedCloudRecords(recordsFromData(restored, localStamps, now + 10), new Map(remote.map((r) => [r.key, r])))
assert.ok(uploads.some((r) => r.key === 'day:2027-01-01'))
assert.ok(uploads.some((r) => r.key === 'recovery'))
const reconciled = reconcileRecords(restored, localStamps, remote, now + 20)
assert.ok(collectItems(reconciled.data).has('block|b'))

const redone = trackLocalChanges(restored, applyHistory(restored, h.past[0]!, 'redo'))
assert.equal(redone.recovery?.['block|b']?.deleted, true)
assert.equal(collectItems(redone).has('block|b'), false)

// Undo preserves unrelated changes received from another device.
const remoteAdded: PlannerData = {
  ...base,
  months: { ...base.months, '2027-01': { ...base.months['2027-01']!, goals: [
    ...base.months['2027-01']!.goals,
    { id: 'remote', text: 'Added elsewhere', done: false },
  ] } },
  days: { ...base.days, '2027-01-01': { ...base.days['2027-01-01']!, blocks: [
    ...base.days['2027-01-01']!.blocks,
    { id: 'remote-box', title: 'Remote box', startMinutes: 720, durationMinutes: 30, color: 'sage', done: false, priority: false },
  ] } },
}
const edited = structuredClone(base)
edited.days['2027-01-01']!.blocks[0]!.done = true
h.clear()
h.record(base, edited)
assert.equal(h.past[0]!.label, "Completed box 'CFA study'")
const concurrent = mergeById(edited, remoteAdded, () => now)
const undoConcurrent = applyHistory(concurrent, h.past[0]!, 'undo')
assert.equal(undoConcurrent.days['2027-01-01']!.blocks.find((b) => b.id === 'b')!.done, false)
assert.ok(collectItems(undoConcurrent).has('block|remote-box'))
assert.ok(collectItems(undoConcurrent).has('goal|remote'))

// Move a box to a previously absent day.
const moved = structuredClone(base)
moved.days['2027-01-02'] = { ...emptyDay('2027-01-02'), blocks: moved.days['2027-01-01']!.blocks }
moved.days['2027-01-01']!.blocks = []
const moveResult = roundtrip(base, moved)
assert.equal(moveResult.entryLabel, "Moved box 'CFA study'")
assert.ok(Array.isArray(moveResult.undone.days['2027-01-02']!.blocks))

// AI batch and its derived priorities are one step.
const autoBase = syncAutoPriorities(base, { today: '2027-01-01' })
const batch = structuredClone(autoBase)
for (let i = 0; i < 3; i++) {
  batch.weeks['2026-12-28']!.goals.push({ id: 'ai' + i, text: 'AI step ' + i, done: false, parentId: 'm' })
}
const autoBatch = syncAutoPriorities(batch, { previous: autoBase, today: '2027-01-01', trackManual: true })
h.clear()
h.record(autoBase, autoBatch, 'AI breakdown applied')
assert.equal(h.past.length, 1)
assert.equal(h.past[0]!.label, 'AI breakdown applied')
const undoBatch = applyHistory(autoBatch, h.past[0]!, 'undo')
assert.deepEqual(content(undoBatch), content(autoBase))
assert.equal(syncAutoPriorities(undoBatch, { today: '2027-01-01' }), undoBatch)

// Dismissing and reordering priorities.
const auto = [...(autoBatch.weeks['2026-12-28']!.priorities ?? []), ...(autoBatch.weeks['2026-12-28']!.priorityQueue ?? [])].filter((p) => !!p)
const removedPriority = applyQueueAction(autoBatch, 'week', '2026-12-28', { type: 'remove', id: auto[0]!.id })
const dismissed = syncAutoPriorities(removedPriority, { previous: autoBatch, today: '2027-01-01', trackManual: true })
const dismissedResult = roundtrip(autoBatch, dismissed)
assert.deepEqual(dismissedResult.undone.weeks['2026-12-28']!.autoPriorities?.dismissed ?? [], [])

const reordered = applyQueueAction(autoBatch, 'week', '2026-12-28', { type: 'move', id: auto[0]!.id, rank: 2 })
h.clear()
h.record(autoBatch, reordered)
assert.equal(h.past[0]!.label, 'Reordered priorities')
const order = (d: PlannerData) => [...(d.weeks['2026-12-28']!.priorities ?? []), ...(d.weeks['2026-12-28']!.priorityQueue ?? [])].flatMap((p) => p ? [p.id] : [])
assert.deepEqual(order(applyHistory(reordered, h.past[0]!, 'undo')), order(autoBatch))
assert.deepEqual(order(applyHistory(applyHistory(reordered, h.past[0]!, 'undo'), h.past[0]!, 'redo')), order(reordered))

// Habits, places, trips and settings.
const habit = { ...base, habitLog: { '2027-01-01': ['h'] } }
assert.equal(roundtrip(base, habit).entryLabel, "Completed habit 'Read'")
h.clear(); h.record(base, habit)
assert.deepEqual(applyHistory(habit, h.past[0]!, 'undo').habitLog['2027-01-01'] ?? [], [])

const withPlaces: PlannerData = { ...base,
  places: { items: [{ id: 'p', name: 'Library' }], routes: [], updatedAt: 1 },
  trips: { items: [{ id: 't', title: 'Goa', startDate: '2027-01-05', endDate: '2027-01-06', from: 'Chennai', to: 'Goa', goalIds: [], status: 'planned', updatedAt: 1 }] },
}
const without: PlannerData = { ...withPlaces,
  places: { items: [], routes: [], updatedAt: 2, deleted: ['p'] },
  trips: { items: [], deleted: ['t'] },
}
h.clear(); h.record(withPlaces, without)
const back = trackLocalChanges(trackLocalChanges(withPlaces, without), applyHistory(without, h.past[0]!, 'undo'))
assert.equal(back.places!.items[0]!.id, 'p')
assert.equal(back.trips!.items[0]!.id, 't')
assert.ok(!back.places!.deleted?.includes('p'))
assert.ok(!back.trips!.deleted?.includes('t'))
roundtrip(base, withPlaces)

const settings: PlannerData = { ...base, settings: { ...base.settings, focusMinutes: 45, skipDays: { '2027-01-03': 'sick' } } }
h.clear(); h.record(base, settings)
assert.deepEqual(applyHistory(settings, h.past[0]!, 'undo').settings, base.settings)
assert.deepEqual(applyHistory(base, h.past[0]!, 'redo').settings, settings.settings)

// Limit, merging a batch, and clearing redo after a new change.
h.clear()
let state = base
for (let i = 0; i < 35; i++) {
  const next = { ...state, settings: { ...state.settings, focusMinutes: 10 + i } }
  h.record(state, next)
  state = next
}
assert.equal(h.past.length, HISTORY_LIMIT)
assert.equal(HISTORY_LIMIT, 30)
h.future.push(h.past.pop()!)
h.record(state, { ...state, settings: { ...state.settings, focusMinutes: 90 } })
assert.equal(h.future.length, 0)
h.clear()
h.record(base, del)
h.record(del, { ...del, settings: { ...del.settings, focusMinutes: 50 } }, undefined, true)
assert.equal(h.past.length, 1)
const mergedUndo = applyHistory(h.past[0]!.after, h.past[0]!, 'undo')
assert.deepEqual(content(mergedUndo), content(base))
assert.equal(mergedUndo.settings.focusMinutes, base.settings.focusMinutes)
assert.equal(diffPlanner(base, { ...base, recovery: del.recovery }).length, 0)
assert.equal(h.record(base, base), false)

console.log('undo history unit tests passed')
