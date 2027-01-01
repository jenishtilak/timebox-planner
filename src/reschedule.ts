import { applyRecurring } from './follow'
import { addDays, getDay, nowMinutes, parseDateKey, todayKey } from './time'
import type { GoalItem, GoalPriority, PlannerData, TimeBlock } from './types'

export type MissedBlock = {
  date: string
  block: TimeBlock
  goalText?: string
  priority: GoalPriority
  targetMonth?: string
}

export type RescheduleMove = {
  key: string
  fromDate: string
  blockId: string
  title: string
  durationMinutes: number
  fromStart: number
  toDate: string | null
  toStart: number | null
  priority: GoalPriority
  goalText?: string
  include: boolean
}

const RANK: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }

function goalOf(data: PlannerData, id?: string): GoalItem | undefined {
  if (!id) return undefined
  for (const pages of [data.weeks, data.months, data.years]) {
    for (const page of Object.values(pages)) {
      const hit = (page.goals as GoalItem[]).find((g) => g.id === id)
      if (hit) return hit
    }
  }
  return undefined
}

/** Stored boxes from the last lookback days (and earlier today) that are not done and whose time has passed. */
export function findMissed(data: PlannerData, now = new Date(), lookback = 7): MissedBlock[] {
  const today = todayKey(now)
  const nowMin = nowMinutes(now)
  const out: MissedBlock[] = []
  for (let i = lookback; i >= 0; i--) {
    const date = addDays(today, -i)
    const page = data.days[date]
    if (!page) continue
    for (const block of page.blocks) {
      if (block.done) continue
      const ended = date < today || block.startMinutes + block.durationMinutes <= nowMin
      if (!ended) continue
      const goal = goalOf(data, block.goalId)
      out.push({
        date,
        block,
        goalText: goal?.text,
        priority: goal?.priority ?? (block.priority ? 'high' : 'medium'),
        targetMonth: goal?.targetMonth,
      })
    }
  }
  return out.sort(
    (a, b) =>
      RANK[a.priority] - RANK[b.priority] ||
      (a.targetMonth ?? '9999-99').localeCompare(b.targetMonth ?? '9999-99') ||
      a.date.localeCompare(b.date) ||
      a.block.startMinutes - b.block.startMinutes,
  )
}

type Busy = { start: number; end: number }

function busyOn(data: PlannerData, date: string, ignore: Set<string>): Busy[] {
  const page = getDay(applyRecurring(data, date), date)
  return page.blocks.filter((b) => !ignore.has(b.id)).map((b) => ({ start: b.startMinutes, end: b.startMinutes + b.durationMinutes }))
}

/** Plan moves for missed boxes into the next free slots from now onward. Deterministic. */
export function planReschedule(data: PlannerData, missed: MissedBlock[], skipWeekdays: number[] = [], now = new Date(), horizonDays = 14): RescheduleMove[] {
  const today = todayKey(now)
  const nowMin = nowMinutes(now)
  const moving = new Set(missed.map((m) => m.block.id))
  const start0 = data.settings.dayStartMinutes
  const end0 = data.settings.dayEndMinutes
  const placedByDay = new Map<string, Busy[]>()
  const moves: RescheduleMove[] = []
  for (const item of missed) {
    const duration = Math.max(30, item.block.durationMinutes)
    let found: { date: string; start: number } | null = null
    for (let offset = 0; offset <= horizonDays && !found; offset++) {
      const date = addDays(today, offset)
      if (skipWeekdays.includes(parseDateKey(date).getDay())) continue
      const busy = [...busyOn(data, date, moving), ...(placedByDay.get(date) ?? [])]
      let cursor = start0
      if (date === today) cursor = Math.max(cursor, Math.ceil(nowMin / 30) * 30)
      for (let start = cursor; start + duration <= end0; start += 30) {
        if (busy.every((b) => start + duration <= b.start || start >= b.end)) {
          found = { date, start }
          break
        }
      }
    }
    if (found) placedByDay.set(found.date, [...(placedByDay.get(found.date) ?? []), { start: found.start, end: found.start + duration }])
    moves.push({
      key: item.date + ':' + item.block.id,
      fromDate: item.date,
      blockId: item.block.id,
      title: item.block.title,
      durationMinutes: duration,
      fromStart: item.block.startMinutes,
      toDate: found?.date ?? null,
      toStart: found?.start ?? null,
      priority: item.priority,
      goalText: item.goalText,
      include: found !== null,
    })
  }
  return moves
}

export function applyMoves(data: PlannerData, moves: RescheduleMove[]): { data: PlannerData; moved: number } {
  let next = data
  let moved = 0
  for (const move of moves) {
    if (!move.include || !move.toDate || move.toStart === null) continue
    const source = next.days[move.fromDate]
    const block = source?.blocks.find((b) => b.id === move.blockId)
    if (!source || !block || block.done) continue
    const target = move.toDate
    next = applyRecurring(next, target)
    const targetPage = getDay(next, target)
    const candidate = { startMinutes: move.toStart, durationMinutes: move.durationMinutes }
    const clash = targetPage.blocks.some(
      (b) => b.id !== block.id && candidate.startMinutes < b.startMinutes + b.durationMinutes && b.startMinutes < candidate.startMinutes + candidate.durationMinutes,
    )
    if (clash) continue
    const days = { ...next.days }
    const src = days[move.fromDate]!
    days[move.fromDate] = {
      ...src,
      blocks: src.blocks.filter((b) => b.id !== block.id),
      skippedRecurring: block.recurringId && move.fromDate !== target ? [...new Set([...(src.skippedRecurring ?? []), block.recurringId])] : src.skippedRecurring,
    }
    const dst = days[target] ?? getDay(next, target)
    const kept = dst.blocks.filter((b) => b.id !== block.id)
    days[target] = { ...dst, blocks: [...kept, { ...block, startMinutes: move.toStart, durationMinutes: move.durationMinutes }] }
    next = { ...next, days }
    moved += 1
  }
  return { data: next, moved }
}
