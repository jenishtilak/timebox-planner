import { resolveCategoryColor } from './categoryColors'
import { goalNumber } from './goalNumbers'
import { TERM_LABEL, termOf } from './goalTerms'
import {
  dailyGoalLimitInfo,
  planEntireTerm,
  termAvailableDays,
  termCandidates,
  termPlanHoursPerDay,
  termTotalMinutes,
} from './termPlan'
import { todayKey } from './time'
import { defaultTarget } from './goalTerms'
import type { GoalItem, PlannerData, TermBoxRange } from './types'

export type TermBoardMonthCell = {
  month: string
  inRange: boolean
  isTarget: boolean
  isCurrent: boolean
  boxedMinutes: number
  reservedMinutes: number
}

export type TermBoardRow = {
  goal: GoalItem
  rank: number
  code: string | null
  termLabel: string
  targetMonth: string
  accent: string
  included: boolean
  hoursPerDay: number
  availableDays: number
  totalMinutes: number
  boxRange: TermBoxRange
  boxedTotalMinutes: number
  reservedTotalMinutes: number
  queuedMinutes: number
  maxFitMinutes: number
  exceedsGoalBudget: boolean
  cells: TermBoardMonthCell[]
}

export type TermBoardData = {
  months: string[]
  currentMonth: string
  rows: TermBoardRow[]
  previewData: PlannerData
  rawLimitHours: number
  habitHours: number
  goalLimitHours: number
  dailyAskedHours: number
  overBudget: boolean
  hasUnsavedChanges: boolean
}

export type TermBoardDraft = {
  selectedIds: Set<string>
  hoursPerDay: Record<string, number>
  ranges: Record<string, TermBoxRange>
}

export function monthRangeList(startMonth: string, endMonth: string, minMonths = 6): string[] {
  const [sy, sm] = startMonth.split('-').map(Number)
  const [ey, em] = endMonth.split('-').map(Number)
  const startTotal = (sy || 2027) * 12 + ((sm || 1) - 1)
  const endTotal = Math.max(startTotal + minMonths - 1, (ey || sy || 2027) * 12 + ((em || 1) - 1))
  const out: string[] = []
  for (let t = startTotal; t <= endTotal && out.length < 24; t++) {
    const y = Math.floor(t / 12)
    const m = (t % 12) + 1
    out.push(y + '-' + String(m).padStart(2, '0'))
  }
  return out
}

function sameRange(a?: TermBoxRange, b?: TermBoxRange): boolean {
  const ra = a ?? { kind: 'term' }
  const rb = b ?? { kind: 'term' }
  if (ra.kind !== rb.kind) return false
  if (ra.kind === 'custom' && rb.kind === 'custom') return ra.from === rb.from && ra.until === rb.until
  return true
}

export function buildTermBoardData(
  data: PlannerData,
  draft: TermBoardDraft,
  now = new Date(),
): TermBoardData {
  const today = todayKey(now)
  const currentMonth = today.slice(0, 7)
  const candidates = termCandidates(data, today)
  const { rawLimitHours, habitHours, goalLimitHours } = dailyGoalLimitInfo(data, now)

  const selections = candidates
    .filter((c) => draft.selectedIds.has(c.goal.id))
    .map((c) => ({
      id: c.goal.id,
      hoursPerDay: Math.max(0.5, Math.min(24, draft.hoursPerDay[c.goal.id] ?? termPlanHoursPerDay(data, c.goal.id, now))),
      boxRange: draft.ranges[c.goal.id] ?? c.goal.termPlan?.boxRange ?? ({ kind: 'term' } as TermBoxRange),
    }))

  const previewData = selections.length > 0 ? planEntireTerm(data, selections, 'month', now) : data

  let furthest = currentMonth
  for (const { goal } of candidates) {
    const t = defaultTarget(data, goal, today)
    if (t > furthest) furthest = t
  }
  const months = monthRangeList(currentMonth, furthest, 6)

  // Aggregate boxed minutes per (goalId, month) from previewData.days
  const boxedByGoalMonth = new Map<string, number>()
  for (const [dKey, day] of Object.entries(previewData.days)) {
    const m = dKey.slice(0, 7)
    for (const blk of day.blocks) {
      const gid = blk.termGoalId ?? blk.goalId
      if (!gid || blk.travel || blk.habitId) continue
      const k = gid + '|' + m
      boxedByGoalMonth.set(k, (boxedByGoalMonth.get(k) ?? 0) + blk.durationMinutes)
    }
  }

  // Locate preview goals for reservations & queuedMinutes
  const previewGoals = new Map<string, GoalItem>()
  for (const p of Object.values(previewData.years)) for (const g of p.goals) previewGoals.set(g.id, g)
  for (const p of Object.values(previewData.months)) for (const g of p.goals) if (!previewGoals.has(g.id)) previewGoals.set(g.id, g)
  for (const p of Object.values(previewData.weeks)) for (const g of p.goals) if (!previewGoals.has(g.id)) previewGoals.set(g.id, g)

  let dailyAskedHours = 0
  let hasUnsavedChanges = false

  const rows: TermBoardRow[] = candidates.map(({ goal }, idx) => {
    const included = draft.selectedIds.has(goal.id)
    const hpd = draft.hoursPerDay[goal.id] ?? termPlanHoursPerDay(data, goal.id, now)
    const boxRange = draft.ranges[goal.id] ?? goal.termPlan?.boxRange ?? ({ kind: 'term' } as TermBoxRange)
    if (included) dailyAskedHours += hpd

    // Check unsaved diff vs saved goal.termPlan
    const saved = goal.termPlan
    if (included && !saved) hasUnsavedChanges = true
    else if (!included && saved) hasUnsavedChanges = true
    else if (included && saved) {
      if (Math.abs((saved.hoursPerDay ?? termPlanHoursPerDay(data, goal.id, now)) - hpd) > 0.01) hasUnsavedChanges = true
      if (!sameRange(saved.boxRange, boxRange)) hasUnsavedChanges = true
    }

    const targetMonth = defaultTarget(data, goal, today)
    const availableDays = termAvailableDays(data, goal, now, goal.termPlan?.targetMonth).length
    const totalMinutes = termTotalMinutes(hpd, availableDays)
    const maxFitMinutes = termTotalMinutes(goalLimitHours, availableDays)
    const pGoal = previewGoals.get(goal.id) ?? goal
    const reservations = pGoal.termPlan?.reservations ?? []
    const resByMonth = new Map<string, number>()
    for (const r of reservations) resByMonth.set(r.month, (resByMonth.get(r.month) ?? 0) + r.minutes)

    let boxedTotalMinutes = 0
    let reservedTotalMinutes = 0
    const cells: TermBoardMonthCell[] = months.map((m) => {
      const bm = boxedByGoalMonth.get(goal.id + '|' + m) ?? 0
      const rm = resByMonth.get(m) ?? 0
      boxedTotalMinutes += bm
      reservedTotalMinutes += rm
      return {
        month: m,
        inRange: m >= currentMonth && m <= targetMonth,
        isTarget: m === targetMonth,
        isCurrent: m === currentMonth,
        boxedMinutes: bm,
        reservedMinutes: rm,
      }
    })

    const cat = resolveCategoryColor(data, { categoryId: goal.categoryId, goalId: goal.id })
    return {
      goal,
      rank: idx + 1,
      code: goalNumber(data, goal.id) ?? null,
      termLabel: TERM_LABEL[termOf(data, goal)],
      targetMonth,
      accent: cat?.spec.accent ?? '#2f6bff',
      included,
      hoursPerDay: hpd,
      availableDays,
      totalMinutes,
      boxRange,
      boxedTotalMinutes,
      reservedTotalMinutes,
      queuedMinutes: pGoal.termPlan?.queuedMinutes ?? 0,
      maxFitMinutes,
      exceedsGoalBudget: hpd > goalLimitHours + 0.001,
      cells,
    }
  })

  dailyAskedHours = Math.round(dailyAskedHours * 10) / 10
  return {
    months,
    currentMonth,
    rows,
    previewData,
    rawLimitHours,
    habitHours,
    goalLimitHours,
    dailyAskedHours,
    overBudget: dailyAskedHours > goalLimitHours + 0.001,
    hasUnsavedChanges,
  }
}
