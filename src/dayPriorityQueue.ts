import { applyQueueAction } from './completedPriorities'
import { dayPriorityBoxId, dayPriorityStatuses, effectiveBlockDuration, isAutoPriorityBox, priorityDurationMinutes, syncDayPriorityBoxes } from './dayPriorityBoxer'
import { reserveHabits } from './habitSchedule'
import { addDays, canPlace, getDay, SLOT_MINUTES, todayKey } from './time'
import type { PeriodPriority, PlannerData, QueuedDayPriority, TimeBlock } from './types'

export const QUEUED_PRIORITY_PREFIX = 'dpq:'
export const PROMOTED_PRIORITY_PREFIX = 'dpqp:'

export function queuedDayPriorityId(priorityId: string): string {
  return QUEUED_PRIORITY_PREFIX + priorityId
}

export function promotedPriorityId(date: string, priorityId: string): string {
  return PROMOTED_PRIORITY_PREFIX + date + ':' + priorityId
}

export function enqueueDayPriority(data: PlannerData, date: string, item: PeriodPriority): PlannerData {
  const id = queuedDayPriorityId(item.id)
  const existing = data.queuedDayPriorities ?? []
  const already = existing.some((q) => q.id === id)
  const entry: QueuedDayPriority = {
    id,
    priorityId: item.id,
    text: item.text,
    ...(item.goalId ? { goalId: item.goalId } : {}),
    sourceDate: date,
    durationMinutes: priorityDurationMinutes(data, item.goalId),
    addedAt: Date.now(),
  }
  const withoutFromDay = applyQueueAction(data, 'day', date, { type: 'remove', id: item.id })
  const day = withoutFromDay.days[date]
  const boxId = dayPriorityBoxId(date, item.id)
  const cleanedDay = day
    ? { ...day, blocks: day.blocks.filter((b) => b.id !== boxId) }
    : undefined
  return {
    ...withoutFromDay,
    ...(cleanedDay ? { days: { ...withoutFromDay.days, [date]: cleanedDay } } : {}),
    queuedDayPriorities: already ? existing : [...existing, entry],
  }
}

export function removeQueuedDayPriority(data: PlannerData, id: string): PlannerData {
  const existing = data.queuedDayPriorities ?? []
  const next = existing.filter((q) => q.id !== id)
  if (next.length === existing.length) return data
  return { ...data, queuedDayPriorities: next }
}

function dailyLimitMinutes(data: PlannerData): number {
  const raw = data.settings.timeboxDailyHours
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw * 60)
  return Math.max(60, data.settings.dayEndMinutes - data.settings.dayStartMinutes)
}

function canFitOnDate(data: PlannerData, date: string, durationMinutes: number, now: Date): boolean {
  if (data.settings.skipDays?.[date]) return false
  const day = getDay(data, date)
  const habitRes = reserveHabits(data, date)
  const habitMinutes =
    day.blocks.filter((b) => !!b.habitId).reduce((s, b) => s + b.durationMinutes, 0) +
    habitRes.blocks.reduce((s, b) => s + b.durationMinutes, 0)
  const workMinutes = day.blocks
    .filter((b) => !b.habitId && !b.travel && !b.journey)
    .reduce((s, b) => s + effectiveBlockDuration(b), 0)
  const limitMin = dailyLimitMinutes(data)
  if (limitMin - habitMinutes - workMinutes < durationMinutes) return false

  const startMin =
    date === todayKey(now)
      ? Math.max(data.settings.dayStartMinutes, Math.ceil((now.getHours() * 60 + now.getMinutes()) / SLOT_MINUTES) * SLOT_MINUTES)
      : data.settings.dayStartMinutes
  const occupied: TimeBlock[] = [...day.blocks.filter((b) => !b.travel && effectiveBlockDuration(b) > 0), ...habitRes.blocks]
  for (let m = startMin; m + durationMinutes <= data.settings.dayEndMinutes; m += SLOT_MINUTES) {
    if (canPlace(occupied, { startMinutes: m, durationMinutes })) return true
  }
  return false
}

/**
 * Automatically promotes queued Day priorities into today (if time freed up) or the next available
 * day with free capacity, in queue order. Deterministic IDs & idempotent across sync/undo.
 */
export function promoteQueuedDayPriorities(
  data: PlannerData,
  anchorDate: string,
  now = new Date(),
  lookaheadDays = 14,
): PlannerData {
  const queue = data.queuedDayPriorities ?? []
  if (!queue.length) return data

  const today = todayKey(now)
  const startDate = anchorDate >= today ? anchorDate : today
  const candidateDates = Array.from({ length: lookaheadDays + 1 }, (_, i) => addDays(startDate, i))
  if (startDate !== today) candidateDates.unshift(today)

  let cur = data
  const remaining: QueuedDayPriority[] = []
  const touchedDates: string[] = []

  for (const item of queue) {
    const dur = Math.max(SLOT_MINUTES, item.durationMinutes || SLOT_MINUTES)
    let promoted = false
    for (const d of candidateDates) {
      if (!canFitOnDate(cur, d, dur, now)) continue
      const beforeTry = cur
      const pId = promotedPriorityId(d, item.priorityId)
      const day = getDay(cur, d)
      const exists =
        day.priorities.some((p) => p?.id === pId) ||
        (day.priorityQueue ?? []).some((p) => p.id === pId)
      if (!exists) {
        cur = applyQueueAction(cur, 'day', d, {
          type: 'save',
          item: {
            id: pId,
            text: item.text,
            done: false,
            ...(item.goalId ? { goalId: item.goalId, goalMode: 'own' as const } : {}),
          },
        })
      }
      // Box immediately so subsequent queue items see the updated capacity!
      cur = syncDayPriorityBoxes(cur, [d], now)
      // Verify it actually got boxed directly OR allocated inside a parent box
      const st = dayPriorityStatuses(cur, d, now).get(pId)
      const wasPlaced = st?.status === 'boxed' || st?.status === 'parent-box'
      if (wasPlaced) {
        touchedDates.push(d)
        promoted = true
        break
      }
      // Roll back so failed placement never leaves orphan unboxed priorities behind
      cur = beforeTry
    }
    if (!promoted) remaining.push(item)
  }

  if (remaining.length === queue.length && touchedDates.length === 0) return data
  return {
    ...cur,
    queuedDayPriorities: remaining,
  }
}

export { isAutoPriorityBox }
