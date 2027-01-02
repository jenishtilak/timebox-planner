import assert from 'node:assert/strict'
import { blockedHours } from '../src/blockedHours.ts'
import { applyDoneToAutoBox, dayPriorityBoxId, effectiveBlockDuration, syncDayPriorityBoxes } from '../src/dayPriorityBoxer.ts'
import { promoteQueuedDayPriorities } from '../src/dayPriorityQueue.ts'
import { collectGoalDescendants, deleteGoalWithChoice } from '../src/goalDelete.ts'
import { assignGoalNumbers, goalNumber } from '../src/goalNumbers.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { defaultData, emptyDay } from '../src/time.ts'
import { applyHistory, UndoHistory } from '../src/undoHistory.ts'
import type { PlannerData, TimeBlock } from '../src/types.ts'

function baseData(): PlannerData {
  const d = defaultData()
  d.settings.dayStartMinutes = 360
  d.settings.dayEndMinutes = 1320
  d.settings.timeboxDailyHours = 2
  d.habits = []
  return d
}

// === FEATURE 1: Parent goal delete ("Delete all" vs "Keep sub-goals (unlink)") + single-step Undo + safe number re-registration ===
{
  let d = baseData()
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'yg-hw', text: 'Host Chennai housewarming', done: false, createdAt: 1 },
      { id: 'yg-solo', text: 'Standalone goal', done: false, createdAt: 2 },
    ],
  }
  d.months['2027-01'] = {
    month: '2027-01',
    goals: [{ id: 'mg-1', text: 'Finalize caterer', done: false, parentId: 'yg-hw', createdAt: 3 }],
  }
  d.weeks['2026-12-28'] = {
    weekStart: '2026-12-28',
    reviewWell: '',
    reviewImprove: '',
    goals: [{ id: 'wg-1', text: 'Call 3 caterers', done: false, parentId: 'mg-1', createdAt: 4 }],
  }
  d.days['2027-01-02'] = {
    ...emptyDay('2027-01-02'),
    priorities: [{ id: 'dp-1', text: 'Call caterer #1', done: false, goalId: 'wg-1' }, null, null],
    dump: [{ id: 'dmp-1', text: 'Buy plates', done: false, parentId: 'wg-1' }],
    blocks: [
      { id: 'blk-hw', title: 'Housewarming term', startMinutes: 600, durationMinutes: 60, color: 'amber', done: false, priority: false, termGoalId: 'yg-hw' },
      { id: dayPriorityBoxId('2027-01-02', 'dp-1'), title: 'Call caterer #1', startMinutes: 720, durationMinutes: 30, color: 'amber', done: false, priority: true, sourceKind: 'priority', sourceId: 'dp-1', goalId: 'wg-1', autoPriorityBox: true },
    ],
  }
  d.queuedDayPriorities = [
    { id: 'dpq:q1', priorityId: 'q1', text: 'Queued caterer follow-up', goalId: 'wg-1', sourceDate: '2027-01-02', durationMinutes: 30, addedAt: 1 },
  ]
  d = assignGoalNumbers(d)
  assert.equal(goalNumber(d, 'yg-hw'), 'G1')
  assert.equal(goalNumber(d, 'mg-1'), 'G1.1')
  assert.equal(goalNumber(d, 'wg-1'), 'G1.1.1')

  // Solo goal has 0 descendants (no dialog)
  assert.equal(collectGoalDescendants(d, 'yg-solo').subGoals.length, 0)

  // Parent goal has 3 descendants (mg-1, wg-1, dmp-1)
  const summary = collectGoalDescendants(d, 'yg-hw')
  assert.equal(summary.subGoals.length, 3)

  // (a) Delete all: removes parent + all descendants + linked priorities + boxes + queue entries, and 1 undo restores all
  const deletedAll = deleteGoalWithChoice(d, 'year', 'yg-hw', 'delete')
  assert.equal(deletedAll.years['2027'].goals.some((g) => g.id === 'yg-hw'), false)
  assert.equal(deletedAll.months['2027-01'].goals.length, 0)
  assert.equal(deletedAll.weeks['2026-12-28'].goals.length, 0)
  assert.equal(deletedAll.days['2027-01-02'].dump.length, 0)
  assert.equal(deletedAll.days['2027-01-02'].priorities.filter(Boolean).length, 0)
  assert.equal(deletedAll.days['2027-01-02'].blocks.length, 0)
  assert.equal(deletedAll.queuedDayPriorities?.length ?? 0, 0)

  const hist = new UndoHistory()
  hist.record(d, deletedAll, 'Goal and sub-goals deleted', false)
  const restored = applyHistory(deletedAll, hist.past.at(-1)!, 'undo')
  assert.equal(restored.years['2027'].goals.some((g) => g.id === 'yg-hw'), true)
  assert.equal(restored.months['2027-01'].goals.length, 1)
  assert.equal(restored.weeks['2026-12-28'].goals.length, 1)
  assert.equal(restored.days['2027-01-02'].blocks.length, 2)
  assert.equal(restored.queuedDayPriorities?.length, 1)

  // (b) Keep sub-goals (unlink): removes only yg-hw; mg-1 becomes top-level in Month and gets a fresh top-level G# without reusing G1
  const kept = assignGoalNumbers(deleteGoalWithChoice(d, 'year', 'yg-hw', 'keep'), d.goalNumbers)
  assert.equal(kept.years['2027'].goals.some((g) => g.id === 'yg-hw'), false)
  const mg1 = kept.months['2027-01'].goals.find((g) => g.id === 'mg-1')
  assert.ok(mg1, 'mg-1 should stay in its month')
  assert.equal(mg1.parentId, undefined, 'mg-1 should be unlinked as top-level')
  const newMgCode = goalNumber(kept, 'mg-1')
  const newWgCode = goalNumber(kept, 'wg-1')
  assert.ok(newMgCode && /^G[3-9]\d*$/.test(newMgCode), 'mg-1 must get fresh top-level number > G2, got ' + newMgCode)
  assert.equal(newWgCode, newMgCode + '.1', 'wg-1 should re-register under mg-1 new code')
}

// === FEATURE 2: Done-early auto boxes free time (before start, mid-way, after end, manual untouched, untick restores, hours bar & queue updated) ===
{
  const date = '2027-01-02'
  const autoBlock: TimeBlock = {
    id: dayPriorityBoxId(date, 'p1'),
    title: 'Auto task',
    startMinutes: 600, // 10:00
    durationMinutes: 60, // 10:00 - 11:00
    color: 'blue',
    done: false,
    priority: true,
    sourceKind: 'priority',
    sourceId: 'p1',
    autoPriorityBox: true,
  }

  // (a) Done BEFORE start (09:30): used = 0, originalDurationMinutes = 60
  const doneBefore = applyDoneToAutoBox(autoBlock, date, true, new Date('2027-01-02T09:30:00+05:30'))
  assert.equal(doneBefore.done, true)
  assert.equal(doneBefore.doneUsedMinutes, 0)
  assert.equal(doneBefore.originalDurationMinutes, 60)
  assert.equal(effectiveBlockDuration(doneBefore), 0)

  // Untick restores full 60m and clears doneUsedMinutes/originalDurationMinutes
  const unticked1 = applyDoneToAutoBox(doneBefore, date, false)
  assert.equal(unticked1.done, false)
  assert.equal(unticked1.durationMinutes, 60)
  assert.equal(unticked1.doneUsedMinutes, undefined)
  assert.equal(unticked1.originalDurationMinutes, undefined)

  // (b) Done MID-WAY (10:12 -> 12 min elapsed -> rounded up to 15 min)
  const doneMid = applyDoneToAutoBox(autoBlock, date, true, new Date('2027-01-02T10:12:00+05:30'))
  assert.equal(doneMid.done, true)
  assert.equal(doneMid.durationMinutes, 15)
  assert.equal(doneMid.doneUsedMinutes, 15)
  assert.equal(doneMid.originalDurationMinutes, 60)
  assert.equal(effectiveBlockDuration(doneMid), 15)

  // Untick restores full 60m
  const unticked2 = applyDoneToAutoBox(doneMid, date, false)
  assert.equal(unticked2.durationMinutes, 60)
  assert.equal(unticked2.doneUsedMinutes, undefined)

  // (c) Done AFTER end (11:15): full 60m used, no shrinking
  const doneAfter = applyDoneToAutoBox(autoBlock, date, true, new Date('2027-01-02T11:15:00+05:30'))
  assert.equal(doneAfter.done, true)
  assert.equal(doneAfter.durationMinutes, 60)
  assert.equal(doneAfter.doneUsedMinutes, undefined)

  // (d) Manual block ticked done early: NOT shrunk
  const manualBlock: TimeBlock = { ...autoBlock, id: 'manual-1', autoPriorityBox: undefined }
  const manualDone = applyDoneToAutoBox(manualBlock, date, true, new Date('2027-01-02T09:30:00+05:30'))
  assert.equal(manualDone.durationMinutes, 60)
  assert.equal(manualDone.doneUsedMinutes, undefined)

  // (e) Sanitizer preserves shrunk 15m done auto block + metadata across reload
  const dReload = baseData()
  dReload.days[date] = { ...emptyDay(date), blocks: [doneMid] }
  const rt = sanitizePlanner(JSON.parse(JSON.stringify(dReload)))
  assert.equal(rt?.days[date]?.blocks[0]?.durationMinutes, 15)
  assert.equal(rt?.days[date]?.blocks[0]?.originalDurationMinutes, 60)
  assert.equal(rt?.days[date]?.blocks[0]?.doneUsedMinutes, 15)

  // (f) Freed budget + slot lets auto-boxer & Queue pull in next priority AND updates hours bar!
  const now = new Date('2027-01-02T09:50:00+05:30')
  let d2 = baseData()
  d2.settings.timeboxDailyHours = 1 // 60m budget
  d2.days[date] = {
    ...emptyDay(date),
    priorities: [
      { id: 'p1', text: 'First 60m task', done: true },
      { id: 'p2', text: 'Second waiting task', done: false },
      null,
    ],
    blocks: [doneBefore], // 0m used -> frees full 60m budget and 10:00 slot!
  }
  const hrsBefore = blockedHours(d2, [date], now)
  assert.equal(hrsBefore.blocked, 0, 'hours bar must reflect 0m booked for 0-min done-early auto box')

  d2 = syncDayPriorityBoxes(d2, [date], now)
  const p2Box = d2.days[date].blocks.find((b) => b.sourceId === 'p2')
  assert.ok(p2Box, 'freed budget & slot must allow waiting priority p2 to be auto-boxed')
  assert.equal(p2Box.startMinutes, 600, 'p2 can immediately take the freed 10:00 slot')

  // Queue promotion also sees freed budget!
  let d3 = baseData()
  d3.settings.timeboxDailyHours = 1
  d3.days[date] = { ...emptyDay(date), blocks: [doneMid] } // 15m used -> 45m left -> fits 30m queued item!
  d3.queuedDayPriorities = [
    { id: 'dpq:q2', priorityId: 'q2', text: 'Queued 30m task', sourceDate: date, durationMinutes: 30, addedAt: 1 },
  ]
  d3 = promoteQueuedDayPriorities(d3, date, new Date('2027-01-02T10:12:00+05:30'))
  assert.equal(d3.queuedDayPriorities?.length ?? 0, 0, 'queued 30m task should promote into freed 45m budget')
}

console.log('v42 goal-delete & done-early unit tests passed!')
