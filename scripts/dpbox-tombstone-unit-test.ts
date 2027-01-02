import assert from 'node:assert/strict'
import { defaultData } from '../src/time'
import { syncDayPriorityBoxes } from '../src/dayPriorityBoxer'
import { enforceTombstones, mergeById, mergeRecovery, sanitizeRecovery, trackLocalChanges } from '../src/recovery'
import type { PlannerData } from '../src/types'

const date = '2027-01-02'
const now = new Date('2027-01-02T13:50:00+05:30')

const base: PlannerData = {
  ...defaultData(),
  settings: { ...defaultData().settings, dayStartMinutes: 300, dayEndMinutes: 1380, timeboxDailyHours: 18 },
  days: {
    [date]: {
      date,
      priorities: [
        { id: 'dp1', text: 'Send invitation to extended network', done: false },
        { id: 'dp2', text: 'Book venue and finalize date', done: false },
        null,
      ],
      priorityQueue: [],
      dump: [],
      blocks: [],
      skippedRecurring: [],
    },
  },
}

// 1. Auto-place dpbox: blocks
const boxed = syncDayPriorityBoxes(base, [date], now)
assert.equal(boxed.days[date]!.blocks.filter((b) => b.id.startsWith('dpbox:')).length, 2)

// 2. Stale tombstones for dpbox:* must be stripped by sanitizeRecovery & mergeRecovery and ignored by enforceTombstones & mergeById
const staleBook = {
  'block|dpbox:2027-01-02:dp1': { key: 'block|dpbox:2027-01-02:dp1', at: now.getTime(), deleted: true },
  'block|dpbox:2027-01-02:dp2': { key: 'block|dpbox:2027-01-02:dp2', at: now.getTime(), deleted: true },
}
assert.equal(Object.keys(sanitizeRecovery(staleBook, now.getTime()) ?? {}).length, 0)
assert.equal(Object.keys(mergeRecovery(staleBook, undefined, now.getTime()) ?? {}).length, 0)

const withStale: PlannerData = { ...boxed, recovery: staleBook }
const enforced = enforceTombstones(withStale, staleBook)
assert.equal(enforced.days[date]!.blocks.filter((b) => b.id.startsWith('dpbox:')).length, 2)

const merged = mergeById(withStale, withStale, () => now.getTime(), now.getTime())
assert.equal(merged.days[date]!.blocks.filter((b) => b.id.startsWith('dpbox:')).length, 2)

// 3. Removing a dpbox: must NOT write a tombstone into data.recovery
const tracked = trackLocalChanges(boxed, base, now.getTime())
assert.equal(tracked.recovery?.['block|dpbox:2027-01-02:dp1'], undefined)
assert.equal(tracked.recovery?.['block|dpbox:2027-01-02:dp2'], undefined)

// 4. Re-running syncDayPriorityBoxes is strictly idempotent (same reference)
const again = syncDayPriorityBoxes(boxed, [date], now)
assert.equal(again, boxed)

console.log('dpbox-tombstone-unit-test: PASS')
