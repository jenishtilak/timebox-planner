import assert from 'node:assert/strict'
import { dayPriorityBoxId, syncDayPriorityBoxes } from '../src/dayPriorityBoxer.ts'
import { enqueueDayPriority, promoteQueuedDayPriorities } from '../src/dayPriorityQueue.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { applyRecord, payloadsFromData, removeRecord } from '../src/sync/records.ts'
import { defaultData, emptyDay } from '../src/time.ts'
import { applyHistory, UndoHistory } from '../src/undoHistory.ts'
import type { PlannerData } from '../src/types.ts'

function baseData(): PlannerData {
  const d = defaultData()
  d.settings.dayStartMinutes = 360
  d.settings.dayEndMinutes = 1320
  d.settings.timeboxDailyHours = 8
  return d
}

// Bug 1: sanitizePlanner preserves queuedDayPriorities across reload / backup import
{
  const d = baseData()
  d.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    priorities: [{ id: 'p1', text: 'Call principal', done: false }, null, null],
  }
  const queued = enqueueDayPriority(d, '2027-01-02', { id: 'p1', text: 'Call principal', done: false })
  assert.equal(queued.queuedDayPriorities?.length, 1)
  const roundtripped = sanitizePlanner(JSON.parse(JSON.stringify(queued)))
  assert.ok(roundtripped, 'sanitizePlanner returned null')
  assert.equal(roundtripped.queuedDayPriorities?.length, 1, 'queuedDayPriorities lost on reload')
  assert.equal(roundtripped.queuedDayPriorities?.[0]?.text, 'Call principal')
}

// Bug 2: sanitizeBlock preserves autoPriorityBox and autoPriorityMoved across reload
{
  const d = baseData()
  d.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    blocks: [
      {
        id: dayPriorityBoxId('2027-01-02', 'p1'),
        title: 'Moved auto priority',
        startMinutes: 900,
        durationMinutes: 60,
        color: 'blue',
        done: false,
        priority: true,
        sourceKind: 'priority',
        sourceId: 'p1',
        autoPriorityBox: true,
        autoPriorityMoved: true,
      },
    ],
  }
  const roundtripped = sanitizePlanner(JSON.parse(JSON.stringify(d)))
  const blk = roundtripped?.days['2027-01-02']?.blocks[0]
  assert.equal(blk?.autoPriorityBox, true, 'autoPriorityBox lost on reload')
  assert.equal(blk?.autoPriorityMoved, true, 'autoPriorityMoved lost on reload')
}

// Bug 3: syncDayPriorityBoxes NEVER creates or modifies boxes on past days
{
  const now = new Date('2027-01-02T11:00:00+05:30')
  const d = baseData()
  d.days['2027-01-01'] = {
    ...emptyDay('2027-01-01'),
    priorities: [{ id: 'past-p1', text: 'Yesterday undone', done: false }, null, null],
    blocks: [
      { id: 'b-done', title: 'Done yesterday', startMinutes: 540, durationMinutes: 60, color: 'green', done: true, priority: false },
    ],
  }
  const after = syncDayPriorityBoxes(d, ['2027-01-01'], now)
  assert.equal(after, d, 'syncDayPriorityBoxes must return same reference for past days')
  assert.equal(after.days['2027-01-01']?.blocks.length, 1, 'no auto-boxes may be created on past days')
}

// Bug 6: promoteQueuedDayPriorities recognizes parent-box allocation and rolls back failed tries without duplicating across days
{
  const now = new Date('2027-01-02T09:00:00+05:30')
  const d = baseData()
  d.years['2027'] = {
    year: '2027',
    goals: [{ id: 'yg-cfa', text: 'CFA Level 1', done: false }],
  }
  d.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    blocks: [
      { id: 'blk-parent', title: 'CFA Level 1', startMinutes: 600, durationMinutes: 120, color: 'purple', done: false, priority: false, goalId: 'yg-cfa' },
    ],
  }
  d.queuedDayPriorities = [
    {
      id: 'dpq:q-cfa',
      priorityId: 'q-cfa',
      text: 'Read Ethics standards',
      goalId: 'yg-cfa',
      sourceDate: '2027-01-01',
      durationMinutes: 60,
      addedAt: 1,
    },
  ]
  const promoted = promoteQueuedDayPriorities(d, '2027-01-02', now)
  assert.equal(promoted.queuedDayPriorities?.length, 0, 'queued item should be promoted into parent box on 2027-01-02')
  let count = 0
  for (const dp of Object.values(promoted.days)) {
    const allP = [...dp.priorities.filter(Boolean), ...(dp.priorityQueue ?? [])]
    count += allP.filter((p) => p!.text === 'Read Ethics standards').length
  }
  assert.equal(count, 1, 'must promote exactly once, never duplicate across days')
}

// Bug 7a: sync/records removeRecord clears queuedDayPriorities when deleted tombstone arrives
{
  const d = baseData()
  d.queuedDayPriorities = [
    { id: 'dpq:1', priorityId: '1', text: 'Queued item', sourceDate: '2027-01-02', durationMinutes: 30, addedAt: 1 },
  ]
  const removed = removeRecord(d, 'queuedDayPriorities')
  assert.equal(removed.queuedDayPriorities, undefined, 'removeRecord must clear queuedDayPriorities')
  const viaApply = applyRecord(d, { key: 'queuedDayPriorities', deleted: true, updatedAt: 100, payload: null })
  assert.equal(viaApply.queuedDayPriorities, undefined, 'applyRecord(deleted) must clear queuedDayPriorities')
  assert.equal('queuedDayPriorities' in payloadsFromData(viaApply), false)
}

// Bug 7b: UndoHistory cleanly undoes/redoes enqueueDayPriority
{
  const d = baseData()
  d.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    priorities: [{ id: 'p1', text: 'Task to queue', done: false }, null, null],
  }
  const queued = enqueueDayPriority(d, '2027-01-02', { id: 'p1', text: 'Task to queue', done: false })
  const hist = new UndoHistory()
  hist.record(d, queued, 'Moved to Queue', false)
  const entry = hist.past.at(-1)!
  const undone = applyHistory(queued, entry, 'undo')
  assert.equal(undone.queuedDayPriorities?.length ?? 0, 0, 'undo must clear queuedDayPriorities')
  assert.equal(undone.days['2027-01-02']?.priorities[0]?.id, 'p1', 'undo must restore priority on day')
}

// Bug 9: timeboxDailyHours === 0 means 0 minutes budget (no auto-boxing, no queue promotion) and prevValid respects budgetLeft
{
  const now = new Date('2027-01-02T09:00:00+05:30')
  const d = baseData()
  d.settings.timeboxDailyHours = 0
  d.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    priorities: [{ id: 'p0', text: 'Should not box on 0h day', done: false }, null, null],
  }
  const boxed = syncDayPriorityBoxes(d, ['2027-01-02'], now)
  assert.equal(boxed.days['2027-01-02']?.blocks.length, 0, '0h daily limit must not auto-box priorities')

  // Also test reducing daily limit removes excess prevValid auto-boxes
  const d2 = baseData()
  d2.settings.timeboxDailyHours = 2
  d2.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    priorities: [{ id: 'p1', text: 'Existing auto box', done: false }, null, null],
    blocks: [
      { id: 'manual-2h', title: 'Manual 2h', startMinutes: 600, durationMinutes: 120, color: 'blue', done: false, priority: false },
      { id: dayPriorityBoxId('2027-01-02', 'p1'), title: 'Existing auto box', startMinutes: 780, durationMinutes: 30, color: 'blue', done: false, priority: true, sourceKind: 'priority', sourceId: 'p1', autoPriorityBox: true },
    ],
  }
  const trimmed = syncDayPriorityBoxes(d2, ['2027-01-02'], now)
  assert.equal(trimmed.days['2027-01-02']?.blocks.length, 1, 'prevValid auto-box must respect budgetLeft when daily limit is full')
}

console.log('v41 bug-hunt regression unit tests passed!')
