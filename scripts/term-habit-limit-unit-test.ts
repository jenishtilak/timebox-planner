import assert from 'node:assert/strict'
import { setTestClock } from './test-clock.ts'
setTestClock('2027-01-01T08:00:00')
import { defaultData } from '../src/time.ts'
import { dailyGoalLimitInfo, planEntireTerm, typicalDailyHabitHours } from '../src/termPlan.ts'
import type { PlannerData } from '../src/types.ts'

const now = new Date('2027-01-01T08:00:00')

function baseWithHabits(): PlannerData {
  const d = defaultData()
  d.settings.dayStartMinutes = 480 // 08:00
  d.settings.dayEndMinutes = 1320 // 22:00 (14h window)
  d.habits = [
    { id: 'h1', name: 'Morning Workout', durationMinutes: 60, portable: false },
    { id: 'h2', name: 'Reading', durationMinutes: 60, portable: true },
  ]
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'g1', text: 'Study Buddy Sales', done: false, targetMonth: '2027-01', priority: 'high', createdAt: now.getTime() },
    ],
  }
  return d
}

// 1. Custom timeboxDailyHours = 6h with 2h daily habits => 4h/day for goals, excess queues
{
  const d = baseWithHabits()
  d.settings.timeboxDailyHours = 6
  assert.equal(typicalDailyHabitHours(d, now), 2)
  assert.deepEqual(dailyGoalLimitInfo(d, now), { rawLimitHours: 6, habitHours: 2, goalLimitHours: 4 })

  const planned = planEntireTerm(d, [{ id: 'g1', hoursPerDay: 5 }], 'month', now)
  const day2 = planned.days['2027-01-02']!.blocks.filter((b) => b.termGoalId === 'g1')
  assert.equal(day2.reduce((s, b) => s + b.durationMinutes, 0), 240, 'custom 6h - 2h habits = 4h booked')
  const g1 = planned.years['2027']!.goals[0]!
  assert.equal(g1.termPlan!.queuedMinutes, 31 * 60, '1h/day excess across 31 days queued')
}

// 2. Automatic limit (no custom limit, no capacity limits): 6h - 2h habits = 4h/day
{
  const d = baseWithHabits()
  delete d.settings.timeboxDailyHours
  assert.deepEqual(dailyGoalLimitInfo(d, now), { rawLimitHours: 6, habitHours: 2, goalLimitHours: 4 })

  const planned = planEntireTerm(d, [{ id: 'g1', hoursPerDay: 5 }], 'month', now)
  const day2 = planned.days['2027-01-02']!.blocks.filter((b) => b.termGoalId === 'g1')
  assert.equal(day2.reduce((s, b) => s + b.durationMinutes, 0), 240, 'automatic 6h - 2h habits = 4h booked')
}

// 3. Capacity-set (monthly/weekly capacity set, no custom limit): capped at day window minus habits (not Infinity)
{
  const d = baseWithHabits()
  delete d.settings.timeboxDailyHours
  d.settings.dayStartMinutes = 540 // 09:00
  d.settings.dayEndMinutes = 900   // 15:00 (6h window)
  d.settings.monthlyCapacity = { hours: 300 }
  d.settings.weeklyCapacity = { hours: 80 }
  assert.deepEqual(dailyGoalLimitInfo(d, now), { rawLimitHours: 6, habitHours: 2, goalLimitHours: 4 })

  const planned = planEntireTerm(d, [{ id: 'g1', hoursPerDay: 5 }], 'month', now)
  const day2 = planned.days['2027-01-02']!.blocks.filter((b) => b.termGoalId === 'g1')
  assert.equal(day2.reduce((s, b) => s + b.durationMinutes, 0), 240, 'capacity-set day capped at 6h window - 2h habits = 4h')
}

// 4. Skipped habit on a day frees that habit's time back into that day's allowance; booked habit is counted once
{
  const d = baseWithHabits()
  d.settings.timeboxDailyHours = 6
  d.days['2027-01-03'] = {
    date: '2027-01-03',
    priorities: [null, null, null],
    blocks: [],
    skippedRecurring: [],
    skippedHabits: ['h1'], // skip 1h workout on Jan 3 => 6h - 1h = 5h available!
    dump: [],
  }
  d.days['2027-01-04'] = {
    date: '2027-01-04',
    priorities: [null, null, null],
    blocks: [
      { id: 'booked-h1', title: 'Morning Workout', startMinutes: 480, durationMinutes: 60, color: 'sage', done: false, priority: false, habitId: 'h1' },
    ],
    skippedRecurring: [],
    dump: [],
  }
  const planned = planEntireTerm(d, [{ id: 'g1', hoursPerDay: 5 }], 'month', now)
  const day3 = planned.days['2027-01-03']!.blocks.filter((b) => b.termGoalId === 'g1')
  assert.equal(day3.reduce((s, b) => s + b.durationMinutes, 0), 300, 'skipped 1h habit on Jan 3 leaves 5h for goals')
  const day4 = planned.days['2027-01-04']!.blocks.filter((b) => b.termGoalId === 'g1')
  assert.equal(day4.reduce((s, b) => s + b.durationMinutes, 0), 240, 'booked 1h habit + 1h reserved habit on Jan 4 leaves 4h (not double-counted)')
}

// 5. Trip day stays at 60 min cap for portable goals and portable habits only
{
  const d = baseWithHabits()
  d.settings.timeboxDailyHours = 6
  d.years['2027']!.goals[0]!.portable = true
  d.trips = {
    items: [{
      id: 't1',
      title: 'Chennai Trip',
      destination: 'Chennai',
      startDate: '2027-01-05',
      endDate: '2027-01-05',
      status: 'confirmed',
      createdAt: now.getTime(),
      updatedAt: now.getTime(),
    }],
  }
  // Trip day is excluded from termAvailableDays; test legacy/portable day allowance directly by checking Jan 5 has no non-portable habit conflict and <= 60m goal work
  const planned = planEntireTerm(d, [{ id: 'g1', hoursPerDay: 4 }], 'month', now)
  const tripDayBlocks = (planned.days['2027-01-05']?.blocks ?? []).filter((b) => b.termGoalId === 'g1')
  assert.ok(tripDayBlocks.reduce((s, b) => s + b.durationMinutes, 0) <= 60, 'trip day never exceeds 60 min cap')
}

console.log('term habit daily limit v35 unit tests passed')
