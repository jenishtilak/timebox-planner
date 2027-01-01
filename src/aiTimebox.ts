import { applyRecurring } from './follow'
import { CapacityLedger, allGoals, capacitySummary, effectiveCapacity, fmtHours } from './capacity'
import { addTempBlocks, habitContext, reserveHabits } from './habitSchedule'
import { AiError } from './nvidia'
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
  weekStartKey,
} from './time'
import type { BlockColor, GoalPriority, PlannerData } from './types'

export type TimeboxLevel = 'day' | 'week' | 'month'
export type MonthMode = 'rough' | 'full'

/** A goal, weekly priority, or top-3 priority the user picked for AI timeboxing. */
export type SelectableGoal = {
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
  key: string
  date: string
  startMinutes: number
  durationMinutes: number
  goalId: string
  habitId?: string
  title: string
  categoryId?: string
  color: BlockColor
  priority: GoalPriority
  include: boolean
}

export type ProposedSubGoal = {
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
  if (level === 'day') return [anchor]
  if (level === 'week') {
    const start = weekStartKey(anchor)
    return Array.from({ length: 7 }, (_, index) => addDays(start, index))
  }
  const days = daysInMonth(monthKey(anchor))
  if (today && monthKey(today) === monthKey(anchor)) return days.filter((day) => day >= today)
  return days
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
  const out: SelectableGoal[] = []
  const seen = new Set<string>()
  const push = (goal: SelectableGoal) => {
    if (seen.has(goal.id)) return
    seen.add(goal.id)
    out.push(goal)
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
    page.priorities.forEach((item, index) => {
      if (item) push({ id: 'priority:' + anchor + ':' + index, text: item.text, source: 'priority', done: item.done, priority: 'high' })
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
  return getDay(withRecurring, date).blocks.map((block) => ({
    startMinutes: block.startMinutes,
    durationMinutes: block.durationMinutes,
  }))
}

export function freeSlots(data: PlannerData, date: string, options: TimeboxOptions, extra: Slot[] = []): Slot[] {
  const start = Math.max(options.windowStart, data.settings.dayStartMinutes)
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

type Chat = (messages: Array<{ role: 'system' | 'user'; content: string }>, maxTokens: number) => Promise<unknown>

/** Calls the relay and parses JSON, retrying once if the reply is not usable JSON. */
async function askJson(chat: Chat, system: string, user: string, maxTokens: number): Promise<Record<string, unknown>> {
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await chat(
        [
          { role: 'system', content: attempt === 0 ? system : system + ' Your previous reply was not valid JSON. Reply with one JSON object only.' },
          { role: 'user', content: user },
        ],
        maxTokens,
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

/** Finds the requested slot, or the nearest free slot of the same length (shrinking down to 30 min if needed). */
function placeNear(
  data: PlannerData,
  date: string,
  options: TimeboxOptions,
  wantStart: number,
  wantDuration: number,
  taken: Array<{ startMinutes: number; durationMinutes: number }>,
  budgetLeft: number,
): { startMinutes: number; durationMinutes: number } | null {
  const winStart = Math.ceil(Math.max(options.windowStart, data.settings.dayStartMinutes) / 30) * 30
  const winEnd = Math.floor(Math.min(options.windowEnd, data.settings.dayEndMinutes) / 30) * 30
  const busy = [...occupiedBlocks(data, date), ...taken]
  let duration = Math.min(Math.max(30, snap(wantDuration) || 30), Math.floor(budgetLeft / 30) * 30)
  const start0 = Number.isFinite(wantStart) ? snap(wantStart) : winStart
  while (duration >= 30) {
    const candidates: number[] = []
    for (let s = winStart; s + duration <= winEnd; s += 30) candidates.push(s)
    candidates.sort((a, b) => Math.abs(a - start0) - Math.abs(b - start0) || a - b)
    for (const s of candidates) {
      if (!overlapsAny(s, s + duration, busy)) return { startMinutes: s, durationMinutes: duration }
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

async function planDay(input: DayPlanInput): Promise<{ blocks: ProposedBlock[]; dropped: number }> {
  const { data, date, goals, options } = input
  const priorSlots = (input.prior ?? [])
    .filter((block) => block.date === date)
    .map((block) => ({ start: block.startMinutes, end: block.startMinutes + block.durationMinutes }))
  const free = freeSlots(data, date, options, priorSlots)
  const usedBefore = (input.prior ?? [])
    .filter((block) => block.date === date)
    .reduce((sum, block) => sum + block.durationMinutes, 0)
  const freeMinutes = free.reduce((sum, slot) => sum + slot.end - slot.start, 0)
  const budget = Math.min(options.minutesPerDay - usedBefore - (options.habitMinutes?.[date] ?? 0), freeMinutes)
  if (budget < 30 || goals.length === 0) return { blocks: [], dropped: 0 }

  let raw: Record<string, unknown>
  if (input.mock) {
    raw = mockBlocks(input, free) as Record<string, unknown>
  } else {
    const system =
      'You timebox one day. Assign the goals to the free slots. Reply with JSON only: {"blocks":[{"goalId":"","start":"9:00AM","minutes":60}]}. ' +
      'Rules: use only the listed goalIds; start and minutes in 30-minute steps; each block must fit inside one free slot; blocks must not overlap; ' +
      'total minutes at most the daily budget; goals are listed from highest to lowest priority: schedule High goals first, in the earliest and longest focus blocks, and give them more time; fit Low goals only into what is left; after priority, goals with a nearer targetMonth come first and get more time; If a goal has estimatedHours, aim to schedule about that much. Use each goal brief (outcome, constraints, preferred times) when placing it. follow the notes. Use short goalIds exactly as given.'
    const user = JSON.stringify({
      date,
      budgetMinutes: budget,
      freeSlots: free.map((slot) => hhmm(slot.start) + '-' + hhmm(slot.end)),
      goals: goals.map((goal, index) => ({ goalId: 'g' + (index + 1), text: goal.text.slice(0, 80), category: categoryName(data, goal.categoryId), priority: goal.priority, targetMonth: goal.targetMonth, estimatedHours: goal.estimatedHours, brief: goal.brief ? goal.brief.slice(0, 300) : undefined })),
      notes: options.notes.slice(0, 400) || undefined,
    })
    raw = await askJson(input.chat, system, user, 1200)
  }

  const byShort = new Map(goals.map((goal, index) => ['g' + (index + 1), goal]))
  const byId = new Map(goals.map((goal) => [goal.id, goal]))
  const taken: Array<{ startMinutes: number; durationMinutes: number }> = (input.prior ?? [])
    .filter((block) => block.date === date)
    .map((block) => ({ startMinutes: block.startMinutes, durationMinutes: block.durationMinutes }))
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
    const placed = placeNear(data, date, options, start, Number.isFinite(minutes) ? minutes : 60, taken, budget - used)
    if (!placed) {
      dropped += 1
      continue
    }
    taken.push(placed)
    used += placed.durationMinutes
    out.push({
      key: nextKey('b'),
      date,
      ...placed,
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

async function planWeekDays(input: WeekPlanInput): Promise<{ blocks: ProposedBlock[]; dropped: number; skipped: string[] }> {
  const { data, goals, options } = input
  const days = input.days.filter((day) => !options.skipWeekdays.includes(weekdayOf(day)))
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
    raw = await askJson(input.chat, system, user, 2000)
  }

  const byShort = new Map(goals.map((goal, index) => ['g' + (index + 1), goal]))
  const byId = new Map(goals.map((goal) => [goal.id, goal]))
  const takenByDay = new Map<string, Array<{ startMinutes: number; durationMinutes: number }>>()
  const usedByDay = new Map<string, number>()
  const out: ProposedBlock[] = []
  let dropped = 0
  for (const item of asArray(raw.blocks)) {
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
    const placed = placeNear(data, date, options, parseClock(row.start ?? row.startMinutes), Number.isFinite(minutes) ? minutes : 60, taken, options.minutesPerDay - used - (options.habitMinutes?.[date] ?? 0))
    if (!placed) {
      dropped += 1
      continue
    }
    taken.push(placed)
    takenByDay.set(date, taken)
    usedByDay.set(date, used + placed.durationMinutes)
    out.push({
      key: nextKey('b'),
      date,
      ...placed,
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
    .map((week) => ({ ...week, days: week.days.filter((day) => !options.skipWeekdays.includes(weekdayOf(day))) }))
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
    raw = await askJson(chat, system, user, 1800)
  }

  const byShort = new Map(goals.map((goal, index) => ['g' + (index + 1), goal]))
  const byId = new Map(goals.map((goal) => [goal.id, goal]))
  const monthGoals = new Set(getMonth(data, monthKey(anchor)).goals.map((goal) => goal.id))
  const subGoals: ProposedSubGoal[] = []
  for (const weekItem of asArray(raw.weeks)) {
    if (!weekItem || typeof weekItem !== 'object') continue
    const weekRow = weekItem as Record<string, unknown>
    const weekStart = String(weekRow.weekStart ?? '').trim()
    const week = active.find((item) => item.weekStart === weekStart)
    if (!week) continue
    let budgetHours = week.days.reduce((sum, day) => sum + Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)), 0) / 60
    const seen = new Set<string>()
    for (const item of asArray(weekRow.items)) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const ref = String(row.goalId ?? '').trim()
      const goal = byShort.get(ref) ?? byId.get(ref)
      if (!goal || seen.has(goal.id)) continue
      let hours = num(row.hours)
      if (!Number.isFinite(hours) || hours <= 0) hours = 1
      hours = Math.round(hours * 2) / 2
      if (hours > budgetHours) hours = Math.floor(budgetHours * 2) / 2
      if (hours <= 0) continue
      budgetHours -= hours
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
  const goals = input.goals.filter((goal) => !goal.done).sort((a, b) => rank[a.priority] - rank[b.priority] || (a.targetMonth ?? '9999-99').localeCompare(b.targetMonth ?? '9999-99'))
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
  if (overlapsAny(start, start + duration, busy)) return proposal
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

const PRIORITY_RANK: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }
const byPriority = (a: SelectableGoal, b: SelectableGoal) =>
  PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (a.targetMonth ?? '9999-99').localeCompare(b.targetMonth ?? '9999-99')

export function capacityMonths(level: TimeboxLevel, anchor: string, today?: string): string[] {
  return [...new Set(periodDays(level, anchor, today).map(monthKey))]
}

/** Reserve habits first, then fit goals into the remaining time and monthly capacity. */
export async function buildTimeboxProposal(input: BuildInput): Promise<TimeboxProposal> {
  const original = input.data
  const { level, anchor, options } = input
  const days = periodDays(level, anchor, input.today).filter((day) => !options.skipWeekdays.includes(weekdayOf(day)))
  const months = capacityMonths(level, anchor, input.today)
  const limited = months.filter((month) => effectiveCapacity(original, month).capacity !== undefined)
  if (original.habits.length === 0 && limited.length === 0) return buildBaseTimeboxProposal(input)

  const goals = input.goals.filter((goal) => !goal.done).sort(byPriority)
  if (goals.length === 0) throw new AiError('Select at least one goal that is not done yet.')

  const roughMonth = level === 'month' && options.monthMode === 'rough'
  const habitBlocks: ProposedBlock[] = []
  const habitMinutes: Record<string, number> = {}
  const notes: string[] = []
  let data = original
  for (const day of days) {
    const past = !!input.today && day < input.today
    const reserved = past ? { blocks: [], unplaced: [] } : reserveHabits(data, day, { start: options.windowStart, end: options.windowEnd })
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
    const remaining = ledger.total(month)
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

  const capacityContext = limited.map((month) => {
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

  const chat: Chat = async (messages, maxTokens) => {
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
        if (limited.length) parsed.monthlyCapacity = capacityContext
        return { ...message, content: JSON.stringify(parsed) }
      } catch {
        return message
      }
    })
    return input.chat(enriched, maxTokens)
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
    notes.push(
      formatMonthLabel(month) + ': ' + fmtHours(used) + 'h of goal time planned; ' +
      fmtHours(ledger.total(month)) + 'h of monthly capacity remained before this plan. Habits are separate.',
    )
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
    weights.set(goal.id, priorityWeight / (1 + targetIndex * 0.35))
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
    const taken = new Map<string, Array<{ startMinutes: number; durationMinutes: number }>>()
    let used = 0

    const tryWeek = (goal: SelectableGoal, week: { start: string; days: string[] }, want: number): number => {
      if (!detailed) {
        let weekly = 0
        for (const day of week.days) {
          const free = freeSlots(data, day, options).reduce((sum, slot) => sum + slot.end - slot.start, 0)
          weekly += Math.min(free, Math.max(0, options.minutesPerDay - (options.habitMinutes?.[day] ?? 0)))
        }
        const left = Math.floor((weekly - (weekUsed.get(week.start) ?? 0)) / 30) * 30
        const amount = Math.min(want, left)
        if (amount < 30) return 0
        const entries = roughOut.get(week.start) ?? new Map<string, number>()
        entries.set(goal.id, (entries.get(goal.id) ?? 0) + amount)
        roughOut.set(week.start, entries)
        return amount
      }
      const orderedDays = [...week.days].sort(
        (a, b) => (dayUsed.get(a) ?? 0) - (dayUsed.get(b) ?? 0) || a.localeCompare(b),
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
        const placed = placeNear(data, day, options, preferred, duration, dayTaken, duration)
        if (!placed) continue
        // Merge adjacent chunks of the same goal to keep the preview readable.
        const adjacent = out.find(
          (block) => block.date === day && block.goalId === goal.id &&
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
            ...placed,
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
      const ranked = [...goals].sort((a, b) => {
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
        if (want < 30) continue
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
  for (const block of proposal.blocks) {
    if (block.include && !block.habitId) check(blocks, monthKey(block.date), block.categoryId, block.durationMinutes)
  }
  if (proposal.level === 'month') {
    for (const item of proposal.subGoals) {
      if (item.include) check(subs, monthKey(proposal.anchor), item.categoryId, item.hours * 60)
    }
  }
  return [...issues]
}
