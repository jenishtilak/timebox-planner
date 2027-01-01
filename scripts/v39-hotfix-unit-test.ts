import assert from 'node:assert/strict'
import { dayPriorityBoxId, manualPrioritySlotWarnings, syncDayPriorityBoxes } from '../src/dayPriorityBoxer'
import { applyRecord, payloadsFromData } from '../src/sync/records'
import { defaultData, emptyDay } from '../src/time'

const date = '2027-01-01'
const d = defaultData()
d.settings.dayStartMinutes = 480
d.settings.dayEndMinutes = 1320
d.settings.timeboxDailyHours = 2
d.habits = []
d.days[date] = {
  ...emptyDay(date),
  blocks: [
    { id: 'b-existing', title: 'CFA Quant', startMinutes: 540, durationMinutes: 90, color: 'purple', done: false },
  ],
  priorities: [
    { id: 'p1', text: 'Call Madurai principal', done: false },
  ],
}

// 1. Auto-boxes p1 at 09:00? No, 09:00-10:30 is busy; at 09:05 AM next slot is 10:30 (630)
const t1 = new Date(2027, 0, 1, 9, 5, 0)
const boxed1 = syncDayPriorityBoxes(d, [date], t1)
const autoBox = boxed1.days[date]!.blocks.find((b) => b.id === dayPriorityBoxId(date, 'p1'))
assert.ok(autoBox, 'p1 should be auto-boxed')
assert.equal(autoBox!.startMinutes, 630)

// 2. Clock advances by 90 minutes (past 10:30 -> 10:35 AM): existing auto-box MUST stay at 630 (clock-stable, 0 commits/writes!)
const t2 = new Date(2027, 0, 1, 10, 35, 0)
const boxed2 = syncDayPriorityBoxes(boxed1, [date], t2)
assert.equal(boxed2, boxed1, 'syncDayPriorityBoxes must return exact same reference when clock advances')
assert.equal(boxed2.days[date]!.blocks.find((b) => b.id === dayPriorityBoxId(date, 'p1'))!.startMinutes, 630)

// 3. Soft warnings for "Pick a time" when overlapping & exceeding daily limit
const warns = manualPrioritySlotWarnings(boxed1, date, 570, 60) // 9:30-10:30 overlaps CFA Quant AND puts total 90+30+60=180m > 120m limit (over by 1h)
assert.ok(warns.some((w) => w.includes('Overlaps CFA Quant')), 'Should warn about overlap')
assert.ok(warns.some((w) => w.includes('Over daily limit by 1h')), 'Should warn about daily limit')

// 4. Manual box placed via "Pick a time" (no autoPriorityBox flag) is NEVER moved or removed by syncDayPriorityBoxes
const withManual = {
  ...d,
  days: {
    ...d.days,
    [date]: {
      ...d.days[date]!,
      blocks: [
        ...d.days[date]!.blocks,
        { id: 'manual-p1', title: 'Call Madurai principal', startMinutes: 570, durationMinutes: 30, color: 'ochre' as const, done: false, priority: true, sourceKind: 'priority' as const, sourceId: 'p1' },
      ],
    },
  },
}
const afterSyncManual = syncDayPriorityBoxes(withManual, [date], t2)
assert.equal(afterSyncManual, withManual, 'Manual priority box must never be moved or replaced by auto-boxer')

// 5. queuedDayPriorities round-trips cleanly through cloud sync records
const withQ = {
  ...d,
  queuedDayPriorities: [{ id: 'dpq:p9', priorityId: 'p9', text: 'Email principal', sourceDate: date, durationMinutes: 30, addedAt: 100 }],
}
const payloads = payloadsFromData(withQ)
assert.ok(Array.isArray(payloads.queuedDayPriorities) && payloads.queuedDayPriorities.length === 1)
const restored = applyRecord(defaultData(), { key: 'queuedDayPriorities', updatedAt: 100, deleted: false, payload: payloads.queuedDayPriorities })
assert.equal(restored.queuedDayPriorities?.length, 1)
assert.equal(restored.queuedDayPriorities![0]!.id, 'dpq:p9')

console.log('v39 hotfix unit tests passed!')
