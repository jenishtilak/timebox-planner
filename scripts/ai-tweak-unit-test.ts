import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { defaultTimeboxOptions } from '../src/aiTimebox.ts'
import { diffTweaks, groupItems, mergeTweak, revisePreview, ungroup, type TweakContext } from '../src/aiTweak.ts'

const data = defaultData()
data.habits = []; data.recurring = []; data.days = {}; data.weeks = {}; data.months = {}; data.years = {}
delete data.settings.monthlyCapacity
delete data.settings.weeklyCapacity
data.settings.dayStartMinutes = 8 * 60
data.settings.dayEndMinutes = 21 * 60
data.months['2027-01'] = { month: '2027-01', goals: [{ id: 'fitness', text: 'Fitness', done: false }] }
const days = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-09']
data.settings.skipDays = { '2027-01-06': 'sick' }
const now = new Date(2027, 0, 4, 7, 0)
const options = defaultTimeboxOptions(data)
const ctx: TweakContext = { kind: 'timebox', data, now, options, level: 'week', allowed: { blocks: days } }
const current = groupItems('blocks', [
  { key: 'gym', title: 'Gym', date: days[0], startMinutes: 600, durationMinutes: 60, goalId: 'fitness', color: 'sage', priority: 'medium', include: true },
  { key: 'read', title: 'Reading', date: days[3], startMinutes: 660, durationMinutes: 30, goalId: 'fitness', color: 'sage', priority: 'low', include: true },
  { key: 'write', title: 'Writing', date: days[0], startMinutes: 840, durationMinutes: 60, goalId: 'fitness', color: 'sage', priority: 'low', include: true },
])
const snapshot = structuredClone({ data, current })

const first = await revisePreview({ current, request: 'move gym to evening, drop Saturday', history: [], context: ctx, apiKey: 'mock', groups: ['blocks'] })
assert.equal(first.items.length, 2)
assert.equal(first.items.find((i) => i.ref === 'blocks:gym')!.value.startMinutes, 18 * 60)
assert.deepEqual(first.items.find((i) => i.ref === 'blocks:write'), current[2])
assert.deepEqual(Object.fromEntries(first.changes.map((c) => [c.ref, c.kind])), { 'blocks:gym': 'moved', 'blocks:read': 'removed' })

const second = await revisePreview({
  current: first.items, request: 'add Stretching', groups: ['blocks'], context: ctx, apiKey: 'mock',
  history: [{ role: 'user', text: 'move gym to evening' }, { role: 'assistant', text: first.summary }],
})
assert.equal(second.items.length, 3)
assert.equal(second.changes[0]!.kind, 'added')
assert.equal(second.items.find((i) => i.ref === 'blocks:gym')!.value.startMinutes, 18 * 60)
assert.deepEqual({ data, current }, snapshot)

// A conflicting request is relocated within the same day.
const conflict = await revisePreview({
  current, request: 'move writing', history: [{ role: 'user', text: 'Keep Tuesday free' }], context: ctx, apiKey: '', groups: ['blocks'],
  chat: async (messages) => {
    const payload = JSON.parse(messages[1]!.content)
    assert.equal(payload.conversation[0].text, 'Keep Tuesday free')
    assert.equal(payload.currentProposal.length, 3)
    assert.equal(payload.constraints.days.find((d: { date: string }) => d.date === days[2]).skipped, true)
    return { changes: [{ ref: 'blocks:write', set: { startMinutes: 600 } }] }
  },
})
// Conversation transmission is checked below.
assert.notEqual(conflict.items.find((i) => i.ref === 'blocks:write')!.value.startMinutes, 600)

let sent = false
await revisePreview({
  current, request: 'shorten writing', history: [{ role: 'user', text: 'Keep Tuesday free' }], context: ctx, apiKey: '',
  chat: async (messages) => {
    sent = true
    assert.equal(JSON.parse(messages[1]!.content).conversation[0].text, 'Keep Tuesday free')
    return { changes: [{ ref: 'blocks:write', set: { durationMinutes: 30 } }] }
  },
})
assert(sent)

const call = async (patch: unknown, items = current, context = ctx) =>
  revisePreview({ current: items, request: 'change', history: [], context, apiKey: '', groups: ['blocks'], chat: async () => patch })
await assert.rejects(call({ changes: [{ ref: 'blocks:gym', set: { date: days[2] } }] }), /skip day/)
await assert.rejects(call({ changes: [{ ref: 'blocks:gym', set: { date: '2027-01-20' } }] }), /available dates/)
await assert.rejects(call({ changes: [{ ref: 'blocks:gym', set: { hierarchyDays: [] } }] }), /does not support/)
await assert.rejects(call({ remove: ['blocks:missing'] }), /not in this preview/)
await assert.rejects(call({ changes: [{ ref: 'blocks:gym', set: { durationMinutes: 360 } }] }), /daily planning limit/)

const limited = structuredClone(data)
limited.settings.monthlyCapacity = { hours: 1, categories: {} }
await assert.rejects(call({ changes: [{ ref: 'blocks:read', set: { durationMinutes: 60 } }] }, current, { ...ctx, data: limited }), /monthly capacity/)

const restricted = current.map((i) => i.ref === 'blocks:gym' ? { ...i, value: { ...i.value, hierarchyDays: [days[0]] } } : i)
await assert.rejects(call({ changes: [{ ref: 'blocks:gym', set: { date: days[1] } }] }, restricted), /priority hierarchy/)

const past = await call({ changes: [{ ref: 'blocks:gym', set: { startMinutes: 540 } }] }, current, { ...ctx, now: new Date(2027, 0, 4, 12, 0) })
assert(Number(past.items.find((i) => i.ref === 'blocks:gym')!.value.startMinutes) >= 720)

data.days[days[1]!] = { ...emptyDay(days[1]!), blocks: [{ id: 'busy', title: 'Existing meeting', startMinutes: 600, durationMinutes: 60, color: 'sage', done: false, priority: false }] }
const occupied = await call({ changes: [{ ref: 'blocks:gym', set: { date: days[1] } }] })
assert.notEqual(occupied.items.find((i) => i.ref === 'blocks:gym')!.value.startMinutes, 600)

// Other preview types use the same revision engine.
const list = groupItems('list', [{ key: 'a', text: 'Outline' }, { key: 'b', text: 'Draft' }])
const renamed = await revisePreview({ current: list, request: 'rename Draft to Final draft', history: [], context: { kind: 'list', data, now }, apiKey: 'mock' })
assert.equal(renamed.items[1]!.value.text, 'Final draft')
assert.equal(renamed.changes[0]!.kind, 'changed')
const ordered = mergeTweak(list, { order: ['list:b', 'list:a'] }, ['list'])
assert.deepEqual(ungroup<{ text: string }>('list', ordered).map((i) => i.text), ['Draft', 'Outline'])
assert(diffTweaks(list, ordered).every((c) => c.kind === 'moved'))
assert.throws(() => mergeTweak(list, { add: [{ group: 'blocks', set: { title: 'No' } }] }, ['list']), /cannot be added/)

const habits = groupItems('habits', [{ key: 'h', name: 'Exercise', durationMinutes: 30, preferredTime: 'morning', weekdays: [1, 3, 6], include: true }])
const revisedHabits = await revisePreview({ current: habits, request: 'move exercise to evening, drop Saturday', history: [], context: { kind: 'habits', data, now }, apiKey: 'mock' })
assert.equal(revisedHabits.items[0]!.value.preferredTime, 'evening')
assert.deepEqual(revisedHabits.items[0]!.value.weekdays, [1, 3])
console.log('AI preview revision unit tests passed')
