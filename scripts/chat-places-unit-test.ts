import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { suggestGoalBreakdown } from '../src/aiBreakdown.ts'
import { suggestHabitPlan } from '../src/aiHabitPlan.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel, type TimeboxLevel } from '../src/aiTimebox.ts'
import { dailyTravelMinutes, mergePlaces, plainBlocks, travelTransitions, withTravel } from '../src/places.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { plannerFromRecords, recordsFromData } from '../src/sync/records.ts'
import { planReschedule } from '../src/reschedule.ts'
import type { TimeBlock } from '../src/types.ts'

const date = '2027-01-04'
const data = defaultData()
data.habits = [{ id: 'h1', name: 'Read', durationMinutes: 30, preferredTime: 'morning', placeId: 'home' }]
const parent = {
  id: 'g1', text: 'Launch Study Buddy', done: false, brief: 'Sell to private schools.',
  placeId: 'office',
  chat: [
    { role: 'user' as const, text: 'Start only with schools in Madurai and spend at most two hours a week.', at: '2027-01-01T00:00:00Z' },
    { role: 'assistant' as const, text: 'We can begin with a small Madurai pilot.', at: '2027-01-01T00:01:00Z' },
  ],
}
data.months['2027-01'] = { month: '2027-01', goals: [parent] }

let requests: any[] = []
let answer: unknown = { subgoals: [{ text: 'List Madurai schools', estimatedHours: 2 }] }
const originalFetch = globalThis.fetch
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  requests.push(JSON.parse(String(init?.body)))
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 })
}) as typeof fetch

try {
  const noChat = { ...parent, chat: undefined }
  const plain = await suggestGoalBreakdown(data, 'month', noChat, date, '')
  const first = requests[0].messages
  await suggestGoalBreakdown(data, 'month', { ...parent, chat: [] }, date, '')
  assert.deepEqual(requests[1].messages, first)
  assert.equal(plain.chatMessages, undefined)
  assert.equal(JSON.parse(first[1].content).goalChat, undefined)

  requests = []
  const result = await suggestGoalBreakdown(data, 'month', parent, date, '')
  assert.equal(result.chatMessages, 2)
  assert.match(requests[0].messages[1].content, /Madurai/)
  assert.match(requests[0].messages[0].content, /Sell to private schools/)

  const huge = { ...parent, chat: Array.from({ length: 40 }, (_, i) => ({
    role: 'user' as const, at: String(i), text: 'Message ' + i + ' ' + 'தமிழ் details '.repeat(300),
  })) }
  requests = []
  await suggestGoalBreakdown(data, 'month', huge, date, '')
  assert(Buffer.byteLength(JSON.stringify(requests[0])) < 64000)
  assert.match(requests[0].messages[1].content, /Message 39/)

  const mock = await suggestGoalBreakdown(data, 'month', parent, date, 'mock')
  assert.match(mock.items[0].text, /Madurai/)

  answer = {
    tweaks: [{ habitId: 'h1', durationMinutes: 60, preferredTime: '8:30', weekdays: [1, 2] }],
    newHabits: [{ name: 'Stretch', durationMinutes: 30, preferredTime: 'evening' }],
  }
  requests = []
  const habits = await suggestHabitPlan(data, date, '')
  assert.equal(habits.length, 1)
  assert.equal(habits[0].habitId, 'h1')
  assert.equal(habits[0].preferredTime, '08:30')
  assert.match(requests[0].messages[0].content, /Plan ONLY the existing habits/)
  const more = await suggestHabitPlan(data, date, '', { suggestNew: true })
  assert.equal(more.filter(h => !h.habitId).length, 1)

  const legacy = withTravel(data)
  assert.equal(legacy, data)

  const block = (id: string, startMinutes: number, durationMinutes: number, placeId?: string): TimeBlock =>
    ({ id, title: id, startMinutes, durationMinutes, color: 'ink', done: false, priority: false, ...(placeId ? { placeId } : {}) })
  data.places = {
    items: [{ id: 'home', name: 'Home' }, { id: 'office', name: 'Office' }, { id: 'gym', name: 'Gym' }],
    routes: [{ from: 'home', to: 'office', minutes: 20 }],
    defaultMinutes: 30, updatedAt: 1,
  }
  data.days[date] = { ...emptyDay(date), blocks: [
    block('a', 540, 60, 'home'), block('b', 720, 60, 'office'), block('c', 780, 60, 'office'), block('d', 840, 60, 'gym'),
  ] }
  const traveled = withTravel(structuredClone(data))
  const auto = traveled.days[date].blocks.filter(b => b.travel)
  assert.equal(auto.length, 1)
  assert.equal(auto[0].startMinutes, 700)
  assert.equal(auto[0].durationMinutes, 20)
  assert.equal(auto[0].categoryId, 'travel')
  assert.equal(dailyTravelMinutes(traveled, date), 20)
  assert.equal(travelTransitions(traveled, traveled.days[date].blocks).filter(t => t.start === null).length, 1)
  assert.deepEqual(withTravel(traveled), traveled)

  const inherited = structuredClone(data)
  inherited.days[date].blocks = [block('a', 540, 60, 'home'), { ...block('b', 720, 60), goalId: 'g1' }]
  assert.equal(dailyTravelMinutes(withTravel(inherited), date), 20)
  inherited.days[date].blocks[1].placeId = 'home'
  assert.equal(plainBlocks(withTravel(withTravel(inherited), withTravel(inherited)).days[date].blocks).length, 2)
  assert.equal(dailyTravelMinutes(withTravel(inherited), date), 0)

  const sanitized = sanitizePlanner(JSON.parse(JSON.stringify(traveled)))!
  assert.deepEqual(sanitized.places, traveled.places)
  assert.deepEqual(sanitized.days[date].blocks, traveled.days[date].blocks)
  const restored = plannerFromRecords(recordsFromData(traveled, {}, 10), '').data
  assert.deepEqual(restored.places, traveled.places)

  const other = structuredClone(sanitized)
  other.places!.items.push({ id: 'library', name: 'Library' })
  other.places!.updatedAt = 2
  const merged = mergePlanners(traveled, other, new Set(['places', 'day:' + date]))
  assert(merged.places!.items.some(p => p.id === 'library'))
  assert.equal(merged.days[date].blocks.filter(b => b.travel).length, 1)

  const removed = { ...other.places!, items: other.places!.items.filter(p => p.id !== 'gym'), deleted: ['gym'], updatedAt: 3 }
  assert(!mergePlaces(traveled.places, removed)!.items.some(p => p.id === 'gym'))

  for (const [level, mode] of [['day', 'full'], ['week', 'full'], ['month', 'full'], ['month', 'rough']] as Array<[TimeboxLevel, 'full' | 'rough']>) {
    const prompts: string[] = []
    const proposal = await buildTimeboxProposal({
      data: traveled, level, anchor: date, goals: goalsForLevel(traveled, level, date),
      options: { ...defaultTimeboxOptions(traveled), monthMode: mode }, apiKey: '', today: date,
      chat: async messages => {
        prompts.push(JSON.stringify(messages))
        const user = JSON.parse(messages.find(m => m.role === 'user')!.content)
        if (user.weeks) return { weeks: user.weeks.map((w: any) => ({ weekStart: w.weekStart, items: [{ goalId: 'g1', hours: 2, subGoal: 'Pilot' }] })) }
        if (user.date) return { blocks: [{ goalId: 'g1', start: '10:00', minutes: 60 }] }
        return { blocks: user.days.map((d: any) => ({ goalId: 'g1', date: d.date, start: '10:00', minutes: 60 })) }
      },
    })
    assert(prompts.length > 0)
    assert(prompts.every(p => p.includes('Madurai') && p.includes('Office')), level + ' context')
    for (const d of new Set(proposal.blocks.map(b => b.date))) {
      const added = proposal.blocks.filter(b => b.date === d)
      const combined = [...plainBlocks(traveled.days[d]?.blocks ?? []), ...added.map(b => ({ ...b, id: b.key }))]
      assert(travelTransitions(traveled, combined).every((t, i, all) => {
        return t.start !== null || travelTransitions(traveled, traveled.days[d]?.blocks ?? []).some(old => old.key === t.key && old.start === null)
      }), level + ' missing travel on ' + d)
      for (const b of added) assert.equal(b.placeId, b.habitId ? 'home' : 'office')
    }
    if (level === 'month' && mode === 'rough') assert(proposal.subGoals.every(g => g.placeId === 'office'))
  }

  const missedDate = '2027-01-03'
  const missed = block('missed', 600, 60, 'office')
  const moves = planReschedule(traveled, [{ date: missedDate, block: missed, priority: 'high' }], [], new Date(2027, 0, 4, 5, 0))
  assert(moves.every(m => !String(m).includes('travel-2027')))
  assert(moves.length > 0)
  console.log('chat and places unit tests passed')
} finally {
  globalThis.fetch = originalFetch
}
