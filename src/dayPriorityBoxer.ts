import { rankedPriorities } from './completedPriorities'
import { blockGoalId } from './goalNumbers'
import { reserveHabits } from './habitSchedule'
import { effectiveGoalId } from './priorityHierarchy'
import { canPlace, getDay, SLOT_MINUTES, todayKey } from './time'
import type { GoalItem, PeriodPriority, PlannerData, TimeBlock } from './types'

export const DAY_PRIORITY_BOX_PREFIX = 'dpbox:'

export function dayPriorityBoxId(date: string, priorityId: string): string {
  return DAY_PRIORITY_BOX_PREFIX + date + ':' + priorityId
}

export function isAutoPriorityBox(block: TimeBlock): boolean {
  return !!block.autoPriorityBox || block.id.startsWith(DAY_PRIORITY_BOX_PREFIX)
}

/** Effective minutes used by a block (accounts for auto-placed boxes finished early). */
export function effectiveBlockDuration(block: TimeBlock): number {
  if (block.done && typeof block.doneUsedMinutes === 'number' && Number.isFinite(block.doneUsedMinutes)) {
    return Math.max(0, block.doneUsedMinutes)
  }
  return block.durationMinutes
}

/**
 * Toggle done on a block, freeing unused time on auto-placed boxes finished before their scheduled end.
 * Manual boxes and boxes finished after their scheduled end keep their full duration.
 * Unticking restores originalDurationMinutes.
 */
export function applyDoneToAutoBox(block: TimeBlock, date: string, done: boolean, now = new Date()): TimeBlock {
  if (!isAutoPriorityBox(block)) {
    return { ...block, done }
  }
  if (!done) {
    const restored: TimeBlock = {
      ...block,
      done: false,
      durationMinutes: block.originalDurationMinutes ?? block.durationMinutes,
    }
    delete restored.originalDurationMinutes
    delete restored.doneUsedMinutes
    return restored
  }
  const origDur = block.originalDurationMinutes ?? block.durationMinutes
  const today = todayKey(now)
  const nowMin = now.getHours() * 60 + now.getMinutes()
  // Past day or after scheduled end: full duration used
  if (date < today || (date === today && nowMin >= block.startMinutes + origDur)) {
    const full: TimeBlock = { ...block, done: true, durationMinutes: origDur }
    delete full.originalDurationMinutes
    delete full.doneUsedMinutes
    return full
  }
  // Future day or before scheduled start: 0 minutes used (frees entire slot & budget)
  if (date > today || nowMin <= block.startMinutes) {
    return {
      ...block,
      done: true,
      durationMinutes: origDur,
      originalDurationMinutes: origDur,
      doneUsedMinutes: 0,
    }
  }
  // Finished mid-way: elapsed rounded up to 5 min
  const elapsed = nowMin - block.startMinutes
  const used = Math.min(origDur, Math.max(5, Math.ceil(elapsed / 5) * 5))
  if (used >= origDur) {
    const full: TimeBlock = { ...block, done: true, durationMinutes: origDur }
    delete full.originalDurationMinutes
    delete full.doneUsedMinutes
    return full
  }
  return {
    ...block,
    done: true,
    durationMinutes: used,
    originalDurationMinutes: origDur,
    doneUsedMinutes: used,
  }
}

function locateGoal(data: PlannerData, id: string): GoalItem | undefined {
  for (const y of Object.values(data.years ?? {})) {
    const g = y.goals.find((x) => x.id === id)
    if (g) return g
  }
  for (const m of Object.values(data.months ?? {})) {
    const g = m.goals.find((x) => x.id === id)
    if (g) return g
  }
  for (const w of Object.values(data.weeks ?? {})) {
    const g = w.goals.find((x) => x.id === id)
    if (g) return g
  }
  for (const d of Object.values(data.days ?? {})) {
    const g = d.dump.find((x) => x.id === id)
    if (g) return g as unknown as GoalItem
  }
  return undefined
}

export function rootGoalOf(data: PlannerData, goalId?: string): string | undefined {
  if (!goalId) return undefined
  const seen = new Set<string>()
  let cur: string | undefined = goalId
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const g = locateGoal(data, cur)
    if (!g?.parentId || seen.has(g.parentId)) return cur
    cur = g.parentId
  }
  return cur
}

export function priorityLinkedGoalId(data: PlannerData, date: string, item: PeriodPriority, rank: number): string | undefined {
  if (item.autoGoalId) return item.autoGoalId
  if (item.goalMode === 'none') return undefined
  if (item.goalId) return item.goalId
  return effectiveGoalId(data, { scope: 'day', key: date, item, rank })
}

export function priorityDurationMinutes(data: PlannerData, goalId?: string): number {
  if (goalId) {
    const g = locateGoal(data, goalId)
    if (g?.estimatedHours && g.estimatedHours > 0) {
      const mins = Math.round((g.estimatedHours * 60) / SLOT_MINUTES) * SLOT_MINUTES
      return Math.min(120, Math.max(SLOT_MINUTES, mins))
    }
  }
  return SLOT_MINUTES
}

/** Find active parent boxes on `date` whose goal or root matches `rootId`. */
export function parentBoxesForRoot(
  data: PlannerData,
  date: string,
  rootId: string,
  now = new Date(),
): TimeBlock[] {
  const day = data.days[date]
  if (!day) return []
  const today = todayKey(now)
  const nowMin = now.getHours() * 60 + now.getMinutes()
  return day.blocks
    .filter((b) => {
      if (b.travel || b.journey || b.habitId || isAutoPriorityBox(b)) return false
      if (b.done) return false
      const missed = date < today || (date === today && b.startMinutes + b.durationMinutes <= nowMin)
      if (missed) return false
      const gId = blockGoalId(data, b, date)
      if (!gId) return false
      return gId === rootId || rootGoalOf(data, gId) === rootId
    })
    .sort((a, b) => a.startMinutes - b.startMinutes)
}

export type DayPriorityBoxStatus =
  | { status: 'parent-box'; boxId: string; minutes: number }
  | { status: 'boxed'; boxId: string; auto: boolean }
  | { status: 'no-time'; reason: string }
  | { status: 'done' }
  | { status: 'skipped' }

function dailyLimitMinutes(data: PlannerData): number {
  const raw = data.settings.timeboxDailyHours
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw * 60)
  return Math.max(60, data.settings.dayEndMinutes - data.settings.dayStartMinutes)
}

function nextSlotStart(data: PlannerData, date: string, now: Date): number {
  const start = data.settings.dayStartMinutes
  if (date !== todayKey(now)) return start
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const snapped = Math.ceil(nowMin / SLOT_MINUTES) * SLOT_MINUTES
  return Math.max(start, snapped)
}

function findNextFreeSlot(
  occupied: TimeBlock[],
  fromMinutes: number,
  dayEndMinutes: number,
  durationMinutes: number,
): number | null {
  for (let m = fromMinutes; m + durationMinutes <= dayEndMinutes; m += SLOT_MINUTES) {
    if (canPlace(occupied, { startMinutes: m, durationMinutes })) return m
  }
  return null
}

/**
 * Pure, deterministic, idempotent auto-boxing of Day priorities for the given dates.
 * - Linked Day priorities whose top-level parent has a box that day allocate inside that parent box (via parentAllocation.ts).
 * - Unlinked Day priorities (or those whose parent isn't boxed today) auto-place into the next free slot within daily limit (habits counted).
 * - Manual blocks and user-moved auto boxes are never overwritten.
 * - Done or removed priorities have their auto boxes removed, freeing capacity.
 * - Returns the exact same `data` reference when nothing changed (no sync loops).
 */
export function syncDayPriorityBoxes(
  data: PlannerData,
  dates: string[],
  now = new Date(),
): PlannerData {
  const uniqueDates = [...new Set(dates.filter(Boolean))]
  if (!uniqueDates.length) return data

  const today = todayKey(now)
  let nextDays: Record<string, typeof data.days[string]> | null = null

  for (const date of uniqueDates) {
    if (date < today) continue
    const existingDay = data.days[date]
    if (!existingDay) continue
    if (data.settings.skipDays?.[date]) continue

    const day = getDay(data, date)
    const items = rankedPriorities(day)
    const activeIds = new Set(items.filter((i) => !i.done && !i.autoGoalId).map((i) => i.id))

    // Keep all non-auto blocks and any user-moved auto boxes for still-active priorities
    const kept: TimeBlock[] = []
    const existingAutoById = new Map<string, TimeBlock>()
    for (const b of day.blocks) {
      if (!isAutoPriorityBox(b)) {
        kept.push(b)
      } else {
        existingAutoById.set(b.id, b)
        if (b.done || (b.autoPriorityMoved && b.sourceId && activeIds.has(b.sourceId))) {
          kept.push(b)
        }
      }
    }

    // Reserve habit minutes and track daily budget (counting habits + existing work blocks)
    const habitRes = reserveHabits({ ...data, days: { ...data.days, [date]: { ...day, blocks: kept } } }, date)
    const habitReservations = habitRes.blocks
    const habitMinutes =
      kept.filter((b) => !!b.habitId).reduce((s, b) => s + b.durationMinutes, 0) +
      habitReservations.reduce((s, h) => s + h.durationMinutes, 0)
    const existingWorkMinutes = kept
      .filter((b) => !b.habitId && !b.travel && !b.journey)
      .reduce((s, b) => s + effectiveBlockDuration(b), 0)
    const limitMin = dailyLimitMinutes(data)
    let budgetLeft = Math.max(0, limitMin - habitMinutes - existingWorkMinutes)

    // Track remaining capacity inside each parent box on this date
    const parentRemaining = new Map<string, number>()
    for (const b of kept) {
      if (!b.travel && !b.journey && !b.habitId && !b.done) {
        parentRemaining.set(b.id, b.durationMinutes)
      }
    }

    // Occupied intervals = kept plain blocks (excluding 0-min done-early auto boxes) + habit reservations
    const occupied: TimeBlock[] = [
      ...kept.filter((b) => !b.travel && effectiveBlockDuration(b) > 0),
      ...habitReservations,
    ]

    const fromMin = nextSlotStart(data, date, now)
    const placed: TimeBlock[] = [...kept]

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx]!
      if (item.done || item.autoGoalId) continue

      // Already manually boxed or user-moved auto box? Leave it untouched.
      if (placed.some((b) => b.sourceKind === 'priority' && b.sourceId === item.id)) continue

      const goalId = priorityLinkedGoalId(data, date, item, idx + 1)
      const rootId = rootGoalOf(data, goalId)
      const dur = priorityDurationMinutes(data, goalId)

      // (a) Check if top-level parent has a box today with capacity
      if (rootId) {
        const pBoxes = parentBoxesForRoot(data, date, rootId, now)
        let fitInParent = false
        for (const pb of pBoxes) {
          const left = parentRemaining.get(pb.id) ?? 0
          if (left >= SLOT_MINUTES) {
            parentRemaining.set(pb.id, Math.max(0, left - Math.min(dur, left)))
            fitInParent = true
            break
          }
        }
        if (fitInParent) continue
      }

      // (b) No parent box today (or parent box full): keep existing valid auto box slot (clock-stable), else place into next free slot within daily limit
      const id = dayPriorityBoxId(date, item.id)
      const prev = existingAutoById.get(id)
      const prevValid =
        prev &&
        prev.durationMinutes === dur &&
        prev.startMinutes >= data.settings.dayStartMinutes &&
        prev.startMinutes + dur <= data.settings.dayEndMinutes &&
        canPlace(occupied, { startMinutes: prev.startMinutes, durationMinutes: dur })
      if (budgetLeft < dur) continue
      const slot = prevValid
        ? prev!.startMinutes
        : findNextFreeSlot(occupied, fromMin, data.settings.dayEndMinutes, dur)
      if (slot === null) continue
      const linkedGoal = goalId ? locateGoal(data, goalId) : undefined
      const cat = linkedGoal?.categoryId ? data.categories.find((c) => c.id === linkedGoal.categoryId) : undefined
      const block: TimeBlock = {
        id,
        title: item.text,
        startMinutes: slot,
        durationMinutes: dur,
        color: cat?.color ?? prev?.color ?? 'blue',
        done: false,
        priority: true,
        sourceKind: 'priority',
        sourceId: item.id,
        ...(goalId ? { goalId } : {}),
        ...(linkedGoal?.categoryId ? { categoryId: linkedGoal.categoryId } : {}),
        autoPriorityBox: true,
      }
      placed.push(block)
      occupied.push(block)
      budgetLeft -= dur
    }

    // Idempotency check: compare by id so existing manual block ordering never triggers a spurious commit
    const oldById = new Map(day.blocks.map((b) => [b.id, b]))
    const same =
      placed.length === day.blocks.length &&
      placed.every((b) => {
        const o = oldById.get(b.id)
        return (
          !!o &&
          b.title === o.title &&
          b.startMinutes === o.startMinutes &&
          b.durationMinutes === o.durationMinutes &&
          b.done === o.done &&
          b.goalId === o.goalId &&
          b.autoPriorityBox === o.autoPriorityBox &&
          b.doneUsedMinutes === o.doneUsedMinutes &&
          b.originalDurationMinutes === o.originalDurationMinutes
        )
      })

    if (!same) {
      if (!nextDays) nextDays = { ...data.days }
      nextDays[date] = { ...day, blocks: placed }
    }
  }

  return nextDays ? { ...data, days: nextDays } : data
}

/** Pure selector returning boxing status for every Day priority on `date`. */
export function dayPriorityStatuses(
  data: PlannerData,
  date: string,
  now = new Date(),
): Map<string, DayPriorityBoxStatus> {
  const result = new Map<string, DayPriorityBoxStatus>()
  const day = data.days[date]
  if (!day) return result
  if (data.settings.skipDays?.[date]) {
    for (const item of rankedPriorities(day)) result.set(item.id, { status: 'skipped' })
    return result
  }

  const items = rankedPriorities(day)
  const parentRemaining = new Map<string, number>()
  for (const b of day.blocks) {
    if (!b.travel && !b.journey && !b.habitId && !b.done && !isAutoPriorityBox(b)) {
      parentRemaining.set(b.id, b.durationMinutes)
    }
  }

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]!
    if (item.done) {
      result.set(item.id, { status: 'done' })
      continue
    }
    if (item.autoGoalId) continue

    const directBox = day.blocks.find((b) => b.sourceKind === 'priority' && b.sourceId === item.id)
    if (directBox) {
      result.set(item.id, { status: 'boxed', boxId: directBox.id, auto: isAutoPriorityBox(directBox) })
      continue
    }

    const goalId = priorityLinkedGoalId(data, date, item, idx + 1)
    const rootId = rootGoalOf(data, goalId)
    const dur = priorityDurationMinutes(data, goalId)
    if (rootId) {
      const pBoxes = parentBoxesForRoot(data, date, rootId, now)
      let matchedBox: TimeBlock | null = null
      let allocMin = 0
      for (const pb of pBoxes) {
        const left = parentRemaining.get(pb.id) ?? 0
        if (left >= SLOT_MINUTES) {
          allocMin = Math.min(dur, left)
          parentRemaining.set(pb.id, Math.max(0, left - allocMin))
          matchedBox = pb
          break
        }
      }
      if (matchedBox) {
        result.set(item.id, { status: 'parent-box', boxId: matchedBox.id, minutes: allocMin })
        continue
      }
    }

    result.set(item.id, { status: 'no-time', reason: 'Not boxed: no time left' })
  }
  return result
}


export function manualPrioritySlotWarnings(
  data: PlannerData,
  date: string,
  startMinutes: number,
  durationMinutes: number,
): string[] {
  const warnings: string[] = []
  const day = getDay(data, date)
  const endMinutes = startMinutes + durationMinutes

  // 1. Check overlaps with existing non-travel blocks
  const overlapping = day.blocks.filter((b) => {
    if (b.travel) return false
    const bEnd = b.startMinutes + b.durationMinutes
    return startMinutes < bEnd && endMinutes > b.startMinutes
  })
  if (overlapping.length > 0) {
    const names = overlapping.slice(0, 2).map((b) => b.title).join(', ')
    warnings.push(`Overlaps ${names}${overlapping.length > 2 ? ` (+${overlapping.length - 2} more)` : ''}`)
  }

  // 2. Check daily limit (habits + work + this manual block)
  const limitMin = dailyLimitMinutes(data)
  const habitRes = reserveHabits(data, date)
  const habitMinutes =
    day.blocks.filter((b) => !!b.habitId).reduce((s, b) => s + b.durationMinutes, 0) +
    habitRes.blocks.reduce((s, h) => s + h.durationMinutes, 0)
  const workMinutes = day.blocks
    .filter((b) => !b.habitId && !b.travel && !b.journey)
    .reduce((s, b) => s + b.durationMinutes, 0)
  const overMin = habitMinutes + workMinutes + durationMinutes - limitMin
  if (overMin > 0) {
    const h = Math.round((overMin / 60) * 10) / 10
    warnings.push(`Over daily limit by ${h}h`)
  }
  return warnings
}
