import assert from 'node:assert/strict'
import { setTestClock } from './test-clock.ts'
setTestClock('2027-01-01T10:00:00')
import { defaultData } from '../src/time.ts'
import {
  MAX_TERM_BOX_MONTHS,
  boxRestOfTerm,
  dailyTimeboxLimitHours,
  inBoxRange,
  planEntireTerm,
  sanitizeTermPlan,
  termAvailableDays,
  termPlanHoursPerDay,
  termTotalMinutes,
} from '../src/termPlan.ts'
import { parentAllocations } from '../src/parentAllocation.ts'
import { withGoalTermPrompt } from '../src/goalTerms.ts'
import { workspaceAiContext } from '../src/timeboxWorkspace.ts'
import { recordsFromData, plannerFromRecords } from '../src/sync/records.ts'

const morning = new Date('2027-01-01T10:00:00')
const lateNight = new Date('2027-01-01T21:50:00') // dayEndMinutes = 1320 (22:00), < 30m left

// 1. termAvailableDays: excludes skip days, travel/away days, and counts today only if >= 30m remain
{
  const d = defaultData()
  d.settings.dayEndMinutes = 1320
  d.years['2027'] = {
    year: '2027',
    goals: [{ id: 'g1', text: 'CFA Prep', done: false, targetMonth: '2027-01', createdAt: morning.getTime() }],
  }
  d.settings.skipDays = { '2027-01-05': { note: 'Holiday' }, '2027-01-06': { note: 'Rest' } }
  d.trips = {
    items: [{
      id: 't1',
      title: 'Chennai Visit',
      destination: 'Chennai',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      status: 'confirmed',
      createdAt: morning.getTime(),
      updatedAt: morning.getTime(),
    }],
  }
  const availMorning = termAvailableDays(d, d.years['2027']!.goals[0]!, morning)
  assert.equal(availMorning.length, 26, 'excludes 2 skip days and 3 trip days')
  assert.ok(availMorning.includes('2027-01-01'), 'counts today when time remains')
  assert.ok(!availMorning.includes('2027-01-05'), 'excludes skip day')
  assert.ok(!availMorning.includes('2027-01-11'), 'excludes trip day')

  const availNight = termAvailableDays(d, d.years['2027']!.goals[0]!, lateNight)
  assert.equal(availNight.length, 25, 'excludes today when no 30m slot remains')
  assert.ok(!availNight.includes('2027-01-01'))
}

// 2. termPlanHoursPerDay: defaults, children's estimates, and v32 migration derivation
{
  const d = defaultData()
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'no-est', text: 'No estimate goal', done: false, targetMonth: '2027-03', createdAt: morning.getTime() },
      { id: 'with-children', text: 'Parent with children', done: false, targetMonth: '2027-01', createdAt: morning.getTime() },
      {
        id: 'legacy-v32',
        text: 'Legacy v32 plan',
        done: false,
        targetMonth: '2027-01',
        createdAt: morning.getTime(),
        termPlan: {
          totalMinutes: 31 * 90,
          targetMonth: '2027-01',
          near: 'week',
          reservations: [{ month: '2027-01', week: '2027-01-04', date: '2027-01-05', minutes: 120 }],
          queuedMinutes: 0,
        },
      },
    ],
  }
  d.months['2027-01'] = {
    month: '2027-01',
    goals: [
      { id: 'c1', text: 'Child 1', done: false, parentId: 'with-children', estimatedHours: 30 },
      { id: 'c2', text: 'Child 2', done: false, parentId: 'with-children', estimatedHours: 32 },
    ],
  }
  assert.equal(termPlanHoursPerDay(d, 'no-est', morning), 1, 'default with no estimate is 1h/day')
  assert.equal(termPlanHoursPerDay(d, 'with-children', morning), 2, 'derives from children estimates over available days')
  assert.equal(termPlanHoursPerDay(d, 'legacy-v32', morning), 1.5, 'derives sensible hours/day from v32 totalMinutes / available days')
}

// 3. planEntireTerm with hoursPerDay: boxes EVERY available day by default, overflows to Queue, children auto-allocate
{
  const d = defaultData()
  d.habits = []
  d.settings.timeboxDailyHours = 4
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'p1', text: 'Study Buddy Sales', done: false, targetMonth: '2027-02', priority: 'high', createdAt: morning.getTime() },
      { id: 'p2', text: 'Voice Tutor', done: false, targetMonth: '2027-02', priority: 'medium', createdAt: morning.getTime() },
    ],
  }
  d.months['2027-01'] = {
    month: '2027-01',
    goals: [
      { id: 'p1-c1', text: 'Pitch 10 schools', done: false, parentId: 'p1', estimatedHours: 20, priority: 'high' },
      { id: 'p1-c2', text: 'Follow up demos', done: false, parentId: 'p1', estimatedHours: 10, priority: 'low' },
    ],
  }
  assert.equal(dailyTimeboxLimitHours(d), 4)
  const planned = planEntireTerm(d, [{ id: 'p1', hoursPerDay: 3 }, { id: 'p2', hoursPerDay: 2.5 }], 'month', morning)
  const p1 = planned.years['2027']!.goals.find((g) => g.id === 'p1')!
  const p2 = planned.years['2027']!.goals.find((g) => g.id === 'p2')!

  assert.equal(p1.termPlan!.hoursPerDay, 3)
  assert.deepEqual(p1.termPlan!.boxRange, { kind: 'term' })
  assert.equal(p1.termPlan!.reservations.length, 0)
  assert.equal(p1.termPlan!.queuedMinutes, 0)
  assert.ok(p2.termPlan!.queuedMinutes > 0, 'lower priority p2 overflows excess 1.5h/day to Queue')

  const p1Days = Object.entries(planned.days).filter(([, day]) => day.blocks.some((b) => b.termGoalId === 'p1'))
  assert.equal(p1Days.length, 59, 'p1 has real timeboxes on all 59 days across Jan+Feb')

  const alloc = parentAllocations(planned, morning)
  const segs = [...alloc.byBox.values()].flat().filter((s) => s.parentId === 'p1')
  assert.ok(segs.some((s) => s.goalId === 'p1-c1'), 'high-priority child auto-allocated')

  const prompt = withGoalTermPrompt(planned, [{ role: 'system', content: 'Plan' }, { role: 'user', content: 'Study Buddy Sales' }])[0]!.content
  assert.match(prompt, /"hoursPerDay":3/)
  const ctx = workspaceAiContext(planned, 'month', ['p1'], morning)
  assert.equal((ctx[0] as { hoursPerDay?: number }).hoursPerDay, 3)

  const sanitized = sanitizeTermPlan(JSON.parse(JSON.stringify(p1.termPlan)))
  assert.equal(sanitized?.hoursPerDay, 3)
  assert.equal(sanitized?.totalMinutes, termTotalMinutes(3, 59))
}

// 4. Optional boxRange: week, month, custom, reserved rest of term, capacity/queue across full term, and boxRestOfTerm
{
  const d = defaultData()
  d.habits = []
  d.settings.timeboxDailyHours = 4
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'r1', text: 'Restricted Month Goal', done: false, targetMonth: '2027-03', priority: 'high', createdAt: morning.getTime() },
      { id: 'r2', text: 'Custom Range Goal', done: false, targetMonth: '2027-03', priority: 'medium', createdAt: morning.getTime() },
    ],
  }
  const customRange = { kind: 'custom' as const, from: '2027-01-10', until: '2027-01-20' }
  assert.ok(inBoxRange('2027-01-15', customRange, '2027-01-01'))
  assert.ok(!inBoxRange('2027-01-25', customRange, '2027-01-01'))

  // r1: 3h/day boxed only for This month (Jan); r2: 2h/day boxed only for Custom (Jan 10..20)
  // Full-term capacity math still applies: 3 + 2 = 5h/day > 4h limit => r2 gets 1h/day and queues 1h/day across full term!
  const planned = planEntireTerm(
    d,
    [
      { id: 'r1', hoursPerDay: 3, boxRange: { kind: 'month' } },
      { id: 'r2', hoursPerDay: 2, boxRange: customRange },
    ],
    'month',
    morning,
  )
  const r1 = planned.years['2027']!.goals[0]!
  const r2 = planned.years['2027']!.goals[1]!
  assert.deepEqual(r1.termPlan!.boxRange, { kind: 'month' })
  assert.deepEqual(r2.termPlan!.boxRange, customRange)

  // r1 only has real boxes in Jan (31 days), and Feb+Mar (59 days) are reserved!
  const r1BoxDates = Object.keys(planned.days).filter((date) => planned.days[date]!.blocks.some((b) => b.termGoalId === 'r1'))
  assert.equal(r1BoxDates.length, 31)
  assert.ok(r1BoxDates.every((date) => date.startsWith('2027-01')))
  const r1ReservedMin = r1.termPlan!.reservations.reduce((s, r) => s + r.minutes, 0)
  assert.equal(r1ReservedMin, 59 * 180, 'Feb+Mar hours stay reserved, not lost')
  assert.equal(r1.termPlan!.queuedMinutes, 0)

  // r2 only has real boxes in Jan 10..20 (11 days), rest reserved, AND full-term overflow queued!
  const r2BoxDates = Object.keys(planned.days).filter((date) => planned.days[date]!.blocks.some((b) => b.termGoalId === 'r2'))
  assert.equal(r2BoxDates.length, 11)
  assert.ok(r2BoxDates.every((date) => date >= '2027-01-10' && date <= '2027-01-20'))
  assert.ok(r2.termPlan!.reservations.length > 0, 'days outside custom range stay reserved')
  assert.equal(r2.termPlan!.queuedMinutes, 90 * 60, 'full-term queue math still counts 1h/day overflow across all 90 days')

  // Sync round-trip preserves boxRange
  const recs = recordsFromData(planned, {}, 20)
  const rt = plannerFromRecords(recs, '').data
  assert.deepEqual(rt.years['2027']!.goals[0]!.termPlan!.boxRange, { kind: 'month' })
  assert.deepEqual(rt.years['2027']!.goals[1]!.termPlan!.boxRange, customRange)

  // "Box rest of term" converts r1's reserved hours into real boxes across all 90 days, while keeping r2's custom range intact!
  const widened = boxRestOfTerm(planned, 'r1', morning)
  const r1W = widened.years['2027']!.goals[0]!
  const r2W = widened.years['2027']!.goals[1]!
  assert.deepEqual(r1W.termPlan!.boxRange, { kind: 'term' })
  assert.equal(r1W.termPlan!.reservations.length, 0)
  const r1WBoxDates = Object.keys(widened.days).filter((date) => widened.days[date]!.blocks.some((b) => b.termGoalId === 'r1'))
  assert.equal(r1WBoxDates.length, 90, 'all 90 days of r1 now have real boxes')
  assert.deepEqual(r2W.termPlan!.boxRange, customRange, 'other goal boxRange preserved')
}

// 5. Performance & Firestore record size test: 12-month & 24-month plans with multiple goals
{
  const d = defaultData()
  d.habits = []
  d.settings.timeboxDailyHours = 6
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'long1', text: 'CFA Level 1', done: false, targetMonth: '2027-12', priority: 'high', createdAt: morning.getTime() },
      { id: 'long2', text: 'Joshi Studies Growth', done: false, targetMonth: '2028-12', priority: 'medium', createdAt: morning.getTime() },
    ],
  }
  const t0 = Date.now()
  const planned = planEntireTerm(d, [{ id: 'long1', hoursPerDay: 2 }, { id: 'long2', hoursPerDay: 2 }], 'month', morning)
  const elapsed = Date.now() - t0
  assert.ok(elapsed < 1000, '24-month multi-goal term plan ran in ' + elapsed + 'ms (<1000ms)')
  const g1 = planned.years['2027']!.goals[0]!
  const g2 = planned.years['2027']!.goals[1]!
  assert.equal(g1.termPlan!.queuedMinutes, 0)
  assert.equal(g2.termPlan!.queuedMinutes, 0)
  assert.equal(Object.keys(planned.days).filter((k) => planned.days[k]!.blocks.some((b) => b.termGoalId === 'long1')).length, 365)
  assert.equal(Object.keys(planned.days).filter((k) => planned.days[k]!.blocks.some((b) => b.termGoalId === 'long2')).length, 731)
  assert.equal(MAX_TERM_BOX_MONTHS, 24)

  const recs = recordsFromData(planned, {}, 10)
  const maxBytes = Math.max(...recs.map((r) => Buffer.byteLength(JSON.stringify(r), 'utf8')))
  assert.ok(maxBytes < 10_000, 'largest Firestore record is ' + maxBytes + ' bytes (<< 1 MiB)')
  const roundTripped = plannerFromRecords(recs, '').data
  assert.equal(roundTripped.years['2027']!.goals[0]!.termPlan!.hoursPerDay, 2)
  console.log('12+24 month plan:', elapsed + 'ms,', recs.length, 'records, max record:', maxBytes, 'bytes')
}

console.log('term hours/day + boxRange v33 unit tests passed')
