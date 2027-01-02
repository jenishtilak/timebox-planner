import assert from 'node:assert/strict'
import { applyQueueAction, restorePriority } from '../src/completedPriorities'
import { dayPriorityBoxId, syncDayPriorityBoxes } from '../src/dayPriorityBoxer'
import { promoteQueuedDayPriorities } from '../src/dayPriorityQueue'
import { syncAutoPriorities } from '../src/autoPriorities'
import { reconcileRecords } from '../src/sync/reconcile'
import { recordsFromData, stampLocalChanges } from '../src/sync/records'
import { defaultData, emptyDay } from '../src/time'

const date = '2027-01-02'
const now = new Date(2027, 0, 2, 10, 42, 0)

// 1. Setup Day with an auto-boxed priority (dpbox:)
const d = defaultData()
d.settings.dayStartMinutes = 480
d.settings.dayEndMinutes = 1320
d.settings.timeboxDailyHours = 4
d.habits = []
d.days[date] = {
  ...emptyDay(date),
  blocks: [],
  priorities: [{ id: 'p-auto', text: 'Auto boxed task', done: false }, null, null],
}

const boxed = syncDayPriorityBoxes(d, [date], now)
const dpId = dayPriorityBoxId(date, 'p-auto')
const box = boxed.days[date]!.blocks.find((b) => b.id === dpId)
assert.ok(box && box.done === false, 'Auto box should be created with done: false')

// 2. Mark the dpbox: block done AND complete the linked priority (mirroring setBlockDoneOnDate)
let afterDone = {
  ...boxed,
  days: {
    ...boxed.days,
    [date]: {
      ...boxed.days[date]!,
      blocks: boxed.days[date]!.blocks.map((b) => (b.id === dpId ? { ...b, done: true } : b)),
    },
  },
}
afterDone = applyQueueAction(afterDone, 'day', date, { type: 'complete', id: 'p-auto' })

// 3. Run all automatic passes (syncAutoPriorities, syncDayPriorityBoxes, promoteQueuedDayPriorities)
let afterPasses = syncAutoPriorities(afterDone, { previous: boxed, dates: [date] })
afterPasses = syncDayPriorityBoxes(afterPasses, [date], now)
afterPasses = promoteQueuedDayPriorities(afterPasses, date, now)

const survivingBox = afterPasses.days[date]!.blocks.find((b) => b.id === dpId)
assert.ok(survivingBox, 'Completed dpbox: block must remain on timeline')
assert.equal(survivingBox!.done, true, 'Completed dpbox: block must NOT revert to done: false')
assert.equal(afterPasses.days[date]!.priorities.some((p) => p?.id === 'p-auto'), false, 'Linked priority should stay archived in donePriorities')
assert.equal((afterPasses.days[date]!.donePriorities ?? []).some((p) => p.id === 'p-auto'), true, 'Linked priority should be in donePriorities')

// 4. Even if ONLY block.done=true were set without completing the priority, syncDayPriorityBoxes must STILL preserve done: true
const onlyBlockDone = {
  ...boxed,
  days: {
    ...boxed.days,
    [date]: {
      ...boxed.days[date]!,
      blocks: boxed.days[date]!.blocks.map((b) => (b.id === dpId ? { ...b, done: true } : b)),
    },
  },
}
const afterBoxerOnly = syncDayPriorityBoxes(onlyBlockDone, [date], now)
assert.equal(afterBoxerOnly.days[date]!.blocks.find((b) => b.id === dpId)!.done, true, 'Done dpbox: must never be overwritten back to done: false')

// 5. Reopening (marking block not done + restoring priority) works cleanly
let reopened = {
  ...afterPasses,
  days: {
    ...afterPasses.days,
    [date]: {
      ...afterPasses.days[date]!,
      blocks: afterPasses.days[date]!.blocks.map((b) => (b.id === dpId ? { ...b, done: false } : b)),
    },
  },
}
reopened = restorePriority(reopened, 'day', date, 'p-auto').data
reopened = syncDayPriorityBoxes(reopened, [date], now)
assert.equal(reopened.days[date]!.blocks.find((b) => b.id === dpId)!.done, false)
assert.equal(reopened.days[date]!.priorities.some((p) => p?.id === 'p-auto'), true)

// 6. Cloud sync reconciliation: local done:true at t=2000 must NOT be reverted by older remote done:false at t=1000
const initialStamps = stampLocalChanges(null, boxed, {}, 1000)
const remoteRecords = recordsFromData(boxed, initialStamps, 1000)
const localStamps = stampLocalChanges(boxed, afterPasses, initialStamps, 2000)
const merged = reconcileRecords(afterPasses, localStamps, remoteRecords, 2000)
assert.equal(merged.data.days[date]!.blocks.find((b) => b.id === dpId)!.done, true, 'Sync merge must preserve local done: true')
assert.equal((merged.data.days[date]!.donePriorities ?? []).some((p) => p.id === 'p-auto'), true, 'Sync merge must preserve donePriorities')

console.log('v40 mark-done regression unit tests passed!')
