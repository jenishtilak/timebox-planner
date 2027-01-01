import { UndoHistory, applyHistory } from '../src/undoHistory.ts'
import assert from 'node:assert/strict'
import { applyQueueAction, completePriority, normalizePriorityPlanner, priorityPage, rankedPriorities, restorePriority, type PriorityScopeAll } from '../src/completedPriorities.ts'
import { defaultData, dayCompletion, emptyDay } from '../src/time.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { reconcileRecords } from '../src/sync/reconcile.ts'
import { goalsForLevel } from '../src/aiTimebox.ts'
import type { PlannerData } from '../src/types.ts'

const date = '2027-01-01'
const item = (id: string) => ({ id, text: 'Task ' + id, done: false })
const order = (data: PlannerData, scope: PriorityScopeAll) => rankedPriorities(priorityPage(data, scope, date)).map((p) => p.id)
const top = (data: PlannerData, scope: PriorityScopeAll) => (priorityPage(data, scope, date).priorities ?? []).map((p) => p?.id ?? null)

function fixture(scope: PriorityScopeAll): PlannerData {
  let data = defaultData()
  data.habits = []
  data.places = { items: [{ id: 'home', name: 'Home' }, { id: 'office', name: 'Office' }], routes: [], defaultMinutes: 30, updatedAt: 1 }
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    data = applyQueueAction(data, scope, date, {
      type: 'save',
      item: { ...item(id), ...(id === 'B' ? { placeId: 'home', placeIds: ['home', 'office'] } : {}) },
    })
  }
  return normalizePriorityPlanner(data)
}

for (const scope of ['day', 'week', 'month'] as const) {
  const initial = fixture(scope)
  const unchanged = structuredClone(initial)
  assert.deepEqual(top(initial, scope), ['A', 'B', 'C'])
  assert.deepEqual(priorityPage(initial, scope, date).priorityQueue?.map((p) => p.id), ['D', 'E'])

  // Tick the middle priority: the next queued item becomes a top priority.
  const ticked = normalizePriorityPlanner(completePriority(initial, scope, date, 1, 1767225600000), initial)
  assert.deepEqual(top(ticked, scope), ['A', 'C', 'D'])
  assert.deepEqual(priorityPage(ticked, scope, date).priorityQueue?.map((p) => p.id), ['E'])
  assert.equal(priorityPage(ticked, scope, date).donePriorities?.[0]?.id, 'B')
  assert.equal(priorityPage(ticked, scope, date).donePriorities?.[0]?.doneAt, 1767225600000)
  assert.deepEqual(initial, unchanged, 'Completing a priority must not mutate the previous state')
  assert.deepEqual(goalsForLevel(ticked, scope, date).filter((g) => g.source === 'priority').map((g) => g.text),
    ['Task A', 'Task C', 'Task D', 'Task E'])

  // The completed item and its restoration metadata survive reload and Firestore records.
  const reloaded = sanitizePlanner(JSON.parse(JSON.stringify(ticked)))!
  const stamps = stampLocalChanges(initial, ticked, {}, 200)
  const records = recordsFromData(ticked, stamps, 200)
  const cloud = plannerFromRecords(records, '').data
  for (const data of [reloaded, cloud]) {
    assert.deepEqual(order(data, scope), ['A', 'C', 'D', 'E'])
    assert.deepEqual(priorityPage(data, scope, date).donePriorities, priorityPage(ticked, scope, date).donePriorities?.map((p) => ({ ...p, hierarchyMigrated: true })))
    const restored = restorePriority(data, scope, date, 'B')
    assert.equal(restored.destination, 'priority')
    assert.deepEqual(order(restored.data, scope), order(initial, scope))
    assert.deepEqual(top(restored.data, scope), ['A', 'B', 'C'])
    assert.deepEqual(priorityPage(restored.data, scope, date).donePriorities, [])
    assert.deepEqual(rankedPriorities(priorityPage(restored.data, scope, date)).find((p) => p.id === 'B'),
      { ...rankedPriorities(priorityPage(initial, scope, date)).find((p) => p.id === 'B')!, hierarchyMigrated: true })
  }
  const remoteUpdate = reconcileRecords(initial, stampLocalChanges(null, initial, {}, 100), records, 300)
  assert.deepEqual(order(remoteUpdate.data, scope), ['A', 'C', 'D', 'E'])
  assert.equal(priorityPage(remoteUpdate.data, scope, date).donePriorities?.[0]?.id, 'B')

  const merged = mergePlanners(ticked, defaultData(), new Set())
  assert.deepEqual(order(merged, scope), ['A', 'C', 'D', 'E'])
  const emptyCopy = structuredClone(ticked)
  for (const pages of [emptyCopy.days, emptyCopy.weeks, emptyCopy.months]) {
    for (const page of Object.values(pages)) {
      page.priorities = [null, null, null]
      page.priorityQueue = []
      delete page.donePriorities
    }
  }
  const combined = mergePlanners(emptyCopy, ticked, new Set(Object.keys(stamps)))
  assert.deepEqual(order(combined, scope), ['A', 'C', 'D', 'E'])
  assert.equal(priorityPage(combined, scope, date).donePriorities?.[0]?.id, 'B')

  // Multiple completions restore in reverse order without losing items.
  const twice = completePriority(ticked, scope, date, 0, 1767225601000)
  assert.deepEqual(order(twice, scope), ['C', 'D', 'E'])
  const firstBack = restorePriority(twice, scope, date, 'A').data
  assert.deepEqual(order(firstBack, scope), order(ticked, scope))
  assert.deepEqual(order(restorePriority(firstBack, scope, date, 'B').data, scope), order(initial, scope))

  // Unticking out of order keeps other completed items completed and retains newly added items.
  let changed = completePriority(ticked, scope, date, 0, 1767225601000)
  changed = applyQueueAction(changed, scope, date, { type: 'save', item: item('F') })
  const outOfOrder = restorePriority(changed, scope, date, 'B').data
  assert.deepEqual(order(outOfOrder, scope), ['B', 'C', 'D', 'E', 'F'])
  assert.deepEqual(priorityPage(outOfOrder, scope, date).donePriorities?.map((p) => p.id), ['A'])

  // Manual moves between top priorities and the queue.
  const swapped = applyQueueAction(initial, scope, date, { type: 'swap', id: 'E', targetId: 'B' })
  assert.deepEqual(order(swapped, scope), ['A', 'E', 'C', 'D', 'B'])
  const moved = applyQueueAction(swapped, scope, date, { type: 'move', id: 'A', rank: 4 })
  assert.deepEqual(order(moved, scope), ['E', 'C', 'D', 'B', 'A'])
  assert.deepEqual(order(sanitizePlanner(JSON.parse(JSON.stringify(moved)))!, scope), ['E', 'C', 'D', 'B', 'A'])

  const removed = normalizePriorityPlanner(applyQueueAction(initial, scope, date, { type: 'remove', id: 'A' }), initial)
  assert.deepEqual(top(removed, scope), ['B', 'C', 'D'])

  // Legacy top priorities migrate into the queue, and legacy completed priorities move to Done.
  const legacy = defaultData()
  const slots: [ReturnType<typeof item>, null, ReturnType<typeof item>] = [item('L1'), null, { ...item('L2'), done: true }]
  if (scope === 'day') legacy.days[date] = { ...emptyDay(date), priorities: slots }
  if (scope === 'week') legacy.weeks['2026-12-28'] = { weekStart: '2026-12-28', goals: [], reviewWell: '', reviewImprove: '', priorities: slots }
  if (scope === 'month') legacy.months['2027-01'] = { month: '2027-01', goals: [], priorities: slots }
  const migrated = sanitizePlanner(legacy)!
  assert.deepEqual(order(migrated, scope), ['L1'])
  assert.deepEqual(priorityPage(migrated, scope, date).priorityQueue, [])
  assert.equal(priorityPage(migrated, scope, date).donePriorities?.[0]?.id, 'L2')
  assert(order(restorePriority(migrated, scope, date, 'L2').data, scope).includes('L2'))
  assert.deepEqual(normalizePriorityPlanner(migrated), migrated)
}

// Linked daily brain dump and timeline items follow completion and restoration.
let linked = fixture('day')
linked.days[date]!.dump = [{ id: 'dump', text: 'Task A', done: false }]
linked.days[date]!.priorities[0] = { ...item('A'), dumpId: 'dump' }
linked.days[date]!.blocks = [{ id: 'block', title: 'Task A', startMinutes: 540, durationMinutes: 60, color: 'ink', done: false, priority: true, sourceKind: 'priority', sourceId: 'A' }]
const before = dayCompletion(linked.days[date])
const done = completePriority(linked, 'day', date, 0, 1767225600000)
assert.equal(done.days[date]!.dump[0]!.done, true)
assert.equal(done.days[date]!.blocks[0]!.done, true)
assert.equal(dayCompletion(done.days[date]).ratio, 2 / 6)
assert(dayCompletion(done.days[date]).ratio > before.ratio)
assert.deepEqual(restorePriority(done, 'day', date, 'A').data.days[date]!.dump, linked.days[date]!.dump)
assert.deepEqual(restorePriority(done, 'day', date, 'A').data.days[date]!.blocks, linked.days[date]!.blocks)


for (const scope of ['day', 'week', 'month'] as const) {
  const initial = fixture(scope)
  const undo = new UndoHistory()
  const ticked = completePriority(initial, scope, date, 1)
  assert.notDeepEqual(order(ticked, scope), order(initial, scope))
  undo.record(initial, ticked)
  const restored = applyHistory(ticked, undo.past.pop()!, 'undo')
  assert.deepEqual(order(restored, scope), order(initial, scope))
  assert.deepEqual(priorityPage(restored, scope, date).donePriorities ?? [], priorityPage(initial, scope, date).donePriorities ?? [])
  assert.equal(undo.past.pop(), undefined)

  const dragged = applyQueueAction(initial, scope, date, { type: 'swap', id: 'A', targetId: 'D' })
  assert.deepEqual(order(dragged, scope), ['D', 'B', 'C', 'A', 'E'])
  undo.record(initial, dragged)
  assert.deepEqual(order(applyHistory(dragged, undo.past.pop()!, 'undo'), scope), order(initial, scope))
  undo.record(initial, dragged)
  undo.clear()
  assert.equal(undo.past.pop(), undefined)
}

console.log('priority queue unit tests passed')
