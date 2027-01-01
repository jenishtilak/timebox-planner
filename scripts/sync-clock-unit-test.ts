import assert from 'node:assert/strict'
import { defaultData } from '../src/time.ts'
import { recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { reconcileRecords } from '../src/sync/reconcile.ts'

for (const editTime of [1000, 900, 1001]) {
  const initial = defaultData()
  initial.days['2027-01-04'] = {
    date: '2027-01-04',
    dump: [{ id: 'one', text: 'Zebra task', done: false }],
    priorities: [null, null, null],
    blocks: [],
    skippedRecurring: [],
  }
  const stamps = stampLocalChanges(null, initial, {}, 1000)
  const cloud = recordsFromData(initial, stamps, 1000)
  const edited = structuredClone(initial)
  edited.days['2027-01-04']!.dump[0] = { id: 'one', text: 'A revised task', done: true }
  const changed = stampLocalChanges(initial, edited, stamps, editTime)
  assert.ok(changed['day:2027-01-04']!.updatedAt > 1000)
  const result = reconcileRecords(edited, changed, cloud, editTime)
  assert.deepEqual(result.data.days['2027-01-04']!.dump, edited.days['2027-01-04']!.dump)
  assert.ok(result.uploads.some((record) => record.key === 'day:2027-01-04'))
}
console.log('sync clock tests passed')
