import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { sanitizePlanner } from '../src/storage.ts'
import {
  choosePlaceAt, dayPlacesMap, dumpPlaces, isAutoTravel, migratePlaces, ownPlaces,
  resolver, setPlaces, travelTransitions, withTravel,
} from '../src/places.ts'
import { periodPriorityPlaces } from '../src/periodPriorities.ts'
import { plannerFromRecords, recordsFromData, stampLocalChanges } from '../src/sync/records.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel } from '../src/aiTimebox.ts'
import { reserveHabits } from '../src/habitSchedule.ts'
import { goalPortable, habitPortable } from '../src/trips.ts'
import type { PlannerData, TimeBlock, Trip } from '../src/types.ts'

const date = '2027-01-04'
function box(id: string, startMinutes: number, extra: Partial<TimeBlock> = {}): TimeBlock {
  return { id, title: id, startMinutes, durationMinutes: 60, color: 'ink', done: false, priority: false, ...extra }
}

function fixture(): PlannerData {
  const data = defaultData()
  data.settings.dayStartMinutes = 480
  data.settings.dayEndMinutes = 1320
  data.places = {
    items: [
      { id: 'home', name: 'Home' },
      { id: 'office', name: 'Office' },
      { id: 'library', name: 'Library' },
      { id: 'school', name: 'School' },
    ],
    routes: [
      { from: 'home', to: 'office', minutes: 30 },
      { from: 'home', to: 'library', minutes: 20 },
      { from: 'office', to: 'library', minutes: 10 },
      { from: 'home', to: 'school', minutes: 30 },
      { from: 'office', to: 'school', minutes: 30 },
      { from: 'library', to: 'school', minutes: 30 },
    ],
    defaultMinutes: 30,
    updatedAt: 1,
  }
  data.years = { '2027': { year: '2027', goals: [{ id: 'year', text: 'Annual work', done: false, placeId: 'home' }] } }
  data.months = { '2027-01': { month: '2027-01', goals: [{ id: 'month', text: 'Monthly work', done: false, parentId: 'year', placeId: 'office' }] } }
  data.weeks = { [date]: {
    weekStart: date, reviewWell: '', reviewImprove: '',
    goals: [{ id: 'week', text: 'Weekly work', done: false, parentId: 'month', placeId: 'library' }],
    priorities: [{ id: 'p', text: 'Priority work', done: false, placeId: 'school' }, null, null],
  } }
  data.habits = [{ id: 'habit', name: 'Read a book', durationMinutes: 30, placeId: 'school' }]
  data.days = { [date]: {
    ...emptyDay(date),
    dump: [{ id: 'dump', text: 'Daily work', done: false, parentId: 'week', placeId: 'home' }],
    blocks: [box('fixed', 480, { placeId: 'office' })],
  } }
  return data
}

// Legacy single places migrate on every supported item and survive sync.
{
  const legacy = fixture()
  const migrated = sanitizePlanner(legacy)!
  assert.deepEqual(migrated.years['2027']!.goals[0]!.placeIds, ['home'])
  assert.deepEqual(migrated.months['2027-01']!.goals[0]!.placeIds, ['office'])
  assert.deepEqual(migrated.weeks[date]!.goals[0]!.placeIds, ['library'])
  assert.deepEqual(migrated.weeks[date]!.priorities![0]!.placeIds, ['school'])
  assert.deepEqual(migrated.habits[0]!.placeIds, ['school'])
  assert.deepEqual(migrated.days[date]!.dump[0]!.placeIds, ['home'])
  assert.equal(migrated.days[date]!.blocks[0]!.placeId, 'office')
  assert.equal('placeIds' in migrated.days[date]!.blocks[0]!, false)
  assert.equal(legacy.habits[0]!.placeIds, undefined)
  assert.equal(migratePlaces(migrated), migrated)
  const stamps = stampLocalChanges(defaultData(), legacy, {}, 100)
  const restored = plannerFromRecords(recordsFromData(legacy, stamps, 100), '').data
  assert.deepEqual(restored.habits[0]!.placeIds, ['school'])
}

function multi(): PlannerData {
  const data = migratePlaces(fixture())
  data.years['2027']!.goals[0] = setPlaces(data.years['2027']!.goals[0]!, ['home', 'office', 'library'])
  data.months['2027-01']!.goals[0] = setPlaces(data.months['2027-01']!.goals[0]!, [])
  data.weeks[date]!.goals[0] = setPlaces(data.weeks[date]!.goals[0]!, [])
  data.days[date]!.dump[0] = setPlaces(data.days[date]!.dump[0]!, [])
  data.habits[0] = setPlaces(data.habits[0]!, ['home', 'office'])
  data.weeks[date]!.priorities![0] = setPlaces(data.weeks[date]!.priorities![0]!, ['school', 'office'])
  return data
}

// Multiple places persist, and sub-goals inherit all parent places unless overridden.
{
  let data = sanitizePlanner(JSON.parse(JSON.stringify(multi())))!
  let r = resolver(data)
  assert.deepEqual(r.goalPlaces('year'), ['home', 'office', 'library'])
  assert.deepEqual(r.goalPlaces('month'), ['home', 'office', 'library'])
  assert.deepEqual(r.goalPlaces('week'), ['home', 'office', 'library'])
  assert.deepEqual(dumpPlaces(data, data.days[date]!.dump[0]!), ['home', 'office', 'library'])
  assert.deepEqual(r.habitPlaces('habit'), ['home', 'office'])
  assert.deepEqual(periodPriorityPlaces(data, data.weeks[date]!.priorities![0]!), ['school', 'office'])
  const stamps = stampLocalChanges(defaultData(), data, {}, 100)
  const restored = plannerFromRecords(recordsFromData(data, stamps, 100), '').data
  assert.deepEqual(resolver(restored).goalPlaces('year'), ['home', 'office', 'library'])

  data.months['2027-01']!.goals[0] = setPlaces(data.months['2027-01']!.goals[0]!, ['school', 'library'])
  data = { ...data }
  r = resolver(data)
  assert.deepEqual(r.goalPlaces('week'), ['school', 'library'])

  data.years['2027']!.goals[0]!.parentId = 'week'
  data.years['2027']!.goals[0] = setPlaces(data.years['2027']!.goals[0]!, [])
  data.months['2027-01']!.goals[0] = setPlaces(data.months['2027-01']!.goals[0]!, [])
  assert.deepEqual(resolver({ ...data }).goalPlaces('week'), [])

  assert.deepEqual(ownPlaces({ placeId: 'home', placeIds: ['home', 'home', 'office'] }), ['home', 'office'])
  assert.deepEqual(ownPlaces({ placeId: 'library', placeIds: ['home', 'office'] }), ['library'])
  const dirty = multi() as unknown as { habits: Array<Record<string, unknown>> }
  dirty.habits[0]!.placeIds = ['home', 42, '', 'home', 'office']
  assert.deepEqual(sanitizePlanner(dirty)!.habits[0]!.placeIds, ['home', 'office'])
}

// Travel uses the time box's own place; flexible boxes choose a nearby allowed place.
{
  const data = multi()
  data.days[date]!.blocks = [
    box('first', 480, { placeId: 'office' }),
    box('flexible', 540, { goalId: 'week' }),
    box('same', 600, { placeId: 'office' }),
    box('explicit', 690, { goalId: 'week', placeId: 'home' }),
    box('habit-box', 780, { habitId: 'habit', placeId: 'home' }),
  ]
  const blocks = data.days[date]!.blocks
  const map = dayPlacesMap(data, blocks)
  assert.deepEqual(blocks.map((b) => map.get(b)), ['office', 'office', 'office', 'home', 'home'])
  const transitions = travelTransitions(data, blocks)
  assert.deepEqual(transitions.map((t) => [t.from, t.to, t.minutes]), [['office', 'home', 30]])
  const travelled = withTravel(data)
  assert.equal(travelled.days[date]!.blocks.filter(isAutoTravel).length, 1)
  assert.equal(choosePlaceAt(data, ['library', 'home'], date, 840, 30), 'home')

  data.places!.items = data.places!.items.map((p) => p.id === 'office' ? { ...p, name: 'Main office' } : p)
  assert.deepEqual(resolver(data).goalPlaces('year'), ['home', 'office', 'library'])
  data.places!.items = data.places!.items.filter((p) => p.id !== 'home')
  assert.deepEqual(resolver({ ...data }).goalPlaces('year'), ['office', 'library'])
}

// A trip destination is usable when it matches any of the item's places.
{
  const data = multi()
  const trip = { id: 'trip', to: 'Library', goalIds: [] } as unknown as Trip
  assert.equal(goalPortable(data, 'week', trip), true)
  assert.equal(habitPortable(data, 'habit', { ...trip, to: 'Office' }), true)
  data.habits[0]!.name = 'Boxing'
  assert.equal(habitPortable(data, 'habit', { ...trip, to: 'School' }), false)
}

// AI planning receives every place and assigns one suitable place to each box.
{
  const data = multi()
  data.habits = []
  data.weeks[date]!.priorities = [null, null, null]
  for (const level of ['day', 'week', 'month'] as const) {
    const input = structuredClone(data)
    const anchor = level === 'month' ? '2027-01-01' : date
    input.days[date]!.blocks = [box('first', 480, { placeId: 'library' })]
    const goals = goalsForLevel(input, level, anchor).filter((g) => !g.done)
    assert(goals.length > 0, level)
    const prompts: Array<Record<string, any>> = []
    const proposal = await buildTimeboxProposal({
      data: input, level, anchor, goals,
      options: { ...defaultTimeboxOptions(input), monthMode: 'full' },
      apiKey: '', today: '2027-01-01',
      chat: async (messages, _max, selected) => {
        const user = JSON.parse(messages.find((m) => m.role === 'user')!.content)
        prompts.push(user)
        const ref = selected![0]!.id
        if (user.weeks) return { weeks: user.weeks.map((w: { weekStart: string }) => ({ weekStart: w.weekStart, items: [{ goalId: ref, hours: 1, subGoal: 'Part of work' }] })) }
        return { blocks: [{ goalId: ref, date, start: '9:00AM', minutes: 60 }] }
      },
    })
    assert(prompts.some((p) => Array.isArray(p.goals) && p.goals.some((g: Record<string, unknown>) =>
      Array.isArray(g.places) && JSON.stringify(g.places) === JSON.stringify(['Home', 'Office', 'Library']))), level + ' prompt lists all places')
    const planned = proposal.blocks.filter((b) => !b.habitId)
    assert(planned.length > 0, level + ' creates a time box')
    for (const b of planned) {
      assert(['home', 'office', 'library'].includes(b.placeId!), level + ' assigns one allowed place')
      assert.equal('placeIds' in b, false)
    }
    if (level === 'day') assert.equal(planned[0]!.placeId, 'library')
    for (const sub of proposal.subGoals) assert.deepEqual(sub.placeIds, ['home', 'office', 'library'])
  }
}

// Priority overrides retain all of the priority's places.
{
  const data = multi()
  data.habits = []
  data.weeks[date]!.priorities![0] = {
    id: 'p', text: 'Priority work', done: false, goalId: 'week',
    placeId: 'school', placeIds: ['school', 'office'],
  }
  const goals = goalsForLevel(data, 'week', date).filter((g) => g.topPriority !== undefined)
  const proposal = await buildTimeboxProposal({
    data, level: 'week', anchor: date, goals,
    options: { ...defaultTimeboxOptions(data), monthMode: 'full' },
    apiKey: '', today: '2027-01-01',
    chat: async (_messages, _max, selected) => ({ blocks: [{ goalId: selected![0]!.id, date, start: '9:00AM', minutes: 60 }] }),
  })
  assert.equal(proposal.blocks[0]!.placeId, 'office')
}

// Habit scheduling selects a single place that avoids unnecessary travel.
{
  const data = multi()
  const reserved = reserveHabits(data, date)
  assert.equal(reserved.blocks.length, 1)
  assert.equal(reserved.blocks[0]!.placeId, 'office')
}

console.log('multiple places unit tests passed')
