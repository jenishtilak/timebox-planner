import { CapacityLedger, fmtHours } from './capacity'
import { addMonths, monthKey } from './time'
import type { GoalItem, PlannerData } from './types'
import type { SubGoalDraft } from './aiBreakdown'

export const TERM_BUFFER_RATIO = 0.1

const roundHalf = (h: number) => Math.max(0.5, Math.round(h * 2) / 2)
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

export function isValidMonth(value?: string): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}$/.test(value)
}

/** Ordered list of YYYY-MM months from startMonth through targetMonth (inclusive). */
export function termMonthsList(startMonth: string, targetMonth?: string, maxMonths = 24): string[] {
  if (!isValidMonth(startMonth) || !isValidMonth(targetMonth) || targetMonth < startMonth) return []
  const out: string[] = []
  let cur = startMonth
  while (cur <= targetMonth && out.length < maxMonths) {
    out.push(cur)
    cur = addMonths(cur, 1)
  }
  return out
}

export type TermStep = {
  text: string
  hours: number
  targetMonth?: string
  weeklySteps?: string[]
}

export type SpreadResult<T extends TermStep> = {
  items: T[]
  spread: boolean
  originalLastMonth?: string
  targetMonth?: string
  bufferHours: number
  note?: string
}

export function lastStepMonth(steps: Array<{ targetMonth?: string }>): string | undefined {
  let max: string | undefined
  for (const s of steps) {
    if (isValidMonth(s.targetMonth) && (!max || s.targetMonth > max)) max = s.targetMonth
  }
  return max
}

export function needsTermSpread(
  steps: Array<{ targetMonth?: string }>,
  startMonth: string,
  targetMonth?: string,
): boolean {
  const months = termMonthsList(startMonth, targetMonth)
  if (months.length < 2 || steps.length === 0 || !targetMonth) return false
  const last = lastStepMonth(steps)
  return !last || last < targetMonth
}

function monthCapacityHours(ledger: CapacityLedger, month: string, categoryId?: string, fallbackCap = 200): number {
  if (!ledger.limited(month)) return fallbackCap
  return Math.max(0, Math.floor((ledger.available(month, categoryId) + 0.0001) / 30) / 2)
}

function scaleHours(hoursList: number[], targetTotal: number): number[] {
  const total = sum(hoursList)
  if (total <= 0 || targetTotal <= 0) return hoursList.map(() => 0.5)
  const scaled = hoursList.map((h) => roundHalf((h / total) * targetTotal))
  let diff = Math.round((targetTotal - sum(scaled)) * 2) / 2
  let guard = 0
  while (Math.abs(diff) >= 0.5 && guard++ < 200) {
    if (diff > 0) {
      const idx = scaled.indexOf(Math.min(...scaled))
      scaled[idx] = Math.round((scaled[idx]! + 0.5) * 2) / 2
      diff = Math.round((diff - 0.5) * 2) / 2
    } else {
      let best = -1
      for (let i = 0; i < scaled.length; i++) {
        if (scaled[i]! > 0.5 && (best === -1 || scaled[i]! > scaled[best]!)) best = i
      }
      if (best === -1) break
      scaled[best] = Math.round((scaled[best]! - 0.5) * 2) / 2
      diff = Math.round((diff + 0.5) * 2) / 2
    }
  }
  return scaled
}

/**
 * Post-process monthly steps so they cover the full term up to goal.targetMonth
 * within monthly capacity, keeping a ~10% buffer before the target.
 */
export function spreadStepsToTarget<T extends TermStep>(
  data: PlannerData,
  goal: Pick<GoalItem, 'text' | 'targetMonth' | 'estimatedHours' | 'categoryId'>,
  startMonth: string,
  steps: T[],
  options?: { force?: boolean; now?: Date; bufferRatio?: number },
): SpreadResult<T> {
  const targetMonth = goal.targetMonth
  const months = termMonthsList(startMonth, targetMonth)
  if (months.length < 2 || steps.length === 0 || !targetMonth) {
    return { items: steps, spread: false, bufferHours: 0 }
  }
  const origLast = lastStepMonth(steps)
  if (!options?.force && origLast && origLast >= targetMonth) {
    return { items: steps, spread: false, originalLastMonth: origLast, targetMonth, bufferHours: 0 }
  }

  const ledger = new CapacityLedger(data, options?.now ?? new Date())
  const currentSum = sum(steps.map((s) => Math.max(0.5, s.hours)))
  const goalTotal = goal.estimatedHours && goal.estimatedHours > 0
    ? roundHalf(goal.estimatedHours)
    : roundHalf(currentSum)

  const ratio = options?.bufferRatio ?? TERM_BUFFER_RATIO
  const rawBuffer = goalTotal >= 2 ? Math.min(roundHalf(goalTotal * 0.25), Math.max(0.5, roundHalf(goalTotal * ratio))) : 0
  const coreTarget = Math.max(0.5, Math.round((goalTotal - rawBuffer) * 2) / 2)

  // Compute remaining capacity per month across the term.
  const cap = new Map<string, number>()
  for (const m of months) cap.set(m, monthCapacityHours(ledger, m, goal.categoryId, Math.max(200, goalTotal)))
  const used = new Map<string, number>()
  const avail = (m: string) => Math.max(0, Math.round(((cap.get(m) ?? 0) - (used.get(m) ?? 0)) * 2) / 2)
  const take = (m: string, h: number) => used.set(m, Math.round(((used.get(m) ?? 0) + h) * 2) / 2)

  // Reserve ~10% buffer in targetMonth (or latest month with capacity).
  let bufferHours = 0
  let bufferMonth = targetMonth
  if (rawBuffer > 0) {
    const candidates = [...months].reverse()
    const picked = candidates.find((m) => avail(m) >= 0.5)
    if (picked) {
      bufferMonth = picked
      bufferHours = Math.min(rawBuffer, avail(picked))
      take(picked, bufferHours)
    }
  }

  const coreMonths = months.length >= 3 ? months.slice(0, -1) : months
  const out: T[] = []

  // Strip any existing auto-added buffer step if user clicks "Spread to target" repeatedly.
  const baseSteps = steps.filter((s) => !s.text.startsWith('Buffer & final review:'))
  const workingSteps = baseSteps.length ? baseSteps : steps

  const underAllocated = currentSum < coreTarget - 0.25
  const baseHours = underAllocated
    ? workingSteps.map((s) => roundHalf(s.hours))
    : scaleHours(workingSteps.map((s) => Math.max(0.5, s.hours)), coreTarget)

  // Place each existing step across coreMonths in order, respecting monthly capacity.
  const placeStep = (template: T, preferredIndex: number, hoursWanted: number, fallbackText?: string) => {
    const preferredMonth = coreMonths[Math.min(coreMonths.length - 1, Math.max(0, preferredIndex))]!
    const at = Math.max(0, months.indexOf(preferredMonth))
    const order = [...months.slice(at), ...months.slice(0, at).reverse()]
    let left = roundHalf(hoursWanted)
    let part = 0
    for (const m of order) {
      if (left < 0.5) break
      const room = avail(m)
      if (room < 0.5) continue
      const chunk = Math.min(left, room)
      take(m, chunk)
      part++
      const baseText = (fallbackText ?? template.text).slice(0, 125)
      out.push({
        ...template,
        text: part === 1 ? baseText : baseText + ' (part ' + part + ')',
        hours: chunk,
        targetMonth: m,
      })
      left = Math.round((left - chunk) * 2) / 2
    }
    return left
  }

  workingSteps.forEach((step, idx) => {
    const preferredIdx = workingSteps.length === 1
      ? 0
      : Math.floor((idx * coreMonths.length) / workingSteps.length)
    placeStep(step, preferredIdx, baseHours[idx]!)
  })

  // If steps ended early and there are remaining hours to reach coreTarget, spread them across uncovered months.
  let remaining = Math.round((coreTarget - sum(out.map((s) => s.hours))) * 2) / 2
  if (remaining >= 0.5) {
    const covered = new Set(out.map((s) => s.targetMonth))
    const uncovered = coreMonths.filter((m) => !covered.has(m) && avail(m) >= 0.5)
    const spreadTargets = uncovered.length ? uncovered : months.filter((m) => avail(m) >= 0.5)
    if (spreadTargets.length) {
      const perMonth = Math.max(0.5, Math.floor((remaining / spreadTargets.length) * 2) / 2)
      for (let i = 0; i < spreadTargets.length && remaining >= 0.5; i++) {
        const m = spreadTargets[i]!
        const want = i === spreadTargets.length - 1 ? remaining : Math.min(remaining, perMonth)
        const room = avail(m)
        const chunk = Math.min(want, room)
        if (chunk < 0.5) continue
        take(m, chunk)
        const template = workingSteps[workingSteps.length - 1]!
        out.push({
          ...template,
          text: ('Continue & consolidate: ' + goal.text).slice(0, 140),
          hours: chunk,
          targetMonth: m,
          weeklySteps: undefined,
        })
        remaining = Math.round((remaining - chunk) * 2) / 2
      }
    }
  }

  // Add the ~10% buffer step at targetMonth (or latest available month).
  if (bufferHours >= 0.5) {
    const template = workingSteps[workingSteps.length - 1]!
    out.push({
      ...template,
      text: ('Buffer & final review: ' + goal.text).slice(0, 140),
      hours: bufferHours,
      targetMonth: bufferMonth,
      weeklySteps: undefined,
    })
  }

  out.sort((a, b) => (a.targetMonth ?? '').localeCompare(b.targetMonth ?? ''))
  const unplaced = Math.max(0, Math.round((goalTotal - sum(out.map((s) => s.hours))) * 2) / 2)

  if (!out.length) {
    return { items: steps, spread: false, originalLastMonth: origLast, targetMonth, bufferHours: 0 }
  }

  const note = unplaced >= 0.5
    ? 'Spread across ' + startMonth + ' – ' + targetMonth + ' with ' + fmtHours(bufferHours * 60) + 'h buffer (' + fmtHours(unplaced * 60) + 'h exceeded monthly capacity).'
    : 'Spread across ' + startMonth + ' – ' + targetMonth + ' within capacity (includes ' + fmtHours(bufferHours * 60) + 'h buffer before target).'

  return {
    items: out,
    spread: true,
    originalLastMonth: origLast,
    targetMonth,
    bufferHours,
    note,
  }
}

export function spreadBreakdownItems(
  data: PlannerData,
  parent: GoalItem,
  anchor: string,
  items: SubGoalDraft[],
  options?: { force?: boolean; now?: Date },
): { items: SubGoalDraft[]; spread: boolean; bufferHours: number; note?: string } {
  const startMonth = monthKey(anchor)
  const steps = items.map((item) => ({
    text: item.text,
    hours: item.estimatedHours,
    targetMonth: item.target,
    _draft: item,
  }))
  const res = spreadStepsToTarget(data, parent, startMonth, steps, options)
  if (!res.spread) return { items, spread: false, bufferHours: res.bufferHours }
  const next: SubGoalDraft[] = res.items.map((s, idx) => ({
    ...s._draft,
    key: s._draft.key + '-sp-' + (idx + 1),
    text: s.text,
    estimatedHours: s.hours,
    target: s.targetMonth ?? parent.targetMonth ?? startMonth,
    include: true,
  }))
  return { items: next, spread: true, bufferHours: res.bufferHours, note: res.note }
}
