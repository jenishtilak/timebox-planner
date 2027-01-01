import { migratePriorityHierarchy } from '../priorityHierarchy'
import { mergePrioritySlots } from '../prioritySlots'
import { mergePriorityQueues, normalizePriorityPlanner } from '../completedPriorities'
import { mergePeriodPriorities } from '../periodPriorities'
import { mergeTrips } from '../trips'
import { mergePlaces, migratePlaces, ownPlaces, plainBlocks, setPlaces, withTravel } from '../places'
import { mergeCapacity } from '../capacity'
import { defaultSettings } from '../time'
import type { DayPage, DumpItem, GoalItem, Habit, Category, PlannerData, PriorityItem, RecurringBox, TimeBlock, WeekPage } from '../types'
import { stableStringify, syncableSettings } from './records'

function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function mergeText(local: string, remote: string): string {
  const left = local.trim()
  const right = remote.trim()
  if (!left) return remote
  if (!right) return local
  if (left === right) return local
  if (left.includes(right)) return local
  if (right.includes(left)) return remote
  return `${left}\n\n${right}`
}

function mergeDump(local: DumpItem[], remote: DumpItem[]): DumpItem[] {
  const merged = local.map((item) => ({ ...item }))
  const byId = new Map(merged.map((item) => [item.id, item]))
  for (const item of remote) {
    const existing = byId.get(item.id)
    if (!existing) {
      if (merged.some((entry) => sameText(entry.text, item.text))) continue
      merged.push({ ...item })
      byId.set(item.id, item)
      continue
    }
    if (existing.text === item.text) {
      existing.done = existing.done || item.done
      continue
    }
    if (!merged.some((entry) => sameText(entry.text, item.text))) {
      merged.push({ ...item, id: `${item.id}-cloud` })
    }
  }
  return merged
}

function overlaps(a: TimeBlock, b: TimeBlock): boolean {
  return a.startMinutes < b.startMinutes + b.durationMinutes && b.startMinutes < a.startMinutes + a.durationMinutes
}

function mergeBlocks(localBlocks: TimeBlock[], remoteBlocks: TimeBlock[], dump: DumpItem[]): TimeBlock[] {
  // Automatic travel is derived from the merged schedule afterwards.
  const local = plainBlocks(localBlocks)
  const remote = plainBlocks(remoteBlocks)
  const merged = local.map((block) => ({ ...block }))
  const byId = new Map(merged.map((block) => [block.id, block]))
  for (const block of remote) {
    if (block.habitId) {
      const sameHabit = merged.find((entry) => entry.habitId === block.habitId && (entry.autoHabit || block.autoHabit))
      if (sameHabit && (sameHabit.id !== block.id || stableStringify(sameHabit) !== stableStringify(block))) {
        const index = merged.indexOf(sameHabit)
        const preferred = sameHabit.autoHabit && !block.autoHabit ? block : sameHabit
        const kept = { ...preferred, done: sameHabit.done || block.done }
        merged[index] = kept
        byId.delete(sameHabit.id)
        byId.set(kept.id, kept)
        continue
      }
    }
    const existing = byId.get(block.id)
    if (existing && stableStringify(existing) === stableStringify(block)) continue
    if (existing) {
      const { placeId: localPlace, ...left } = existing
      const { placeId: remotePlace, ...right } = block
      if (stableStringify(left) === stableStringify(right) && (!localPlace || !remotePlace)) {
        existing.placeId = localPlace || remotePlace
        continue
      }
    }
    const candidate = existing ? { ...block, id: `${block.id}-cloud` } : { ...block }
    if (merged.some((entry) => overlaps(entry, candidate))) {
      if (!dump.some((item) => sameText(item.text, block.title))) {
        dump.push({ id: `${candidate.id}-dump`, text: block.title, done: block.done })
      }
      continue
    }
    merged.push(candidate)
    byId.set(candidate.id, candidate)
  }
  return merged
}

function hasPriorityData(page: import('../completedPriorities').QueuePage): boolean {
  return !!(page.priorities || page.priorityQueue || page.donePriorities || page.priorityBacklog)
}

export function mergeDay(local: DayPage, remote: DayPage): DayPage {
  const dump = mergeDump(local.dump, remote.dump)
  return {
    date: local.date,
    dump,
    ...mergePriorityQueues<PriorityItem>(local, remote),
    blocks: mergeBlocks(local.blocks, remote.blocks, dump),
    skippedRecurring: [...new Set([...(local.skippedRecurring ?? []), ...(remote.skippedRecurring ?? [])])],
    ...((local.skippedHabits || remote.skippedHabits) ? { skippedHabits: [...new Set([...(local.skippedHabits ?? []), ...(remote.skippedHabits ?? [])])] } : {}),
  }
}

function mergeGoals(local: GoalItem[], remote: GoalItem[]): GoalItem[] {
  const merged = local.map((goal) => ({ ...goal }))
  const byId = new Map(merged.map((goal) => [goal.id, goal]))
  for (const goal of remote) {
    const existing = byId.get(goal.id)
    if (!existing) {
      if (merged.some((entry) => sameText(entry.text, goal.text))) continue
      merged.push({ ...goal })
      byId.set(goal.id, goal)
      continue
    }
    if (existing.text === goal.text) {
      existing.done = existing.done || goal.done
      if (!existing.parentId && goal.parentId) existing.parentId = goal.parentId
      if (!existing.categoryId && goal.categoryId) existing.categoryId = goal.categoryId
      if (!existing.priority && goal.priority) existing.priority = goal.priority
      if (!existing.targetMonth && goal.targetMonth) existing.targetMonth = goal.targetMonth
      if (!existing.estimatedHours && goal.estimatedHours) existing.estimatedHours = goal.estimatedHours
      if (!existing.brief && goal.brief) existing.brief = goal.brief
      if (!ownPlaces(existing).length && ownPlaces(goal).length) Object.assign(existing, setPlaces(existing, ownPlaces(goal)))
      if (existing.portable === undefined && goal.portable !== undefined) existing.portable = goal.portable
      if (goal.chat?.length) {
        const seen = new Set<string>()
        const merged = [...(existing.chat ?? []), ...goal.chat]
          .filter((m) => {
            const key = m.role + '|' + m.at + '|' + m.text
            if (seen.has(key)) return false
            seen.add(key)
            return true
          })
          .sort((a, b) => a.at.localeCompare(b.at))
          .slice(-50)
        existing.chat = merged
      }
      continue
    }
    if (!merged.some((entry) => sameText(entry.text, goal.text))) {
      merged.push({ ...goal, id: `${goal.id}-cloud` })
    }
  }
  return merged
}

function mergeNamed<T extends { id: string }>(
  local: T[],
  remote: T[],
  label: (item: T) => string,
): T[] {
  const merged = local.map((item) => ({ ...item }))
  const byId = new Map(merged.map((item) => [item.id, item]))
  for (const item of remote) {
    const existing = byId.get(item.id)
    if (!existing) {
      merged.push({ ...item })
      byId.set(item.id, item)
      continue
    }
    if (stableStringify(existing) === stableStringify(item)) continue
    if (!merged.some((entry) => sameText(label(entry), label(item)))) {
      const copy = { ...item, id: `${item.id}-cloud` }
      merged.push(copy)
      byId.set(copy.id, copy)
    }
  }
  return merged
}

function mergeHabits(local: Habit[], remote: Habit[]): Habit[] {
  const merged = mergeNamed<Habit>(local, remote, (item) => item.name)
  return merged.map((item) => {
    const left = local.find((h) => h.id === item.id)
    const right = remote.find((h) => h.id === item.id) ?? remote.find((h) => sameText(h.name, item.name))
    if (!left || !right) return item
    if (stableStringify(left) === stableStringify(right)) return item
    if (left.updatedAt !== undefined || right.updatedAt !== undefined) {
      return { ...((right.updatedAt ?? 0) > (left.updatedAt ?? 0) ? right : left), id: item.id }
    }
    const out: Habit = { ...right, ...left, id: item.id }
    return out
  })
}

function settingsAreDefault(data: PlannerData): boolean {
  return stableStringify(syncableSettings(data.settings)) === stableStringify(syncableSettings(defaultSettings()))
}

export function mergePlanners(local: PlannerData, remote: PlannerData, remotePresent: Set<string>): PlannerData {
  const days = { ...local.days }
  for (const [date, page] of Object.entries(remote.days)) {
    days[date] = days[date] ? mergeDay(days[date], page) : page
  }

  const years = { ...local.years }
  for (const [year, page] of Object.entries(remote.years)) {
    years[year] = years[year] ? { year, goals: mergeGoals(years[year].goals, page.goals) } : page
  }

  const months = { ...local.months }
  for (const [month, page] of Object.entries(remote.months)) {
    const current = months[month]
    if (!current) {
      months[month] = page
      continue
    }
    const capacity = mergeCapacity(current.capacity, page.capacity)
    const priorities = mergePeriodPriorities(current.priorities, page.priorities)
    months[month] = { ...page, ...current, month, goals: mergeGoals(current.goals, page.goals), ...(capacity ? { capacity } : {}), ...(priorities ? { priorities } : {}), ...(hasPriorityData(current) || hasPriorityData(page) ? mergePriorityQueues(current, page) : {}) }
  }

  const weeks: Record<string, WeekPage> = { ...local.weeks }
  for (const [weekStart, page] of Object.entries(remote.weeks)) {
    const current = weeks[weekStart]
    weeks[weekStart] = current
      ? {
          weekStart,
          ...(mergeCapacity(current.capacity, page.capacity) ? { capacity: mergeCapacity(current.capacity, page.capacity) } : {}),
          ...(mergePeriodPriorities(current.priorities, page.priorities) ? { priorities: mergePeriodPriorities(current.priorities, page.priorities) } : {}),
          ...(hasPriorityData(current) || hasPriorityData(page) ? mergePriorityQueues(current, page) : {}),
          goals: mergeGoals(current.goals, page.goals),
          reviewWell: mergeText(current.reviewWell, page.reviewWell),
          reviewImprove: mergeText(current.reviewImprove, page.reviewImprove),
          ...((current.aiReview ?? page.aiReview) ? { aiReview: !current.aiReview ? page.aiReview : !page.aiReview ? current.aiReview : (page.aiReview.at > current.aiReview.at ? page.aiReview : current.aiReview) } : {}),
        }
      : page
  }

  const habitLog = { ...local.habitLog }
  for (const [date, ids] of Object.entries(remote.habitLog)) {
    habitLog[date] = [...new Set([...(habitLog[date] ?? []), ...ids])]
  }

  const mergedSettings = remotePresent.has('settings') && settingsAreDefault(local)
    ? { ...remote.settings, nvidiaProxyUrl: local.settings.nvidiaProxyUrl }
    : local.settings
  const monthlyCapacity = mergeCapacity(local.settings.monthlyCapacity, remote.settings.monthlyCapacity)
  const weeklyCapacity = mergeCapacity(local.settings.weeklyCapacity, remote.settings.weeklyCapacity)
  const topPriorities = mergePrioritySlots(local.settings.topPriorities, remote.settings.topPriorities)
  const withCapacity = {
    ...mergedSettings,
    ...(monthlyCapacity ? { monthlyCapacity } : {}),
    ...(weeklyCapacity ? { weeklyCapacity } : {}),
    ...(topPriorities ? { topPriorities } : {}),
  }
  const settings = local.settings.skipDays || remote.settings.skipDays
    ? { ...withCapacity, skipDays: { ...remote.settings.skipDays, ...local.settings.skipDays } }
    : withCapacity

  const places = mergePlaces(local.places, remote.places)
  const trips = mergeTrips(local.trips, remote.trips)
  const result: PlannerData = {
    ...(places ? { places } : {}),
    ...(trips ? { trips } : {}),
    version: 1,
    settings,
    days,
    years,
    months,
    weeks,
    categories: remotePresent.has('categories')
      ? mergeNamed<Category>(local.categories, remote.categories, (item) => item.name)
      : local.categories,
    habits: remotePresent.has('habits') ? mergeHabits(local.habits, remote.habits) : local.habits,
    habitLog,
    recurring: remotePresent.has('recurring')
      ? mergeNamed<RecurringBox>(local.recurring, remote.recurring, (item) => item.title)
      : local.recurring,
  }
  const migrated = migratePlaces(normalizePriorityPlanner(result))
  if (places) return migratePriorityHierarchy(withTravel(migrated))
  // Preserve derived legacy blocks only if there is no place book on either side.
  return migratePriorityHierarchy(migrated)
}
