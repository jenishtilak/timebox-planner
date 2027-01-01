import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { recordsFromData, stampLocalChanges, payloadsFromData, stableStringify } from '../src/sync/records.ts'
import { mergeConcurrentRecord, reconcileRecords } from '../src/sync/reconcile.ts'
import { trackLocalChanges, trashItems, restoreEntries } from '../src/recovery.ts'
import type { PlannerData } from '../src/types.ts'
import type { StampMap, SyncRecord } from '../src/sync/types.ts'

const day = '2027-01-04'
const key = 'day:' + day
const t = Date.now()

type Device = { data: PlannerData; stamps: StampMap }

function initial() {
  const d = defaultData()
  d.habits = []
  d.days[day] = {
    ...emptyDay(day),
    dump: [
      { id: 'one', text: 'First item', done: false },
      { id: 'two', text: 'Second item', done: false },
    ],
  }
  const synced = reconcileRecords(d, stampLocalChanges(null, d, {}, t), [], t)
  const cloud = synced.uploads
  const a = reconcileRecords(d, synced.stamps, cloud, t)
  return { device: { data: structuredClone(a.data), stamps: structuredClone(a.stamps) }, cloud: structuredClone(cloud) }
}

function pair() {
  const { device, cloud } = initial()
  return { a: structuredClone(device), b: structuredClone(device), cloud }
}

function edit(device: Device, at: number, fn: (d: PlannerData) => void) {
  const next = structuredClone(device.data)
  fn(next)
  const tracked = trackLocalChanges(device.data, next, at)
  device.stamps = stampLocalChanges(device.data, tracked, device.stamps, at)
  device.data = tracked
}
const item = (d: PlannerData, id: string) => d.days[day]!.dump.find((x) => x.id === id)

function applyCloud(cloud: SyncRecord[], uploads: SyncRecord[]): SyncRecord[] {
  const map = new Map(cloud.map((r) => [r.key, r]))
  for (const u of uploads) {
    const remote = map.get(u.key)
    let result = u
    if (remote && stableStringify(remote.payload) !== stableStringify(u.payload) &&
        (u.baseUpdatedAt !== remote.updatedAt || (u.hasBase && stableStringify(u.basePayload) !== stableStringify(remote.payload)))) {
      result = mergeConcurrentRecord(u, remote, map.get('recovery')?.payload as PlannerData['recovery']).record
    }
    map.set(u.key, structuredClone(result))
  }
  return [...map.values()]
}

function sync(device: Device, cloud: SyncRecord[], at: number): SyncRecord[] {
  const result = reconcileRecords(device.data, device.stamps, cloud, at)
  device.data = result.data
  device.stamps = result.stamps
  return applyCloud(cloud, result.uploads)
}

// Two devices edit different items on the same day.
{
  let { a, b, cloud } = pair()
  edit(a, t + 10, (d) => { item(d, 'one')!.text = 'First edited by A' })
  edit(b, t + 20, (d) => { item(d, 'two')!.text = 'Second edited by B' })
  cloud = sync(a, cloud, t + 30)
  cloud = sync(b, cloud, t + 40)
  cloud = sync(a, cloud, t + 50)
  for (const d of [a.data, b.data]) {
    assert.equal(item(d, 'one')!.text, 'First edited by A')
    assert.equal(item(d, 'two')!.text, 'Second edited by B')
  }
}

// Both devices upload transactions prepared against the same cloud version.
{
  const { a, b, cloud } = pair()
  edit(a, t + 10, (d) => { item(d, 'one')!.text = 'Transaction edit A' })
  edit(b, t + 20, (d) => {
    item(d, 'one')!.done = true
    item(d, 'two')!.text = 'Transaction edit B'
  })
  const ua = reconcileRecords(a.data, a.stamps, cloud, t + 30).uploads
  const ub = reconcileRecords(b.data, b.stamps, cloud, t + 30).uploads
  const saved = mergeConcurrentRecord(ub.find((r) => r.key === key)!, ua.find((r) => r.key === key)!, a.data.recovery)
  const dump = (saved.record.payload as PlannerData['days'][string]).dump
  assert.deepEqual(dump.map((x) => [x.id, x.text, x.done]), [
    ['one', 'Transaction edit A', true],
    ['two', 'Transaction edit B', false],
  ])
}

// Same item, independent fields: both fields survive.
{
  let { a, b, cloud } = pair()
  edit(a, t + 10, (d) => { item(d, 'one')!.text = 'Renamed' })
  edit(b, t + 20, (d) => { item(d, 'one')!.done = true })
  cloud = sync(a, cloud, t + 30)
  cloud = sync(b, cloud, t + 40)
  assert.equal(item(b.data, 'one')!.text, 'Renamed')
  assert.equal(item(b.data, 'one')!.done, true)
}

// Same field: newest item edit wins even if the other device later edits another item.
{
  let { a, b, cloud } = pair()
  edit(a, t + 10, (d) => { item(d, 'one')!.text = 'Older conflicting edit' })
  edit(b, t + 20, (d) => { item(d, 'one')!.text = 'Newer conflicting edit' })
  edit(a, t + 30, (d) => { item(d, 'two')!.text = 'Later unrelated edit' })
  assert.equal(a.stamps[key]!.itemTimes!['dump|one'], t + 10)
  assert.equal(a.stamps[key]!.itemTimes!['dump|two'], t + 30)
  const ua = reconcileRecords(a.data, a.stamps, cloud, t + 35).uploads.find((r) => r.key === key)!
  const ub = reconcileRecords(b.data, b.stamps, cloud, t + 35).uploads.find((r) => r.key === key)!
  const transactional = mergeConcurrentRecord(ua, ub)
  assert.equal((transactional.record.payload as PlannerData['days'][string]).dump[0]!.text, 'Newer conflicting edit')
  assert.ok(Object.values(transactional.conflicts).some((m) => m.entry?.item.text === 'Older conflicting edit'))

  cloud = sync(a, cloud, t + 40)
  cloud = sync(b, cloud, t + 50)
  assert.equal(item(b.data, 'one')!.text, 'Newer conflicting edit')
  assert.equal(item(b.data, 'two')!.text, 'Later unrelated edit')
  const lost = trashItems(b.data, t + 50).find((m) => m.entry?.item.text === 'Older conflicting edit')
  assert.ok(lost?.entry, 'losing version is recoverable from Trash')
  const restored = restoreEntries(b.data, [lost.entry], t + 60)
  assert.equal(item(restored, 'one')!.text, 'Newer conflicting edit')
  assert.ok(restored.days[day]!.dump.some((x) => x.text === 'Older conflicting edit'))
  cloud = sync(a, cloud, t + 70)
  assert.equal(item(a.data, 'one')!.text, 'Newer conflicting edit')
  assert.equal(trashItems(a.data, t + 70).filter((m) => m.entry?.item.text === 'Older conflicting edit').length, 1)
}

// Delete versus edit: deletion remains, and the concurrent edit is saved to Trash.
for (const deleteFirst of [true, false]) {
  let { a, b, cloud } = pair()
  edit(a, t + 10, (d) => { d.days[day]!.dump = d.days[day]!.dump.filter((x) => x.id !== 'one') })
  edit(b, t + 20, (d) => { item(d, 'one')!.text = 'Edited while being deleted' })
  const [first, second] = deleteFirst ? [a, b] : [b, a]
  cloud = sync(first, cloud, t + 30)
  cloud = sync(second, cloud, t + 40)
  cloud = sync(first, cloud, t + 50)
  for (const d of [a.data, b.data]) {
    assert.equal(item(d, 'one'), undefined)
    assert.equal(d.recovery?.['dump|one']?.deleted, true)
    assert.ok(trashItems(d, t + 50).some((m) => m.entry?.item.text === 'Edited while being deleted'))
  }
}

// Offline edits survive a reload because the last synchronized base is persisted.
{
  let { a, b, cloud } = pair()
  edit(a, t + 10, (d) => {
    item(d, 'one')!.text = 'A offline'
    d.days[day]!.dump.push({ id: 'new-a', text: 'Added offline', done: false })
  })
  edit(b, t + 20, (d) => {
    d.days[day]!.dump = d.days[day]!.dump.filter((x) => x.id !== 'two')
  })
  a = JSON.parse(JSON.stringify(a)) as Device
  b = JSON.parse(JSON.stringify(b)) as Device
  cloud = sync(b, cloud, t + 30)
  cloud = sync(a, cloud, t + 40)
  cloud = sync(b, cloud, t + 50)
  for (const d of [a.data, b.data]) {
    assert.equal(item(d, 'one')!.text, 'A offline')
    assert.equal(item(d, 'two'), undefined)
    assert.equal(item(d, 'new-a')!.text, 'Added offline')
  }
  const settled = reconcileRecords(a.data, a.stamps, cloud, t + 60)
  assert.equal(settled.changed, false)
  assert.deepEqual(settled.uploads, [])
  assert.deepEqual(payloadsFromData(a.data)[key], cloud.find((r) => r.key === key)!.payload)
  assert.ok(recordsFromData(a.data, a.stamps, t + 60).length)
}

console.log('three-way sync tests passed')
