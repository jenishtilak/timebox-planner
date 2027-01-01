import assert from 'node:assert/strict'
import { defaultData, emptyDay } from '../src/time.ts'
import { autoReallocateTerms, planEntireTerm, termBoxId, termQueue } from '../src/termPlan.ts'
import { needsTermSpread, spreadBreakdownItems, spreadStepsToTarget, termMonthsList } from '../src/termCoverage.ts'
import { suggestGoalBreakdown } from '../src/aiBreakdown.ts'
import { buildWorkspacePlan, spreadWorkspacePlanToTarget } from '../src/timeboxWorkspace.ts'
import { UndoHistory, applyHistory } from '../src/undoHistory.ts'
import type { GoalItem, PlannerData } from '../src/types.ts'

const now = new Date('2027-01-04T08:00:00')
const today = '2027-01-04'

// 1. Queue auto-promotion after remote sync merge (derived=true) is deterministic and idempotent.
{
  let d = defaultData()
  d.habits = []; d.recurring = []
  d.settings.monthlyCapacity = { hours: 6 }
  d.years['2027'] = {
    year: '2027',
    goals: [
      { id: 'g1', text: 'Goal One', done: false, targetMonth: '2027-01', estimatedHours: 4, priority: 'high' },
      { id: 'g2', text: 'Goal Two', done: false, targetMonth: '2027-01', estimatedHours: 4, priority: 'medium' },
    ],
  }
  const planned = planEntireTerm(d, [{ id: 'g1', hours: 4 }, { id: 'g2', hours: 4 }], 'week', now)
  assert.ok(termQueue(planned, today).some((q) => q.goal.id === 'g2'), 'g2 starts in queue')

  // Simulate remote sync marking g1 done on Device A without Device B having promoted g2 yet.
  const synced = structuredClone(planned)
  synced.years['2027']!.goals[0]!.done = true

  // Device B runs autoReallocateTerms(..., derived=true) after sync merge:
  const promotedB = autoReallocateTerms(planned, synced, now, true)
  assert.notEqual(promotedB.data, synced, 'g2 should be promoted from queue')
  assert.equal(termQueue(promotedB.data, today).length, 0, 'queue is now empty')

  // Device C independently runs autoReallocateTerms on the exact same merge -> identical box IDs!
  const promotedC = autoReallocateTerms(planned, synced, now, true)
  const idsB = Object.values(promotedB.data.days).flatMap((day) => day.blocks.filter((b) => b.termGoalId === 'g2').map((b) => b.id)).sort()
  const idsC = Object.values(promotedC.data.days).flatMap((day) => day.blocks.filter((b) => b.termGoalId === 'g2').map((b) => b.id)).sort()
  assert.ok(idsB.length > 0)
  assert.deepEqual(idsB, idsC, 'concurrent promotions produce identical deterministic IDs')
  assert.ok(idsB.every((id) => id.startsWith('term-g2-')))

  // Idempotence: running again produces zero changes (no sync loop!).
  const secondPass = autoReallocateTerms(synced, promotedB.data, now, true)
  assert.equal(secondPass.data, promotedB.data, 'autoReallocateTerms must be strictly idempotent')

  // Undo/Redo re-triggers reallocation cleanly.
  const history = new UndoHistory()
  history.record(planned, promotedB.data, 'Goal done', false)
  const undone = applyHistory(promotedB.data, history.past[0]!, 'undo')
  const afterUndo = autoReallocateTerms(promotedB.data, undone, now, true)
  assert.ok(termQueue(afterUndo.data, today).some((q) => q.goal.id === 'g2'), 'undo restores g2 to queue')
}

// 2. termBoxId is deterministic.
assert.equal(termBoxId('cfa', '2027-01-05', 540, 120), 'term-cfa-2027-01-05-540-120')

// 3. AI full-term coverage post-processing & ~10% buffer before target.
{
  const d = defaultData()
  d.habits = []; d.recurring = []
  d.settings.monthlyCapacity = { hours: 30 }
  const cfa: GoalItem = { id: 'cfa', text: 'CFA Level I', done: false, targetMonth: '2027-08', estimatedHours: 120, priority: 'high' }
  d.years['2027'] = { year: '2027', goals: [cfa] }

  assert.equal(termMonthsList('2027-01', '2027-08').length, 8)
  const earlySteps = [
    { text: 'Ethics & Quant', hours: 25, targetMonth: '2027-01' },
    { text: 'Economics & FRA', hours: 30, targetMonth: '2027-03' },
    { text: 'Equity & Fixed Income', hours: 25, targetMonth: '2027-05' },
    { text: 'Derivatives & Portfolio', hours: 20, targetMonth: '2027-06' },
  ]
  assert.equal(needsTermSpread(earlySteps, '2027-01', '2027-08'), true)

  const res = spreadStepsToTarget(d, cfa, '2027-01', earlySteps, { now })
  assert.equal(res.spread, true)
  assert.equal(res.bufferHours, 12, '~10% of 120h is 12h')
  assert.equal(res.items.at(-1)!.targetMonth, '2027-08', 'reaches target month Aug 2027')
  assert.ok(res.items.some((i) => i.targetMonth === '2027-08' && i.text.includes('Buffer')))
  const totalHours = res.items.reduce((s, i) => s + i.hours, 0)
  assert.equal(totalHours, 120)
  // Monthly capacity (30h/month) is never exceeded.
  const byMonth = new Map<string, number>()
  for (const i of res.items) byMonth.set(i.targetMonth!, (byMonth.get(i.targetMonth!) ?? 0) + i.hours)
  for (const h of byMonth.values()) assert.ok(h <= 30, 'month hours within 30h capacity: ' + h)

  // Clicking "Spread to target" repeatedly does not stack duplicate buffer steps.
  const again = spreadStepsToTarget(d, cfa, '2027-01', res.items, { force: true, now })
  assert.equal(again.items.filter((i) => i.text.startsWith('Buffer & final review:')).length, 1)

  // BreakdownPreview spreadBreakdownItems & WorkspacePlan spreadWorkspacePlanToTarget
  const mockDraft = await suggestGoalBreakdown(d, 'year', cfa, today, 'mock')
  assert.ok(mockDraft.items.length >= 3)
  const spDraft = spreadBreakdownItems(d, cfa, today, mockDraft.items, { force: true, now })
  assert.equal(spDraft.spread, true)
  assert.equal(spDraft.items.at(-1)!.target, '2027-08')

  const wsPlan = buildWorkspacePlan(d, { kind: 'week' }, ['cfa'], { breakdowns: { cfa: earlySteps } }, now, 'ai')
  assert.ok(wsPlan.nodes.some((n) => n.level === 'month' && n.period === '2027-08'), 'workspace auto-spreads early AI breakdown to target')
  const reSpread = spreadWorkspacePlanToTarget(d, wsPlan, now)
  assert.ok(reSpread.nodes.some((n) => n.level === 'month' && n.period === '2027-08'))
}

console.log('term sync and full-term coverage unit tests passed')
