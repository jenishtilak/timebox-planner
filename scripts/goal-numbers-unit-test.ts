import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { sanitizePlanner } from '../src/storage.ts'
import { carryUnfinished } from '../src/model.ts'
import {
  applyCloudGoalNumberBook, assignGoalNumbers, blockGoalId, cloudGoalNumbers,
  goalNumber, nextChildNumbers, reconcileGoalNumbers, sanitizeGoalNumbers,
} from '../src/goalNumbers.ts'
import { withGoalNumberPrompt } from '../src/goalNumberPrompts.ts'
import { buildTimeboxProposal, defaultTimeboxOptions, goalsForLevel } from '../src/aiTimebox.ts'
import type { PlannerData } from '../src/types.ts'

function legacy(): PlannerData {
  const d = defaultData()
  d.habits = []
  d.years['2027'] = { year: '2027', goals: [
    { id: 'year', text: 'Launch the school program', done: false },
    { id: 'second', text: 'Read more books', done: false },
  ] }
  d.months['2027-01'] = { month: '2027-01', goals: [
    { id: 'month', text: 'Visit schools', done: false, parentId: 'year' },
  ] }
  d.weeks['2026-12-28'] = {
    weekStart: '2026-12-28', reviewWell: '', reviewImprove: '',
    goals: [{ id: 'early', text: 'Finish December notes', done: false }],
  }
  d.weeks['2027-01-04'] = {
    weekStart: '2027-01-04', reviewWell: '', reviewImprove: '',
    goals: [{ id: 'week', text: 'Call principals', done: false, parentId: 'month' }],
  }
  d.days['2027-01-04'] = { ...emptyDay('2027-01-04'), dump: [
    { id: 'dump', text: 'Prepare questions', done: false, parentId: 'year' },
    { id: 'deep', text: 'Find contact details', done: false, parentId: 'week' },
    { id: 'ordinary', text: 'Buy groceries', done: false },
  ] }
  return d
}

// Backfill follows chronological periods and stored order, placing parents before children.
const original = legacy()
const data = assignGoalNumbers(sanitizePlanner(original)!)
assert.equal(goalNumber(data, 'early'), 'G1')
assert.equal(goalNumber(data, 'year'), 'G2')
assert.equal(goalNumber(data, 'second'), 'G3')
assert.equal(goalNumber(data, 'month'), 'G2.1')
assert.equal(goalNumber(data, 'week'), 'G2.1.1')
assert.equal(goalNumber(data, 'deep'), 'G2.1.1.1')
assert.equal(goalNumber(data, 'dump'), 'G2.2')
assert.equal(goalNumber(data, 'ordinary'), undefined)
assert.equal(original.goalNumbers, undefined)
assert.equal(assignGoalNumbers(data), data)

// Persisted numbers survive reload.
const reloaded = assignGoalNumbers(sanitizePlanner(JSON.parse(JSON.stringify(data)))!)
assert.deepEqual(reloaded.goalNumbers, data.goalNumbers)

// Explicit creation timestamps take precedence during the initial migration.
const timed = defaultData()
timed.years['2026'] = { year: '2026', goals: [{ id: 'later', text: 'Created later', done: false, createdAt: 200 }] }
timed.months['2027-01'] = { month: '2027-01', goals: [{ id: 'first', text: 'Created first', done: false, createdAt: 100 }] }
const timedResult = assignGoalNumbers(sanitizePlanner(timed)!)
assert.equal(goalNumber(timedResult, 'first'), 'G1')
assert.equal(goalNumber(timedResult, 'later'), 'G2')

// Children stored before their parents still receive hierarchical numbers.
const reversed = defaultData()
reversed.months['2026-12'] = { month: '2026-12', goals: [{ id: 'child', text: 'Child', done: false, parentId: 'parent' }] }
reversed.years['2027'] = { year: '2027', goals: [{ id: 'parent', text: 'Parent', done: false }] }
const reversedResult = assignGoalNumbers(reversed)
assert.equal(goalNumber(reversedResult, 'parent'), 'G1')
assert.equal(goalNumber(reversedResult, 'child'), 'G1.1')

// Deleting the latest root and latest child never frees their numbers.
let changed = structuredClone(data)
changed.years['2027']!.goals = changed.years['2027']!.goals.filter(g => g.id !== 'second')
changed.days['2027-01-04']!.dump = changed.days['2027-01-04']!.dump.filter(d => d.id !== 'dump')
changed = assignGoalNumbers(changed, data.goalNumbers)
changed = assignGoalNumbers(sanitizePlanner(JSON.parse(JSON.stringify(changed)))!)
assert.deepEqual(nextChildNumbers(changed, 'year', ['a', 'b']), { a: 'G2.3', b: 'G2.4' })
changed.years['2027']!.goals.push({ id: 'new', text: 'New goal', done: false })
changed.months['2027-01']!.goals.push({ id: 'new-child', text: 'New child', done: false, parentId: 'year' })
changed = assignGoalNumbers(changed, changed.goalNumbers)
assert.equal(goalNumber(changed, 'new'), 'G4')
assert.equal(goalNumber(changed, 'new-child'), 'G2.3')

// Undo restores the original number and keeps counters; reparenting doesn't renumber.
const undone = assignGoalNumbers(structuredClone(data), changed.goalNumbers)
assert.equal(goalNumber(undone, 'second'), 'G3')
assert.equal(undone.goalNumbers!.counter, 4)
const moved = structuredClone(changed)
moved.months['2027-01']!.goals[0]!.parentId = 'new'
assert.equal(goalNumber(assignGoalNumbers(moved, changed.goalNumbers), 'month'), 'G2.1')

// Deleted parents remain available for children.
const orphaned = structuredClone(changed)
orphaned.years['2027']!.goals = orphaned.years['2027']!.goals.filter(g => g.id !== 'year')
orphaned.months['2027-01']!.goals.push({ id: 'orphan', text: 'Another child', done: false, parentId: 'year' })
assert.equal(goalNumber(assignGoalNumbers(orphaned, changed.goalNumbers), 'orphan'), 'G2.4')

// Carrying a brain-dump sub-goal keeps its number.
const carried = carryUnfinished(data, '2027-01-04').data
const carriedNumbered = assignGoalNumbers(carried, data.goalNumbers)
const copy = carriedNumbered.days['2027-01-05']!.dump.find(d => d.text === 'Prepare questions')!
assert.equal(goalNumber(carriedNumbered, copy.id), 'G2.2')

// Cycles in imported data cannot cause infinite recursion.
const cyclic = defaultData()
cyclic.years['2027'] = { year: '2027', goals: [
  { id: 'a', text: 'A', done: false, parentId: 'b' },
  { id: 'b', text: 'B', done: false, parentId: 'a' },
] }
const cycle = assignGoalNumbers(cyclic)
assert(goalNumber(cycle, 'a') && goalNumber(cycle, 'b'))
assert.notEqual(goalNumber(cycle, 'a'), goalNumber(cycle, 'b'))

// Two devices backfill the same legacy data identically.
const deviceA = assignGoalNumbers(legacy())
const deviceB = assignGoalNumbers(legacy())
let cloud = reconcileGoalNumbers(undefined, deviceA.goalNumbers, deviceA)
let a = applyCloudGoalNumberBook(deviceA, cloud, 'user')
cloud = reconcileGoalNumbers(cloud, deviceB.goalNumbers, deviceB)
let b = applyCloudGoalNumberBook(deviceB, cloud, 'user')
assert.deepEqual(cloudGoalNumbers(a.goalNumbers!), cloudGoalNumbers(b.goalNumbers!))

// Offline devices create different goals and temporarily choose the same number.
a = structuredClone(a)
b = structuredClone(b)
const aBefore = a.goalNumbers
a.years['2027']!.goals.push({ id: 'device-a', text: 'From device A', done: false })
a = assignGoalNumbers(a, aBefore)
const bBefore = b.goalNumbers
b.years['2027']!.goals.push({ id: 'device-b', text: 'From device B', done: false })
b.months['2027-01']!.goals.push({ id: 'child-b', text: 'Child from B', done: false, parentId: 'device-b' })
b = assignGoalNumbers(b, bBefore)
assert.equal(goalNumber(a, 'device-a'), 'G4')
assert.equal(goalNumber(b, 'device-b'), 'G4')

cloud = reconcileGoalNumbers(cloud, a.goalNumbers, a)
a = applyCloudGoalNumberBook(a, cloud, 'user')
cloud = reconcileGoalNumbers(cloud, b.goalNumbers, b)
b = applyCloudGoalNumberBook(b, cloud, 'user')
a = applyCloudGoalNumberBook(a, cloud, 'user')
assert.equal(goalNumber(a, 'device-a'), 'G4')
assert.equal(goalNumber(b, 'device-b'), 'G5')
assert.equal(goalNumber(b, 'child-b'), 'G5.1')
assert.equal(goalNumber(a, 'device-b'), 'G5')
assert.deepEqual(cloudGoalNumbers(a.goalNumbers!), cloudGoalNumbers(b.goalNumbers!))
const primary = Object.values(cloud.entries).filter(e => !e.alias).map(e => e.code)
assert.equal(new Set(primary).size, primary.length)

// Deleted cloud goals stay reserved for a fresh device.
const deletedCloud = structuredClone(a)
deletedCloud.years['2027']!.goals = deletedCloud.years['2027']!.goals.filter(g => g.id !== 'device-b')
cloud = reconcileGoalNumbers(cloud, deletedCloud.goalNumbers, deletedCloud)
const fresh = defaultData()
fresh.years['2027'] = { year: '2027', goals: [{ id: 'fresh', text: 'Fresh goal', done: false }] }
cloud = reconcileGoalNumbers(cloud, undefined, fresh)
assert.equal(cloud.entries.fresh!.code, 'G6')

// A stale local planner record doesn't overwrite the current registry.
assert.equal(goalNumber(assignGoalNumbers(sanitizePlanner(original)!, b.goalNumbers), 'device-b'), 'G5')

assert.equal(sanitizeGoalNumbers(null), undefined)
assert.equal(blockGoalId(data, { goalId: 'week' }), 'week')
assert.equal(blockGoalId(data, { sourceKind: 'dump', sourceId: 'dump' }), 'dump')

// AI prompts contain permanent numbers separately from temporary scheduling IDs.
const enriched = withGoalNumberPrompt(data, [
  { role: 'system', content: 'Break down this goal.' },
  { role: 'user', content: JSON.stringify({ goal: 'Visit schools' }) },
])
assert(JSON.stringify(enriched).includes('G2.1'))
assert.deepEqual(withGoalNumberPrompt(data, enriched), enriched)

let prompt = ''
await buildTimeboxProposal({
  data, level: 'week', anchor: '2027-01-04',
  goals: goalsForLevel(data, 'week', '2027-01-04'),
  options: defaultTimeboxOptions(data), apiKey: '', today: '2027-01-04',
  chat: async messages => {
    prompt += messages.map(m => m.content).join('\n')
    const user = JSON.parse(messages.find(m => m.role === 'user')!.content)
    return { blocks: [{ goalId: user.goals[0].goalId, date: '2027-01-04', start: '10:00', minutes: 60 }] }
  },
})
assert(prompt.includes('"goalNumber":"G2"'), prompt)
assert(prompt.includes('"number":"G2.1.1"'), prompt)
assert(prompt.includes('"goalId":"g1"'))
console.log('goal numbers unit tests passed')
