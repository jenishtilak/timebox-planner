import { chatNemotronJson, AiError } from './nvidia'
import { goalHours } from './goalHours'
import { subGoalProgress } from './aiBreakdown'
import type { GoalChatMessage, GoalItem, GoalPriority, PlannerData } from './types'

export type GoalChatAction =
  | { kind: 'subgoals'; label: string; items: Array<{ text: string; estimatedHours?: number }> }
  | { kind: 'priority'; label: string; priority: GoalPriority }
  | { kind: 'targetMonth'; label: string; targetMonth: string }
  | { kind: 'timebox'; label: string; hours: number }

export type GoalChatReply = {
  reply: string
  brief?: string
  actions: GoalChatAction[]
}

export const CHAT_CAP = 50

export function findGoal(data: PlannerData, goalId: string): GoalItem | undefined {
  for (const page of Object.values(data.years)) {
    const hit = page.goals.find((goal) => goal.id === goalId)
    if (hit) return hit
  }
  for (const page of Object.values(data.months)) {
    const hit = page.goals.find((goal) => goal.id === goalId)
    if (hit) return hit
  }
  for (const page of Object.values(data.weeks)) {
    const hit = page.goals.find((goal) => goal.id === goalId)
    if (hit) return hit
  }
  return undefined
}

function subGoalsOf(data: PlannerData, parentId: string): GoalItem[] {
  const all: GoalItem[] = []
  for (const page of Object.values(data.months)) all.push(...page.goals)
  for (const page of Object.values(data.weeks)) all.push(...page.goals)
  return all.filter((goal) => goal.parentId === parentId)
}

export function goalContext(data: PlannerData, goal: GoalItem, today: string) {
  const hours = goalHours(data).get(goal.id)
  const progress = subGoalProgress(data, goal.id)
  return {
    goal: goal.text,
    category: data.categories.find((c) => c.id === goal.categoryId)?.name,
    priority: goal.priority ?? 'medium',
    targetMonth: goal.targetMonth,
    estimatedHours: goal.estimatedHours,
    done: goal.done,
    brief: goal.brief,
    subGoals: subGoalsOf(data, goal.id).slice(0, 12).map((sub) => ({ text: sub.text.slice(0, 80), done: sub.done })),
    subGoalsDone: progress ? progress.done + '/' + progress.total : undefined,
    hoursScheduled: hours ? Math.round((hours.scheduled / 60) * 10) / 10 : 0,
    hoursDone: hours ? Math.round((hours.done / 60) * 10) / 10 : 0,
    today,
  }
}

const SYSTEM =
  'You are a planning coach helping the user understand and reach one goal. ' +
  'If the goal has no brief yet, start by asking 2 or 3 short clarifying questions (why it matters, what done looks like, current level, constraints or preferred times, deadline). ' +
  'Once you know enough, write a concise goal brief of a few lines: Outcome, Success criteria, Constraints, Notes. ' +
  'Reply with JSON only: {"reply":"","brief":"","actions":[]}. ' +
  'reply is your message to the user, under 120 words. brief is the full proposed brief only when it is new or changed, otherwise omit it. ' +
  'actions are optional proposals the user can tap: ' +
  '{"kind":"subgoals","items":[{"text":"","estimatedHours":2}]}, {"kind":"priority","priority":"high|medium|low"}, ' +
  '{"kind":"targetMonth","targetMonth":"YYYY-MM"}, {"kind":"timebox","hours":3}. Propose at most 2 actions, only when useful.'

function parseActions(value: unknown): GoalChatAction[] {
  if (!Array.isArray(value)) return []
  const out: GoalChatAction[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    if (row.kind === 'subgoals' && Array.isArray(row.items)) {
      const items = row.items
        .map((item) => {
          const r: Record<string, unknown> = item && typeof item === 'object' ? (item as Record<string, unknown>) : { text: item }
          const hours = Number(r.estimatedHours)
          return { text: String(r.text ?? '').trim().slice(0, 140), ...(Number.isFinite(hours) && hours > 0 ? { estimatedHours: Math.min(200, hours) } : {}) }
        })
        .filter((item) => item.text)
        .slice(0, 8)
      if (items.length) out.push({ kind: 'subgoals', label: 'Add ' + items.length + ' sub-goals', items })
    } else if (row.kind === 'priority' && (row.priority === 'high' || row.priority === 'medium' || row.priority === 'low')) {
      out.push({ kind: 'priority', label: 'Set priority ' + row.priority, priority: row.priority })
    } else if (row.kind === 'targetMonth' && typeof row.targetMonth === 'string' && /^\d{4}-\d{2}$/.test(row.targetMonth)) {
      out.push({ kind: 'targetMonth', label: 'Set target month ' + row.targetMonth, targetMonth: row.targetMonth })
    } else if (row.kind === 'timebox') {
      const hours = Number(row.hours)
      if (Number.isFinite(hours) && hours > 0) out.push({ kind: 'timebox', label: 'Timebox ' + hours + 'h this week', hours: Math.min(40, hours) })
    }
    if (out.length >= 2) break
  }
  return out
}

export function parseChatReply(raw: unknown, currentBrief?: string): GoalChatReply {
  if (typeof raw === 'string') return { reply: raw.trim(), actions: [] }
  const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const reply = String(row.reply ?? row.message ?? '').trim()
  const brief = typeof row.brief === 'string' ? row.brief.trim().slice(0, 1200) : ''
  return {
    reply: reply || 'Could you tell me a bit more about this goal?',
    ...(brief && brief !== (currentBrief ?? '').trim() ? { brief } : {}),
    actions: parseActions(row.actions),
  }
}

export async function askGoalChat(
  data: PlannerData,
  goal: GoalItem,
  history: GoalChatMessage[],
  userText: string,
  today: string,
  apiKey: string,
): Promise<GoalChatReply> {
  if (apiKey.trim() === 'mock') {
    if (!goal.brief && history.filter((m) => m.role === 'user').length === 0) {
      return {
        reply: 'Let me understand "' + goal.text + '". Why does this goal matter to you? What does done look like? And are there times or constraints I should respect?',
        actions: [],
      }
    }
    if (!goal.brief) {
      return {
        reply: 'Thanks. Here is a goal brief based on what you said. Accept it if it looks right.',
        brief: 'Outcome: ' + goal.text + ' is finished.\nSuccess criteria: ' + userText.slice(0, 120) + '\nConstraints: preferred focus time in the morning.\nNotes: review progress weekly.',
        actions: [{ kind: 'subgoals', label: 'Add 3 sub-goals', items: [{ text: 'Plan the first step', estimatedHours: 1 }, { text: 'Do the main work', estimatedHours: 3 }, { text: 'Review and finish', estimatedHours: 1 }] }],
      }
    }
    return {
      reply: 'You have ' + (goalContext(data, goal, today).hoursDone) + 'h done so far. Start with one small session this week and keep the brief in mind.',
      actions: [{ kind: 'timebox', label: 'Timebox 3h this week', hours: 3 }],
    }
  }
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: SYSTEM + ' Goal context: ' + JSON.stringify(goalContext(data, goal, today)) },
  ]
  for (const message of history.slice(-12)) {
    messages.push({ role: message.role, content: message.text.slice(0, 600) })
  }
  messages.push({ role: 'user', content: userText || 'Please start: ask me a few short questions so you understand this goal.' })
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await chatNemotronJson(data.settings, apiKey, attempt ? [...messages, { role: 'user', content: 'Reply with one JSON object only.' }] : messages, 1200, data)
      return parseChatReply(raw, goal.brief)
    } catch (error) {
      if (error instanceof AiError && /could not be reached|returned \d+/.test(error.message)) throw error
      lastError = error
    }
  }
  throw lastError instanceof AiError ? lastError : new AiError('The AI reply could not be read.')
}
