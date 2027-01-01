import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { recordsFromData, stampLocalChanges, payloadsFromData, plannerFromRecords } from '../src/sync/records.ts'
import { reconcileRecords, changedCloudRecords } from '../src/sync/reconcile.ts'
import {
  collectItems, mergeById, restoreDiff, restoreEntries, restorePreviewData,
  trackLocalChanges, trashItems, TRASH_MS, canonical,
} from '../src/recovery.ts'
import { retainedSnapshots } from '../src/snapshots.ts'
import {
  canCloudWrite, checkClientVersion, isClientBlocked, supportsVersion, CLIENT_VERSION,
} from '../src/clientGuard.ts'
import { childSubgoals, laterWeekSubgoals, nearDuplicate, duplicateWarnings } from '../src/subgoalVisibility.ts'
import type { PlannerData } from '../src/types.ts'

const now = Date.now()
function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []; d.days = {}; d.weeks = {}; d.months = {}; d.years = {}
  d.years['2027'] = { year: '2027', goals: [{ id: 'y', text: 'Home', done: false }] }
  d.months['2027-01'] = { month: '2027-01', goals: [{ id: 'm', text: 'Housewarming', done: false, parentId: 'y' }] }
  d.weeks['2026-12-28'] = { weekStart: '2026-12-28', goals: [{ id: 'a', text: 'Prepare venue', done: false, parentId: 'm' }], reviewWell: '', reviewImprove: '' }
  d.weeks['2027-01-04'] = { weekStart: '2027-01-04', goals: [{ id: 'b', text: 'Prepare venue', done: false, parentId: 'm' }], reviewWell: '', reviewImprove: '' }
  d.days['2027-01-01'] = { ...emptyDay('2027-01-01'), dump: [{ id: 'dump', text: 'Buy flowers', done: false, parentId: 'b' }] }
  return d
}
function removeGoal(d: PlannerData, week: string, id: string): PlannerData {
  return { ...d, weeks: { ...d.weeks, [week]: { ...d.weeks[week]!, goals: d.weeks[week]!.goals.filter((g) => g.id !== id) } } }
}
function records(d: PlannerData, time: number) {
  const stamps = stampLocalChanges(null, d, {}, time)
  for (const k of Object.keys(stamps)) stamps[k] = { updatedAt: time, deleted: false }
  return recordsFromData(d, stamps, time)
}
function stamps(d: PlannerData, time: number) {
  return Object.fromEntries(records(d, time).map((r) => [r.key, { updatedAt: r.updatedAt, deleted: false }]))
}

const base = fixture()
const local = structuredClone(base)
const remote = structuredClone(base)
local.weeks['2027-01-04']!.goals.push({ id: 'local', text: 'Local addition', done: false, parentId: 'm' })
remote.weeks['2027-01-04']!.goals.push({ id: 'remote', text: 'Remote addition', done: false, parentId: 'm' })
remote.weeks['2027-01-11'] = { weekStart: '2027-01-11', goals: [{ id: 'future', text: 'Future sub-goal', done: false, parentId: 'm' }], reviewWell: '', reviewImprove: '' }

// Concurrent changes to the same period are unioned by ID, even with identical text.
const merged = reconcileRecords(local, stamps(local, now), records(remote, now + 10), now + 20)
for (const id of ['a', 'b', 'local', 'remote', 'future']) assert.ok(collectItems(merged.data).has('goal|' + id), id)
assert.equal(new Set(merged.uploads.map((r) => r.key)).has('year:2027'), false)
const settled = reconcileRecords(merged.data, merged.stamps, records(merged.data, now + 30), now + 40)
assert.equal(settled.changed, false)
assert.deepEqual(settled.uploads, [])

// Absence is not deletion; explicit local deletion creates a tombstone and trash entry.
const absent = removeGoal(base, '2026-12-28', 'a')
assert.ok(collectItems(mergeById(base, absent, () => now)).has('goal|a'))
const deleted = trackLocalChanges(base, removeGoal(base, '2026-12-28', 'a'), now)
assert.equal(deleted.recovery?.['goal|a']?.deleted, true)
assert.deepEqual(trashItems(deleted, now).map((m) => m.key), ['goal|a'])
const afterDelete = reconcileRecords(base, stamps(base, now + 100), records(deleted, now + 1), now + 200)
assert.equal(collectItems(afterDelete.data).has('goal|a'), false)
assert.equal(trashItems(deleted, now + TRASH_MS - 1).length, 1)
assert.equal(trashItems(deleted, now + TRASH_MS).length, 0)

// Expired trash content is purged, while the tombstone still prevents resurrection.
const expired = reconcileRecords(deleted, stamps(deleted, now), records(base, now), now + TRASH_MS + 1)
assert.equal(collectItems(expired.data).has('goal|a'), false)

// Round-trip through storage and cloud records.
const roundTrip = plannerFromRecords(records(deleted, now), '').data
assert.equal(roundTrip.recovery?.['goal|a']?.entry?.item.text, 'Prepare venue')
assert.equal(sanitizePlanner(JSON.parse(JSON.stringify(deleted)))?.recovery?.['goal|a']?.deleted, true)

// Restore from an older snapshot adds missing items without changing current items.
const current = structuredClone(deleted)
current.months['2027-01']!.goals[0]!.text = 'Edited housewarming'
current.weeks['2027-01-04']!.goals.push({ id: 'new', text: 'New item', done: false })
current.settings.theme = 'dark'
const diff = restoreDiff(current, base)
assert.deepEqual(diff.missing.map((e) => e.key), ['goal|a'])
assert.ok(diff.changed.some((e) => e.current.key === 'goal|m'))
const restoredRaw = restorePreviewData(current, base)
const restored = trackLocalChanges(current, restoredRaw, now + 300)
assert.equal(restored.months['2027-01']!.goals[0]!.text, 'Edited housewarming')
assert.equal(restored.settings.theme, 'dark')
assert.ok(collectItems(restored).has('goal|new'))
assert.ok(collectItems(restored).has('goal|a'))
assert.equal(restored.recovery?.['goal|a']?.deleted, false)
assert.equal(trashItems(restored, now + 300).length, 0)
const restoredSync = reconcileRecords(deleted, stamps(deleted, now + 1), records(restored, now + 300), now + 400)
assert.ok(collectItems(restoredSync.data).has('goal|a'))
assert.equal(restoreEntries(restored, diff.missing), restored)

// Trash entries restore into their original period.
const fromTrash = restoreEntries(deleted, trashItems(deleted, now).map((m) => m.entry!), now + 500)
assert.deepEqual(fromTrash.weeks['2026-12-28']!.goals.map((g) => g.id), ['a'])

// Places and priorities can be deleted and restored.
const withPlace = fixture()
withPlace.places = { items: [{ id: 'p', name: 'Hall' }], routes: [], defaultMinutes: 30, updatedAt: now }
withPlace.days['2027-01-01']!.priorities = [{ id: 'pr', text: 'Call venue', done: false }, null, null]
const without = structuredClone(withPlace)
without.places = { ...withPlace.places, items: [], deleted: ['p'], updatedAt: now + 1 }
without.days['2027-01-01']!.priorities = [null, null, null]
const deletedMore = trackLocalChanges(withPlace, without, now + 1)
assert.equal(trashItems(deletedMore, now + 1).length, 2)
const restoredMore = restoreEntries(deletedMore, trashItems(deletedMore, now + 1).map((m) => m.entry!), now + 2)
const placeMerge = mergeById(restoredMore, deletedMore, (side) => side === 'local' ? now + 2 : now + 1, now + 3)
assert.equal(placeMerge.places?.items[0]?.id, 'p')
assert.equal(placeMerge.days['2027-01-01']!.priorities[0]?.id, 'pr')

// Only changed records are selected for upload.
const baseRecords = records(base, now)
const known = new Map(baseRecords.map((r) => [r.key, r]))
assert.deepEqual(changedCloudRecords(records(local, now + 1), known).map((r) => r.key), ['week:2027-01-04'])

// Retention: last 30 plus one per day for 14 days.
const history = []
const today = new Date(2027, 0, 20, 18, 0, 0).getTime()
for (let day = 0; day < 20; day++) {
  for (let i = 0; i < 4; i++) {
    const at = new Date(2027, 0, 20 - day, 8 + i, 0, 0).getTime()
    history.push({ id: day + '-' + i, at })
  }
}
const kept = retainedSnapshots(history, today)
assert.ok([...history].sort((a, b) => b.at - a.at).slice(0, 30).every((s) => kept.some((k) => k.id === s.id)))
for (let day = 0; day < 14; day++) assert.ok(kept.some((s) => s.id === day + '-0'))
assert.equal(kept.some((s) => s.id.startsWith('19-')), false)

// Visibility and near duplicates.
assert.deepEqual(childSubgoals(base, 'm').map((c) => c.goal.id), ['a', 'b'])
assert.deepEqual(childSubgoals(base, 'b').map((c) => c.scope), ['day'])
assert.deepEqual(laterWeekSubgoals(base, '2027-01', '2027-01-01').map((c) => c.goal.id), ['b'])
assert.ok(nearDuplicate('Convert Power to Resedential', 'Convert to Reseidential Power'))
assert.ok(nearDuplicate('Prepare venue and logistics', 'Prepare venue and coordinate logistics'))
assert.equal(nearDuplicate('Read chapter 1', 'Read chapter 2'), false)
assert.equal(nearDuplicate('Apply for Gold Loan', 'Prepare venue'), false)
assert.equal(duplicateWarnings(base, 'y', 'Prepare venue').length, 0)

// Stale-client guards.
assert.equal(canCloudWrite(undefined), false)
assert.equal(canCloudWrite(25), false)
assert.equal(canCloudWrite(CLIENT_VERSION, 25), true)
assert.equal(canCloudWrite(CLIENT_VERSION, CLIENT_VERSION + 1), false)
assert.equal(supportsVersion(undefined), true)
assert.equal(supportsVersion(CLIENT_VERSION), true)
assert.equal(supportsVersion(CLIENT_VERSION + 1), false)
assert.equal(isClientBlocked(), false)
assert.throws(() => reconcileRecords(base, stamps(base, now), [{ ...baseRecords[0]!, clientVersion: CLIENT_VERSION + 1 }], now), /newer version/)
assert.equal(isClientBlocked(), true)
assert.equal(checkClientVersion(), false)

assert.ok(payloadsFromData(base).settings)
assert.equal(canonical({ b: 1, a: 2 }), canonical({ a: 2, b: 1 }))
console.log('recovery unit tests passed')
