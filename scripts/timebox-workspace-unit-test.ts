import { parentAllocations, allocationKey } from '../src/parentAllocation.ts'
import { revalidateWorkspacePlan, workspacePreviewData } from '../src/timeboxWorkspace.ts'
import assert from 'node:assert/strict'
import { defaultData, emptyDay, weekStartKey } from '../src/time.ts'
import type { PlannerData } from '../src/types.ts'
import { buildWorkspacePlan, applyWorkspacePlan, generateWorkspacePlan, workspaceCandidates, defaultWorkspaceSelection, workspaceTreeHours } from '../src/timeboxWorkspace.ts'
import { syncAutoPriorities } from '../src/autoPriorities.ts'
import { UndoHistory, applyHistory } from '../src/undoHistory.ts'

const now = new Date('2027-01-04T08:00:00')
const today = '2027-01-04'
function fixture(): PlannerData {
  const d = defaultData()
  d.habits = []; d.recurring = []
  d.years = { '2027': { year: '2027', goals: [{ id: 'y', text: 'Learn data science', done: false, targetMonth: '2027-03', estimatedHours: 12, brief: 'Focus on Python' }] } }
  return d
}
const goals = (d: PlannerData, level: 'months' | 'weeks') => Object.values(d[level]).flatMap((p) => p.goals)

// A new yearly goal cascades through months, weeks and days.
{
  const d = fixture()
  const original = JSON.stringify(d)
  const p = buildWorkspacePlan(d, { kind: 'today' }, ['y'], {}, now)
  const months = p.nodes.filter((n) => n.level === 'month')
  const weeks = p.nodes.filter((n) => n.level === 'week')
  assert.equal(months.length, 3)
  assert.deepEqual(months.map((n) => n.period), ['2027-01', '2027-02', '2027-03'])
  assert.equal(months.reduce((s, n) => s + n.minutes, 0), 720)
  assert.ok(weeks.length > 0)
  assert.ok(weeks.every((w) => months.find((m) => m.id === w.parent)?.period === '2027-01'))
  assert.ok(p.boxes.length > 0)
  assert.ok(p.boxes.every((b) => b.date === today && b.node === 'y'))
  const preview = parentAllocations(workspacePreviewData(d, p, now), now)
  assert.ok([...preview.byGoal.keys()].length > 0)
  assert.ok([...preview.byGoal.keys()].every((id) => weeks.some((w) => w.id === id)))
  assert.equal(JSON.stringify(d), original, 'preview must not change planner data')
  const applied = syncAutoPriorities(applyWorkspacePlan(d, p, now), { previous: d, today })
  assert.equal(goals(applied, 'months').length, 3)
  assert.ok(applied.months['2027-01']!.autoPriorities?.initialized)
  assert.ok(applied.months['2027-03']!.priorities?.some((x) => x?.autoGoalId) || applied.months['2027-03']!.priorityQueue?.some((x) => x.autoGoalId))
  assert.ok([...(applied.days[today]!.priorities ?? []), ...(applied.days[today]!.priorityQueue ?? [])].some((x) => x?.autoGoalId))
  assert.equal(workspaceTreeHours(p, 'y').allocated, 720)
  const history = new UndoHistory()
  history.record(d, applied, 'AI timebox applied', false)
  const undone = applyHistory(applied, history.past[0]!, 'undo')
  assert.equal(goals(undone, 'months').length, 0)
  assert.equal(undone.days[today]?.blocks.length ?? 0, 0)
  const redone = applyHistory(undone, history.past[0]!, 'redo')
  assert.equal(goals(redone, 'months').length, 3)
}

// Capacity overflow moves work to another month, without exceeding monthly or weekly limits.
{
  const d = fixture()
  d.settings.monthlyCapacity = { hours: 100 }
  d.months['2027-01'] = { month: '2027-01', goals: [], capacity: { hours: 2 } }
  d.months['2027-02'] = { month: '2027-02', goals: [], capacity: { hours: 5 } }
  d.months['2027-03'] = { month: '2027-03', goals: [], capacity: { hours: 3 } }
  d.settings.weeklyCapacity = { hours: 1 }
  const p = buildWorkspacePlan(d, { kind: 'month' }, ['y'], {
    breakdowns: { y: [{ text: 'Python fundamentals', hours: 12, targetMonth: '2027-01' }] },
  }, now)
  const by = (level: string) => {
    const out: Record<string, number> = {}
    for (const n of p.nodes.filter((x) => x.level === level)) out[n.period] = (out[n.period] ?? 0) + n.minutes
    return out
  }
  const allocated = by('month')
  assert.equal(allocated['2027-01'], 90) // January capacity is prorated for elapsed days.
  assert.equal(allocated['2027-02'], 300)
  assert.equal(allocated['2027-03'], 180)
  assert.ok(Object.values(by('week')).every((n) => n <= 60))
  assert.ok(p.notes.some((n) => n.includes('2.5h') && n.includes('monthly')))
  applyWorkspacePlan(d, p, now)
}

// Existing children are reused; only missing weekly and daily work is added.
{
  const d = fixture()
  d.months['2027-01'] = { month: '2027-01', goals: [{ id: 'm1', text: 'Python', done: false, parentId: 'y', estimatedHours: 6 }] }
  d.months['2027-02'] = { month: '2027-02', goals: [{ id: 'm2', text: 'Statistics', done: false, parentId: 'y', estimatedHours: 4 }] }
  d.weeks[today] = { weekStart: today, goals: [{ id: 'w1', text: 'Variables', done: false, parentId: 'm1', estimatedHours: 2 }], reviewWell: '', reviewImprove: '' }
  d.days[today] = { ...emptyDay(today), blocks: [{ id: 'existing', title: 'Variables', startMinutes: 540, durationMinutes: 120, color: 'sage', done: false, priority: false, goalId: 'w1' }] }
  const before = structuredClone(d)
  const p = buildWorkspacePlan(d, { kind: 'week' }, ['y'], {}, now)
  for (const id of ['y', 'm1', 'm2', 'w1']) assert.equal(p.nodes.find((n) => n.id === id)?.fresh, false)
  assert.equal(p.nodes.filter((n) => n.level === 'month' && n.fresh).reduce((s, n) => s + n.minutes, 0), 120)
  assert.equal(p.nodes.filter((n) => n.level === 'week' && n.fresh && n.parent === 'm1').reduce((s, n) => s + n.minutes, 0), 240)
  assert.equal(p.boxes.filter((b) => b.fresh && b.node === 'w1').length, 0)
  assert.ok(p.boxes.some((b) => !b.fresh && b.id === 'existing'))
  const applied = applyWorkspacePlan(d, p, now)
  assert.deepEqual(applied.months['2027-02'], before.months['2027-02'])
  assert.deepEqual(applied.years, before.years)
  const again = buildWorkspacePlan(applied, { kind: 'week' }, ['y'], {}, now)
  assert.equal(again.nodes.filter((n) => n.fresh).length, 0)
  assert.equal(again.boxes.filter((b) => b.fresh).length, 0)
}

// Skip days, habits and travel constrain daily boxes.
{
  const d = fixture()
  d.years['2027']!.goals[0]!.text = 'Build a brick wall'
  d.years['2027']!.goals[0]!.brief = 'Outdoor construction'
  d.settings.skipDays = { '2027-01-04': 'sick' }
  d.settings.dayStartMinutes = 540
  d.settings.dayEndMinutes = 720
  d.habits = [{ id: 'h', name: 'Morning stretch', durationMinutes: 60, preferredTime: '09:00' }]
  d.trips = { items: [{ id: 't', title: 'Trip', from: 'Chennai', to: 'Delhi', startDate: '2027-01-06', endDate: '2027-01-06', purpose: '', goalIds: [], notes: '', status: 'planned', updatedAt: 1 }] }
  const p = buildWorkspacePlan(d, { kind: 'week' }, ['y'], {}, now)
  assert.ok(p.boxes.length > 0)
  assert.ok(p.boxes.every((b) => b.date !== '2027-01-04' && b.date !== '2027-01-06'))
  assert.ok(p.boxes.every((b) => b.startMinutes >= 600 && b.startMinutes + b.durationMinutes <= 720))
  const applied = applyWorkspacePlan(d, p, now)
  for (const date of new Set(p.boxes.map((b) => b.date))) assert.ok(applied.days[date]!.blocks.some((b) => b.habitId === 'h'))

  const portable = structuredClone(d)
  portable.years['2027']!.goals[0]!.portable = true
  const tripPlan = buildWorkspacePlan(portable, { kind: 'day', day: '2027-01-06' }, ['y'], {}, now)
  const tripMinutes = tripPlan.boxes.reduce((s, b) => s + b.durationMinutes, 0)
  assert.ok(tripMinutes > 0 && tripMinutes <= 60)
  applyWorkspacePlan(portable, tripPlan, now)
}

// Cross-month weeks keep each new weekly item within its parent month.
{
  const d = fixture()
  const later = new Date('2027-01-29T08:00:00')
  const p = buildWorkspacePlan(d, { kind: 'week', day: '2027-01-31' }, ['y'], {}, later)
  for (const b of p.boxes) {
    assert.equal(b.node, 'y')
    const w = p.nodes.find((n) => n.id === b.origin)!
    const m = p.nodes.find((n) => n.id === w.parent)!
    assert.equal(b.date.slice(0, 7), m.period)
    assert.equal(weekStartKey(b.date), w.period)
  }
  applyWorkspacePlan(d, p, later)
}

// AI breakdown receives the brief and chat. Strict application rejects a conflicting item.
{
  const d = fixture()
  d.years['2027']!.goals[0]!.chat = [{ role: 'user', text: 'Start with pandas', at: now.toISOString() }]
  let sent = ''
  const p = await generateWorkspacePlan({ data: d, scope: { kind: 'today' }, selected: ['y'], apiKey: '', now,
    chat: async (_system, user) => {
      sent = user
      return { breakdowns: [{ goalId: 'y', subgoals: [{ text: 'Learn pandas', hours: 4, targetMonth: '2027-01' }, { text: 'Build projects', hours: 8, targetMonth: '2027-02' }] }] }
    } })
  assert.ok(sent.includes('Focus on Python') && sent.includes('Start with pandas'))
  assert.equal(p.nodes.find((n) => n.level === 'month')?.title, 'Learn pandas')
  const changed = structuredClone(d)
  changed.settings.skipDays = { [today]: 'holiday' }
  assert.throws(() => applyWorkspacePlan(changed, p, now), /skip day/)
  const checked = revalidateWorkspacePlan(changed, p, now)
  assert.equal(checked.conflicts.length, p.boxes.filter((b) => b.fresh).length)
  assert.ok(checked.conflicts.every((c) => c.kind === 'box'))
  const partial = applyWorkspacePlan(changed, checked.plan, now)
  assert.ok(goals(partial, 'months').length >= 3 && goals(partial, 'months').some((g) => g.targetMonth === '2027-03'))
  const month = p.nodes.find((n) => n.level === 'month' && n.period !== '2027-02')!
  const excluded = structuredClone(p)
  excluded.nodes.find((n) => n.id === month.id)!.include = false
  const applied = applyWorkspacePlan(d, excluded, now)
  assert.ok(!goals(applied, 'months').some((g) => g.id === month.id))
  const excludedIds = new Set([month.id, ...p.nodes.filter((n) => n.parent === month.id).map((n) => n.id)])
  const excludedBoxes = new Set(p.boxes.filter((b) => b.origin && excludedIds.has(b.origin)).map((b) => b.id))
  assert.ok(!Object.values(applied.days).some((day) => day.blocks.some((b) => excludedBoxes.has(b.id))))
  for (const b of applied.days[today]?.blocks ?? []) {
    assert.ok((parentAllocations(applied, now).byBox.get(allocationKey(today, b.id)) ?? []).every((s) => !excludedIds.has(s.goalId)))
  }

  // An unrelated change keeps the preview applicable; a single overlap drops only that box.
  const unrelated = structuredClone(d)
  unrelated.habits = []
  unrelated.years['2027']!.goals.push({ id: 'other', text: 'Another goal', done: false })
  assert.equal(revalidateWorkspacePlan(unrelated, p, now).conflicts.length, 0)
  const first = p.boxes.find((b) => b.fresh)!
  unrelated.days[today] = { ...emptyDay(today), blocks: [{ id: 'overlap', title: 'Meeting', startMinutes: first.startMinutes, durationMinutes: first.durationMinutes, color: 'sage', done: false, priority: false }] }
  const overlap = revalidateWorkspacePlan(unrelated, p, now)
  assert.deepEqual(overlap.conflicts.map((c) => c.id), [first.id])
  const remaining = applyWorkspacePlan(unrelated, overlap.plan, now)
  assert.equal(remaining.days[today]!.blocks.length, p.boxes.filter((b) => b.fresh).length)

  const candidates = workspaceCandidates(d, { kind: 'today' }, now)
  assert.ok(candidates.some((c) => c.id === 'y'))
  assert.deepEqual(defaultWorkspaceSelection(d, candidates), ['y'])
}
console.log('timebox workspace tests passed')
