import { withGoalTermPrompt } from './goalTerms'
import { rootGoalId } from './parentAllocation'
import { childrenOf as hierarchyChildren, effectiveGoalId, findPriority as findHierarchyPriority, goalCatalog, hierarchy, parentOf as hierarchyParent, priorityRankLabel, type HierarchyNode } from './priorityHierarchy'
import { isPastTime, minFutureStart } from './capacityTime'
import { WeekCapacityLedger, weekCapacitySummary } from './weekCapacity'
import { dumpPlaces } from './places'
import { priorityPage, rankedPriorities } from './completedPriorities'
import { withGoalNumberPrompt } from './goalNumberPrompts'
import { isSkipDay, skipDayInfo } from './skipDays'
import { periodPriorityPlaces, periodPriorityStorageKey } from './periodPriorities'
import { goalPortable, habitPortable, tripOn } from './trips'
import { choosePlaceAt, dayPlacesMap, placeFields, placeName, plainBlocks, resolver, setPlaces, travelDay, travelMinutes } from './places'
import { applyRecurring } from './follow'
import { CapacityLedger, allGoals, capacitySummary, effectiveCapacity, fmtHours } from './capacity'
import { addTempBlocks, habitContext, reserveHabits } from './habitSchedule'
import { AiError } from './nvidia'
import { estimateTokens, hasChat, promptFits, recentChat } from './chatContext'
import {
  addDays,
  daysInMonth,
  formatDayLabel,
  formatMonthLabel,
  formatMinutes,
  getDay,
  getMonth,
  getWeek,
  monthKey,
  parseDateKey,
  todayKey,
  weekStartKey,
} from './time'
import type { BlockColor, GoalPriority, PlannerData, TimeBlock } from './types'

export type TimeboxLevel = 'day' | 'week' | 'month'
export type MonthMode = 'rough' | 'full'

/** A goal, weekly priority, or top-3 priority the user picked for AI timeboxing. */
export type SelectableGoal = {
  placeIds?: string[]
  id: string
  text: string
  categoryId?: string
  /** Where it came from, shown as a small label. */
  source: 'year' | 'month' | 'week' | 'priority'
  done: boolean
  priority: GoalPriority
  targetMonth?: string
  estimatedHours?: number
  brief?: string
  /** Order of an unfinished weekly or monthly top priority. */
  topPriority?: number
  linkedGoalId?: string
  placeId?: string
  hierarchyDays?: string[]
  hierarchyPriority?: { scope: 'day' | 'week'; key: string; id: string }
  hierarchyText?: string
}

export type TimeboxOptions = {
  windowStart: number
  windowEnd: number
  /** Max minutes of AI boxes per day. */
  minutesPerDay: number
  /** Weekdays to skip, 0 = Sunday ... 6 = Saturday. */
  skipWeekdays: number[]
  notes: string
  monthMode: MonthMode
  /** Goal hours to plan in each month, when that month has a capacity. */
  planHours?: Record<string, number>
  /** Time taken by habits on each day. */
  habitMinutes?: Record<string, number>
}

export type ProposedBlock = {
  portable?: boolean
  placeId?: string
  key: string
  date: string
  startMinutes: number
  durationMinutes: number
  goalId: string
  habitId?: string
  title: string
  hierarchyDays?: string[]
  hierarchyPriority?: { scope: 'day' | 'week'; key: string; id: string }
  hierarchyText?: string
  categoryId?: string
  color: BlockColor
  priority: GoalPriority
  include: boolean
}

export type ProposedSubGoal = {
  placeId?: string
  placeIds?: string[]
  key: string
  weekStart: string
  goalId: string
  text: string
  hours: number
  categoryId?: string
  parentId?: string
  priority: GoalPriority
  include: boolean
}

export type TimeboxProposal = {
  /** Custom range for a goal's catch-up plan, which can cross week and month boundaries. */
  catchUpDates?: string[]
  catchUpGoalId?: string
  level: TimeboxLevel
  anchor: string
  blocks: ProposedBlock[]
  subGoals: ProposedSubGoal[]
  notes: string[]
}

export type Slot = { start: number; end: number }

export function defaultTimeboxOptions(data: PlannerData): TimeboxOptions {
  const span = data.settings.dayEndMinutes - data.settings.dayStartMinutes
  return {
    windowStart: data.settings.dayStartMinutes,
    windowEnd: data.settings.dayEndMinutes,
    minutesPerDay: Math.min(span, 6 * 60),
    skipWeekdays: [],
    notes: '',
    monthMode: 'rough',
  }
}

export function weekdayOf(date: string): number {
  return parseDateKey(date).getDay()
}

/** Days the planner will schedule for a level. Month skips days already past when the month is current. */
export function periodDays(level: TimeboxLevel, anchor: string, today?: string): string[] {
  const cutoff = today ?? todayKey()
  if (level === 'day') return [anchor]
  if (level === 'week') {
    const start = weekStartKey(anchor)
    return Array.from({ length: 7 }, (_, index) => addDays(start, index)).filter((day) => day >= cutoff)
  }
  return daysInMonth(monthKey(anchor)).filter((day) => day >= cutoff)
}

/** Weeks (Monday starts) that touch the month, with the in-month days of each. */
export function monthWeeks(anchor: string, today?: string): Array<{ weekStart: string; days: string[] }> {
  const days = periodDays('month', anchor, today)
  const map = new Map<string, string[]>()
  for (const day of days) {
    const start = weekStartKey(day)
    map.set(start, [...(map.get(start) ?? []), day])
  }
  return [...map.entries()].map(([weekStart, list]) => ({ weekStart, days: list }))
}

export function goalsForLevel(data: PlannerData, level: TimeboxLevel, anchor: string): SelectableGoal[] {
  const base = baseGoalsForLevel(data, level, anchor)
  if (level === 'day') return base
  const known = allGoals(data)
  const top: SelectableGoal[] = []
  const linkedIds = new Set<string>()
  const ids = new Set<string>()
  rankedPriorities(priorityPage(data, level, anchor)).forEach((item, index) => {
    if (!item || item.done) return
    const linkedId = item.goalId && known.has(item.goalId) ? rootGoalId(data, item.goalId) : item.goalId
    const linked = linkedId ? known.get(linkedId) : undefined
    const synthetic = 'priority:' + periodPriorityStorageKey(level, anchor) + ':' + item.id
    const id = linked && !linkedIds.has(linked.id) ? linked.id : synthetic
    if (ids.has(id)) return
    ids.add(id)
    const duplicate = !!linked && linkedIds.has(linked.id)
    if (linked) linkedIds.add(linked.id)
    const placeIds = periodPriorityPlaces(data, item)
    const brief = [linked && linked.text !== item.text ? 'Linked goal: ' + linked.text : '', linked?.brief ?? ''].filter(Boolean).join('. ')
    top.push({
      id,
      text: item.text,
      categoryId: linked?.categoryId,
      source: 'priority',
      done: false,
      priority: 'high',
      targetMonth: linked?.targetMonth,
      estimatedHours: duplicate ? undefined : linked?.estimatedHours,
      brief: brief ? brief.slice(0, 300) : undefined,
      topPriority: index,
      ...(linked ? { linkedGoalId: linked.id } : {}),
      ...placeFields(placeIds),
    })
  })
  return [...top, ...base.filter((goal) => !ids.has(goal.id) && !linkedIds.has(goal.id))]
}

function baseGoalsForLevel(data: PlannerData, level: TimeboxLevel, anchor: string): SelectableGoal[] {
  const out: SelectableGoal[] = []
  const seen = new Set<string>()
  const knownAll = allGoals(data)
  const push = (goal: SelectableGoal) => {
    let target = goal
    if (knownAll.has(goal.id)) {
      const rootId = rootGoalId(data, goal.id)
      if (rootId !== goal.id) {
        const parent = knownAll.get(rootId)
        if (!parent || parent.done) return
        target = { ...goal, id: parent.id, text: parent.text, categoryId: parent.categoryId, priority: parent.priority ?? goal.priority, targetMonth: parent.targetMonth, estimatedHours: parent.estimatedHours, brief: parent.brief ? parent.brief.slice(0, 300) : undefined }
      }
    }
    if (seen.has(target.id)) return
    seen.add(target.id)
    out.push(target)
  }
  if (level === 'month') {
    for (const goal of getMonth(data, monthKey(anchor)).goals) {
      push({ id: goal.id, text: goal.text, categoryId: goal.categoryId, source: 'month', done: goal.done, priority: goal.priority ?? 'medium', targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })
    }
    const month = monthKey(anchor)
    for (const goal of data.years[month.slice(0, 4)]?.goals ?? []) {
      if (goal.targetMonth && goal.targetMonth <= month) {
        push({ id: goal.id, text: goal.text, categoryId: goal.categoryId, source: 'year', done: goal.done, priority: goal.priority ?? 'medium', targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief })
      }
    }
    return out
  }
  const weekStart = weekStartKey(anchor)
  if (level === 'day') {
    const page = getDay(data, anchor)
    rankedPriorities(page).forEach((item, index) => {
      const linked = item.goalId ? allGoals(data).get(item.goalId) : undefined
      const source = item.dumpId ? page.dump.find((d) => d.id === item.dumpId) : undefined
      const places = periodPriorityPlaces(data, item)
      const inherited = places.length ? places : source ? dumpPlaces(data, source) : []
      push({
        id: 'priority:' + anchor + ':' + index, text: item.text, source: 'priority', done: item.done, priority: 'high',
        ...(linked ? { categoryId: linked.categoryId } : {}),
        ...placeFields(inherited),
      })
    })
  }
  for (const goal of getWeek(data, weekStart).goals) {
    push({ id: goal.id, text: goal.text, categoryId: goal.categoryId, source: 'week', done: goal.done, priority: goal.priority ?? 'medium', targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })
  }
  const months = new Set([monthKey(anchor)])
  if (level === 'week') for (const day of periodDays('week', anchor)) months.add(monthKey(day))
  for (const month of months) {
    for (const goal of getMonth(data, month).goals) {
      push({ id: goal.id, text: goal.text, categoryId: goal.categoryId, source: 'month', done: goal.done, priority: goal.priority ?? 'medium', targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })
    }
  }
  for (const goal of data.years[monthKey(anchor).slice(0, 4)]?.goals ?? []) {
    if (goal.done) continue
    push({ id: goal.id, text: goal.text, categoryId: goal.categoryId, source: 'year', done: goal.done, priority: goal.priority ?? 'medium', targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief })
  }
  return out
}

/** Existing blocks on a day, including recurring boxes that belong there but are not materialised yet. */
export function occupiedBlocks(data: PlannerData, date: string): Array<{ startMinutes: number; durationMinutes: number }> {
  const withRecurring = applyRecurring(data, date)
  const blocks = getDay(withRecurring, date).blocks
  return (data.places?.items.length ? plainBlocks(blocks) : blocks).map((block) => ({
    startMinutes: block.startMinutes,
    durationMinutes: block.durationMinutes,
  }))
}

export function freeSlots(data: PlannerData, date: string, options: TimeboxOptions, extra: Slot[] = []): Slot[] {
  if (isSkipDay(data, date)) return []
  const start = Math.max(options.windowStart, data.settings.dayStartMinutes, minFutureStart(date))
  const end = Math.min(options.windowEnd, data.settings.dayEndMinutes)
  if (end - start < 30) return []
  const busy = [
    ...occupiedBlocks(data, date).map((block) => ({
      start: block.startMinutes,
      end: block.startMinutes + block.durationMinutes,
    })),
    ...extra,
  ]
    .filter((slot) => slot.end > start && slot.start < end)
    .sort((a, b) => a.start - b.start)
  const free: Slot[] = []
  let cursor = start
  for (const slot of busy) {
    if (slot.start > cursor) free.push({ start: cursor, end: Math.min(slot.start, end) })
    cursor = Math.max(cursor, slot.end)
    if (cursor >= end) break
  }
  if (cursor < end) free.push({ start: cursor, end })
  return free
    .map((slot) => ({ start: Math.ceil(slot.start / 30) * 30, end: Math.floor(slot.end / 30) * 30 }))
    .filter((slot) => slot.end - slot.start >= 30)
}

function hhmm(minutes: number): string {
  return formatMinutes(minutes).replace(' ', '')
}

function categoryName(data: PlannerData, id?: string): string {
  return data.categories.find((category) => category.id === id)?.name ?? 'none'
}

function goalColor(data: PlannerData, categoryId?: string): BlockColor {
  return data.categories.find((category) => category.id === categoryId)?.color ?? 'sage'
}

type Chat = (messages: Array<{ role: 'system' | 'user'; content: string }>, maxTokens: number, goals?: SelectableGoal[]) => Promise<unknown>

/** Calls the relay and parses JSON, retrying once if the reply is not usable JSON. */
async function askJson(chat: Chat, system: string, user: string, maxTokens: number, goals?: SelectableGoal[]): Promise<Record<string, unknown>> {
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await chat(
        [
          { role: 'system', content: attempt === 0 ? system : system + ' Your previous reply was not valid JSON. Reply with one JSON object only.' },
          { role: 'user', content: user },
        ],
        maxTokens,
        goals,
      )
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
      lastError = new AiError('The model reply could not be read as a schedule.')
    } catch (error) {
      if (error instanceof AiError && /could not be reached|returned \d+/.test(error.message)) throw error
      lastError = error
    }
  }
  throw lastError instanceof AiError ? lastError : new AiError('The model reply could not be read as a schedule.')
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function num(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : NaN
}

function snap(minutes: number): number {
  return Math.round(minutes / 30) * 30
}

function overlapsAny(start: number, end: number, list: Array<{ startMinutes: number; durationMinutes: number }>): boolean {
  return list.some((block) => start < block.startMinutes + block.durationMinutes && block.startMinutes < end)
}

function planningPlaces(data: PlannerData, goal?: SelectableGoal, goalId?: string): string[] {
  const r = resolver(data)
  if (goal?.placeIds) {
    const ids = goal.placeIds.filter((id) => !!r.valid(id))
    if (ids.length) return ids
  }
  const resolved = r.goalPlaces(goal?.id ?? goalId)
  if (goal?.placeId) {
    // A selected goal may carry a priority override; otherwise use all of its resolved places.
    if (resolved.length && resolved[0] === goal.placeId) return resolved
    const own = r.valid(goal.placeId)
    if (own) return [own]
  }
  return resolved
}

function nearestPlace(data: PlannerData, options: string[], anchors: string[]): string | undefined {
  if (options.length <= 1 || !anchors.length) return options[0]
  let best = options[0]
  let cost = Infinity
  for (const option of options) {
    const c = Math.min(...anchors.map((a) => travelMinutes(data, a, option)))
    if (c < cost) { best = option; cost = c }
  }
  return best
}

type TakenBlock = { portable?: boolean; startMinutes: number; durationMinutes: number; placeId?: string; goalId?: string; habitId?: string }
const TRIP_GOAL_MINUTES = 60
function placeNear(...args: Parameters<typeof placeNearBase>): TakenBlock | null {
  if (isSkipDay(args[0], args[1])) return null
  const result = placeNearBase(...args)
  if (result && tripOn(args[0], args[1])) return { startMinutes: result.startMinutes, durationMinutes: result.durationMinutes, portable: true }
  return result
}

/** Finds the requested slot, or the nearest free slot of the same length (shrinking down to 30 min if needed). */
function placeNearBase(
  data: PlannerData,
  date: string,
  options: TimeboxOptions,
  wantStart: number,
  wantDuration: number,
  taken: TakenBlock[],
  budgetLeft: number,
  goalId?: string,
): TakenBlock | null {
  const trip = tripOn(data, date)
  if (trip) {
    if (!goalPortable(data, goalId, trip)) return null
    const existing = getDay(applyRecurring(data, date), date).blocks
    // Trip days are busy: allow only one hour of portable goal work in the gaps.
    const used = [...existing.filter((b) => b.portable && !b.habitId), ...taken.filter((b) => b.portable)].reduce((n, b) => n + b.durationMinutes, 0)
    budgetLeft = Math.min(budgetLeft, TRIP_GOAL_MINUTES - used)
    if (budgetLeft < 30) return null
  }
  const winStart = Math.ceil(Math.max(options.windowStart, data.settings.dayStartMinutes, minFutureStart(date)) / 30) * 30
  const winEnd = Math.floor(Math.min(options.windowEnd, data.settings.dayEndMinutes) / 30) * 30
  const busy = [...occupiedBlocks(data, date), ...taken]
  const r = resolver(data)
  const place = goalId && !trip ? r.goalPlace(goalId) : undefined
  const placeOptions: Array<string | undefined> = goalId && !trip && place ? r.goalPlaces(goalId) : [place]
  let route: ReturnType<typeof travelDay> | null = null
  if (data.places?.items.length) {
    const existing = getDay(applyRecurring(data, date), date).blocks
    const anyPlace = !!place || existing.some((b) => r.blockPlace(b) || b.travel) || taken.some((b) => b.placeId)
    if (anyPlace) route = travelDay(data, [...existing, ...taken.map((b) => ({ ...b, goalId: undefined, habitId: undefined }))])
  }
  let duration = Math.min(Math.max(30, snap(wantDuration) || 30), Math.floor(budgetLeft / 30) * 30)
  const start0 = Number.isFinite(wantStart) ? snap(wantStart) : winStart
  while (duration >= 30) {
    const candidates: number[] = []
    for (let s = winStart; s + duration <= winEnd; s += 30) candidates.push(s)
    candidates.sort((a, b) => Math.abs(a - start0) - Math.abs(b - start0) || a - b)
    if (route) {
      let best: { s: number; score: number; added: number; place?: string } | null = null
      for (const s of candidates) {
        for (const option of placeOptions) {
          const check = route.check({ startMinutes: s, durationMinutes: duration }, option)
          if (!check.ok) continue
          const score = Math.abs(s - start0) + (option ? check.added * 5 : 0)
          if (!best || score < best.score) best = { s, score, added: check.added, place: option }
        }
      }
      if (best) return { startMinutes: best.s, durationMinutes: duration, ...(best.place ? { placeId: best.place } : {}) }
    } else {
      for (const s of candidates) {
        if (!overlapsAny(s, s + duration, busy)) return { startMinutes: s, durationMinutes: duration }
      }
    }
    duration -= 30
  }
  return null
}

let counter = 0
function nextKey(prefix: string): string {
  counter += 1
  return prefix + '-' + counter
}

type DayPlanInput = {
  data: PlannerData
  date: string
  goals: SelectableGoal[]
  options: TimeboxOptions
  chat: Chat
  mock: boolean
  /** Minutes already proposed for this day by earlier chunks. */
  prior?: ProposedBlock[]
}

function mockBlocks(input: DayPlanInput, free: Slot[]): unknown {
  const blocks: Array<Record<string, unknown>> = []
  let goalIndex = 0
  for (const slot of free) {
    if (goalIndex >= input.goals.length) break
    const goal = input.goals[goalIndex % input.goals.length]
    const length = Math.min(60, slot.end - slot.start)
    blocks.push({ goalId: goal.id, start: hhmm(slot.start), minutes: length })
    goalIndex += 1
  }
  return { blocks }
}

async function planDay(originalInput: DayPlanInput): Promise<{ blocks: ProposedBlock[]; dropped: number }> {
  const dayTrip = tripOn(originalInput.data, originalInput.date)
  const filtered = dayTrip ? { ...originalInput, goals: originalInput.goals.filter((g) => goalPortable(originalInput.data, g.id, dayTrip)) } : originalInput
  const ranked = rankedPriorities(getDay(originalInput.data, originalInput.date)).filter((p) => !p.done)
  const dailyRank = (g: SelectableGoal): number => {
    const prefix = 'priority:' + originalInput.date + ':'
    if (g.id.startsWith(prefix)) {
      const index = Number(g.id.slice(prefix.length))
      const item = rankedPriorities(getDay(originalInput.data, originalInput.date))[index]
      if (item && !item.done) return ranked.indexOf(item)
    }
    return ranked.findIndex((p) => !!p.goalId && p.goalId === g.id)
  }
  const input = { ...filtered }
  // Week and month plans call planDay too; preserve their own priority order.
  if (ranked.length && !filtered.goals.some((g) => g.topPriority !== undefined)) {
    input.goals = [...filtered.goals].sort((a, b) => {
      const ai = a.done ? -1 : dailyRank(a)
      const bi = b.done ? -1 : dailyRank(b)
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi) || 0
    })
  }
  const { data, date, goals, options } = input
  const priorSlots = (input.prior ?? [])
    .filter((block) => block.date === date)
    .map((block) => ({ start: block.startMinutes, end: block.startMinutes + block.durationMinutes }))
  const free = freeSlots(data, date, options, priorSlots)
  const usedBefore = (input.prior ?? [])
    .filter((block) => block.date === date)
    .reduce((sum, block) => sum + block.durationMinutes, 0)
  const freeMinutes = free.reduce((sum, slot) => sum + slot.end - slot.start, 0)
  const budget = Math.min(options.minutesPerDay - usedBefore - (options.habitMinutes?.[date] ?? 0), freeMinutes, dayTrip ? TRIP_GOAL_MINUTES : Infinity)
  if (budget < 30 || goals.length === 0) return { blocks: [], dropped: 0 }

  let raw: Record<string, unknown>
  if (input.mock) {
    raw = mockBlocks(input, free) as Record<string, unknown>
  } else {
    const system =
      'You timebox one day. Assign the goals to the free slots. Reply with JSON only: {"blocks":[{"goalId":"","start":"9:00AM","minutes":60}]}. ' +
      (ranked.length && !filtered.goals.some((g) => g.topPriority !== undefined) ? 'Daily priorities are ranked in priorityQueue order; schedule them first in that order, using the earliest suitable time. ' : '') + 'Rules: use only the listed goalIds; start and minutes in 30-minute steps; each block must fit inside one free slot; blocks must not overlap; ' +
      'total minutes at most the daily budget; goals are listed from highest to lowest priority: schedule High goals first, in the earliest and longest focus blocks, and give them more time; fit Low goals only into what is left; after priority, goals with a nearer targetMonth come first and get more time; If a goal has estimatedHours, aim to schedule about that much. Use each goal brief (outcome, constraints, preferred times) when placing it. follow the notes. Use short goalIds exactly as given.'
    const user = JSON.stringify({
      date,
      budgetMinutes: budget,
      freeSlots: free.map((slot) => hhmm(slot.start) + '-' + hhmm(slot.end)),
      goals: goals.map((goal, index) => ({ goalId: 'g' + (index + 1), text: goal.text.slice(0, 80), category: categoryName(data, goal.categoryId), priority: goal.priority, targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })),
      notes: options.notes.slice(0, 400) || undefined,
    })
    raw = await askJson(input.chat, system, user, 1200, goals)
  }

  const byShort = new Map(goals.map((goal, index) => ['g' + (index + 1), goal]))
  const byId = new Map(goals.map((goal) => [goal.id, goal]))
  const taken: TakenBlock[] = (input.prior ?? [])
    .filter((block) => block.date === date)
    .map((block) => ({ startMinutes: block.startMinutes, durationMinutes: block.durationMinutes, placeId: resolver(data).blockPlace(block) }))
  const out: ProposedBlock[] = []
  let used = 0
  let dropped = 0
  for (const item of asArray(raw.blocks)) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const ref = String(row.goalId ?? row.goal ?? '').trim()
    const goal = byShort.get(ref) ?? byId.get(ref)
    if (!goal) {
      dropped += 1
      continue
    }
    const start = parseClock(row.start ?? row.startMinutes)
    const minutes = num(row.minutes ?? row.durationMinutes)
    const placed = placeNear(data, date, options, start, Number.isFinite(minutes) ? minutes : 60, taken, budget - used, goal.id)
    if (!placed) {
      dropped += 1
      continue
    }
    taken.push(placed)
    used += placed.durationMinutes
    out.push({
      key: nextKey('b'),
      date,
      startMinutes: placed.startMinutes,
      durationMinutes: placed.durationMinutes,
      ...(placed.portable ? { portable: true } : {}),
      ...(placed.placeId && resolver(data).goalPlaces(goal.id).length > 1 ? { placeId: placed.placeId } : {}),
      goalId: goal.id,
      title: goal.text,
      categoryId: goal.categoryId,
      color: goalColor(data, goal.categoryId),
      priority: goal.priority,
      include: true,
    })
  }
  return { blocks: out.sort((a, b) => a.startMinutes - b.startMinutes), dropped }
}

/** Accepts "9:00AM", "9 AM", "14:30", or minutes from midnight. */
export function parseClock(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') return NaN
  const text = value.trim().toUpperCase().replace(/\s+/g, '')
  const m = text.match(/^(\d{1,2})(?::(\d{2}))?(AM|PM)?$/)
  if (!m) return NaN
  let hour = Number(m[1])
  const minute = Number(m[2] ?? 0)
  if (m[3] === 'PM' && hour < 12) hour += 12
  if (m[3] === 'AM' && hour === 12) hour = 0
  if (!m[3] && hour <= 24 && !m[2] && Number(value) > 24) return Number(value)
  return hour * 60 + minute
}

type WeekPlanInput = {
  data: PlannerData
  days: string[]
  goals: SelectableGoal[]
  options: TimeboxOptions
  chat: Chat
  mock: boolean
}

const topRank = (a: SelectableGoal, b: SelectableGoal) => (a.topPriority ?? 100) - (b.topPriority ?? 100)

function resolveItem(item: unknown, byShort: Map<string, SelectableGoal>, byId: Map<string, SelectableGoal>): SelectableGoal | undefined {
  if (!item || typeof item !== 'object') return undefined
  const row = item as Record<string, unknown>
  const ref = String(row.goalId ?? row.goal ?? '').trim()
  return byShort.get(ref) ?? byId.get(ref)
}

function priorityFirstItems(value: unknown, byShort: Map<string, SelectableGoal>, byId: Map<string, SelectableGoal>): unknown[] {
  const items = [...asArray(value)]
  if (![...byId.values()].some((g) => g.topPriority !== undefined)) return items
  return items.sort((a, b) => (resolveItem(a, byShort, byId)?.topPriority ?? 100) - (resolveItem(b, byShort, byId)?.topPriority ?? 100))
}

async function planWeekDays(input: WeekPlanInput): Promise<{ blocks: ProposedBlock[]; dropped: number; skipped: string[] }> {
  const { data, goals, options } = input
  const days = input.days.filter((day) => !options.skipWeekdays.includes(weekdayOf(day)) && !isSkipDay(data, day))
  const skipped = input.days.filter((day) => options.skipWeekdays.includes(weekdayOf(day)))
  if (days.length === 0 || goals.length === 0) return { blocks: [], dropped: 0, skipped }

  let raw: Record<string, unknown>
  if (input.mock) {
    const blocks: Array<Record<string, unknown>> = []
    let g = 0
    for (const day of days) {
      const free = freeSlots(data, day, options)
      if (free.length === 0) continue
      const goal = goals[g % goals.length]
      g += 1
      blocks.push({ goalId: goal.id, date: day, start: hhmm(free[0].start), minutes: Math.min(60, free[0].end - free[0].start) })
      if (free.length > 1 && goals.length > 1) {
        const second = goals[g % goals.length]
        g += 1
        blocks.push({ goalId: second.id, date: day, start: hhmm(free[1].start), minutes: Math.min(90, free[1].end - free[1].start) })
      }
    }
    raw = { blocks }
  } else {
    const system =
      'You timebox one week. Spread the goals across the days, balanced, using the free slots. Reply with JSON only: ' +
      '{"blocks":[{"goalId":"","date":"YYYY-MM-DD","start":"9:00AM","minutes":60}]}. ' +
      'Goals are listed highest priority first; schedule High goals first and give them more time, fit Low goals into what is left; after priority, nearer targetMonth comes first. If a goal has estimatedHours, aim to schedule about that much. Use each goal brief (outcome, constraints, preferred times). ' + 'Rules: use only the listed goalIds and dates; start and minutes in 30-minute steps; each block must fit inside one free slot of that date; ' +
      'blocks on the same date must not overlap; minutes per date at most the daily budget; goals are listed from highest to lowest priority: schedule High goals first, in the earliest and longest focus blocks, and give them more hours across the week; fit Low goals only into what is left; after priority, goals with a nearer targetMonth come first and get more hours; follow the notes.'
    const user = JSON.stringify({
      days: days.map((day) => ({
        date: day,
        freeSlots: freeSlots(data, day, options).map((slot) => hhmm(slot.start) + '-' + hhmm(slot.end)),
      })),
      dailyBudgetMinutes: options.minutesPerDay,
      goals: goals.map((goal, index) => ({ goalId: 'g' + (index + 1), text: goal.text.slice(0, 80), category: categoryName(data, goal.categoryId), priority: goal.priority, targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })),
      notes: options.notes.slice(0, 400) || undefined,
    })
    raw = await askJson(input.chat, system, user, 2000, goals)
  }

  const byShort = new Map(goals.map((goal, index) => ['g' + (index + 1), goal]))
  const byId = new Map(goals.map((goal) => [goal.id, goal]))
  const weekItems = [...asArray(raw.blocks)]
  for (const goal of goals) {
    if (goal.topPriority === undefined) continue
    const exists = weekItems.some((item) => resolveItem(item, byShort, byId)?.id === goal.id &&
      days.includes(String((item as Record<string, unknown>).date ?? '').trim()))
    if (!exists) {
      const day = days.find((d) => freeSlots(data, d, options).length > 0)
      if (day) weekItems.push({ goalId: goal.id, date: day, start: hhmm(options.windowStart), minutes: 60 })
    }
  }
  const takenByDay = new Map<string, TakenBlock[]>()
  const usedByDay = new Map<string, number>()
  const out: ProposedBlock[] = []
  let dropped = 0
  for (const item of priorityFirstItems(weekItems, byShort, byId)) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const date = String(row.date ?? '').trim()
    if (!days.includes(date)) {
      dropped += 1
      continue
    }
    const ref = String(row.goalId ?? row.goal ?? '').trim()
    const goal = byShort.get(ref) ?? byId.get(ref)
    if (!goal) {
      dropped += 1
      continue
    }
    const taken = takenByDay.get(date) ?? []
    const used = usedByDay.get(date) ?? 0
    const minutes = num(row.minutes ?? row.durationMinutes)
    let placed = placeNear(data, date, options, parseClock(row.start ?? row.startMinutes), Number.isFinite(minutes) ? minutes : 60, taken, options.minutesPerDay - used - (options.habitMinutes?.[date] ?? 0), goal.id)
    let actualDate = date
    let actualTaken = taken
    const dayTrip = tripOn(data, date)
    if (!placed && dayTrip && !goalPortable(data, goal.id, dayTrip)) {
      for (const alternative of days) {
        if (alternative === date || tripOn(data, alternative)) continue
        const altTaken = takenByDay.get(alternative) ?? []
        placed = placeNear(data, alternative, options, parseClock(row.start ?? row.startMinutes), Number.isFinite(minutes) ? minutes : 60, altTaken, options.minutesPerDay - (usedByDay.get(alternative) ?? 0) - (options.habitMinutes?.[alternative] ?? 0), goal.id)
        if (placed) {
          actualDate = alternative
          actualTaken = altTaken
          break
        }
      }
    }
    if (!placed && goal.topPriority !== undefined) {
      for (const alternative of days) {
        const altTaken = takenByDay.get(alternative) ?? []
        placed = placeNear(data, alternative, options, options.windowStart, 60, altTaken, options.minutesPerDay - (usedByDay.get(alternative) ?? 0) - (options.habitMinutes?.[alternative] ?? 0), goal.id)
        if (placed) {
          actualDate = alternative
          actualTaken = altTaken
          break
        }
      }
    }
    if (!placed) {
      dropped += 1
      continue
    }
    actualTaken.push(placed)
    takenByDay.set(actualDate, actualTaken)
    usedByDay.set(actualDate, (usedByDay.get(actualDate) ?? 0) + placed.durationMinutes)
    out.push({
      key: nextKey('b'),
      date: actualDate,
      startMinutes: placed.startMinutes,
      durationMinutes: placed.durationMinutes,
      ...(placed.portable ? { portable: true } : {}),
      ...(placed.placeId && resolver(data).goalPlaces(goal.id).length > 1 ? { placeId: placed.placeId } : {}),
      goalId: goal.id,
      title: goal.text,
      categoryId: goal.categoryId,
      color: goalColor(data, goal.categoryId),
      priority: goal.priority,
      include: true,
    })
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes)
  return { blocks: out, dropped, skipped }
}

async function planMonthRough(
  data: PlannerData,
  anchor: string,
  goals: SelectableGoal[],
  options: TimeboxOptions,
  chat: Chat,
  mock: boolean,
  today?: string,
): Promise<{ subGoals: ProposedSubGoal[]; skipped: string[] }> {
  const weeks = monthWeeks(anchor, today)
    .map((week) => ({ ...week, days: week.days.filter((day) => !options.skipWeekdays.includes(weekdayOf(day)) && !isSkipDay(data, day)) }))
  const active = weeks.filter((week) => week.days.length > 0)
  const skipped = weeks.filter((week) => week.days.length === 0).map((week) => week.weekStart)
  if (active.length === 0 || goals.length === 0) return { subGoals: [], skipped }

  let raw: Record<string, unknown>
  if (mock) {
    raw = {
      weeks: active.map((week, index) => ({
        weekStart: week.weekStart,
        items: goals
          .filter((_, goalIndex) => (goalIndex + index) % 2 === 0 || goals.length === 1)
          .map((goal) => ({ goalId: goal.id, hours: 2, subGoal: 'Progress: ' + goal.text })),
      })),
    }
  } else {
    const system =
      'You plan one month week by week. For each week decide which goals get how many hours and write a short weekly sub-goal. Reply with JSON only: ' +
      '{"weeks":[{"weekStart":"YYYY-MM-DD","items":[{"goalId":"","hours":2,"subGoal":""}]}]}. ' +
      'Goals are listed highest priority first; schedule High goals first and give them more time, fit Low goals into what is left; after priority, nearer targetMonth comes first. If a goal has estimatedHours, aim to schedule about that much. Use each goal brief (outcome, constraints, preferred times). ' + 'Rules: use only the listed goalIds and weekStarts; hours in 0.5 steps; weekly hours at most available days times the daily budget; ' +
      'goals are listed from highest to lowest priority: give High goals more hours and place them first; give Low goals only the hours left over; after priority, goals with a nearer targetMonth come first; pace each goal so it is finished by its targetMonth, putting most of its hours in the weeks up to that month and none after it; follow the notes.'
    const user = JSON.stringify({
      weeks: active.map((week) => ({ weekStart: week.weekStart, days: week.days.length, ...(options.habitMinutes ? { availableHoursAfterHabits: week.days.reduce((sum, day) => sum + Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)), 0) / 60 } : {}) })),
      dailyBudgetMinutes: options.minutesPerDay,
      goals: goals.map((goal, index) => ({ goalId: 'g' + (index + 1), text: goal.text.slice(0, 80), category: categoryName(data, goal.categoryId), priority: goal.priority, targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })),
      notes: options.notes.slice(0, 400) || undefined,
    })
    raw = await askJson(chat, system, user, 1800, goals)
  }

  const byShort = new Map(goals.map((goal, index) => ['g' + (index + 1), goal]))
  const byId = new Map(goals.map((goal) => [goal.id, goal]))
  let monthRows = asArray(raw.weeks)
  const topGoals = goals.filter((goal) => goal.topPriority !== undefined)
  if (topGoals.length) {
    monthRows = [...monthRows]
    const first = active[0]!
    const weekOf = (w: unknown) => w && typeof w === 'object' ? String((w as Record<string, unknown>).weekStart ?? '').trim() : ''
    const firstIndex = monthRows.findIndex((w) => weekOf(w) === first.weekStart)
    const firstRow = firstIndex >= 0 ? monthRows[firstIndex] as Record<string, unknown> : { weekStart: first.weekStart, items: [] }
    const firstItems = [...asArray(firstRow.items)]
    for (const goal of topGoals) {
      if (!firstItems.some((item) => resolveItem(item, byShort, byId)?.id === goal.id)) {
        firstItems.push({ goalId: goal.id, hours: 1, subGoal: 'Progress: ' + goal.text })
      }
    }
    const updated = { ...firstRow, items: firstItems }
    if (firstIndex >= 0) monthRows[firstIndex] = updated
    else monthRows.unshift(updated)
    const activeOrder = new Map(active.map((w, index) => [w.weekStart, index]))
    monthRows.sort((a, b) => (activeOrder.get(weekOf(a)) ?? 1000) - (activeOrder.get(weekOf(b)) ?? 1000))
  }
  const monthGoals = new Set(getMonth(data, monthKey(anchor)).goals.map((goal) => goal.id))
  const subGoals: ProposedSubGoal[] = []
  for (const weekItem of monthRows) {
    if (!weekItem || typeof weekItem !== 'object') continue
    const weekRow = weekItem as Record<string, unknown>
    const weekStart = String(weekRow.weekStart ?? '').trim()
    const week = active.find((item) => item.weekStart === weekStart)
    if (!week) continue
    let budgetHours = week.days.reduce((sum, day) => sum + Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)), 0) / 60
    const tripBudget = new Map<string, number>()
    const seen = new Set<string>()
    const weekPlaces: string[] = []
    const normalHours = week.days.filter((day) => !tripOn(data, day)).reduce((sum, day) => sum + Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)), 0) / 60
    let usedNormalHours = 0
    for (const item of priorityFirstItems(weekRow.items, byShort, byId)) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const ref = String(row.goalId ?? '').trim()
      const goal = byShort.get(ref) ?? byId.get(ref)
      if (!goal || seen.has(goal.id)) continue
      let hours = num(row.hours)
      if (!Number.isFinite(hours) || hours <= 0) hours = 1
      hours = Math.round(hours * 2) / 2
      const previousPlace = weekPlaces[weekPlaces.length - 1]
      const place = nearestPlace(data, planningPlaces(data, goal), previousPlace ? [previousPlace] : [])
      const travelHours = place && previousPlace ? travelMinutes(data, previousPlace, place) / 60 : 0
      if (hours > budgetHours - travelHours) hours = Math.floor(Math.max(0, budgetHours - travelHours) * 2) / 2
      if (week.days.some((day) => tripOn(data, day))) {
        let portableHours = 0
        for (const day of week.days) {
          const trip = tripOn(data, day)
          if (trip && goalPortable(data, goal.id, trip)) portableHours += Math.max(0, TRIP_GOAL_MINUTES / 60 - (tripBudget.get(day) ?? 0))
        }
        const limit = Math.max(0, normalHours - usedNormalHours) + portableHours - travelHours
        if (hours > limit) hours = Math.floor(Math.max(0, limit) * 2) / 2
      }
      if (hours <= 0) continue
      budgetHours -= hours + travelHours
      let remainingHours = hours + travelHours
      const normalUse = Math.min(remainingHours, Math.max(0, normalHours - usedNormalHours))
      usedNormalHours += normalUse
      remainingHours -= normalUse
      for (const day of week.days) {
        const trip = tripOn(data, day)
        if (remainingHours <= 0) break
        if (trip && goalPortable(data, goal.id, trip)) {
          const use = Math.min(remainingHours, Math.max(0, TRIP_GOAL_MINUTES / 60 - (tripBudget.get(day) ?? 0)))
          tripBudget.set(day, (tripBudget.get(day) ?? 0) + use)
          remainingHours -= use
        }
      }
      if (place) weekPlaces.push(place)
      seen.add(goal.id)
      const text = String(row.subGoal ?? '').trim().slice(0, 140) || goal.text
      subGoals.push({
        key: nextKey('s'),
        weekStart,
        goalId: goal.id,
        text,
        hours,
        categoryId: goal.categoryId,
        parentId: monthGoals.has(goal.id) ? goal.id : undefined,
        priority: goal.priority,
        include: true,
      })
    }
  }
  return { subGoals, skipped }
}

async function buildBaseTimeboxProposal(input: BuildInput): Promise<TimeboxProposal> {
  const { data, level, anchor, options } = input
  const rank: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }
  const goals = input.goals.filter((goal) => !goal.done).sort((a, b) => topRank(a, b) || rank[a.priority] - rank[b.priority] || (a.targetMonth ?? '9999-99').localeCompare(b.targetMonth ?? '9999-99'))
  const mock = input.apiKey.trim() === 'mock'
  const notes: string[] = []
  if (goals.length === 0) throw new AiError('Select at least one goal that is not done yet.')

  if (level === 'day') {
    if (options.skipWeekdays.includes(weekdayOf(anchor))) {
      throw new AiError('This day is in your skipped days. Change the days to skip or pick another day.')
    }
    const result = await planDay({ data, date: anchor, goals, options, chat: input.chat, mock })
    if (result.blocks.length === 0) throw new AiError('No free time was found in this day for the selected goals.')
    if (result.dropped) notes.push(result.dropped + ' suggestion' + (result.dropped === 1 ? ' was' : 's were') + ' dropped or moved because of conflicts.')
    return { level, anchor, blocks: result.blocks, subGoals: [], notes }
  }

  if (level === 'week') {
    const result = await planWeekDays({ data, days: periodDays('week', anchor), goals, options, chat: input.chat, mock })
    if (result.blocks.length === 0) throw new AiError('No free time was found in this week for the selected goals.')
    if (result.skipped.length) notes.push(result.skipped.length + ' skipped day' + (result.skipped.length === 1 ? '' : 's') + ' left free.')
    return { level, anchor, blocks: result.blocks, subGoals: [], notes }
  }

  // Month
  const rough = await planMonthRough(data, anchor, goals, options, input.chat, mock, input.today)
  if (options.monthMode === 'rough') {
    if (rough.subGoals.length === 0) throw new AiError('The AI did not return a usable monthly allocation.')
    return { level, anchor, blocks: [], subGoals: rough.subGoals, notes }
  }

  // Full daily boxes: one call per week, merged.
  const blocks: ProposedBlock[] = []
  let dropped = 0
  const weeks = monthWeeks(anchor, input.today)
  for (const week of weeks) {
    const weekAlloc = rough.subGoals.filter((item) => item.weekStart === week.weekStart)
    const weekGoals = weekAlloc.length
      ? goals.filter((goal) => weekAlloc.some((item) => item.goalId === goal.id))
      : goals
    const result = await planWeekDays({ data, days: week.days, goals: weekGoals, options, chat: input.chat, mock })
    blocks.push(...result.blocks)
    dropped += result.dropped
  }
  if (blocks.length === 0 && rough.subGoals.length === 0) throw new AiError('No free time was found in this month for the selected goals.')
  if (dropped) notes.push(dropped + ' suggestion' + (dropped === 1 ? ' was' : 's were') + ' dropped because of conflicts.')
  notes.push('Planned one week at a time, then merged.')
  return { level, anchor, blocks, subGoals: rough.subGoals, notes }
}

/** Re-validates one proposed block after the user nudges it. Returns the adjusted block. */
export function nudgeBlock(
  data: PlannerData,
  proposal: TimeboxProposal,
  key: string,
  change: { startDelta?: number; durationDelta?: number },
  options: TimeboxOptions,
): TimeboxProposal {
  const target = proposal.blocks.find((block) => block.key === key)
  if (target?.hierarchyDays && !target.hierarchyDays.includes(target.date)) return proposal
  if (!target) return proposal
  const others = proposal.blocks
    .filter((block) => block.key !== key && block.date === target.date && block.include)
    .map((block) => ({ startMinutes: block.startMinutes, durationMinutes: block.durationMinutes }))
  const busy = [...occupiedBlocks(data, target.date), ...others]
  const winStart = Math.max(options.windowStart, data.settings.dayStartMinutes)
  const winEnd = Math.min(options.windowEnd, data.settings.dayEndMinutes)
  let start = target.startMinutes + (change.startDelta ?? 0)
  let duration = Math.max(30, target.durationMinutes + (change.durationDelta ?? 0))
  if (start < winStart) start = winStart
  if (start + duration > winEnd) {
    if (change.durationDelta) duration = Math.max(30, winEnd - start)
    else start = winEnd - duration
  }
  if (start < winStart || start + duration > winEnd) return proposal
  if (isPastTime(target.date, start)) return proposal
  if (overlapsAny(start, start + duration, busy)) return proposal
  if (data.places?.items.length) {
    const r = resolver(data)
    const proposed = proposal.blocks.filter((b) => b.key !== key && b.date === target.date && b.include)
      .map((b) => ({ ...b, placeId: b.placeId ?? r.blockPlace(b) }))
    const route = travelDay(data, [...getDay(applyRecurring(data, target.date), target.date).blocks, ...proposed])
    if (!route.check({ startMinutes: start, durationMinutes: duration }, target.placeId ?? r.blockPlace(target)).ok) return proposal
  }
  return {
    ...proposal,
    blocks: proposal.blocks.map((block) => (block.key === key ? { ...block, startMinutes: start, durationMinutes: duration } : block)),
  }
}


type BuildInput = {
  data: PlannerData
  level: TimeboxLevel
  anchor: string
  goals: SelectableGoal[]
  options: TimeboxOptions
  apiKey: string
  today?: string
  chat: Chat
}


const PLACE_RULE = ' Take places into account. Group work at the same place together on the same day and in consecutive time to reduce travel, while respecting priorities. Leave enough free time between boxes at different places for the listed travel minutes (or the default travel time). When a goal lists several places, it can be done at any one of them; choose the place that reduces travel. Each time box has only one physical place. If existingPlaces describes a scheduled box, that is the actual location at that time. Do not create separate Travel boxes yourself; the app adds them automatically.'

const TRIP_RULE = ' Trip days are busy with travel. Do not schedule ordinary goals on them. Only goals marked portable for that trip day may use a short gap there, and only portable habits should continue during trips.'

/** Adds places and travel constraints, and labels every proposed item with its place. */
async function buildTimeboxWithPlaces(input: BuildInput): Promise<TimeboxProposal> {
  const data = input.data
  const book = data.places
  if (!book?.items.length) return buildTimeboxWithChat(input)
  const r = resolver(data)
  const chat: Chat = async (messages, maxTokens, goals) => {
    if (!goals) return input.chat(messages, maxTokens, goals)
    const ui = messages.findIndex((m) => m.role === 'user')
    const si = messages.findIndex((m) => m.role === 'system')
    if (ui < 0 || si < 0) return input.chat(messages, maxTokens, goals)
    let parsed: Record<string, any>
    try {
      parsed = JSON.parse(messages[ui]!.content) as Record<string, any>
    } catch {
      return input.chat(messages, maxTokens, goals)
    }
    if (!Array.isArray(parsed.goals)) return input.chat(messages, maxTokens, goals)
    const rows = parsed.goals as Array<Record<string, unknown>>
    const used = new Set<string>()
    rows.forEach((row, index) => {
      const n = typeof row.goalId === 'string' ? Number(row.goalId.slice(1)) - 1 : index
      const options = planningPlaces(data, goals[n])
      const p = options[0]
      if (p) {
        row.place = placeName(data, p)
        if (options.length > 1) row.places = options.map((id) => placeName(data, id))
        for (const id of options) used.add(id)
        used.add(p)
      }
    });

    const dates = typeof parsed.date === 'string'
      ? [parsed.date as string]
      : Array.isArray(parsed.days)
        ? (parsed.days as Array<{ date: string }>).map((d) => d.date)
        : periodDays(input.level, input.anchor, input.today);
    const existing: Array<{ date: string; time: string; place: string }> = [];
    for (const date of dates) {
      const day = data.days[date];
      const dayMap = dayPlacesMap(data, day?.blocks ?? []);
      for (const b of plainBlocks(day?.blocks ?? [])) {
        const p = dayMap.get(b);
        if (p) {
          used.add(p);
          existing.push({ date, time: hhmm(b.startMinutes) + '-' + hhmm(b.startMinutes + b.durationMinutes), place: placeName(data, p) });
        }
      }
    }
    if (Array.isArray(parsed.dailyHabits)) {
      for (const d of parsed.dailyHabits as Array<{ habits?: Array<{ place?: string }> }>) {
        for (const h of d.habits ?? []) {
          const p = book.items.find((item) => item.name === h.place);
          if (p) used.add(p.id);
        }
      }
    }
    if (!used.size) return input.chat(messages, maxTokens, goals);
    // The base planner's data contains reserved habits; the outer input may differ.
    const relevant = book.items.filter((p) => used.has(p.id));
    const routes: Array<{ from: string; to: string; minutes: number }> = [];
    for (let i = 0; i < relevant.length; i++) {
      for (let j = i + 1; j < relevant.length; j++) {
        if (routes.length >= 40) break;
        routes.push({ from: relevant[i]!.name, to: relevant[j]!.name, minutes: travelMinutes(data, relevant[i]!.id, relevant[j]!.id) });
      }
    }
    parsed.defaultTravelMinutes = book.defaultMinutes;
    parsed.travelMinutes = routes;
    parsed.existingPlaces = existing.slice(0, 40);
    const system = messages[si]!.content + PLACE_RULE;
    let user = JSON.stringify(parsed);
    while (!promptFits(system, user, 7500) && (parsed.existingPlaces.length || parsed.travelMinutes.length)) {
      if (parsed.existingPlaces.length) parsed.existingPlaces.splice(Math.floor(parsed.existingPlaces.length / 2));
      else parsed.travelMinutes.splice(Math.floor(parsed.travelMinutes.length / 2));
      user = JSON.stringify(parsed);
    }
    return input.chat(messages.map((m, i) => i === si ? { ...m, content: system } : i === ui ? { ...m, content: user } : m), maxTokens, goals);
  };
  const proposal = await buildTimeboxWithChat({ ...input, chat });
  return {
    ...proposal,
    blocks: (() => {
      const planned = new Map(proposal.blocks.map((b) => [b.key, b]))
      return proposal.blocks.map((b) => {
        const options = b.habitId ? r.habitPlaces(b.habitId) : planningPlaces(data, input.goals.find((g) => g.id === b.goalId), b.goalId);
        if (options.length > 1) {
          if (b.placeId && options.includes(b.placeId)) return b;
          const sameDay = {
            ...data,
            days: {
              ...data.days,
              [b.date]: {
                ...getDay(data, b.date),
                blocks: [
                  ...getDay(data, b.date).blocks,
                  ...[...planned.values()].filter((other) => other.key !== b.key && other.date === b.date && other.placeId).map((other): TimeBlock => ({
                    id: other.key, title: other.title, startMinutes: other.startMinutes, durationMinutes: other.durationMinutes,
                    color: 'ink', done: false, priority: false, placeId: other.placeId,
                  })),
                ],
              },
            },
          };
          const chosen = choosePlaceAt(sameDay, options, b.date, b.startMinutes, b.durationMinutes);
          const next = chosen ? { ...b, placeId: chosen } : b;
          planned.set(b.key, next);
          return next;
        }
        const p = options[0];
        return p ? { ...b, placeId: p } : b;
      });
    })(),
    subGoals: proposal.subGoals.map((g) => {
      const parentOptions = g.parentId ? r.goalPlaces(g.parentId) : [];
      const source = planningPlaces(data, input.goals.find((g2) => g2.id === g.goalId), g.goalId);
      const p = parentOptions.length ? parentOptions : source;
      return p.length ? { ...g, ...placeFields(p) } : g;
    }),
  };
}

async function buildTimeboxWithTrips(input: BuildInput): Promise<TimeboxProposal> {
  const data = input.data
  const days = periodDays(input.level, input.anchor, input.today);
  if (!days.some((d) => tripOn(data, d))) return buildTimeboxWithPlaces(input);
  const chat: Chat = async (messages, maxTokens, goals) => {
    const ui = messages.findIndex((m) => m.role === 'user');
    const si = messages.findIndex((m) => m.role === 'system');
    if (!goals || ui < 0 || si < 0) return input.chat(messages, maxTokens, goals);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(messages[ui]!.content) as Record<string, unknown>;
    } catch {
      return input.chat(messages, maxTokens, goals);
    }
    const trips = (data.trips?.items ?? []).filter((t) => days.some((d) => t.status !== 'cancelled' && t.status !== 'completed' && d >= t.startDate && d <= t.endDate));
    const context = trips.slice(0, 12).map((t) => ({
      title: t.title,
      destination: t.to,
      from: t.startDate,
      to: t.endDate,
      status: 'busy',
      portableGoalIds: goals.flatMap((g, i) => goalPortable(data, g.id, t) ? ['g' + (i + 1)] : []),
      maxPortableGoalMinutesPerDay: TRIP_GOAL_MINUTES,
    }));
    parsed.trips = context;
    const system = messages[si]!.content + TRIP_RULE;
    while (!promptFits(system, JSON.stringify(parsed), 9000) && context.length > 1) context.pop();
    return input.chat(messages.map((m, i) => i === si ? { ...m, content: system } : i === ui ? { ...m, content: JSON.stringify(parsed) } : m), maxTokens, goals);
  };
  let proposal: TimeboxProposal;
  try {
    proposal = await buildTimeboxWithPlaces({ ...input, chat });
  } catch (e) {
    if (e instanceof AiError && /No free time/.test(e.message)) {
      throw new AiError(e.message + ' Trip days only allow portable goals. Mark a goal as portable in the Travel tab or choose another day.');
    }
    throw e;
  }
  return {
    ...proposal,
    blocks: proposal.blocks.flatMap((b) => {
      const trip = tripOn(data, b.date);
      if (!trip) return [b];
      const ok = b.habitId ? habitPortable(data, b.habitId, trip) : goalPortable(data, b.goalId, trip);
      if (!ok) return [];
      const next = { ...b, portable: true };
      delete next.placeId;
      return [next];
    }),
    notes: [...proposal.notes, 'Trip days are kept for travel; only portable habits and up to one hour of portable goal work per day were scheduled there.'],
  };
}

const CHAT_RULE = ' Use each goal brief first, followed by its recentChat (oldest to newest) for additional constraints and preferred times. The user\'s latest statement takes precedence.'

/** Adds compact chat context after habits and monthly capacity, so the budget covers the whole request. */
async function buildTimeboxWithChat(input: BuildInput): Promise<TimeboxProposal> {
  const known = allGoals(input.data)
  const linkedChat = (g?: SelectableGoal) => g ? known.get(g.linkedGoalId ?? g.id) : undefined
  if (!input.goals.some((g) => !g.done && hasChat(linkedChat(g)?.chat))) return buildTimeboxProposalBase(input)
  const chat: Chat = async (messages, maxTokens, goals) => {
    if (!goals) return input.chat(messages, maxTokens, goals)
    const ui = messages.findIndex((m) => m.role === 'user')
    const si = messages.findIndex((m) => m.role === 'system')
    if (ui < 0 || si < 0) return input.chat(messages, maxTokens, goals)
    try {
      const parsed = JSON.parse(messages[ui]!.content) as Record<string, unknown>
      if (!Array.isArray(parsed.goals)) return input.chat(messages, maxTokens, goals)
      const rows = parsed.goals as Array<Record<string, unknown>>
      const system = messages[si]!.content + CHAT_RULE
      let added = 0
      rows.forEach((row, index) => {
        const id = typeof row.goalId === 'string' ? Number(row.goalId.slice(1)) - 1 : index
        const goal = linkedChat(goals[id])
        if (!goal || !hasChat(goal.chat)) return
        const previous = { ...row }
        const remaining = 1600 - added
        if (remaining < 40) return
        const lines = recentChat(goal.chat, { maxMessages: 6, maxWords: 140, maxTokens: Math.min(280, remaining) }, (text) => {
          row.recentChat = text
          return promptFits(system, JSON.stringify(parsed), 9000)
        })
        if (lines.length) {
          row.recentChat = lines.join('\n')
          added += estimateTokens(row.recentChat as string)
        } else {
          delete row.recentChat
          Object.assign(row, previous)
        }
      })
      if (!rows.some((row) => row.recentChat)) return input.chat(messages, maxTokens, goals)
      const next = messages.map((m, index) => index === si ? { ...m, content: system } : index === ui ? { ...m, content: JSON.stringify(parsed) } : m)
      return input.chat(next, maxTokens, goals)
    } catch (error) {
      if (error instanceof SyntaxError) return input.chat(messages, maxTokens, goals)
      throw error
    }
  }
  return buildTimeboxProposalBase({ ...input, chat })
}

const PRIORITY_RANK: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }
const byPriority = (a: SelectableGoal, b: SelectableGoal) =>
  topRank(a, b) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (a.targetMonth ?? '9999-99').localeCompare(b.targetMonth ?? '9999-99')

export function capacityMonths(level: TimeboxLevel, anchor: string, today?: string): string[] {
  return [...new Set(periodDays(level, anchor, today).map(monthKey))]
}

/** Reserve habits first, then fit goals into the remaining time and monthly capacity. */
async function buildTimeboxProposalBase(input: BuildInput): Promise<TimeboxProposal> {
  const original = input.data
  const { level, anchor, options } = input
  const days = periodDays(level, anchor, input.today).filter((day) => !options.skipWeekdays.includes(weekdayOf(day)) && !isSkipDay(original, day))
  const months = capacityMonths(level, anchor, input.today)
  const weeklyLimited = level === 'week' && weekCapacitySummary(original, anchor).available !== undefined
  const limited = months.filter((month) => weeklyLimited || effectiveCapacity(original, month).capacity !== undefined)
  if (original.habits.length === 0 && limited.length === 0) return buildBaseTimeboxProposal(input)

  const goals = input.goals.filter((goal) => !goal.done).sort(byPriority)
  if (goals.length === 0) throw new AiError('Select at least one goal that is not done yet.')

  const roughMonth = level === 'month' && options.monthMode === 'rough'
  const habitBlocks: ProposedBlock[] = []
  const habitMinutes: Record<string, number> = {}
  const notes: string[] = []
  let data = original
  for (const day of days) {
    const past = day < (input.today ?? todayKey())
    const reserved = past ? { blocks: [], unplaced: [] } : reserveHabits(data, day, {
      start: Math.max(options.windowStart, minFutureStart(day)),
      end: options.windowEnd,
    })
    const existing = getDay(applyRecurring(data, day), day).blocks
      .filter((block) => block.habitId)
      .reduce((sum, block) => sum + block.durationMinutes, 0)
    habitMinutes[day] = existing + reserved.blocks.reduce((sum, block) => sum + block.durationMinutes, 0)
    for (const block of reserved.blocks) {
      habitBlocks.push({
        key: nextKey('h'),
        date: day,
        startMinutes: block.startMinutes,
        durationMinutes: block.durationMinutes,
        goalId: 'habit:' + block.habitId!,
        habitId: block.habitId,
        title: block.title,
        categoryId: block.categoryId,
        color: block.color,
        priority: 'medium',
        include: true,
      })
    }
    if (reserved.unplaced.length) notes.push('No free time on ' + formatDayLabel(day) + ' for: ' + reserved.unplaced.join(', ') + '.')
    data = addTempBlocks(data, reserved.blocks.map((block) => ({ date: day, block })))
  }

  const ledger = new CapacityLedger(original)
  const budgets = new Map<string, number>()
  for (const month of limited) {
    const requested = options.planHours?.[month]
    const remaining = Math.min(ledger.total(month), weeklyLimited ? weekCapacitySummary(original, anchor).remaining ?? Infinity : Infinity)
    const wanted = requested !== undefined && Number.isFinite(requested) ? Math.max(0, requested * 60) : remaining
    budgets.set(month, Math.min(remaining, wanted))
  }
  const savedHabits = roughMonth ? [] : habitBlocks
  const allExhausted = months.length > 0 && months.every((month) => limited.includes(month) && (budgets.get(month) ?? 0) < 30)

  if (allExhausted) {
    const message = 'There are no monthly goal hours left for this plan. Increase the monthly capacity or choose another period.'
    if (savedHabits.length === 0) throw new AiError(message)
    return { level, anchor, blocks: savedHabits, subGoals: [], notes: [message, ...notes] }
  }

  const capacityContext = limited.filter((month) => effectiveCapacity(original, month).capacity !== undefined).map((month) => {
    const s = capacitySummary(original, month)
    return {
      month,
      availableHours: (s.available ?? 0) / 60,
      alreadyPlannedHours: s.planned / 60,
      remainingHours: (s.remaining ?? 0) / 60,
      hoursToPlan: (budgets.get(month) ?? 0) / 60,
      categories: Object.entries(s.limits).map(([id, hours]) => ({
        category: categoryName(original, id),
        limitHours: hours / 60,
        remainingHours: ledger.available(month, id) / 60,
      })),
    }
  })

  const chat: Chat = async (messages, maxTokens, chatGoals) => {
    const enriched = messages.map((message) => {
      if (message.role === 'system') {
        return {
          ...message,
          content:
            message.content +
            ' Daily habits are already reserved and count against the daily available time; do not schedule goals over them.' +
            (limited.length
              ? ' Respect monthlyCapacity: across all days or weeks, never plan more than hoursToPlan for each month or exceed category limits. Spread the hours across the available weeks. Allocate to High priority first, then Medium, then Low; within each priority, nearer targetMonth comes first. Habit hours do not count against monthly goal capacity.'
              : ''),
        }
      }
      if (message.role !== 'user') return message
      try {
        const parsed = JSON.parse(message.content) as Record<string, unknown>
        const messageDays: string[] =
          typeof parsed.date === 'string'
            ? [parsed.date]
            : Array.isArray(parsed.days)
              ? (parsed.days as Array<{ date: string }>).map((d) => d.date).filter(Boolean)
              : days
        parsed.dailyHabits = habitContext(data, messageDays).filter((d) => d.habits.length > 0)
        if (capacityContext.length) parsed.monthlyCapacity = capacityContext
        return { ...message, content: JSON.stringify(parsed) }
      } catch {
        return message
      }
    })
    return input.chat(enriched, maxTokens, chatGoals)
  }

  let base: TimeboxProposal
  try {
    base = await buildBaseTimeboxProposal({
      ...input,
      data,
      goals,
      options: { ...options, habitMinutes },
      chat,
    })
  } catch (error) {
    if (savedHabits.length && error instanceof AiError && /No free time was found|did not return a usable monthly allocation/.test(error.message)) {
      base = { level, anchor, blocks: [], subGoals: [], notes: [error.message] }
    } else {
      throw error
    }
  }

  let blocks = base.blocks.filter((block) => !limited.includes(monthKey(block.date)))
  let subGoals = base.subGoals.filter(() => !(level === 'month' && limited.includes(monthKey(anchor))))

  for (const month of limited) {
    const monthDays = days.filter((day) => monthKey(day) === month && (!input.today || level !== 'month' || day >= input.today))
    const budget = budgets.get(month) ?? 0
    const result = distributeCapacity({
      data,
      original,
      level,
      month,
      days: monthDays,
      goals,
      options: { ...options, habitMinutes },
      budget,
      base,
      detailed: !roughMonth,
      rough: level === 'month',
    })
    blocks.push(...result.blocks)
    subGoals.push(...result.subGoals)
    const used = roughMonth
      ? result.subGoals.reduce((sum, item) => sum + item.hours * 60, 0)
      : result.blocks.reduce((sum, item) => sum + item.durationMinutes, 0)
    if (effectiveCapacity(original, month).capacity) notes.push(
      formatMonthLabel(month) + ': ' + fmtHours(used) + 'h of goal time planned; ' +
      fmtHours(ledger.total(month)) + 'h of monthly capacity remained before this plan. Habits are separate.',
    )
    else notes.push(formatMonthLabel(month) + ': ' + fmtHours(used) + 'h of goal time planned.')
  }

  blocks = [...savedHabits, ...blocks].sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes)
  subGoals.sort((a, b) => a.weekStart.localeCompare(b.weekStart))
  if (blocks.length === 0 && subGoals.length === 0) {
    throw new AiError('No time could be planned within your monthly capacity and free time.')
  }
  return { level, anchor, blocks, subGoals, notes: [...new Set([...base.notes, ...notes])] }
}

function distributeCapacity(input: {
  data: PlannerData
  original: PlannerData
  level: TimeboxLevel
  month: string
  days: string[]
  goals: SelectableGoal[]
  options: TimeboxOptions
  budget: number
  base: TimeboxProposal
  detailed: boolean
  rough: boolean
}): { blocks: ProposedBlock[]; subGoals: ProposedSubGoal[] } {
  const { data, original, month, days, goals, options, budget, base } = input
  const ledger = new CapacityLedger(original)
  const roughLedger = new CapacityLedger(original)
  const weeks = [...new Set(days.map(weekStartKey))].map((start) => ({ start, days: days.filter((day) => weekStartKey(day) === start) }))

  // Priority decides which goal gets limited hours. Estimated goals stop once their remaining estimate is planned.
  const goalMap = allGoals(original)
  const linkedTo = (id: string | undefined, parent: string): boolean => {
    const seen = new Set<string>()
    let current = id
    while (current && !seen.has(current)) {
      if (current === parent) return true
      seen.add(current)
      current = goalMap.get(current)?.parentId
    }
    return false
  }
  const demand = new Map<string, number>()
  for (const goal of goals) {
    if (goal.estimatedHours && goal.estimatedHours > 0) {
      let scheduled = 0
      for (const [date, page] of Object.entries(original.days)) {
        if (monthKey(date) !== month) continue
        for (const block of page.blocks) {
          if (!block.habitId && linkedTo(block.goalId, goal.id)) scheduled += block.durationMinutes
        }
      }
      demand.set(goal.id, Math.max(0, Math.round((goal.estimatedHours * 60 - scheduled) / 30) * 30))
    } else {
      demand.set(goal.id, Infinity)
    }
  }

  // Share of each goal. Higher priority and nearer targets receive more; goals without estimates
  // receive a weighted share so that one goal does not consume the whole month.
  const targets = [...new Set(goals.map((goal) => goal.targetMonth ?? '9999-99'))].sort()
  const weights = new Map<string, number>()
  for (const goal of goals) {
    const priorityWeight = goal.priority === 'high' ? 4 : goal.priority === 'medium' ? 2 : 1
    const targetIndex = targets.indexOf(goal.targetMonth ?? '9999-99')
    weights.set(goal.id, (priorityWeight + (goal.topPriority !== undefined ? 4 : 0)) / (1 + targetIndex * 0.35))
  }

  const build = (
    detailed: boolean,
    book: CapacityLedger,
  ): { blocks: ProposedBlock[]; rough: Map<string, Map<string, number>> } => {
    const out: ProposedBlock[] = []
    const roughOut = new Map<string, Map<string, number>>()
    const allocated = new Map<string, number>()
    const weekUsed = new Map<string, number>()
    const dayUsed = new Map<string, number>()
    const taken = new Map<string, TakenBlock[]>()
    let used = 0
    const failedInitial = new Set<string>()

    const tryWeek = (goal: SelectableGoal, week: { start: string; days: string[] }, want: number): number => {
      if (!detailed) {
        let weekly = 0
        for (const day of week.days) {
          const free = freeSlots(data, day, options).reduce((sum, slot) => sum + slot.end - slot.start, 0)
          const trip = tripOn(data, day)
          const tripLimit = trip ? (goalPortable(data, goal.id, trip) ? TRIP_GOAL_MINUTES : 0) : Infinity
          weekly += Math.min(free, tripLimit, Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)))
        }
        const entries = roughOut.get(week.start) ?? new Map<string, number>()
        let travel = 0
        const places = [...entries.keys()].flatMap((id) => planningPlaces(data, goals.find((g) => g.id === id), id))
        const p = nearestPlace(data, planningPlaces(data, goal), places)
        if (p) {
          if (places.length && !places.includes(p)) travel = Math.min(...places.map((id) => travelMinutes(data, id, p)))
          travel = Math.ceil(travel / 30) * 30
        }
        const left = Math.floor((weekly - (weekUsed.get(week.start) ?? 0) - travel) / 30) * 30
        const amount = Math.min(want, left)
        if (amount < 30) return 0
        entries.set(goal.id, (entries.get(goal.id) ?? 0) + amount)
        roughOut.set(week.start, entries)
        if (travel) weekUsed.set(week.start, (weekUsed.get(week.start) ?? 0) + travel)
        return amount
      }
      const goalOptions = planningPlaces(data, goal)
      const goalPlace = goalOptions[0]
      const locationPenalty = (day: string): number => {
        if (!goalPlace) return 0
        const r = resolver(data)
        const places = [
          ...plainBlocks(getDay(data, day).blocks).map((b) => r.blockPlace(b)),
          ...(taken.get(day) ?? []).map((b) => b.placeId),
        ].filter((p): p is string => !!p)
        if (places.length === 0) return 1
        return goalOptions.some((p) => places.includes(p)) ? 0 : 2
      }
      const orderedDays = [...week.days].sort(
        (a, b) => locationPenalty(a) - locationPenalty(b) || (dayUsed.get(a) ?? 0) - (dayUsed.get(b) ?? 0) || a.localeCompare(b),
      )
      for (const day of orderedDays) {
        const current = dayUsed.get(day) ?? 0
        const dailyLeft = Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)) - current
        if (dailyLeft < 30) continue
        const suggestion =
          base.blocks.find((block) => block.date === day && block.goalId === goal.id) ??
          base.blocks.find((block) => block.goalId === goal.id)
        const preferred = suggestion?.startMinutes ?? Math.max(9 * 60, options.windowStart)
        const dayTaken = taken.get(day) ?? []
        const duration = Math.min(want, dailyLeft)
        const placed = placeNear(data, day, options, preferred, duration, dayTaken, duration, goal.id)
        if (!placed) continue
        // Merge adjacent chunks of the same goal to keep the preview readable.
        const adjacent = out.find(
          (block) => block.date === day && block.goalId === goal.id &&
            (resolver(data).goalPlaces(goal.id).length <= 1 || block.placeId === placed.placeId) &&
            (block.startMinutes + block.durationMinutes === placed.startMinutes || placed.startMinutes + placed.durationMinutes === block.startMinutes) &&
            block.durationMinutes + placed.durationMinutes <= 120,
        )
        if (adjacent) {
          adjacent.startMinutes = Math.min(adjacent.startMinutes, placed.startMinutes)
          adjacent.durationMinutes += placed.durationMinutes
        } else {
          out.push({
            key: nextKey('b'),
            date: day,
            startMinutes: placed.startMinutes,
      durationMinutes: placed.durationMinutes,
      ...(placed.portable ? { portable: true } : {}),
      ...(placed.placeId && resolver(data).goalPlaces(goal.id).length > 1 ? { placeId: placed.placeId } : {}),
            goalId: goal.id,
            title: goal.text,
            categoryId: goal.categoryId,
            color: goalColor(data, goal.categoryId),
            priority: goal.priority,
            include: true,
          })
        }
        taken.set(day, [...dayTaken, placed])
        dayUsed.set(day, current + placed.durationMinutes)
        return placed.durationMinutes
      }
      return 0
    }

    while (budget - used >= 30) {
      // Prefer the priority tier that is furthest below its weighted share.
      let progressed = false
      const pending = (g: SelectableGoal) => g.topPriority !== undefined && (allocated.get(g.id) ?? 0) === 0 && !failedInitial.has(g.id)
      const ranked = [...goals].sort((a, b) => {
        if (pending(a) !== pending(b)) return pending(a) ? -1 : 1
        if (pending(a) && pending(b)) return topRank(a, b)
        const sa = ((allocated.get(a.id) ?? 0) + 60) / (weights.get(a.id) ?? 1)
        const sb = ((allocated.get(b.id) ?? 0) + 60) / (weights.get(b.id) ?? 1)
        // Start with the highest-ranked goal, then balance by weight.
        if ((allocated.get(a.id) ?? 0) === 0 && (allocated.get(b.id) ?? 0) === 0) return byPriority(a, b)
        return sa - sb || byPriority(a, b)
      })
      for (const goal of ranked) {
        const leftGoal = (demand.get(goal.id) ?? 0) - (allocated.get(goal.id) ?? 0)
        const available = Math.min(budget - used, book.available(month, goal.categoryId), leftGoal)
        const want = Math.min(60, Math.floor(available / 30) * 30)
        if (want < 30) {
          if (pending(goal)) failedInitial.add(goal.id)
          continue
        }
        const orderedWeeks = [...weeks].sort((a, b) => {
          const la = (weekUsed.get(a.start) ?? 0) / Math.max(1, a.days.length)
          const lb = (weekUsed.get(b.start) ?? 0) / Math.max(1, b.days.length)
          return la - lb || a.start.localeCompare(b.start)
        })
        // Keep a goal before or during its target month when scheduling a weekly plan across months.
        let placed = 0
        let chosen = ''
        for (const week of orderedWeeks) {
          placed = tryWeek(goal, week, want)
          if (placed > 0) {
            chosen = week.start
            break
          }
        }
        if (placed <= 0 && pending(goal)) failedInitial.add(goal.id)
        if (placed > 0) {
          allocated.set(goal.id, (allocated.get(goal.id) ?? 0) + placed)
          weekUsed.set(chosen, (weekUsed.get(chosen) ?? 0) + placed)
          book.add(month, goal.categoryId, placed)
          used += placed
          progressed = true
          break
        }
      }
      if (!progressed) break
    }
    return { blocks: out, rough: roughOut }
  }

  const detailed = input.detailed ? build(true, ledger) : { blocks: [] as ProposedBlock[], rough: new Map<string, Map<string, number>>() }
  let rough = new Map<string, Map<string, number>>()
  if (input.rough) {
    if (input.detailed) {
      for (const block of detailed.blocks) {
        const start = weekStartKey(block.date)
        const entries = rough.get(start) ?? new Map<string, number>()
        entries.set(block.goalId, (entries.get(block.goalId) ?? 0) + block.durationMinutes)
        rough.set(start, entries)
      }
    } else {
      rough = build(false, roughLedger).rough
    }
  }
  const monthGoalIds = new Set(getMonth(original, month).goals.map((goal) => goal.id))
  const subGoals: ProposedSubGoal[] = []
  for (const [weekStart, entries] of rough) {
    for (const [goalId, minutes] of entries) {
      const goal = goals.find((item) => item.id === goalId)
      if (!goal) continue
      const suggestion = base.subGoals.find((item) => item.weekStart === weekStart && item.goalId === goalId)
        ?? base.subGoals.find((item) => item.goalId === goalId)
      subGoals.push({
        key: nextKey('s'),
        weekStart,
        goalId,
        text: suggestion?.text ?? goal.text,
        hours: minutes / 60,
        categoryId: goal.categoryId,
        parentId: monthGoalIds.has(goalId) ? goalId : undefined,
        priority: goal.priority,
        include: true,
      })
    }
  }
  return { blocks: detailed.blocks, subGoals }
}

/** Warnings for a preview that would exceed monthly capacity after edits or synced changes. */
export function proposalCapacityIssues(data: PlannerData, proposal: TimeboxProposal): string[] {
  const issues = new Set<string>()
  const blocks = new CapacityLedger(data)
  const subs = new CapacityLedger(data)
  const check = (ledger: CapacityLedger, month: string, categoryId: string | undefined, minutes: number) => {
    if (!ledger.limited(month)) return
    if (ledger.available(month, categoryId) < minutes) {
      const category = categoryId ? data.categories.find((c) => c.id === categoryId)?.name : undefined
      issues.add(formatMonthLabel(month) + (category ? ' (' + category + ')' : '') + ' exceeds the monthly capacity. Untick or shorten some items.')
    }
    ledger.add(month, categoryId, minutes)
  }
  const weeks = new WeekCapacityLedger(data)
  for (const block of proposal.blocks) {
    if (!block.include) continue
    if (isPastTime(block.date, block.startMinutes)) {
      issues.add('“' + block.title + '” is in the past. Move it to a future time or untick it.')
    }
    if (!block.habitId) {
      check(blocks, monthKey(block.date), block.categoryId, block.durationMinutes)
      if (proposal.level === 'week' && weeks.limited(block.date)) {
        if (weeks.available(block.date, block.categoryId) < block.durationMinutes) {
          issues.add('Week of ' + formatDayLabel(weekStartKey(block.date)) + ' exceeds the weekly capacity. Untick or shorten some items.')
        }
        weeks.add(block.date, block.categoryId, block.durationMinutes)
      }
    }
  }
  if (proposal.level === 'month') {
    for (const item of proposal.subGoals) {
      if (item.include) check(subs, monthKey(proposal.anchor), item.categoryId, item.hours * 60)
    }
  }
  return [...issues]
}

async function buildTimeboxProposalWithoutClock(input: BuildInput): Promise<TimeboxProposal> {
  const planningDays = periodDays(input.level, input.anchor, input.today)
  const off = planningDays.filter((day) => isSkipDay(input.data, day))
  if (off.length) {
    const available = planningDays.some((day) => !isSkipDay(input.data, day) && !input.options.skipWeekdays.includes(weekdayOf(day)))
    if (!available) {
      if (input.level === 'day') throw new AiError('This day is marked as a skip day (' + skipDayInfo(input.data, input.anchor)!.label + '). Restore it or pick another day.')
      throw new AiError('Every available day in this period is a skip day. Restore a day or choose another period.')
    }
  }
  const proposal = await buildScheduledTimeboxProposal({
    ...input,
    chat: (messages, maxTokens, goals) => input.chat(withGoalTermPrompt(input.data, withGoalNumberPrompt(input.data, messages, goals), goals), maxTokens, goals),
  })
  if (!off.length) return proposal
  return {
    ...proposal,
    blocks: proposal.blocks.filter((b) => !isSkipDay(input.data, b.date)),
    subGoals: proposal.subGoals.filter((s) => {
      const week = monthWeeks(input.anchor, input.today).find((w) => w.weekStart === s.weekStart)
      return !week || week.days.some((day) => !isSkipDay(input.data, day))
    }),
    notes: [...proposal.notes, off.length + ' skip day' + (off.length === 1 ? '' : 's') + ' left free: ' + off.map(formatDayLabel).join(', ') + '.'],
  }
}

async function buildScheduledTimeboxProposal(input: BuildInput): Promise<TimeboxProposal> {
  if (input.level === 'day' || !input.goals.some((g) => !g.done && g.topPriority !== undefined)) {
    return buildTimeboxWithTrips(input)
  }

  // Temporary planning data lets overridden places affect travel checks without changing saved goals.
  const overrides = new Map(input.goals.filter((g) => !g.done && g.topPriority !== undefined && g.placeId && !g.id.startsWith('priority:')).map((g) => [g.id, planningPlaces(input.data, g)]))
  let data = input.data
  if (overrides.size) {
    const apply = <T extends { goals: import('./types').GoalItem[] }>(pages: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, {
        ...page,
        goals: page.goals.map((g) => overrides.has(g.id) ? setPlaces(g, overrides.get(g.id)!) : g),
      }]))
    data = { ...data, years: apply(data.years), months: apply(data.months), weeks: apply(data.weeks) }
  }

  const chat: Chat = (messages, maxTokens, goals) => {
    if (!goals?.some((g) => g.topPriority !== undefined)) return input.chat(messages, maxTokens, goals)
    const rule = ' Consider the goals marked topPriority first, before every other goal, in ascending topPriority order. Include each of these top priorities whenever time and capacity allow, and use the earliest suitable time.'
    const enriched = messages.map((message) => {
      if (message.role === 'system') return { ...message, content: message.content + rule }
      try {
        const parsed = JSON.parse(message.content) as Record<string, unknown>
        if (Array.isArray(parsed.goals)) {
          parsed.goals = (parsed.goals as Array<Record<string, unknown>>).map((row, index) => {
            const n = typeof row.goalId === 'string' ? Number(row.goalId.slice(1)) - 1 : index
            const top = goals[n]?.topPriority
            return top !== undefined ? { ...row, topPriority: top + 1 } : row
          })
        }
        return { ...message, content: JSON.stringify(parsed) }
      } catch {
        return message
      }
    })
    return input.chat(enriched, maxTokens, goals)
  }
  const proposal = await buildTimeboxWithTrips({ ...input, data, chat })
  const synthetic = new Map(input.goals.filter((g) => g.topPriority !== undefined && g.id.startsWith('priority:')).map((g) => [g.id, g]))
  const monthGoals = new Set(getMonth(input.data, monthKey(input.anchor)).goals.map((g) => g.id))
  return {
    ...proposal,
    blocks: proposal.blocks.map((b) => {
      const g = b.habitId ? undefined : synthetic.get(b.goalId)
      if (!g) return b
      const allowed = planningPlaces(input.data, g)
      const chosen = b.placeId && allowed.includes(b.placeId) ? b.placeId : g.placeId
      const rawGoalId = g.hierarchyPriority ? b.goalId : g.linkedGoalId ?? b.goalId
      const topGoalId = allGoals(input.data).has(rawGoalId) ? rootGoalId(input.data, rawGoalId) : rawGoalId
      const topGoal = allGoals(input.data).get(topGoalId)
      return { ...b, ...(chosen && !b.portable ? { placeId: chosen } : {}), goalId: topGoalId, ...(topGoal && topGoalId !== rawGoalId ? { title: topGoal.text } : {}) }
    }),
    subGoals: proposal.subGoals.map((item) => {
      const g = synthetic.get(item.goalId)
      if (!g) return item
      return {
        ...item,
        ...placeFields(planningPlaces(input.data, g)),
        goalId: g.linkedGoalId ?? item.goalId,
        parentId: g.linkedGoalId && monthGoals.has(g.linkedGoalId) ? g.linkedGoalId : item.parentId,
      }
    }),
  }
}

/** Enforce future-only scheduling and the weekly and monthly limits on the final proposal. */
async function buildTimeboxWithoutHierarchy(input: BuildInput): Promise<TimeboxProposal> {
  const now = new Date()
  const weekly = input.level === 'week' ? weekCapacitySummary(input.data, input.anchor, now) : undefined
  if (weekly?.available !== undefined && (weekly.remaining ?? 0) < 30) {
    throw new AiError('There are no weekly goal hours left for this plan. Increase the weekly capacity or choose another week.')
  }
  const chat: Chat = (messages, maxTokens, goals) => {
    const current = new Date()
    const rule = ' Plan only from ' + todayKey(current) + ' at ' + formatMinutes(minFutureStart(todayKey(current), current)) +
      ' onward. Never schedule past days or past hours.' +
      (weekly?.available !== undefined
        ? ' Respect weeklyCapacity: the total new goal time for this week must not exceed remainingHours, and monthly limits still apply. Habit hours do not count against weekly goal capacity.'
        : '')
    return input.chat(messages.map((message) => {
      if (message.role === 'system') return { ...message, content: message.content + rule }
      if (weekly?.available === undefined) return message
      try {
        const parsed = JSON.parse(message.content) as Record<string, unknown>
        parsed.weeklyCapacity = {
          weekStart: weekly.weekStart,
          effectiveHours: weekly.available / 60,
          plannedHours: weekly.planned / 60,
          elapsedUnusedHours: weekly.elapsed / 60,
          remainingHours: (weekly.remaining ?? 0) / 60,
          skippedDays: weekly.skipped,
          categories: Object.entries(weekly.limits).map(([id, limit]) => ({
            category: categoryName(input.data, id),
            limitHours: limit / 60,
            remainingHours: new WeekCapacityLedger(input.data, now).available(input.anchor, id) / 60,
          })),
        }
        return { ...message, content: JSON.stringify(parsed) }
      } catch {
        return message
      }
    }), maxTokens, goals)
  }

  const proposal = await buildTimeboxProposalWithoutClock({ ...input, today: todayKey(now), chat })
  const finished = new Date()
  const future = proposal.blocks.filter((b) => !isPastTime(b.date, b.startMinutes, finished))
  const removedPast = proposal.blocks.length - future.length
  const monthly = new CapacityLedger(input.data, finished)
  const weekLedger = new WeekCapacityLedger(input.data, finished)
  const kept = new Map<string, ProposedBlock>()
  const rank = new Map<string, number>()
  input.goals.forEach((g, i) => {
    rank.set(g.id, g.topPriority ?? (100 + (g.priority === 'high' ? 0 : g.priority === 'medium' ? 1 : 2) * 100 + i))
  })
  // Only weekly planning needs the additional weekly constraint; monthly planning keeps its own distribution.
  let reduced = 0
  if (weekly?.available !== undefined) {
    const ordered = future.filter((b) => !b.habitId).sort((a, b) =>
      (rank.get(a.goalId) ?? 1000) - (rank.get(b.goalId) ?? 1000) ||
      a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes)
    for (const b of ordered) {
      const month = monthKey(b.date)
      const allowed = Math.min(b.durationMinutes, weekLedger.available(b.date, b.categoryId), monthly.available(month, b.categoryId))
      const duration = allowed >= b.durationMinutes ? b.durationMinutes : Math.max(0, Math.floor(allowed / 30) * 30)
      if (duration < b.durationMinutes) reduced++
      if (duration <= 0) continue
      kept.set(b.key, duration === b.durationMinutes ? b : { ...b, durationMinutes: duration })
      weekLedger.add(b.date, b.categoryId, duration)
      monthly.add(month, b.categoryId, duration)
    }
  }
  const blocks = future.flatMap((b) => {
    if (weekly?.available === undefined || b.habitId) return [b]
    const block = kept.get(b.key)
    return block ? [block] : []
  })
  if (!blocks.length && !proposal.subGoals.length) {
    throw new AiError('No future time could be planned within your available capacity.')
  }
  const notes = [...proposal.notes]
  if (weekly?.available !== undefined) {
    const used = blocks.filter((b) => !b.habitId).reduce((sum, b) => sum + b.durationMinutes, 0)
    notes.push('Weekly capacity: ' + fmtHours(used) + 'h of goal time planned; ' + fmtHours(weekly.remaining ?? 0) + 'h remained before this plan.')
  }
  if (reduced) notes.push(reduced + ' suggestion' + (reduced === 1 ? ' was' : 's were') + ' shortened or removed to stay within weekly and monthly capacity.')
  if (removedPast) notes.push('Suggestions for time that has already passed were removed.')
  return { ...proposal, blocks, notes: [...new Set(notes)] }
}

function ancestorChain(data: PlannerData, n: HierarchyNode): HierarchyNode[] {
  const out: HierarchyNode[] = []
  let p = hierarchyParent(data, n)
  while (p && out.length < 3) { out.push(p); p = hierarchyParent(data, p) }
  return out
}

/** Expand selected priorities into their unfinished children and keep each child in its period. */
export async function buildTimeboxProposal(input: BuildInput): Promise<TimeboxProposal> {
  const data = input.data
  if (input.level === 'month' || !hierarchy(data).nodes.some((n) => n.item.parent)) {
    return buildTimeboxWithoutHierarchy(input)
  }
  const now = new Date()
  const days = periodDays(input.level, input.anchor, todayKey(now)).filter((d) =>
    !isSkipDay(data, d) && !input.options.skipWeekdays.includes(weekdayOf(d)))
  const week = weekStartKey(input.anchor)
  const all = hierarchy(data).nodes
  const relevant = all.filter((n) =>
    (n.scope === 'week' && n.key === week) ||
    (n.scope === 'day' && weekStartKey(n.key) === week) ||
    (n.scope === 'month' && (monthKey(week) === n.key || monthKey(addDays(week, 6)) === n.key)))
  const related = (n: HierarchyNode) => !!n.item.parent || hierarchyChildren(data, n).length > 0
  const catalog = goalCatalog(data)
  const out: SelectableGoal[] = []
  const seen = new Set<string>()
  const notes: string[] = []

  const push = (g: SelectableGoal) => {
    if (seen.has(g.id)) return
    seen.add(g.id)
    out.push(g)
  }
  const describe = (n: HierarchyNode): string => {
    const parents = ancestorChain(data, n).reverse().map((p) => priorityRankLabel(p) + ' ' + p.item.text)
    const goal = effectiveGoalId(data, n)
    return [...parents, priorityRankLabel(n) + ' ' + n.item.text, ...(goal && catalog.get(goal) ? [catalog.get(goal)!.text] : [])].join(' › ')
  }
  const allowedDays = (n: HierarchyNode): string[] => days.filter((d) => {
    const chain = [n, ...ancestorChain(data, n)]
    return chain.every((p) => p.scope === 'day' ? p.key === d : p.scope === 'week' ? p.key === weekStartKey(d) : p.key === monthKey(d))
  })
  const make = (n: HierarchyNode, base: SelectableGoal): SelectableGoal | undefined => {
    if (n.item.done) return undefined
    const allowed = allowedDays(n)
    if (!allowed.length) {
      notes.push(n.item.text + ' has no available future day within its parent period.')
      return undefined
    }
    const goalId = effectiveGoalId(data, n)
    const linked = goalId ? catalog.get(goalId) : undefined
    const places = periodPriorityPlaces(data, { ...n.item, ...(goalId ? { goalId } : {}) })
    const description = describe(n)
    return {
      ...base,
      id: 'priority:hierarchy:' + n.scope + ':' + n.key + ':' + n.item.id,
      text: n.item.text,
      source: 'priority',
      done: false,
      priority: 'high',
      linkedGoalId: goalId,
      categoryId: linked?.categoryId ?? base.categoryId,
      topPriority: base.topPriority ?? Math.max(0, n.rank - 1),
      brief: (description + (linked?.brief ? '. ' + linked.brief : '')).slice(0, 300),
      hierarchyDays: allowed,
      hierarchyPriority: { scope: n.scope === 'day' ? 'day' : 'week', key: n.key, id: n.item.id },
      hierarchyText: description,
      ...(places.length ? placeFields(places) : {}),
    }
  }
  const expand = (n: HierarchyNode, base: SelectableGoal) => {
    if (n.item.done) return
    if (!related(n)) { push(base); return }
    if (input.level === 'week' && n.scope === 'week') {
      const children = hierarchyChildren(data, n).filter((c) => c.scope === 'day' && weekStartKey(c.key) === week)
      const futureChildren = children.filter((c) => !c.item.done && allowedDays(c).length > 0)
      if (futureChildren.length) {
        for (const c of futureChildren) {
          const g = make(c, base)
          if (g) push(g)
        }
        return
      }
      if (children.length && children.every((c) => c.item.done)) {
        notes.push(n.item.text + ': all child priorities are done, so the parent was not scheduled again.')
        return
      }
    }
    if (input.level === 'day' && n.scope === 'week') {
      const children = hierarchyChildren(data, n).filter((c) => c.scope === 'day' && c.key === input.anchor && !c.item.done)
      if (children.length) {
        for (const c of children) {
          const g = make(c, base)
          if (g) push(g)
        }
        return
      }
    }
    const g = make(n, base)
    if (g) push(g)
  }

  for (const selected of input.goals) {
    if (selected.done) { out.push(selected); continue }
    let matches: HierarchyNode[] = []
    if (selected.id.startsWith('priority:')) {
      if (input.level === 'day' && selected.id.startsWith('priority:' + input.anchor + ':')) {
        const item = rankedPriorities(getDay(data, input.anchor))[Number(selected.id.slice(('priority:' + input.anchor + ':').length))]
        const n = item ? findHierarchyPriority(data, 'day', input.anchor, item.id) : undefined
        if (n) matches = [n]
      } else {
        matches = relevant.filter((n) => n.scope === 'week' &&
          selected.id === 'priority:' + periodPriorityStorageKey('week', n.key) + ':' + n.item.id)
      }
    } else {
      const level = input.level
      matches = relevant.filter((n) => n.scope === level && !n.item.done && effectiveGoalId(data, n) === selected.id)
      if (input.level === 'day' && !matches.length) {
        matches = relevant.filter((n) => n.scope === 'week' && !n.item.done && effectiveGoalId(data, n) === selected.id &&
          hierarchyChildren(data, n).some((c) => c.scope === 'day' && c.key === input.anchor && !c.item.done))
      }
    }
    if (!matches.some(related)) {
      push(selected)
      continue
    }
    for (const n of matches) expand(n, selected)
    // A linked goal selected directly may also be independent work; keep the goal only if
    // another same-period priority without hierarchy refers to it (handled above by expand).
  }

  const hierarchical = new Map(out.filter((g) => g.hierarchyPriority).map((g) => [g.id, g]))
  if (!out.some((g) => !g.done)) {
    throw new AiError(notes[0] ?? 'There are no unfinished priorities available to schedule in this period.')
  }
  if (!hierarchical.size) return buildTimeboxWithoutHierarchy(input)

  const chat: Chat = (messages, maxTokens, goals) => {
    const enriched = messages.map((m) => {
      if (m.role === 'system') return {
        ...m,
        content: m.content + ' Respect the priority hierarchy. Schedule unfinished child priorities instead of duplicating their parent, only on the dates listed in hierarchy.allowedDays. Follow parent and child rank order.',
      }
      try {
        const parsed = JSON.parse(m.content) as Record<string, unknown>
        parsed.hierarchy = [...hierarchical.values()].map((g) => ({
          task: g.text,
          path: g.hierarchyText,
          allowedDays: g.hierarchyDays,
        }))
        return { ...m, content: JSON.stringify(parsed) }
      } catch {
        return m
      }
    })
    return input.chat(enriched, maxTokens, goals)
  }
  const proposal = await buildTimeboxWithoutHierarchy({ ...input, goals: out, chat })
  return enforceHierarchy(data, { ...proposal, notes: [...proposal.notes, ...notes] }, hierarchical, input.options)
}

function enforceHierarchy(data: PlannerData, proposal: TimeboxProposal, goals: Map<string, SelectableGoal>, options: TimeboxOptions): TimeboxProposal {
  const blocks: ProposedBlock[] = []
  const notes = [...proposal.notes]
  // Reserve valid blocks first so moving a block never displaces another valid one.
  const pending: ProposedBlock[] = []
  for (const b of proposal.blocks) {
    const g = b.habitId ? undefined : goals.get(b.goalId)
    if (g?.hierarchyDays && !g.hierarchyDays.includes(b.date)) pending.push(b)
    else blocks.push(b)
  }
  let moved = 0
  let dropped = 0
  for (const b of pending) {
    const g = goals.get(b.goalId)!
    let placed = false
    for (const date of g.hierarchyDays ?? []) {
      const others = blocks.filter((x) => x.include && x.date === date).map((x) => ({ start: x.startMinutes, end: x.startMinutes + x.durationMinutes }))
      const free = freeSlots(data, date, options, others)
      for (const slot of free) {
        const duration = Math.min(b.durationMinutes, Math.floor((slot.end - slot.start) / 30) * 30)
        if (duration < 30) continue
        const start = slot.start
        if (data.places?.items.length) {
          const proposed = blocks.filter((x) => x.include && x.date === date)
          if (!travelDay(data, [...getDay(applyRecurring(data, date), date).blocks, ...proposed]).check({ startMinutes: start, durationMinutes: duration }, b.placeId).ok) continue
        }
        blocks.push({ ...b, date, startMinutes: start, durationMinutes: duration })
        placed = true
        moved++
        break
      }
      if (placed) break
    }
    if (!placed) dropped++
  }
  const monthly = new CapacityLedger(data)
  const weekly = new WeekCapacityLedger(data)
  const kept: ProposedBlock[] = []
  for (const b of blocks.sort((a, c) => a.date.localeCompare(c.date) || a.startMinutes - c.startMinutes)) {
    const g = b.habitId ? undefined : goals.get(b.goalId)
    if (moved && !b.habitId && b.include) {
      const available = Math.min(monthly.available(monthKey(b.date), b.categoryId),
        proposal.level === 'week' ? weekly.available(b.date, b.categoryId) : Infinity)
      if (available < b.durationMinutes) { dropped++; continue }
      monthly.add(monthKey(b.date), b.categoryId, b.durationMinutes)
      weekly.add(b.date, b.categoryId, b.durationMinutes)
    }
    if (!g) { kept.push(b); continue }
    kept.push({
      ...b,
      goalId: g.linkedGoalId ?? b.goalId,
      title: b.title === g.text || !b.title ? g.text : b.title,
      hierarchyDays: g.hierarchyDays,
      hierarchyPriority: g.hierarchyPriority,
      hierarchyText: g.hierarchyText,
      ...(g.placeId && !b.placeId && !b.portable ? { placeId: g.placeId } : {}),
    })
  }
  if (moved) notes.push(moved + ' time box' + (moved === 1 ? ' was' : 'es were') + ' moved to the day of its child priority.')
  if (dropped) notes.push(dropped + ' time box' + (dropped === 1 ? '' : 'es') + ' could not fit within the priority hierarchy and capacity.')
  if (!kept.length && !proposal.subGoals.length) throw new AiError('No future time could be planned within the priority hierarchy and available capacity.')
  return { ...proposal, blocks: kept, notes: [...new Set(notes)] }
}
