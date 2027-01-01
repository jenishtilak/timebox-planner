import { chatNemotronJson, AiError } from './nvidia'
import { addDays, addMonths, monthKey, weekStartKey } from './time'
import type { GoalItem, GoalPriority, PlannerData } from './types'
import { hasChat, promptFits, recentChat } from './chatContext'
import { spreadBreakdownItems, termMonthsList } from './termCoverage'

export type BreakScope = 'year' | 'month' | 'week'

export type SubGoalDraft = {
  placeId?: string
  placeIds?: string[]
  key: string
  text: string
  estimatedHours: number
  /** Year scope: 'YYYY-MM'. Month scope: week start 'YYYY-MM-DD'. Week scope: ''. */
  target: string
  include: boolean
}

export type BreakdownDraft = {
  scope: BreakScope
  parent: GoalItem
  anchor: string
  items: SubGoalDraft[]
  /** Week scope only: where to put the tasks. */
  destination: 'week' | 'dump'
  /** Number of recent chat messages sent to the AI. */
  chatMessages?: number
  /** Note when post-processing spread steps across the full term. */
  spreadNote?: string
}

let counter = 0

function priorityOf(goal: GoalItem): GoalPriority {
  return goal.priority ?? 'medium'
}

export function weeksOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y ?? 2027, m ?? 1, 0).getDate()
  const starts: string[] = []
  for (let day = 1; day <= last; day++) {
    const key = month + '-' + String(day).padStart(2, '0')
    const start = weekStartKey(key)
    if (!starts.includes(start)) starts.push(start)
  }
  return starts
}

function childrenOf(data: PlannerData, parentId: string): GoalItem[] {
  const all: GoalItem[] = []
  for (const page of Object.values(data.months)) all.push(...page.goals)
  for (const page of Object.values(data.weeks)) all.push(...page.goals)
  return all.filter((goal) => goal.parentId === parentId)
}

export function subGoalProgress(data: PlannerData, parentId: string): { done: number; total: number } | null {
  const kids = childrenOf(data, parentId)
  if (kids.length === 0) return null
  return { done: kids.filter((goal) => goal.done).length, total: kids.length }
}

function mockItems(scope: BreakScope, parent: GoalItem, anchor: string): Array<Record<string, unknown>> {
  const base = parent.text
  if (scope === 'year') {
    const start = parent.targetMonth ?? monthKey(anchor)
    return [
      { text: 'Research and plan: ' + base, estimatedHours: 4, targetMonth: start },
      { text: 'First milestone: ' + base, estimatedHours: 8, targetMonth: addMonths(start, 1) },
      { text: 'Finish and review: ' + base, estimatedHours: 6, targetMonth: addMonths(start, 2) },
    ]
  }
  if (scope === 'month') {
    const weeks = weeksOfMonth(monthKey(anchor))
    return [
      { text: 'Start: ' + base, estimatedHours: 3, targetWeek: weeks[0] },
      { text: 'Middle: ' + base, estimatedHours: 3, targetWeek: weeks[Math.min(1, weeks.length - 1)] },
      { text: 'Finish: ' + base, estimatedHours: 2, targetWeek: weeks[Math.min(2, weeks.length - 1)] },
    ]
  }
  return [
    { text: 'List the first steps for: ' + base, estimatedHours: 1 },
    { text: 'Do one focused session on: ' + base, estimatedHours: 2 },
    { text: 'Review progress on: ' + base, estimatedHours: 0.5 },
  ]
}

function cleanHours(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return fallback
  return Math.min(200, Math.max(0.5, Math.round(n * 2) / 2))
}

export async function suggestGoalBreakdown(
  data: PlannerData,
  scope: BreakScope,
  parent: GoalItem,
  anchor: string,
  apiKey: string,
): Promise<BreakdownDraft> {
  const year = anchor.slice(0, 4)
  let raw: unknown
  let chatCount = 0
  const chat = parent.chat
  if (apiKey.trim() === 'mock') {
    const items = mockItems(scope, parent, anchor)
    if (hasChat(chat)) {
      const lines = recentChat(chat)
      chatCount = lines.length
      const lastUser = [...(chat ?? [])].reverse().find((m) => m.role === 'user' && m.text.trim())
      const detail = (lastUser?.text ?? chat![chat!.length - 1]!.text).trim()
      items[0] = { ...items[0], text: ('Apply chat details: ' + detail).slice(0, 90) }
    }
    raw = { subgoals: items }
  } else {
    const startMonth = monthKey(anchor)
    const termMonths = scope === 'year' ? termMonthsList(startMonth, parent.targetMonth) : []
    const targetRule =
      scope === 'year'
        ? (termMonths.length >= 2
          ? 'targetMonth as YYYY-MM spanning the full term from ' + startMonth + ' through ' + parent.targetMonth + ' (' + termMonths.join(', ') + '). ' +
            'You MUST cover the entire term up to ' + parent.targetMonth + ' (do not finish months early), leaving roughly 10% of the time as final review/buffer in ' + parent.targetMonth
          : 'targetMonth as YYYY-MM within ' + year + (parent.targetMonth ? ', not after ' + parent.targetMonth : ''))
        : scope === 'month'
          ? 'targetWeek as the Monday date YYYY-MM-DD of a week in ' + monthKey(anchor) + ' (Mondays: ' + weeksOfMonth(monthKey(anchor)).join(', ') + ')'
          : 'no target needed'
    const countRule = scope === 'year' && termMonths.length >= 6
      ? '3 to ' + Math.min(12, termMonths.length) + ' smaller milestones or sub-goals'
      : '3 to 6 smaller milestones or sub-goals'
    let system =
      'You break one large goal into ' + countRule + ', in order. Reply with JSON only: ' +
      '{"subgoals":[{"text":"","estimatedHours":2,"targetMonth":"","targetWeek":""}]}. ' +
      'Use ' + targetRule + '. estimatedHours is a realistic number. Keep each text under 90 characters.' +
      (parent.brief ? ' Goal brief: ' + parent.brief.slice(0, 500) : '')
    const userData: Record<string, unknown> = {
      goal: parent.text,
      level: scope,
      category: data.categories.find((c) => c.id === parent.categoryId)?.name,
      priority: priorityOf(parent),
      startMonth: scope === 'year' ? startMonth : undefined,
      targetMonth: parent.targetMonth,
      termMonths: termMonths.length >= 2 ? termMonths : undefined,
      estimatedHours: parent.estimatedHours,
      today: anchor,
    }
    let user = JSON.stringify(userData)
    if (hasChat(chat)) {
      const briefSuffix = parent.brief ? ' Goal brief: ' + parent.brief.slice(0, 500) : ''
      const baseSystem = briefSuffix && system.endsWith(briefSuffix)
        ? system.slice(0, -briefSuffix.length) + ' Goal brief: ' + parent.brief!.slice(0, 1200)
        : system
      system = baseSystem +
        ' Also use the goal chat in the user message. Reflect the user\'s constraints, preferences, markets and priorities from that chat in the sub-goals and their hour estimates. ' +
        'If the chat conflicts with the brief, prefer the user\'s most recent statement.'
      const compact = (lines: string[]) => JSON.stringify({ ...userData, goalChat: lines.join('\n') })
      const lines = recentChat(chat, { maxMessages: 20, maxWords: 1500, maxTokens: 3000 }, (text) =>
        promptFits(system, JSON.stringify({ ...userData, goalChat: text }), 6500))
      chatCount = lines.length
      if (lines.length) user = compact(lines)
    }
    let lastError: unknown
    raw = null
    for (let attempt = 0; attempt < 2 && raw === null; attempt++) {
      try {
        raw = await chatNemotronJson(
          data.settings,
          apiKey,
          [
            { role: 'system', content: attempt ? system + ' Your previous reply was not valid JSON. Reply with one JSON object only.' : system },
            { role: 'user', content: user },
          ],
          1500,
        data,)
      } catch (error) {
        if (error instanceof AiError && /could not be reached|returned \d+/.test(error.message)) throw error
        lastError = error
      }
    }
    if (raw === null) throw lastError instanceof AiError ? lastError : new AiError('The model reply could not be read as a breakdown.')
  }

  const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const list = Array.isArray(row.subgoals) ? row.subgoals : Array.isArray(row.items) ? row.items : []
  const weeks = weeksOfMonth(monthKey(anchor))
  const items: SubGoalDraft[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const text = String(item.text ?? '').trim().slice(0, 140)
    if (!text) continue
    let target = ''
    if (scope === 'year') {
      const t = String(item.targetMonth ?? '').trim()
      const startMonth = monthKey(anchor)
      const validTerm = /^\d{4}-\d{2}$/.test(t) && (parent.targetMonth ? (t >= startMonth && t <= parent.targetMonth) : t.slice(0, 4) === year)
      target = validTerm ? t : parent.targetMonth ?? startMonth
      if (parent.targetMonth && target > parent.targetMonth) target = parent.targetMonth
    } else if (scope === 'month') {
      const t = String(item.targetWeek ?? '').trim()
      const monday = /^\d{4}-\d{2}-\d{2}$/.test(t) ? weekStartKey(t) : ''
      target = weeks.includes(monday) ? monday : weeks[Math.min(items.length, weeks.length - 1)] ?? weekStartKey(anchor)
    }
    counter += 1
    items.push({ key: 'sg-' + counter, text, estimatedHours: cleanHours(item.estimatedHours, 2), target, include: true })
    if (items.length >= 14) break
  }
  if (items.length === 0) throw new AiError('The AI did not suggest any sub-goals.')
  if (scope === 'year' && parent.targetMonth) {
    const spread = spreadBreakdownItems(data, parent, anchor, items)
    if (spread.spread) {
      return {
        scope, parent, anchor, items: spread.items, destination: 'week',
        ...(chatCount ? { chatMessages: chatCount } : {}),
        ...(spread.note ? { spreadNote: spread.note } : {}),
      }
    }
  }
  return { scope, parent, anchor, items, destination: 'week', ...(chatCount ? { chatMessages: chatCount } : {}) }
}

export { addDays }
