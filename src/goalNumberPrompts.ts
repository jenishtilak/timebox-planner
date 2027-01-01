import { goalNumber, numberedItems } from './goalNumbers'
import type { PlannerData } from './types'

type Message<R extends string = string> = { role: R; content: string }
const MARKER = ' Permanent goal numbers are listed in the prompt.'

export function withGoalNumberPrompt<R extends string>(
  data: PlannerData | undefined,
  messages: Array<Message<R>>,
  selected?: Array<{ id: string; text: string; linkedGoalId?: string }>,
): Array<Message<R>> {
  if (!data?.goalNumbers || messages.some((m) => m.content.includes(MARKER))) return messages
  const content = messages.map((m) => m.content).join('\n')
  let decoded = content
  const userIndex = messages.findIndex((m) => m.role === 'user')
  let parsed: Record<string, unknown> | null = null
  if (userIndex >= 0) {
    try {
      const value: unknown = JSON.parse(messages[userIndex]!.content)
      if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>
      decoded = JSON.stringify(value, null, 0) + '\n' + content
    } catch {
      // Non-JSON messages are matched as plain text.
    }
  }

  type Entry = { number: string; goal: string; goalId?: string }
  const entries: Entry[] = []
  const seen = new Set<string>()
  const add = (id: string, text: string, temp?: string) => {
    const number = goalNumber(data, id)
    if (!number) return
    const key = number + ':' + (temp ?? '')
    if (seen.has(key)) return
    seen.add(key)
    entries.push({ number, goal: text.slice(0, 100), ...(temp ? { goalId: temp } : {}) })
  }
  selected?.forEach((g, index) => add(g.linkedGoalId ?? g.id, g.text, 'g' + (index + 1)))

  const items = numberedItems(data)
  const relevant = items.filter((item) =>
    decoded.includes(item.id) ||
    (item.text.length > 0 && decoded.includes(item.text)) ||
    (item.text.length > 40 && decoded.includes(item.text.slice(0, 40)))
  )
  const selectedNumbers = new Set(entries.map((e) => e.number))
  for (const item of relevant) {
    const number = goalNumber(data, item.id)
    if (number && !selectedNumbers.has(number)) add(item.id, item.text)
  }
  // Include a bounded set of other goals so the user can refer to any numbered goal.
  let extra = 0
  for (const item of items) {
    if (extra >= 30) break
    const number = goalNumber(data, item.id)
    if (!number || entries.some((e) => e.number === number)) continue
    if (entries.length >= 80) break
    add(item.id, item.text)
    extra++
  }
  if (!entries.length) return messages
  const limited = entries.slice(0, 80)

  if (parsed && Array.isArray(parsed.goals) && selected) {
    parsed.goals = (parsed.goals as Array<Record<string, unknown>>).map((row, index) => {
      const n = typeof row.goalId === 'string' ? Number(row.goalId.slice(1)) - 1 : index
      const g = selected[n]
      const number = g ? goalNumber(data, g.linkedGoalId ?? g.id) : undefined
      return number ? { ...row, goalNumber: number } : row
    })
  }
  const rule = MARKER + ' When referring to a goal or sub-goal in prose, you may use its permanent number (for example G12 or G12.1). Do not add these numbers to new goal or time-box titles. Continue to use the requested identifiers for goalId and other ID fields.'
  const result = messages.map((m) => ({ ...m }))
  if (parsed && userIndex >= 0) {
    parsed.goalNumbers = limited
    result[userIndex]!.content = JSON.stringify(parsed)
  }
  const sys = result.findIndex((m) => m.role === 'system')
  if (sys >= 0) {
    result[sys]!.content += rule + (parsed ? '' : ' Permanent goal numbers: ' + JSON.stringify(limited))
  } else if (result.length) {
    result[0]!.content += rule + (parsed ? '' : ' Permanent goal numbers: ' + JSON.stringify(limited))
  }
  return result
}
