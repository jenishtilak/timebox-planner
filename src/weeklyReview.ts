import { isSkipDay } from './skipDays'
import { applyRecurring } from './follow'
import { addDays, getDay, getMonth, getWeek, monthKey, parseDateKey, todayKey, weekStartKey } from './time'
import { chatNemotronJson, AiError } from './nvidia'
import type { GoalItem, GoalPriority, PlannerData } from './types'

export type { WeeklyReview }
import type { WeeklyReview } from './types'

export type ReviewStats = {
  weekStart: string
  days: string[]
  plannedMinutes: number
  doneMinutes: number
  missedCount: number
  missedMinutes: number
  byCategory: Array<{ id: string; name: string; planned: number; done: number }>
  byGoal: Array<{ id: string; text: string; planned: number; done: number; priority: GoalPriority; targetMonth?: string }>
  goalsCompleted: string[]
  goalsOpen: string[]
  habits: Array<{ name: string; doneDays: number; streak: number }>
  atRisk: Array<{ text: string; targetMonth: string; priority: GoalPriority; overdue: boolean }>
}

function blocksOf(data: PlannerData, date: string) {
  return getDay(applyRecurring(data, date), date).blocks
}

function findGoal(data: PlannerData, id: string): GoalItem | undefined {
  for (const page of Object.values(data.weeks)) {
    const hit = page.goals.find((g) => g.id === id)
    if (hit) return hit
  }
  for (const page of Object.values(data.months)) {
    const hit = page.goals.find((g) => g.id === id)
    if (hit) return hit
  }
  for (const page of Object.values(data.years)) {
    const hit = page.goals.find((g) => g.id === id)
    if (hit) return hit
  }
  return undefined
}

export function streakTo(data: PlannerData, habitId: string, end: string): number {
  let cursor = (data.habitLog[end] ?? []).includes(habitId) ? end : addDays(end, -1)
  let count = 0
  while ((data.habitLog[cursor] ?? []).includes(habitId)) {
    count += 1
    cursor = addDays(cursor, -1)
  }
  return count
}

export function computeReviewStats(data: PlannerData, weekStart: string, today = todayKey(), nowMin = new Date().getHours() * 60 + new Date().getMinutes()): ReviewStats {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const cats = new Map<string, { id: string; name: string; planned: number; done: number }>()
  const goals = new Map<string, ReviewStats['byGoal'][number]>()
  let plannedMinutes = 0
  let doneMinutes = 0
  let missedCount = 0
  let missedMinutes = 0
  for (const day of days) {
    const stored = data.days[day]?.blocks ?? []
    const skip = isSkipDay(data, day)
    for (const block of blocksOf(data, day)) {
      plannedMinutes += block.durationMinutes
      if (block.done) doneMinutes += block.durationMinutes
      const past = day < today || (day === today && block.startMinutes + block.durationMinutes <= nowMin)
      const recurring = block.recurringId ? data.recurring.find((r) => r.id === block.recurringId) : undefined
      const existed = !recurring?.createdOn || day >= recurring.createdOn
      if (!skip && existed && stored.includes(block) && !block.done && past) {
        missedCount += 1
        missedMinutes += block.durationMinutes
      }
      const cat = data.categories.find((c) => c.id === block.categoryId)
      const key = cat?.id ?? 'none'
      const row = cats.get(key) ?? { id: key, name: cat?.name ?? 'Uncategorised', planned: 0, done: 0 }
      row.planned += block.durationMinutes
      if (block.done) row.done += block.durationMinutes
      cats.set(key, row)
      if (block.goalId) {
        const goal = findGoal(data, block.goalId)
        const g = goals.get(block.goalId) ?? {
          id: block.goalId,
          text: goal?.text ?? block.title,
          planned: 0,
          done: 0,
          priority: goal?.priority ?? 'medium',
          targetMonth: goal?.targetMonth,
        }
        g.planned += block.durationMinutes
        if (block.done) g.done += block.durationMinutes
        goals.set(block.goalId, g)
      }
    }
  }
  const months = new Set(days.map(monthKey))
  const weekGoals: GoalItem[] = [
    ...getWeek(data, weekStart).goals,
    ...[...months].flatMap((m) => getMonth(data, m).goals),
  ]
  const seen = new Set<string>()
  const unique = weekGoals.filter((g) => (seen.has(g.id) ? false : (seen.add(g.id), true)))
  const currentMonth = today.slice(0, 7)
  const nextMonth = (() => {
    const d = parseDateKey(currentMonth + '-01')
    d.setMonth(d.getMonth() + 1)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
  })()
  const atRisk: ReviewStats['atRisk'] = []
  for (const page of Object.values(data.years)) {
    for (const goal of page.goals) {
      if (goal.done || !goal.targetMonth) continue
      if (goal.targetMonth <= nextMonth) {
        atRisk.push({ text: goal.text, targetMonth: goal.targetMonth, priority: goal.priority ?? 'medium', overdue: goal.targetMonth < currentMonth })
      }
    }
  }
  for (const goal of unique) {
    if (goal.done || !goal.targetMonth) continue
    if (goal.targetMonth <= nextMonth && !atRisk.some((r) => r.text === goal.text)) {
      atRisk.push({ text: goal.text, targetMonth: goal.targetMonth, priority: goal.priority ?? 'medium', overdue: goal.targetMonth < currentMonth })
    }
  }
  const end = days[6]! < today ? days[6]! : today
  return {
    weekStart,
    days,
    plannedMinutes,
    doneMinutes,
    missedCount,
    missedMinutes,
    byCategory: [...cats.values()].sort((a, b) => b.planned - a.planned),
    byGoal: [...goals.values()].sort((a, b) => b.planned - a.planned),
    goalsCompleted: unique.filter((g) => g.done).map((g) => g.text),
    goalsOpen: unique.filter((g) => !g.done).map((g) => g.text),
    habits: data.habits.map((h) => ({
      name: h.name,
      doneDays: days.filter((d) => (data.habitLog[d] ?? []).includes(h.id)).length,
      streak: streakTo(data, h.id, end),
    })),
    atRisk,
  }
}

const h = (m: number) => Math.round((m / 60) * 10) / 10

export function reviewFacts(data: PlannerData, stats: ReviewStats) {
  const briefs: Array<{ goal: string; brief: string; priority: GoalPriority; targetMonth?: string }> = []
  const all = [...Object.values(data.years), ...Object.values(data.months), ...Object.values(data.weeks)].flatMap((p) => p.goals)
  for (const goal of all) {
    if (goal.brief && !goal.done && briefs.length < 8) briefs.push({ goal: goal.text.slice(0, 60), brief: goal.brief.slice(0, 240), priority: goal.priority ?? 'medium', targetMonth: goal.targetMonth })
  }
  return {
    hoursPlanned: h(stats.plannedMinutes),
    hoursDone: h(stats.doneMinutes),
    missedBoxes: stats.missedCount,
    missedHours: h(stats.missedMinutes),
    byCategory: stats.byCategory.map((c) => ({ name: c.name, planned: h(c.planned), done: h(c.done) })),
    byGoal: stats.byGoal.map((g) => ({ goal: g.text.slice(0, 60), planned: h(g.planned), done: h(g.done), priority: g.priority, targetMonth: g.targetMonth })),
    goalsCompleted: stats.goalsCompleted.slice(0, 10),
    goalsOpen: stats.goalsOpen.slice(0, 12),
    habits: stats.habits,
    atRisk: stats.atRisk.slice(0, 8),
    briefs,
  }
}

function cleanFocus(value: unknown): WeeklyReview['nextFocus'] {
  if (!Array.isArray(value)) return []
  const out: WeeklyReview['nextFocus'] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const text = String(row.text ?? row.goal ?? '').trim().slice(0, 120)
    if (!text) continue
    const hours = Number(row.hours)
    out.push({ text, hours: Number.isFinite(hours) && hours > 0 ? Math.min(40, Math.round(hours * 2) / 2) : 2 })
    if (out.length >= 6) break
  }
  return out
}

export async function writeWeeklyReview(data: PlannerData, stats: ReviewStats, apiKey: string): Promise<WeeklyReview> {
  const facts = reviewFacts(data, stats)
  let parsed: Record<string, unknown> | null = null
  if (apiKey.trim() === 'mock') {
    const slipped = stats.byCategory.filter((c) => c.done < c.planned).map((c) => c.name)
    parsed = {
      review:
        'Wins: ' + h(stats.doneMinutes) + 'h of ' + h(stats.plannedMinutes) + 'h planned were done' + (stats.goalsCompleted.length ? ', and you finished ' + stats.goalsCompleted.join(', ') : '') + '.\n' +
        'Slipped: ' + stats.missedCount + ' boxes were missed' + (slipped.length ? ', mostly in ' + slipped.join(', ') : '') + '.\n' +
        'Suggestions: 1) Move missed boxes to the next free slot. 2) Give high-priority goals the morning. 3) Keep Sunday light.',
      nextFocus: (stats.goalsOpen.length ? stats.goalsOpen : ['Plan the week']).slice(0, 3).map((text, i) => ({ text, hours: i === 0 ? 4 : 2 })),
    }
  } else {
    const system =
      'You write a short weekly review for a personal planner. Reply with JSON only: {"review":"","nextFocus":[{"text":"","hours":3}]}. ' +
      'review: under 160 words, three parts labelled Wins, Slipped, Suggestions, with exactly 3 suggestions. Use the numbers given; mention patterns (which categories or days slipped). Respect goal briefs, priorities and target months. ' +
      'nextFocus: 3 to 5 focus goals for next week with suggested hours, preferring open, high-priority and at-risk goals. Use existing goal texts when possible.'
    let lastError: unknown
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      try {
        const raw = await chatNemotronJson(
          data.settings,
          apiKey,
          [
            { role: 'system', content: attempt ? system + ' Your previous reply was not valid JSON. Reply with one JSON object only.' : system },
            { role: 'user', content: JSON.stringify(facts) },
          ],
          1400,
        data,)
        if (raw && typeof raw === 'object') parsed = raw as Record<string, unknown>
        else if (typeof raw === 'string') parsed = { review: raw }
      } catch (error) {
        if (error instanceof AiError && /could not be reached|returned \d+/.test(error.message)) throw error
        lastError = error
      }
    }
    if (!parsed) throw lastError instanceof AiError ? lastError : new AiError('The review could not be read. Try again.')
  }
  const text = String(parsed.review ?? parsed.text ?? '').trim().slice(0, 3000)
  if (!text) throw new AiError('The AI returned an empty review.')
  let nextFocus = cleanFocus(parsed.nextFocus)
  if (nextFocus.length === 0) nextFocus = stats.goalsOpen.slice(0, 3).map((t) => ({ text: t, hours: 2 }))
  // Link focus items to existing goals by text so timeboxing can use them.
  const all = [...Object.values(data.weeks), ...Object.values(data.months), ...Object.values(data.years)].flatMap((p) => p.goals)
  nextFocus = nextFocus.map((item) => {
    const hit = all.find((g) => g.text.trim().toLowerCase() === item.text.trim().toLowerCase())
    return hit ? { ...item, goalId: hit.id } : item
  })
  return { at: new Date().toISOString(), text, nextFocus }
}

/** Which week the Sunday/Monday banner should offer, or null. */
export function reviewBannerWeek(data: PlannerData, now = new Date()): string | null {
  const today = todayKey(now)
  const weekday = now.getDay()
  let week: string | null = null
  if (weekday === 0) week = weekStartKey(today)
  else if (weekday === 1 && now.getHours() < 12) week = addDays(weekStartKey(today), -7)
  if (!week) return null
  return data.weeks[week]?.aiReview ? null : week
}
