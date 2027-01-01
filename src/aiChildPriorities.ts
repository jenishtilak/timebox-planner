import { AiError, chatNemotronJson } from './nvidia'
import { recentChat } from './chatContext'
import { childScope, childPeriods, childrenOf, effectiveGoalId, findPriority, goalCatalog, goalDescendants, parentOf, addChildPriority, type HierarchyNode } from './priorityHierarchy'
import { nowMinutes, todayKey } from './time'
import { isSkipDay } from './skipDays'
import type { GoalItem, PlannerData } from './types'

export type ChildProposal = { key: string; text: string; period: string; include: boolean; goalId?: string }

export function availableChildPeriods(data: PlannerData, parent: HierarchyNode, now = new Date()): string[] {
  const today = todayKey(now)
  return childPeriods(parent).filter((period) => {
    if (parent.scope === 'year') return period >= today.slice(0, 7)
    if (parent.scope === 'week') {
      return period >= today && !isSkipDay(data, period) && !(period === today && nowMinutes(now) >= data.settings.dayEndMinutes)
    }
    const days = Array.from({ length: 7 }, (_, i) => {
      const [y, m, d] = period.split('-').map(Number)
      return todayKey(new Date(y!, m! - 1, d! + i))
    })
    return days.some((d) => d.slice(0, 7) === parent.key && d >= today && !isSkipDay(data, d) && !(d === today && nowMinutes(now) >= data.settings.dayEndMinutes))
  })
}

export function hierarchyGoalContext(data: PlannerData, n: HierarchyNode) {
  const goals = goalCatalog(data)
  const id = effectiveGoalId(data, n)
  const chain: GoalItem[] = []
  let g = id ? goals.get(id) : undefined
  while (g && !chain.some((x) => x.id === g!.id)) {
    chain.push(g)
    g = g.parentId ? goals.get(g.parentId) : undefined
  }
  const brief = chain.filter((x) => x.brief).map((x) => x.text + ': ' + x.brief).join('\n').slice(0, 1500)
  const chat = [...chain].reverse().flatMap((x) => x.chat ?? []).sort((a, b) => a.at.localeCompare(b.at))
  return {
    goal: chain[0] ? { id: chain[0].id, text: chain[0].text } : undefined,
    brief,
    chat: recentChat(chat, { maxMessages: 12, maxWords: 900, maxTokens: 1800 }),
    subgoals: id ? goalDescendants(data, id).slice(0, 15).map((x) => ({ id: x.id, text: x.text, done: x.done })) : [],
  }
}

export function childSuggestionContext(data: PlannerData, parent: HierarchyNode, now = new Date()) {
  const grand = parentOf(data, parent)
  return {
    parent: { text: parent.item.text, level: parent.scope, period: parent.key },
    higherPriority: grand?.item.text,
    childLevel: childScope(parent.scope),
    allowedPeriods: availableChildPeriods(data, parent, now),
    existingChildren: childrenOf(data, parent).map((c) => ({ text: c.item.text, period: c.key, done: c.item.done })),
    ...hierarchyGoalContext(data, parent),
  }
}

export async function suggestChildPriorities(data: PlannerData, parent: HierarchyNode, apiKey: string, now = new Date()): Promise<ChildProposal[]> {
  const context = childSuggestionContext(data, parent, now)
  if (!context.allowedPeriods.length) throw new AiError('There are no future days available in this period for child priorities.')
  let raw: unknown
  if (apiKey.trim() === 'mock') {
    const last = context.chat.filter((x) => x.startsWith('User:')).at(-1)
    raw = { children: [
      { text: last ? ('Apply: ' + last.slice(5).trim()).slice(0, 120) : 'Plan the first steps for ' + parent.item.text, period: context.allowedPeriods[0] },
      { text: 'Make progress on ' + parent.item.text, period: context.allowedPeriods[Math.min(1, context.allowedPeriods.length - 1)] },
      { text: 'Review ' + parent.item.text, period: context.allowedPeriods[Math.min(2, context.allowedPeriods.length - 1)] },
    ] }
  } else {
    raw = await chatNemotronJson(data.settings, apiKey, [
      { role: 'system', content: 'Suggest 3 to 6 concrete child priorities for the given parent priority. Each child belongs to the next lower level: a Year priority gets Month children (YYYY-MM), a Month priority gets Week children, and a Week priority gets Day children. Use the goal brief, sub-goals and goal chat. Prefer the user\'s most recent chat statements if they conflict with the brief. Do not duplicate existing children. Choose only periods listed in allowedPeriods. Reply with JSON only: {"children":[{"text":"","period":"YYYY-MM-DD","goalId":""}]}. goalId is optional and must be one of the listed sub-goals; omit it to inherit the parent goal.' },
      { role: 'user', content: JSON.stringify(context) },
    ], 1400, data)
  }
  const row = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const list = Array.isArray(row.children) ? row.children : Array.isArray(row.items) ? row.items : []
  const allowedGoals = new Set(context.subgoals.map((g) => g.id))
  const seen = new Set(context.existingChildren.map((c) => c.period + '|' + c.text.trim().toLowerCase()))
  const out: ChildProposal[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const text = typeof e.text === 'string' ? e.text.trim().slice(0, 500) : ''
    if (!text) continue
    const period = typeof e.period === 'string' && context.allowedPeriods.includes(e.period)
      ? e.period : context.allowedPeriods[out.length % context.allowedPeriods.length]!
    const key = period + '|' + text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key: 'child-' + (out.length + 1), text, period, include: true,
      ...(typeof e.goalId === 'string' && allowedGoals.has(e.goalId) ? { goalId: e.goalId } : {}) })
    if (out.length >= 8) break
  }
  if (!out.length) throw new AiError('The AI did not suggest any new child priorities.')
  return out
}

export function applyChildPriorities(data: PlannerData, parent: HierarchyNode, items: ChildProposal[], now = new Date()): PlannerData {
  const current = findPriority(data, parent.scope, parent.key, parent.item.id)
  if (!current) throw new AiError('The parent priority no longer exists.')
  const allowed = availableChildPeriods(data, current, now)
  let next = data
  const parentGoal = effectiveGoalId(data, current)
  const goals = new Set(parentGoal ? goalDescendants(data, parentGoal).map((g) => g.id) : [])
  for (const item of items) {
    if (!item.include || !item.text.trim()) continue
    if (!allowed.includes(item.period)) throw new AiError('A suggested priority is on a past or skipped day. Change its date or discard it.')
    const duplicate = childrenOf(next, current).some((c) => c.key === item.period && c.item.text.trim().toLowerCase() === item.text.trim().toLowerCase())
    if (duplicate) continue
    next = addChildPriority(next, current, item.period, item.text, item.goalId && goals.has(item.goalId) ? item.goalId : undefined)
  }
  return next
}
