import { locatedGoals } from './subgoalVisibility'
import { addDays, daysInMonth, todayKey } from './time'
import type { GoalItem, GoalTerm, PlannerData } from './types'

export const TERMS: GoalTerm[] = ['short', 'medium', 'long']
export const TERM_LABEL: Record<GoalTerm, string> = {
  short: 'Short-term',
  medium: 'Medium-term',
  long: 'Long-term',
}
export const TERM_RANGE: Record<GoalTerm, string> = {
  short: 'under 6 months',
  medium: '6 to under 10 months',
  long: '10 months or longer',
}

export function shiftMonth(month: string, amount: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 1 + amount, 1))
  return d.toISOString().slice(0, 7)
}

export function monthRange(from: string, to: string, limit = 240): string[] {
  const out: string[] = []
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to)) return out
  for (let m = from; m <= to && out.length < limit; m = shiftMonth(m, 1)) out.push(m)
  return out
}

function shiftDateMonths(date: string, amount: number): string {
  const month = shiftMonth(date.slice(0, 7), amount)
  const last = Number(daysInMonth(month).at(-1)!.slice(8))
  return month + '-' + String(Math.min(Number(date.slice(8)), last)).padStart(2, '0')
}

/** The target month is included through its last day. */
export function suggestTerm(targetMonth: string, start: string): GoalTerm {
  const endExclusive = addDays(daysInMonth(targetMonth).at(-1)!, 1)
  if (endExclusive < shiftDateMonths(start, 6)) return 'short'
  if (endExclusive < shiftDateMonths(start, 10)) return 'medium'
  return 'long'
}

export function defaultTarget(data: PlannerData, goal: GoalItem, today = todayKey()): string {
  if (goal.targetMonth) return goal.targetMonth
  const l = locatedGoals(data).find((x) => x.goal.id === goal.id)
  if (goal.parentId) {
    const seen = new Set([goal.id])
    let parent = locatedGoals(data).find((x) => x.goal.id === goal.parentId)?.goal
    while (parent && !seen.has(parent.id)) {
      if (parent.targetMonth) return parent.targetMonth
      seen.add(parent.id)
      const id = parent.parentId
      parent = id ? locatedGoals(data).find((x) => x.goal.id === id)?.goal : undefined
    }
  }
  if (!l) return goal.term === 'short' ? shiftMonth(today.slice(0, 7), 2) : today.slice(0, 4) + '-12'
  if (l.scope === 'year') {
    if (goal.term === 'long') {
      const start = maxDate(today, l.key + '-01-01')
      const end = shiftMonth(start.slice(0, 7), 11)
      return end > l.key + '-12' ? end : l.key + '-12'
    }
    if (goal.term === 'short') {
      const end = shiftMonth(maxDate(today, l.key + '-01-01').slice(0, 7), 2)
      return end < l.key + '-12' ? end : l.key + '-12'
    }
    if (goal.term === 'medium') {
      const end = shiftMonth(maxDate(today, l.key + '-01-01').slice(0, 7), 6)
      return end
    }
    return l.key + '-12'
  }
  return l.key.slice(0, 7)
}

const maxDate = (a: string, b: string) => a > b ? a : b

export function suggestedGoalTerm(data: PlannerData, goal: GoalItem, today = todayKey()): GoalTerm {
  const all = locatedGoals(data)
  if (!goal.targetMonth && goal.parentId) {
    const parent = all.find((x) => x.goal.id === goal.parentId)?.goal
    const seen = new Set<string>([goal.id])
    let p = parent
    while (p && !seen.has(p.id)) {
      if (p.term || p.targetMonth) return termOf(data, p, today)
      seen.add(p.id)
      const id = p.parentId
      p = id ? all.find((x) => x.goal.id === id)?.goal : undefined
    }
  }
  const l = all.find((x) => x.goal.id === goal.id)
  const periodStart = !l ? today : l.scope === 'year' ? l.key + '-01-01' : l.scope === 'month' ? l.key + '-01' : l.key
  let start = goal.createdAt !== undefined ? todayKey(new Date(goal.createdAt)) : today
  if (l && start < periodStart) start = periodStart
  let target = goal.targetMonth
  if (!target) {
    target = !l ? today.slice(0, 7) : l.scope === 'year' ? l.key + '-12' : l.key.slice(0, 7)
  }
  return suggestTerm(target, start)
}

export function termOf(data: PlannerData, goal: GoalItem, today = todayKey()): GoalTerm {
  return goal.term ?? suggestedGoalTerm(data, goal, today)
}

export function termDescription(data: PlannerData, goal: GoalItem): string {
  const term = termOf(data, goal)
  return TERM_LABEL[term] + ' (' + TERM_RANGE[term] + ')' + (goal.targetMonth ? ', target ' + goal.targetMonth : '')
}

/** Update a goal wherever it is stored. */
export function mapGoal(data: PlannerData, id: string, update: (goal: GoalItem) => GoalItem): PlannerData {
  let next = data
  for (const name of ['years', 'months', 'weeks'] as const) {
    for (const [key, page] of Object.entries(data[name])) {
      if (!page.goals.some((g: GoalItem) => g.id === id)) continue
      next = { ...next, [name]: { ...next[name], [key]: { ...page, goals: page.goals.map((g: GoalItem) => g.id === id ? update(g) : g) } } }
    }
  }
  for (const [key, day] of Object.entries(data.days)) {
    if (day.dump.some((g) => g.id === id)) {
      next = { ...next, days: { ...next.days, [key]: { ...day, dump: day.dump.map((g) => g.id === id ? update(g) as typeof g : g) } } }
    }
  }
  return next
}

const TERM_MARKER = ' Goal terms:'
export function withGoalTermPrompt<R extends string>(
  data: PlannerData | undefined,
  messages: Array<{ role: R; content: string }>,
  selected?: Array<{ text: string; linkedGoalId?: string }>,
): Array<{ role: R; content: string }> {
  if (!data || messages.some((m) => m.content.includes(TERM_MARKER))) return messages
  const content = messages.map((m) => m.content).join('\n')
  const selectedIds = new Set((selected ?? []).map((g) => g.linkedGoalId).filter(Boolean))
  const seen = new Set<string>()
  const goals: Array<{ goal: string; term: GoalTerm; targetMonth?: string; hoursPerDay?: number }> = []
  const all = locatedGoals(data).filter((l) => l.scope !== 'day')
  all.sort((a, b) => Number(selectedIds.has(b.goal.id)) - Number(selectedIds.has(a.goal.id)))
  for (const { goal } of all) {
    if (seen.has(goal.id)) continue
    const relevant = selectedIds.has(goal.id) || content.includes(goal.id) || (goal.text.length > 0 && content.includes(goal.text))
    if (!relevant) continue
    seen.add(goal.id)
    goals.push({ goal: goal.text.slice(0, 100), term: termOf(data, goal), ...(goal.targetMonth ? { targetMonth: goal.targetMonth } : {}), ...(goal.termPlan?.hoursPerDay ? { hoursPerDay: goal.termPlan.hoursPerDay } : {}) })
    if (goals.length >= 30) break
  }
  if (!goals.length || !messages.length) return messages
  const text = TERM_MARKER + ' short = under 6 months, medium = 6 to under 10 months, long = 10 months or longer. Pace suggestions across each goal’s term (respecting hoursPerDay when provided) and do not plan beyond its target month. ' + JSON.stringify(goals)
  const out = messages.map((m) => ({ ...m }))
  const sys = Math.max(0, out.findIndex((m) => m.role === 'system'))
  out[sys]!.content += text
  return out
}
