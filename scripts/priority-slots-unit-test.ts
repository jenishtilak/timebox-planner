import assert from 'node:assert/strict'
import { defaultData } from '../src/time.ts'
import { applyQueueAction, normalizePriorityPlanner, priorityPage, rankedPriorities, restorePriority } from '../src/completedPriorities.ts'
import { sanitizePrioritySlots, topPriorityCount, topPrioritySlots } from '../src/prioritySlots.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'

const date = '2027-01-06'
let initial = defaultData()
initial.habits = []
for (const scope of ['day', 'week', 'month'] as const) {
  assert.equal(topPriorityCount(initial, scope), 3)
  for (const id of ['A', 'B', 'C', 'D', 'E', 'F']) {
    initial = applyQueueAction(initial, scope, date, { type: 'save', item: { id, text: 'Task ' + id, done: false } })
  }
}
initial = normalizePriorityPlanner(initial)

assert.deepEqual(sanitizePrioritySlots({ count: 9, overrides: { day: 0, week: 2.5, month: 5 } }), { count: 3, overrides: { month: 5 } })
assert.equal(sanitizePrioritySlots(null), undefined)

for (const count of [1, 2, 3, 4, 5] as const) {
  const data = structuredClone(initial)
  data.settings.topPriorities = { count, updatedAt: 100 }
  for (const scope of ['day', 'week', 'month'] as const) {
    const slots = topPrioritySlots(data, scope, priorityPage(data, scope, date))
    assert.equal(slots.length, count)
    assert.deepEqual(slots.map((p) => p?.id), ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, count))
    const moved = applyQueueAction(data, scope, date, { type: 'move', id: 'F', rank: 0 })
    assert.equal(topPrioritySlots(moved, scope, priorityPage(moved, scope, date))[0]?.id, 'F')
    const done = applyQueueAction(moved, scope, date, { type: 'complete', id: 'F' })
    assert.equal(topPrioritySlots(done, scope, priorityPage(done, scope, date))[0]?.id, 'A')
    const restored = restorePriority(done, scope, date, 'F').data
    assert.deepEqual(rankedPriorities(priorityPage(restored, scope, date)).map((p) => p.id), ['F', 'A', 'B', 'C', 'D', 'E'])
  }
}

const changed = structuredClone(initial)
changed.settings.topPriorities = { count: 4, overrides: { day: 1, week: 5 }, updatedAt: 200 }
assert.equal(topPriorityCount(changed, 'day'), 1)
assert.equal(topPriorityCount(changed, 'week'), 5)
assert.equal(topPriorityCount(changed, 'month'), 4)
assert.deepEqual(sanitizePlanner(JSON.parse(JSON.stringify(changed)))!.settings.topPriorities, changed.settings.topPriorities)
const records = recordsFromData(changed, stampLocalChanges(initial, changed, {}, 200), 200)
assert.deepEqual(plannerFromRecords(records, '').data.settings.topPriorities, changed.settings.topPriorities)
const merged = mergePlanners(initial, changed, new Set(['settings']))
assert.deepEqual(merged.settings.topPriorities, changed.settings.topPriorities)

const reset = structuredClone(changed)
reset.settings.topPriorities = { count: 3, updatedAt: 300 }
assert.deepEqual(mergePlanners(changed, reset, new Set(['settings'])).settings.topPriorities, reset.settings.topPriorities)
assert.deepEqual(mergePlanners(reset, changed, new Set(['settings'])).settings.topPriorities, reset.settings.topPriorities)
for (const scope of ['day', 'week', 'month'] as const) {
  assert.equal(topPriorityCount(merged, scope), topPriorityCount(changed, scope))
  assert.equal(topPriorityCount(reset, scope), 3)
  assert.equal(rankedPriorities(priorityPage(merged, scope, date)).length, 6)
}
console.log('priority slots tests passed')
