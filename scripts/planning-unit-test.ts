import './test-clock.ts'
import assert from 'node:assert/strict'
import { defaultData, emptyDay, weekStartKey } from '../src/time.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel, proposalCapacityIssues, type TimeboxLevel } from '../src/aiTimebox.ts'
import { capacitySummary, effectiveCapacity } from '../src/capacity.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { payloadsFromData, plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { applyMoves, planReschedule } from '../src/reschedule.ts'
import { suggestHabitPlan } from '../src/aiHabitPlan.ts'
import { suggestDayPlan } from '../src/nvidia.ts'

const data = defaultData()
data.settings.monthlyCapacity = { hours: 10, categories: { work: 4, study: 4 } }
data.habits = [
  { id: 'h1', name: 'Read', categoryId: 'study', durationMinutes: 60, preferredTime: '06:00' },
  { id: 'h2', name: 'Walk', categoryId: 'health', durationMinutes: 30, preferredTime: 'evening', weekdays: [1, 3, 5] },
]
data.months['2027-01'] = {
  month: '2027-01',
  goals: [
    { id: 'low', text: 'Low goal', done: false, priority: 'low', categoryId: 'family' },
    { id: 'high', text: 'High goal', done: false, priority: 'high', categoryId: 'work', targetMonth: '2027-01' },
    { id: 'mid', text: 'Study goal', done: false, priority: 'medium', categoryId: 'study', targetMonth: '2027-02' },
  ],
}
data.days['2027-01-02'] = { ...emptyDay('2027-01-02'), blocks: [
  { id: 'b1', title: 'Existing', startMinutes: 600, durationMinutes: 60, color: 'ink', done: false, priority: false, categoryId: 'work', goalId: 'high' },
  { id: 'b2', title: 'Habit', startMinutes: 360, durationMinutes: 60, color: 'teal', done: false, priority: false, habitId: 'h1', categoryId: 'study' },
] }
const s = capacitySummary(data, '2027-01')
assert.equal(s.planned, 60)
assert.equal(s.habits, 60)
assert.equal(s.remaining, 540)
assert.equal(effectiveCapacity(data, '2027-01').source, 'default')

const prompts: string[] = []
const chat = async (messages: Array<{ role: 'system' | 'user'; content: string }>) => {
  prompts.push(JSON.stringify(messages))
  const user = JSON.parse(messages.find((m) => m.role === 'user')!.content)
  if (user.weeks) return { weeks: user.weeks.map((w: { weekStart: string }) => ({ weekStart: w.weekStart, items: [{ goalId: 'g3', hours: 8, subGoal: 'Too much' }] })) }
  if (user.date) return { blocks: [{ goalId: 'g1', start: '9:00AM', minutes: 600 }] }
  return { blocks: user.days.map((d: { date: string }) => ({ goalId: 'g1', date: d.date, start: '9:00AM', minutes: 120 })) }
}

for (const [level, mode, anchor] of [
  ['month', 'rough', '2027-01-01'],
  ['month', 'full', '2027-01-01'],
  ['week', 'full', '2027-01-04'],
  ['week', 'full', '2027-01-01'],
  ['day', 'full', '2027-01-04'],
] as Array<[TimeboxLevel, 'rough' | 'full', string]>) {
  const options = { ...defaultTimeboxOptions(data), monthMode: mode, skipWeekdays: level === 'day' ? [] : [0] }
  const proposal = await buildTimeboxProposal({ data, level, anchor, goals: goalsForLevel(data, level, anchor), options, apiKey: '', today: '2027-01-01', chat })
  assert.deepEqual(proposalCapacityIssues(data, proposal), [])
  const jan = proposal.blocks.filter((b) => !b.habitId && b.date.startsWith('2027-01'))
  const total = jan.reduce((n, b) => n + b.durationMinutes, 0)
  assert(total <= 540, level + ' exceeded capacity')
  assert(jan.filter((b) => b.categoryId === 'work').reduce((n, b) => n + b.durationMinutes, 0) <= 180, 'work category exceeded')
  for (let i = 0; i < proposal.blocks.length; i++) {
    for (let j = i + 1; j < proposal.blocks.length; j++) {
      const a = proposal.blocks[i], b = proposal.blocks[j]
      if (a.date === b.date) assert(a.startMinutes + a.durationMinutes <= b.startMinutes || b.startMinutes + b.durationMinutes <= a.startMinutes, 'overlap')
    }
  }
  if (!(level === 'month' && mode === 'rough')) {
    const habits = proposal.blocks.filter((b) => b.habitId)
    assert(habits.length > 0, 'habits reserved')
    for (const h of habits.filter((b) => b.habitId === 'h1')) assert.equal(h.startMinutes, 360)
    for (const h of habits.filter((b) => b.habitId === 'h2')) assert([1, 3, 5].includes(new Date(h.date + 'T12:00:00').getDay()))
    assert(!habits.some((b) => b.date === '2027-01-02' && b.habitId === 'h1'), 'no duplicate habit')
    for (const date of new Set(proposal.blocks.map((b) => b.date))) {
      const all = proposal.blocks.filter((b) => b.date === date).reduce((n, b) => n + b.durationMinutes, 0)
      const existing = (data.days[date]?.blocks ?? []).filter((b) => b.habitId).reduce((n, b) => n + b.durationMinutes, 0)
      assert(all + existing <= options.minutesPerDay, 'daily budget exceeded on ' + date)
    }
  }
  if (level === 'month') {
    assert(proposal.subGoals.reduce((n, x) => n + x.hours, 0) <= 9)
    assert(new Set(proposal.subGoals.map((x) => x.weekStart)).size >= 4, 'spread across weeks')
    const by = (id: string) => proposal.subGoals.filter((x) => x.goalId === id).reduce((n, x) => n + x.hours, 0)
    assert(by('high') >= by('low'), 'high priority gets more')
  }
  console.log(level, mode, anchor, 'week', weekStartKey(anchor), 'blocks', proposal.blocks.length)
}
assert(prompts.every((p) => p.includes('dailyHabits') && p.includes('monthlyCapacity')))

data.months['2027-01'].capacity = { hours: 3, updatedAt: 20 }
assert.equal(capacitySummary(data, '2027-01').available, 180)

const records = recordsFromData(data, stampLocalChanges(null, data, {}, 100), 100)
const rebuilt = plannerFromRecords(records, '').data
assert.deepEqual(rebuilt.habits, data.habits)
assert.deepEqual(rebuilt.months['2027-01'].capacity, data.months['2027-01'].capacity)
assert.deepEqual(rebuilt.settings.monthlyCapacity, data.settings.monthlyCapacity)
assert.equal(rebuilt.days['2027-01-02'].blocks[1].habitId, 'h1')
assert(payloadsFromData(data).settings)

const old = structuredClone(data)
delete old.months['2027-01'].capacity
old.habits = old.habits.map((h) => ({ id: h.id, name: h.name, categoryId: h.categoryId }))
delete old.settings.monthlyCapacity
const merged = mergePlanners(old, data, new Set(['habits', 'settings']))
assert.deepEqual(merged.habits.find((h) => h.id === 'h1'), data.habits[0])
assert.deepEqual(merged.months['2027-01'].capacity, data.months['2027-01'].capacity)
assert.deepEqual(merged.settings.monthlyCapacity, data.settings.monthlyCapacity)

const reset = structuredClone(data)
reset.months['2027-01'].capacity = { hours: 0, useDefault: true, updatedAt: 30 }
assert.equal(effectiveCapacity(mergePlanners(data, reset, new Set()), '2027-01').source, 'default')

const missed = { date: '2027-01-02', block: data.days['2027-01-02'].blocks[0], priority: 'high' as const }
const moves = planReschedule(data, [missed], [], new Date(2027, 0, 4, 5, 0))
const moved = applyMoves(data, moves).data
assert(moves.some((m) => m.newHabit), 'reschedule reserves habits')
const target = moved.days[moves.find((m) => !m.newHabit)!.toDate!]
assert(target.blocks.some((b) => b.habitId === 'h1' && b.startMinutes === 360))
for (let i = 0; i < target.blocks.length; i++) for (let j = i + 1; j < target.blocks.length; j++) {
  const a = target.blocks[i], b = target.blocks[j]
  assert(a.startMinutes + a.durationMinutes <= b.startMinutes || b.startMinutes + b.durationMinutes <= a.startMinutes)
}

const habitPlan = await suggestHabitPlan(data, '2027-01-01', 'mock')
assert.equal(habitPlan.length, data.habits.length)
assert(habitPlan.every((h) => !!h.habitId))
const expandedHabitPlan = await suggestHabitPlan(data, '2027-01-01', 'mock', { suggestNew: true })
assert(expandedHabitPlan.some((h) => !h.habitId) && expandedHabitPlan.some((h) => h.habitId))
const legacy = await suggestDayPlan(data, '2027-01-04', 'mock')
assert(legacy.blocks.some((b) => b.habitId))
console.log('planning unit tests passed')
