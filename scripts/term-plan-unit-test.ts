import assert from 'node:assert/strict'
import { setTestClock } from './test-clock.ts'
setTestClock('2027-01-01T08:00:00')
import { defaultData, todayKey, weekStartKey } from '../src/time.ts'
import { suggestTerm, termOf, mapGoal, withGoalTermPrompt } from '../src/goalTerms.ts'
import { planEntireTerm, autoReallocateTerms, termQueue, removeTermPlan } from '../src/termPlan.ts'
import { syncAutoPriorities } from '../src/autoPriorities.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { plannerFromRecords, recordsFromData } from '../src/sync/records.ts'
import { parentAllocations } from '../src/parentAllocation.ts'
import { goalHealth } from '../src/goalHealth.ts'
import { CapacityLedger } from '../src/capacity.ts'
import type { PlannerData } from '../src/types.ts'

const now = new Date('2027-01-01T08:00:00')
const today = todayKey(now)

// Short: under 6 months. Medium: 6 to under 10. Long: 10 or longer.
assert.equal(suggestTerm('2027-05', today), 'short')
assert.equal(suggestTerm('2027-06', today), 'medium')
assert.equal(suggestTerm('2027-09', today), 'medium')
assert.equal(suggestTerm('2027-10', today), 'long')
assert.equal(suggestTerm('2028-06', today), 'long')

function fixture(): PlannerData {
  const d = defaultData()
  d.settings.monthlyCapacity = { hours: 40 }
  d.settings.weeklyCapacity = { hours: 10 }
  d.years['2027'] = { year: '2027', goals: [
    { id: 'a', text: 'Learn Tamil', done: false, targetMonth: '2027-03', estimatedHours: 30, createdAt: now.getTime() },
    { id: 'b', text: 'Build a school app', done: false, targetMonth: '2027-03', estimatedHours: 120, createdAt: now.getTime() },
    { id: 'c', text: 'Open a second centre', done: false, targetMonth: '2028-06', createdAt: now.getTime() },
  ] }
  d.months['2027-01'] = { month: '2027-01', goals: [
    { id: 'a1', text: 'Practise vocabulary', done: false, parentId: 'a', estimatedHours: 4, priority: 'low' },
    { id: 'a2', text: 'Learn the alphabet', done: false, parentId: 'a', estimatedHours: 4, priority: 'high' },
  ] }
  return syncAutoPriorities(d, { today, dates: [today] })
}

let d = fixture()
assert.deepEqual([...d.years['2027']!.priorities!, ...(d.years['2027']!.priorityQueue ?? [])].filter(Boolean).map(p => p!.autoGoalId), ['a', 'b', 'c'])
const monthly = [...d.months['2027-01']!.priorities!, ...(d.months['2027-01']!.priorityQueue ?? [])].filter(Boolean)
assert(monthly.some(p => p!.parent?.scope === 'year'), 'month priority has a year parent')
assert.equal(termOf(d, d.years['2027']!.goals[0]!), 'short')
assert.equal(termOf(d, d.years['2027']!.goals[2]!), 'long')
const manual = mapGoal(d, 'a', g => ({ ...g, term: 'long' }))
assert.equal(termOf(manual, manual.years['2027']!.goals[0]!), 'long')
assert.match(withGoalTermPrompt(manual, [{ role: 'system', content: 'Plan' }, { role: 'user', content: 'Learn Tamil' }])[0]!.content, /"term":"long"/)

const started = Date.now()
const planned = planEntireTerm(d, [{ id: 'b' }, { id: 'a' }], 'week', now)
const goal = (data: PlannerData, id: string) => data.years['2027']!.goals.find(g => g.id === id)!
assert.equal(goal(planned, 'a').termPlan!.queuedMinutes, 0, 'higher year priority is fully planned')
assert(goal(planned, 'b').termPlan!.queuedMinutes > 0, 'overflow goes to queue')
assert(goal(planned, 'b').termPlan!.reason)
assert(goal(planned, 'b').termPlan!.earliestStart)

const boxes = Object.entries(planned.days).flatMap(([date, day]) => day.blocks.filter(b => b.termGoalId).map(block => ({ date, block })))
assert(boxes.length > 0)
for (const { date, block } of boxes) {
  assert(date >= today)
  assert(date <= '2027-03-31', 'real boxes stay within target month')
  assert(['a', 'b'].includes(block.goalId ?? ''), 'parent goal is booked')
}
const byMonth = new Map<string, number>()
const byWeek = new Map<string, number>()
const add = (map: Map<string, number>, key: string, n: number) => map.set(key, (map.get(key) ?? 0) + n)
for (const { date, block } of boxes) { add(byMonth, date.slice(0, 7), block.durationMinutes); add(byWeek, weekStartKey(date), block.durationMinutes) }
for (const id of ['a', 'b']) for (const r of goal(planned, id).termPlan!.reservations) {
  assert(r.date <= '2027-03-31')
  add(byMonth, r.month, r.minutes); add(byWeek, r.week, r.minutes)
}
assert.deepEqual([...byMonth.keys()].sort(), ['2027-01', '2027-02', '2027-03'])
for (const [m, n] of byMonth) assert(n <= 40 * 60, 'month capacity ' + m)
for (const [w, n] of byWeek) assert(n <= 10 * 60, 'week capacity ' + w)
assert.equal(goal(planned, 'a').termPlan!.reservations.length, 0, 'entire term uses real boxes, no reservations')
assert.equal(termQueue(planned).length, 1)

const allocated = parentAllocations(planned, now)
const aFirst = [...allocated.byBox.values()].find(segs => segs.some(s => s.parentId === 'a'))
assert(aFirst && aFirst.some(s => s.goalId === 'a2'), 'sub-goals flow into parent boxes')

const health = goalHealth(planned, 'a', now)!
assert(health.plannedMinutes > 0)
assert(goalHealth(planned, 'b', now)!.queuedMinutes! > 0)
assert.equal(new CapacityLedger(planned, now).total('2027-02') <= 120 * 60, true)

const saved = sanitizePlanner(JSON.parse(JSON.stringify(planned)))!
assert.deepEqual(goal(saved, 'b').termPlan, goal(planned, 'b').termPlan)
assert(Object.values(saved.days).some(day => day.blocks.some(b => b.termGoalId === 'a')))
assert.deepEqual(plannerFromRecords(recordsFromData(planned, {}, 10), '').data.years['2027']!.goals.find(g => g.id === 'a')!.termPlan, goal(planned, 'a').termPlan)

const finished = mapGoal(planned, 'a', g => ({ ...g, done: true }))
const promoted = autoReallocateTerms(planned, finished, now)
assert.match(promoted.message ?? '', /Queue/)
assert(goal(promoted.data, 'b').termPlan!.queuedMinutes < goal(planned, 'b').termPlan!.queuedMinutes)
assert(!Object.values(promoted.data.days).some(day => day.blocks.some(b => b.termGoalId === 'a' && !b.done)))

const raised = { ...planned, settings: { ...planned.settings, monthlyCapacity: { hours: 100 }, weeklyCapacity: { hours: 30 } } }
const more = autoReallocateTerms(planned, raised, now)
assert.equal(goal(more.data, 'b').termPlan!.queuedMinutes, 0)

const firstBox = boxes.find(x => x.block.termGoalId === 'a')!
const removed: PlannerData = { ...planned, days: { ...planned.days, [firstBox.date]: {
  ...planned.days[firstBox.date]!, blocks: planned.days[firstBox.date]!.blocks.filter(b => b.id !== firstBox.block.id),
} } }
const afterDelete = autoReallocateTerms(planned, removed, now)
assert(goal(afterDelete.data, 'b').termPlan!.queuedMinutes < goal(planned, 'b').termPlan!.queuedMinutes, 'deleted box frees capacity')

const reordered: PlannerData = { ...planned, years: { ...planned.years, '2027': {
  ...planned.years['2027']!,
  priorities: [
    { id: 'pb', text: 'Build a school app', done: false, autoGoalId: 'b', goalId: 'b', goalMode: 'own' },
    { id: 'pa', text: 'Learn Tamil', done: false, autoGoalId: 'a', goalId: 'a', goalMode: 'own' },
    null,
  ],
  priorityQueue: [],
} } }
const reorder = autoReallocateTerms(planned, reordered, now)
assert(goal(reorder.data, 'b').termPlan!.queuedMinutes < goal(planned, 'b').termPlan!.queuedMinutes)

assert.equal(autoReallocateTerms(planned, { ...planned }, now).data.years['2027'], planned.years['2027'])

const multi = planEntireTerm(d, [{ id: 'c', hours: 36 }], 'month', now)
assert(Object.keys(multi.days).some(date => date.startsWith('2028-06') && multi.days[date]!.blocks.some(b => b.termGoalId === 'c')), 'real boxes reach 2028-06')
assert.equal(goal(multi, 'c').termPlan!.queuedMinutes, 0)
const cleared = removeTermPlan(multi, 'c', now)
assert.equal(goal(cleared, 'c').termPlan, undefined)
assert(!Object.values(cleared.days).some(day => day.blocks.some(b => b.termGoalId === 'c')))

const past = mapGoal(d, 'a', g => ({ ...g, targetMonth: '2026-12' }))
const expired = planEntireTerm(past, [{ id: 'a' }], 'week', now)
assert(goal(expired, 'a').termPlan!.queuedMinutes > 0)
assert.match(goal(expired, 'a').termPlan!.reason ?? '', /passed/)

console.log('term plan tests passed', Date.now() - started, 'ms')
