import assert from 'node:assert/strict'
import { defaultData, addDays } from '../src/time.ts'
import { getPeriodPriorities, isoWeekKey, periodPriorityPlace, periodPriorityStorageKey, setPeriodPriorities } from '../src/periodPriorities.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { payloadsFromData, plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel, type TimeboxLevel, type MonthMode } from '../src/aiTimebox.ts'
import type { PeriodPrioritySlots } from '../src/types.ts'

assert.equal(isoWeekKey('2026-12-28'), '2026-W53')
assert.equal(isoWeekKey('2027-01-01'), '2026-W53')
assert.equal(isoWeekKey('2027-01-03'), '2026-W53')
assert.equal(isoWeekKey('2027-01-04'), '2027-W01')
assert.equal(isoWeekKey('2024-12-30'), '2025-W01')
assert.equal(periodPriorityStorageKey('week', '2024-12-30'), 'week:2024-12-30')
for (let i = 0; i < 7; i++) {
  assert.equal(periodPriorityStorageKey('week', addDays('2026-12-28', i)), 'week:2026-12-28')
}
assert.equal(periodPriorityStorageKey('week', '2027-01-04'), 'week:2027-01-04')
assert.equal(periodPriorityStorageKey('month', '2026-12-31'), 'month:2026-12')
assert.equal(periodPriorityStorageKey('month', '2027-01-01'), 'month:2027-01')
assert.equal(periodPriorityStorageKey('month', '2027-01-31'), 'month:2027-01')

let data = defaultData()
data.habits = []
delete data.settings.monthlyCapacity
data.places = { items: [{ id: 'office', name: 'Office' }, { id: 'home', name: 'Home' }], routes: [], defaultMinutes: 30, updatedAt: 1 }
data.months['2027-01'] = { month: '2027-01', goals: [
  { id: 'other', text: 'Other goal', done: false, priority: 'high' },
  { id: 'goal', text: 'Prepare slides', done: false, priority: 'low', placeId: 'office' },
] }
data.weeks['2026-12-28'] = { weekStart: '2026-12-28', goals: [], reviewWell: 'Good week', reviewImprove: '' }
assert.deepEqual(getPeriodPriorities(data, 'week', '2027-01-01'), [null, null, null])

const weekly: PeriodPrioritySlots = [
  { id: 'w1', text: 'Finish slides', done: false, goalId: 'goal' },
  null,
  { id: 'w2', text: 'Draw a diagram', done: false, placeId: 'home' },
]
const monthly: PeriodPrioritySlots = [
  { id: 'm1', text: 'Complete the presentation', done: false, goalId: 'goal', placeId: 'home' },
  { id: 'm2', text: 'Already finished', done: true },
  null,
]
data = setPeriodPriorities(data, 'week', '2027-01-01', weekly)
data = setPeriodPriorities(data, 'month', '2027-01-01', monthly)
assert.equal(data.weeks['2026-12-28']!.reviewWell, 'Good week')
assert.equal(data.months['2027-01']!.goals.length, 2)
assert.deepEqual(getPeriodPriorities(data, 'week', '2026-12-28'), weekly)
assert.deepEqual(getPeriodPriorities(data, 'month', '2026-12-31'), [null, null, null])
assert.deepEqual(getPeriodPriorities(data, 'week', '2027-01-04'), [null, null, null])
assert.deepEqual(getPeriodPriorities(data, 'month', '2027-02-01'), [null, null, null])
assert.equal(periodPriorityPlace(data, weekly[0]!), 'office')
assert.equal(periodPriorityPlace(data, monthly[0]!), 'home')

const migratePriority = (slots: PeriodPrioritySlots): PeriodPrioritySlots =>
  slots.map((p) => p?.placeId ? { ...p, placeIds: [p.placeId] } : p) as PeriodPrioritySlots
const migratedWeekly = migratePriority(structuredClone(weekly))
const migratedMonthly = migratePriority(structuredClone(monthly))
for (const p of [...migratedWeekly, ...migratedMonthly]) if (p) p.hierarchyMigrated = true
migratedWeekly[0] = { ...migratedWeekly[0]!, parent: { scope: 'month', key: '2027-01', id: 'm1' } }
const savedWeekly: PeriodPrioritySlots = [migratedWeekly[0]!, migratedWeekly[2]!, null]
const savedMonthly: PeriodPrioritySlots = [migratedMonthly[0]!, null, null]
const saved = sanitizePlanner(JSON.parse(JSON.stringify(data)))!
assert.deepEqual(getPeriodPriorities(saved, 'week', '2027-01-03'), savedWeekly)
assert.deepEqual(getPeriodPriorities(saved, 'month', '2027-01-31'), savedMonthly)

const payloads = payloadsFromData(data)
assert('week:2026-12-28' in payloads && 'month:2027-01' in payloads)
const base = defaultData()
const stamps = stampLocalChanges(base, data, {}, 100)
assert(stamps['week:2026-12-28'] && stamps['month:2027-01'])
const restored = plannerFromRecords(recordsFromData(data, stamps, 100), '').data
assert.deepEqual(getPeriodPriorities(restored, 'week', '2027-01-01'), savedWeekly)
assert.deepEqual(getPeriodPriorities(restored, 'month', '2027-01-01'), savedMonthly)

const local = setPeriodPriorities(defaultData(), 'week', '2027-01-01', [null, null, null])
const merged = mergePlanners(local, data, new Set(Object.keys(payloads)))
assert.deepEqual(getPeriodPriorities(merged, 'week', '2027-01-01'), savedWeekly)
assert.deepEqual(getPeriodPriorities(merged, 'month', '2027-01-01'), savedMonthly)

const cleared = setPeriodPriorities(data, 'week', '2027-01-01', [null, null, null])
assert.deepEqual(getPeriodPriorities(sanitizePlanner(cleared)!, 'week', '2027-01-01'), [null, null, null])

for (const capacity of [false, true]) {
  const input = structuredClone(data)
  if (capacity) input.settings.monthlyCapacity = { hours: 1, categories: {} }
  for (const [level, mode] of [['week', 'full'], ['month', 'rough'], ['month', 'full']] as Array<[TimeboxLevel, MonthMode]>) {
    const goals = goalsForLevel(input, level, '2027-01-01')
    assert.equal(goals[0]!.topPriority, 0)
    assert(!goals.some((g) => g.text === 'Already finished'))
    const prompts: Array<{ system: string; user: any }> = []
    const chat = async (messages: Array<{ role: 'system' | 'user'; content: string }>, _max: number, selected?: typeof goals) => {
      const user = JSON.parse(messages.find((m) => m.role === 'user')!.content)
      prompts.push({ system: messages.find((m) => m.role === 'system')!.content, user })
      const other = selected!.findIndex((g) => g.id === 'other')
      const ref = selected![other >= 0 ? other : 0]!.id
      if (user.weeks) return { weeks: user.weeks.map((w: { weekStart: string }) => ({ weekStart: w.weekStart, items: [{ goalId: ref, hours: 2, subGoal: 'Other work' }] })) }
      return { blocks: [{ goalId: ref, date: user.days[0].date, start: '8:00AM', minutes: 60 }] }
    }
    const proposal = await buildTimeboxProposal({
      data: input, level, anchor: '2027-01-01', goals: [...goals].reverse(),
      options: { ...defaultTimeboxOptions(input), monthMode: mode },
      apiKey: '', today: '2027-01-01', chat,
    })
    assert(prompts.length > 0)
    const expected = level === 'week' ? 'Finish slides' : 'Complete the presentation'
    assert.equal(prompts[0]!.user.goals[0].text, expected)
    assert.equal(prompts[0]!.user.goals[0].topPriority, 1)
    assert(prompts[0]!.system.includes('topPriority'))
    const items = proposal.blocks.length ? proposal.blocks.filter((b) => !b.habitId) : proposal.subGoals
    assert(items.some((b) => b.goalId === 'goal'), level + ' planned the first priority')
    const firstPlace = items.find((b) => b.goalId === 'goal')!.placeId
    assert.equal(firstPlace, level === 'week' ? 'office' : 'home')
    if (!capacity && level === 'week') {
      assert.equal(proposal.blocks[0]!.title, expected)
      assert(proposal.blocks.some((b) => b.title === 'Draw a diagram' && b.placeId === 'home'))
    }
  }
}
assert.equal(data.months['2027-01']!.goals.find((g) => g.id === 'goal')!.placeId, 'office')

const duplicate = setPeriodPriorities(data, 'week', '2027-01-01', [
  { id: 'a', text: 'First step', done: false, goalId: 'goal' },
  { id: 'b', text: 'Second step', done: false, goalId: 'goal', placeId: 'home' },
  null,
])
const duplicatePlan = await buildTimeboxProposal({
  data: duplicate, level: 'week', anchor: '2027-01-01',
  goals: goalsForLevel(duplicate, 'week', '2027-01-01').filter((g) => g.topPriority !== undefined),
  options: defaultTimeboxOptions(duplicate), apiKey: 'mock', today: '2027-01-01',
  chat: async () => { throw new Error('mock should not call chat') },
})
assert(duplicatePlan.blocks.some((b) => b.title === 'Second step' && b.goalId === 'goal' && b.placeId === 'home'))
console.log('period priorities unit tests passed')
