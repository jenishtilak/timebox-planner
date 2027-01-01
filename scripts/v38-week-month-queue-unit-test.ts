import assert from 'node:assert/strict'
import { buildWeekGrid, buildWeekHabitMatrix } from '../src/weekGrid'
import { buildMonthCalendar, buildMonthHabitSummary } from '../src/monthGrid'
import { enqueueDayPriority, promoteQueuedDayPriorities, promotedPriorityId, queuedDayPriorityId, removeQueuedDayPriority } from '../src/dayPriorityQueue'
import { dayPriorityBoxId } from '../src/dayPriorityBoxer'
import { defaultData, emptyDay } from '../src/time'
import { buildTermBoardData } from '../src/termBoard'

const now = new Date(2027, 0, 1, 9, 0, 0) // Fri Jan 1, 2027 9:00 AM
const d = defaultData()
d.settings.dayStartMinutes = 480
d.settings.dayEndMinutes = 1080
d.settings.timeboxDailyHours = 2
d.settings.skipDays = { '2027-01-03': 'holiday' }
d.categories = [
  { id: 'c-work', name: 'Work', color: 'blue' },
  { id: 'c-study', name: 'Study', color: 'purple' },
  { id: 'c-health', name: 'Health', color: 'green' },
]
d.habits = [{ id: 'h1', name: 'Workout', durationMinutes: 30, categoryId: 'c-health' }]
d.trips = {
  items: [
    {
      id: 't1',
      title: 'Madurai Pitch',
      from: 'Chennai',
      to: 'Madurai',
      destination: 'Madurai',
      startDate: '2027-01-02',
      endDate: '2027-01-02',
      status: 'confirmed',
      createdAt: 1,
      updatedAt: 1,
    },
  ],
}
d.habitLog = { '2027-01-01': ['h1'] }
d.days['2027-01-01'] = {
  ...emptyDay('2027-01-01'),
  
  blocks: [
    { id: 'b1', title: 'CFA Quant', startMinutes: 540, durationMinutes: 90, color: 'purple', done: false, priority: true, categoryId: 'c-study' },
  ],
  priorities: [
    { id: 'p-overflow', text: 'Email 5 school principals', done: false },
  ],
}

// 1. Week grid data
const weekCols = buildWeekGrid(d, '2027-01-01', now)
assert.equal(weekCols.length, 7)
assert.equal(weekCols[0]!.weekday, 'Mon')
assert.equal(weekCols[6]!.weekday, 'Sun')
const fri = weekCols.find((c) => c.date === '2027-01-01')!
assert.equal(fri.isToday, true)
assert.equal(fri.bookedMinutes, 90)
assert.equal(fri.blocks.length, 1)
assert.equal(fri.blocks[0]!.colorSpec?.key, 'purple')
const sat = weekCols.find((c) => c.date === '2027-01-02')!
assert.equal(sat.tripTitle, 'Madurai Pitch')
const sun = weekCols.find((c) => c.date === '2027-01-03')!
assert.ok(sun.skipLabel, 'Sunday should be marked as skip day')

const habitMatrix = buildWeekHabitMatrix(d, '2027-01-01')
assert.equal(habitMatrix.length, 1)
assert.equal(habitMatrix[0]!.doneCount, 1)

// 2. Month cell aggregation
const monthRows = buildMonthCalendar(d, '2027-01-01', now)
assert.ok(monthRows.length >= 4 && monthRows.length <= 6)
const jan1 = monthRows.flatMap((r) => r.cells).find((c) => c.date === '2027-01-01')!
assert.equal(jan1.inMonth, true)
assert.equal(jan1.isToday, true)
assert.equal(jan1.bookedMinutes, 90)
assert.ok(jan1.categoryColors.includes('#7c3aed'))
const jan2 = monthRows.flatMap((r) => r.cells).find((c) => c.date === '2027-01-02')!
assert.equal(jan2.tripTitle, 'Madurai Pitch')
const jan3 = monthRows.flatMap((r) => r.cells).find((c) => c.date === '2027-01-03')!
assert.ok(jan3.skipLabel)

const monthHabits = buildMonthHabitSummary(d, '2027-01-01')
assert.equal(monthHabits[0]!.doneDays, 1)
assert.equal(monthHabits[0]!.totalDays, 31)

// 3. Real Queue: enqueue -> deterministic ID -> auto-promote to next free day (skipping full Jan 1, trip/skip Jan 3 -> promotes to Jan 2 or Jan 4) -> idempotent
const queued = enqueueDayPriority(d, '2027-01-01', { id: 'p-overflow', text: 'Email 5 school principals', done: false })
assert.equal(queued.queuedDayPriorities?.length, 1)
assert.equal(queued.queuedDayPriorities![0]!.id, queuedDayPriorityId('p-overflow'))
assert.equal(queued.days['2027-01-01']!.priorities.some((p) => p?.id === 'p-overflow'), false)

// Enqueuing again is idempotent (no duplicate)
const queuedAgain = enqueueDayPriority(queued, '2027-01-01', { id: 'p-overflow', text: 'Email 5 school principals', done: false })
assert.equal(queuedAgain.queuedDayPriorities?.length, 1)

// Make Jan 1 genuinely full (120m booked = 2h limit) so promotion skips Jan 1 and places on Jan 2!
const queuedFull = {
  ...queued,
  days: {
    ...queued.days,
    '2027-01-01': {
      ...queued.days['2027-01-01']!,
      blocks: [
        ...queued.days['2027-01-01']!.blocks,
        { id: 'b-full', title: 'Prep slides', startMinutes: 630, durationMinutes: 30, color: 'blue' as const, done: false },
      ],
    },
  },
}
const promoted = promoteQueuedDayPriorities(queuedFull, '2027-01-01', now)
assert.equal(promoted.queuedDayPriorities?.length, 0)
const pIdJan2 = promotedPriorityId('2027-01-02', 'p-overflow')
assert.ok(promoted.days['2027-01-02']!.blocks.some((b) => b.id === dayPriorityBoxId('2027-01-02', pIdJan2)), 'Promoted priority should be boxed on next free day')

// Idempotent: running promote again returns exact same reference
assert.equal(promoteQueuedDayPriorities(promoted, '2027-01-01', now), promoted)

// Removable from Queue
const removed = removeQueuedDayPriority(queued, queuedDayPriorityId('p-overflow'))
assert.equal(removed.queuedDayPriorities?.length, 0)

// 4. Visual Term Board data (boxed, reserved, queued segments per month + over-budget meter + unsaved flag)
const tbData = defaultData()
tbData.settings.dayStartMinutes = 480
tbData.settings.dayEndMinutes = 1320
tbData.settings.timeboxDailyHours = 4
tbData.habits = [{ id: 'h1', name: 'Workout', durationMinutes: 60 }] // 4h - 1h = 3h goal budget
tbData.years['2027'] = {
  year: '2027',
  goals: [
    { id: 'g-cfa', text: 'CFA Level 1', done: false, targetMonth: '2027-03', priority: 'high' },
    { id: 'g-sb', text: 'Study Buddy', done: false, targetMonth: '2027-04', priority: 'medium' },
  ],
}
const board = buildTermBoardData(
  tbData,
  {
    selectedIds: new Set(['g-cfa', 'g-sb']),
    hoursPerDay: { 'g-cfa': 2, 'g-sb': 2 }, // 4h asked > 3h available -> overBudget + queued
    ranges: { 'g-cfa': { kind: 'month' }, 'g-sb': { kind: 'term' } }, // g-cfa: Jan boxed, Feb-Mar reserved!
  },
  now,
)
assert.equal(board.goalLimitHours, 3)
assert.equal(board.dailyAskedHours, 4)
assert.equal(board.overBudget, true)
assert.equal(board.hasUnsavedChanges, true)
assert.ok(board.months.length >= 6)
const cfaRow = board.rows.find((r) => r.goal.id === 'g-cfa')!
const janCell = cfaRow.cells.find((c) => c.month === '2027-01')!
const febCell = cfaRow.cells.find((c) => c.month === '2027-02')!
assert.ok(janCell.boxedMinutes > 0, 'CFA Jan should have boxed minutes')
assert.ok(febCell.reservedMinutes > 0, 'CFA Feb should have reserved minutes when Box for = This month')
const sbRow = board.rows.find((r) => r.goal.id === 'g-sb')!
assert.ok(sbRow.queuedMinutes > 0, 'Second goal should have queued minutes when daily asked > available')

console.log('v38 Week/Month grid, Term Board & Real Queue unit tests passed')
