import assert from 'node:assert/strict'
import { defaultQuickAddGoalScope, defaultQuickAddKind, shouldIgnoreQuickAddShortcut } from '../src/quickAdd'
import { focusRemainingMs, formatCountdown, pauseFocusTimer, resumeFocusTimer, startFocusTimer } from '../src/focusTimer'
import { evaluateSwipe, isSwipeableView } from '../src/swipeNav'
import { categoryColorSpec, defaultCategoryColorKey, resolveCategoryColor } from '../src/categoryColors'
import { dayPriorityBoxId, dayPriorityStatuses, syncDayPriorityBoxes } from '../src/dayPriorityBoxer'
import { allocationKey, parentAllocations } from '../src/parentAllocation'
import { defaultData as emptyData, emptyDay } from '../src/time'

// 1. Quick add defaults & shortcut guard
assert.equal(defaultQuickAddKind('day'), 'dump')
assert.equal(defaultQuickAddKind('year'), 'goal')
assert.equal(defaultQuickAddKind('month'), 'goal')
assert.equal(defaultQuickAddKind('week'), 'goal')
assert.equal(defaultQuickAddGoalScope('year'), 'year')
assert.equal(defaultQuickAddGoalScope('month'), 'month')
assert.equal(defaultQuickAddGoalScope('day'), 'week')
assert.equal(shouldIgnoreQuickAddShortcut({ tagName: 'INPUT' } as unknown as EventTarget), true)
assert.equal(shouldIgnoreQuickAddShortcut({ tagName: 'TEXTAREA' } as unknown as EventTarget), true)
assert.equal(shouldIgnoreQuickAddShortcut({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget), true)
assert.equal(shouldIgnoreQuickAddShortcut({ tagName: 'DIV', isContentEditable: false } as unknown as EventTarget), false)

// 2. Focus timer state transitions & formatting
const nowMs = new Date(2027, 0, 1, 10, 0, 0).getTime()
const t0 = startFocusTimer({ id: 'b1', title: 'CFA Study', startMinutes: 600, durationMinutes: 60 }, '2027-01-01', nowMs)
assert.equal(focusRemainingMs(t0, nowMs), 3600_000)
assert.equal(formatCountdown(focusRemainingMs(t0, nowMs)), '1:00:00')
const tPaused = pauseFocusTimer(t0, nowMs + 600_000)
assert.equal(tPaused.pausedRemainingMs, 3000_000)
assert.equal(formatCountdown(focusRemainingMs(tPaused, nowMs + 999_000)), '50:00')
const tResumed = resumeFocusTimer(tPaused, nowMs + 1_200_000)
assert.equal(tResumed.pausedRemainingMs, null)
assert.equal(focusRemainingMs(tResumed, nowMs + 1_200_000), 3000_000)

// 3. Swipe navigation guards
assert.equal(isSwipeableView('day'), true)
assert.equal(isSwipeableView('week'), true)
assert.equal(isSwipeableView('month'), true)
assert.equal(isSwipeableView('year'), true)
assert.equal(isSwipeableView('timebox'), false)
assert.equal(isSwipeableView('travel'), false)
assert.equal(evaluateSwipe({ dx: -80, dy: 10, view: 'day', dragging: false, hasSelection: false }), 1)
assert.equal(evaluateSwipe({ dx: 80, dy: -15, view: 'week', dragging: false, hasSelection: false }), -1)
assert.equal(evaluateSwipe({ dx: -40, dy: 0, view: 'day', dragging: false, hasSelection: false }), 0) // < 60px
assert.equal(evaluateSwipe({ dx: -80, dy: 70, view: 'day', dragging: false, hasSelection: false }), 0) // diagonal
assert.equal(evaluateSwipe({ dx: -80, dy: 0, view: 'day', dragging: true, hasSelection: false }), 0)
assert.equal(evaluateSwipe({ dx: -80, dy: 0, view: 'day', dragging: false, hasSelection: true }), 0)
assert.equal(evaluateSwipe({ dx: -80, dy: 0, view: 'timebox', dragging: false, hasSelection: false }), 0)

// 4. Category colour mapping (Work, Study, Family, Health, Faith + custom + Travel untouched)
assert.equal(defaultCategoryColorKey('Work'), 'blue')
assert.equal(defaultCategoryColorKey('Study'), 'purple')
assert.equal(defaultCategoryColorKey('Health'), 'green')
assert.equal(defaultCategoryColorKey('Family'), 'amber')
assert.equal(defaultCategoryColorKey('Faith'), 'rose')
assert.equal(categoryColorSpec('purple').accent, '#7c3aed')
const catData = emptyData()
catData.categories = [
  { id: 'c-work', name: 'Work', color: 'blue' },
  { id: 'c-health', name: 'Health', color: 'green' },
]
catData.years['2027'] = { year: '2027', goals: [{ id: 'g-work', text: 'Ship v37', done: false, categoryId: 'c-work' }] }
catData.habits = [{ id: 'h-run', name: 'Run', durationMinutes: 30, categoryId: 'c-health' }]
assert.equal(resolveCategoryColor(catData, { goalId: 'g-work' })?.spec.key, 'blue')
assert.equal(resolveCategoryColor(catData, { habitId: 'h-run' })?.spec.key, 'green')
assert.equal(resolveCategoryColor(catData, { categoryId: 'c-work', travel: true }), null)

// 5. Day priority boxing bug fix: (a) parent box allocation, (b) free-slot auto-box + idempotency + done frees time, (c) no-time flag
const d = emptyData()
d.settings.dayStartMinutes = 480 // 8:00
d.settings.dayEndMinutes = 1080 // 18:00
d.settings.timeboxDailyHours = 2 // 120m daily limit
d.habits = [{ id: 'h1', name: 'Workout', durationMinutes: 30 }] // 30m habit leaves 90m for work
d.years['2027'] = {
  year: '2027',
  goals: [{ id: 'g-parent', text: 'CFA Exam', done: false }],
}
d.months['2027-01'] = {
  month: '2027-01',
  goals: [{ id: 'g-sub', text: 'Quant Methods', done: false, parentId: 'g-parent' }],
}
const today = '2027-01-01'
const morningNow = new Date(2027, 0, 1, 9, 0, 0) // 9:00 AM
d.days[today] = {
  ...emptyDay(today),
  priorities: [
    { id: 'p-linked', text: 'Practice Quant Ch 2', done: false, goalId: 'g-sub', goalMode: 'own' },
    { id: 'p-free', text: 'Email accountant', done: false },
    { id: 'p-overflow', text: 'Reorganize desk', done: false },
  ],
  blocks: [
    // Parent box (60m) for CFA Exam at 10:00–11:00 -> uses 60m of the 90m work budget, leaving 30m for p-free, 0m for p-overflow
    { id: 'b-parent', title: 'CFA Exam', startMinutes: 600, durationMinutes: 60, color: 'purple', done: false, priority: true, goalId: 'g-parent' },
  ],
}

const boxed1 = syncDayPriorityBoxes(d, [today], morningNow)
// (a) p-linked allocates inside b-parent, no separate dpbox created for p-linked
assert.equal(boxed1.days[today]!.blocks.some((b) => b.id === dayPriorityBoxId(today, 'p-linked')), false)
const allocs = parentAllocations(boxed1, morningNow)
const parentSegs = allocs.byBox.get(allocationKey(today, 'b-parent')) ?? []
assert.equal(parentSegs.some((s) => s.priorityId === 'p-linked' && s.label === 'Practice Quant Ch 2' && s.rank === 1), true)

// (b) p-free gets auto-boxed into next free slot with deterministic ID
const autoFree = boxed1.days[today]!.blocks.find((b) => b.id === dayPriorityBoxId(today, 'p-free'))
assert.ok(autoFree, 'Unlinked priority should be auto-boxed in free slot')
assert.equal(autoFree!.autoPriorityBox, true)
assert.equal(autoFree!.durationMinutes, 30)

// Idempotency: running again returns the exact same object reference
const boxed2 = syncDayPriorityBoxes(boxed1, [today], morningNow)
assert.equal(boxed2, boxed1, 'syncDayPriorityBoxes must be idempotent')

// (c) p-overflow exceeds daily limit (30m habit + 60m parent + 30m p-free = 120m) -> flagged no-time
const statuses = dayPriorityStatuses(boxed1, today, morningNow)
assert.equal(statuses.get('p-linked')?.status, 'parent-box')
assert.equal(statuses.get('p-free')?.status, 'boxed')
assert.equal(statuses.get('p-overflow')?.status, 'no-time')

// Marking p-free done removes its auto box and frees capacity for p-overflow!
const afterDone = {
  ...boxed1,
  days: {
    ...boxed1.days,
    [today]: {
      ...boxed1.days[today]!,
      priorities: boxed1.days[today]!.priorities.map((p) => (p.id === 'p-free' ? { ...p, done: true } : p)),
    },
  },
}
const boxedAfterDone = syncDayPriorityBoxes(afterDone, [today], morningNow)
assert.equal(boxedAfterDone.days[today]!.blocks.some((b) => b.id === dayPriorityBoxId(today, 'p-free')), false)
assert.equal(boxedAfterDone.days[today]!.blocks.some((b) => b.id === dayPriorityBoxId(today, 'p-overflow')), true)

console.log('v37 UX & Day priority boxing unit tests passed')
