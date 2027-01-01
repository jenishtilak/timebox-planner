import { isSkipDay } from './skipDays'
import { promptFits } from './chatContext'
import { dayPlacesMap, ownPlaces, placeFields, placeName, resolver, type MultiPlaceItem } from './places'
import { allGoals, capacitySummary } from './capacity'
import { applyRecurring } from './follow'
import { habitDue, preferredLabel, sanitizeHabitSchedule, WEEKDAY_NAMES } from './habitSchedule'
import { AiError, chatNemotronJson } from './nvidia'
import { addDays, formatMinutes, getDay, parseDateKey } from './time'
import type { GoalItem, PlannerData } from './types'

export type HabitPlanItem = {
  key: string
  /** Existing habit being changed; missing for a new habit. */
  habitId?: string
  name: string
  categoryId?: string
  goalId?: string
  placeId?: string
  placeIds?: string[]
  durationMinutes: number
  preferredTime?: string
  /** Missing means daily. */
  weekdays?: number[]
  reason: string
  include: boolean
}

function freeTime(data: PlannerData, date: string): Array<{ start: number; end: number }> {
  if (isSkipDay(data, date)) return []
  const busy = getDay(applyRecurring(data, date), date).blocks
    .map((b) => ({ start: b.startMinutes, end: b.startMinutes + b.durationMinutes }))
    .sort((a, b) => a.start - b.start)
  let cursor = data.settings.dayStartMinutes
  const end = data.settings.dayEndMinutes
  const out: Array<{ start: number; end: number }> = []
  for (const b of busy) {
    if (b.start > cursor) out.push({ start: cursor, end: Math.min(b.start, end) })
    cursor = Math.max(cursor, b.end)
  }
  if (cursor < end) out.push({ start: cursor, end })
  return out.filter((s) => s.end - s.start >= 30)
}

function clock(minutes: number): string {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}

function openGoals(data: PlannerData, date: string): GoalItem[] {
  const month = date.slice(0, 7)
  const rank = { high: 0, medium: 1, low: 2 }
  const list: Array<{ goal: GoalItem; current: number }> = []
  for (const [key, page] of Object.entries(data.years)) {
    if (key >= date.slice(0, 4)) for (const goal of page.goals) if (!goal.done) list.push({ goal, current: 0 })
  }
  for (const [key, page] of Object.entries(data.months)) {
    if (key >= month || page.goals.some((g) => g.targetMonth && g.targetMonth >= month)) {
      for (const goal of page.goals) if (!goal.done && (key >= month || (goal.targetMonth ?? '') >= month)) list.push({ goal, current: 1 })
    }
  }
  for (const [key, page] of Object.entries(data.weeks)) {
    if (addDays(key, 6) >= date) for (const goal of page.goals) if (!goal.done) list.push({ goal, current: 1 })
  }
  const seen = new Set<string>()
  return list
    .sort((a, b) => rank[a.goal.priority ?? 'medium'] - rank[b.goal.priority ?? 'medium'] ||
      (a.goal.targetMonth ?? '9999-99').localeCompare(b.goal.targetMonth ?? '9999-99') || b.current - a.current)
    .flatMap(({ goal }) => {
      if (seen.has(goal.id)) return []
      seen.add(goal.id)
      return [goal]
    })
    .slice(0, 30)
}

function mockPlan(data: PlannerData, date: string, goals: GoalItem[], slots: (duration: number, preferred: number, used: Array<{day:number;start:number;end:number}>, days: number[]) => number | null, suggestNew: boolean): HabitPlanItem[] {
  const out: HabitPlanItem[] = []
  const used: Array<{ day: number; start: number; end: number }> = []
  const dates = Array.from({ length: 7 }, (_, i) => addDays(date, i))

  for (const habit of data.habits) {
    const days = habit.weekdays ?? [0, 1, 2, 3, 4, 5, 6]
    const duration = habit.durationMinutes ?? 30
    const name = habit.name.toLowerCase()
    const preferred = /teach|family/.test(name) ? 17 * 60 : /exerc|walk|run|yoga/.test(name) ? 7 * 60 : /cfa|study|read/.test(name) ? 6 * 60 : 9 * 60
    const at = slots(duration, preferred, used, days)
    if (at !== null) for (const d of dates) if (habitDue(habit, d)) used.push({ day: dates.indexOf(d), start: at, end: at + duration })
    out.push({
      key: 'h-' + out.length,
      habitId: habit.id,
      name: habit.name,
      categoryId: habit.categoryId,
      goalId: habit.goalId,
      ...placeField(data, resolver(data).habitPlaces(habit.id)),
      durationMinutes: duration,
      preferredTime: at === null ? habit.preferredTime : clock(at),
      weekdays: habit.weekdays,
      reason: 'Gives this habit a consistent time in your free schedule.',
      include: true,
    })
  }

  if (!suggestNew) return out

  const candidates = goals.filter((g) => !data.habits.some((h) => h.goalId === g.id || h.name.toLowerCase() === ('work on ' + g.text).toLowerCase()))
  for (const goal of candidates.slice(0, 3)) {
    const duration = 30
    const days = goal.priority === 'high' ? [1, 2, 3, 4, 5] : goal.priority === 'low' ? [2, 4] : [1, 3, 5]
    const at = slots(duration, 9 * 60 + (out.length % 4) * 60, used, days)
    if (at === null) continue
    dates.forEach((d, i) => { if (days.includes(parseDateKey(d).getDay())) used.push({ day: i, start: at, end: at + duration }) })
    out.push({
      key: 'h-' + out.length,
      name: ('Work on ' + goal.text).slice(0, 80),
      categoryId: goal.categoryId,
      goalId: goal.id,
      ...placeField(data, resolver(data).goalPlaces(goal.id)),
      durationMinutes: duration,
      preferredTime: clock(at),
      weekdays: days,
      reason: 'Makes steady progress on "' + goal.text + '".',
      include: true,
    })
  }
  if (out.length === 0 || (candidates.length === 0 && data.habits.length === 0)) {
    if (!data.habits.some((h) => h.name.toLowerCase() === 'plan tomorrow')) {
      const at = slots(30, 20 * 60, used, [0, 1, 2, 3, 4, 5, 6])
      out.push({
        key: 'h-' + out.length,
        name: 'Plan tomorrow',
        durationMinutes: 30,
        preferredTime: at === null ? 'evening' : clock(at),
        reason: 'A short daily review helps you start the next day focused.',
        include: true,
      })
    }
  }
  return out
}

function placeField(data: PlannerData, ids: string[]): MultiPlaceItem {
  return data.places?.items.length ? placeFields(ids) : {}
}

export async function suggestHabitPlan(data: PlannerData, date: string, apiKey: string, options: { suggestNew?: boolean } = {}): Promise<HabitPlanItem[]> {
  const suggestNew = options.suggestNew === true
  if (!suggestNew && data.habits.length === 0) return []
  const places = resolver(data)
  const goals = openGoals(data, date)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(date, i))
  const free = dates.map((d) => freeTime(data, d))

  if (apiKey.trim() === 'mock') {
    return mockPlan(data, date, goals, (duration, preferred, used, days) => {
      let best: number | null = null
      let bestScore = Infinity
      for (let start = Math.ceil(data.settings.dayStartMinutes / 30) * 30; start + duration <= data.settings.dayEndMinutes; start += 30) {
        let conflicts = 0
        dates.forEach((d, i) => {
          if (!days.includes(parseDateKey(d).getDay()) || isSkipDay(data, d)) return
          const fits = free[i].some((f) => start >= f.start && start + duration <= f.end)
          const clash = used.some((u) => u.day === i && start < u.end && start + duration > u.start)
          if (!fits || clash) conflicts += 1
        })
        const score = conflicts * 10000 + Math.abs(start - preferred)
        if (score < bestScore) {
          bestScore = score
          best = start
        }
      }
      return best
    }, suggestNew)
  }

  const capacity = capacitySummary(data, date.slice(0, 7))
  const system =
    'You help a person build a realistic habit routine. Use their goals, goal briefs, priorities, target months, existing habits and free time. ' +
    (suggestNew ? 'Propose up to 4 new habits and plan every existing habit. ' : 'Plan ONLY the existing habits. Do not propose or invent any new habits; return an empty newHabits array. ') +
    'Return one tweak for each existing habit, suggesting duration, preferred time and days, fitting around existing goals and free time. Prioritise High goals and nearer target months. Do not duplicate existing habits. ' +
    (data.places?.items.length ? 'Each tweak and new habit may include placeIds, an array of saved place ids. Choose suitable saved places or keep all current places; group habits at the same place and leave time for travel between different places. ' : '') +
    (suggestNew ? 'Do not duplicate existing habits. ' : '') +
    'Prefer times that are free on the chosen days. Do not use skip days for planning; they are omitted from upcomingFreeTime. Reply with JSON only: ' +
    '{"newHabits":[{"name":"","categoryId":"","goalId":"","durationMinutes":30,"preferredTime":"morning","weekdays":[1,2,3,4,5],"reason":""}],' +
    '"tweaks":[{"habitId":"","durationMinutes":60,"preferredTime":"06:00","weekdays":[0,1,2,3,4,5,6],"placeId":"","reason":""}]}. ' + 'durationMinutes must be 30, 60, 90 or 120. ' +
    'preferredTime is morning, afternoon, evening, or a specific 24-hour time HH:MM in 30-minute steps. weekdays: 0=Sunday ... 6=Saturday. ' +
    'Use only the given category and goal ids. Reason: one short sentence.'
  const payload: Record<string, any> = {
    date,
    dayStart: formatMinutes(data.settings.dayStartMinutes),
    dayEnd: formatMinutes(data.settings.dayEndMinutes),
    categories: data.categories.map((c) => ({ id: c.id, name: c.name })),
    goals: goals.map((g) => ({ id: g.id, text: g.text, priority: g.priority ?? 'medium', targetMonth: g.targetMonth, categoryId: g.categoryId, estimatedHours: g.estimatedHours, brief: g.brief?.slice(0, 300), placeId: places.goalPlace(g.id), ...(places.goalPlaces(g.id).length > 1 ? { placeIds: places.goalPlaces(g.id) } : {}) })),
    ...(data.places?.items.length ? { places: data.places.items, travelTimes: data.places.routes, defaultTravelMinutes: data.places.defaultMinutes } : {}),
    scheduledPlaces: data.places?.items.length ? dates.flatMap((d) => {
      const dayBlocks = getDay(data, d).blocks
      const dayMap = dayPlacesMap(data, dayBlocks)
      return dayBlocks.flatMap((b) => {
        const id = dayMap.get(b)
        return id ? [{ date: d, time: clock(b.startMinutes) + '-' + clock(Math.min(1439, b.startMinutes + b.durationMinutes)), placeId: id }] : []
      })
    }).slice(0, 40) : undefined,
    existingHabits: data.habits.map((h) => ({ id: h.id, name: h.name, placeId: places.habitPlace(h.id), place: places.habitPlaces(h.id).map((id) => placeName(data, id)).join(', ') || undefined, ...(places.habitPlaces(h.id).length > 1 ? { placeIds: places.habitPlaces(h.id) } : {}), categoryId: h.categoryId, goalId: h.goalId, durationMinutes: h.durationMinutes ?? 30, preferredTime: h.preferredTime ? preferredLabel(h) : undefined, days: h.weekdays ? h.weekdays.map((d) => WEEKDAY_NAMES[d]) : 'daily' })),
    upcomingFreeTime: dates.flatMap((d, i) => isSkipDay(data, d) ? [] : [({
      date: d,
      weekday: WEEKDAY_NAMES[parseDateKey(d).getDay()],
      free: free[i].map((f) => clock(f.start) + '-' + clock(f.end > 1439 ? 1439 : f.end)),
    })]),
    monthlyGoalCapacity: capacity.available === undefined ? undefined : { availableHours: capacity.available / 60, remainingHours: (capacity.remaining ?? 0) / 60 },
  }

  let user = JSON.stringify(payload)
  for (const field of ['scheduledPlaces', 'goals', 'travelTimes', 'places']) {
    while (!promptFits(system, user, 9000) && Array.isArray(payload[field]) && payload[field].length) {
      payload[field] = payload[field].slice(0, Math.floor(payload[field].length / 2))
      user = JSON.stringify(payload)
    }
  }

  let raw: Record<string, unknown> | null = null
  let lastError: unknown
  for (let attempt = 0; attempt < 2 && !raw; attempt++) {
    try {
      const value = await chatNemotronJson(data.settings, apiKey, [
        { role: 'system', content: system + (attempt ? ' Return one valid JSON object only.' : '') },
        { role: 'user', content: user },
      ], 1800, data,)
      if (value && typeof value === 'object' && !Array.isArray(value)) raw = value as Record<string, unknown>
    } catch (error) {
      lastError = error
      if (error instanceof AiError && /could not be reached|returned [0-9]+/.test(error.message)) throw error
    }
  }
  if (!raw) throw lastError instanceof Error ? lastError : new AiError('The AI did not return a usable habit plan.')

  const goalMap = allGoals(data)
  const out: HabitPlanItem[] = []
  const rows = (v: unknown) => Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : []
  const category = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined
    return data.categories.find((c) => c.id === v || c.name.toLowerCase() === v.toLowerCase())?.id
  }
  const normalizeDuration = (row: Record<string, unknown>) => {
    const r = { ...row }
    if (typeof r.durationMinutes === 'string') r.durationMinutes = Number(r.durationMinutes)
    if (typeof r.preferredTime === 'string') {
      const p = r.preferredTime.trim().toLowerCase()
      const m = /^([0-9]{1,2}):([0-9]{2})$/.exec(p)
      r.preferredTime = m ? m[1].padStart(2, '0') + ':' + m[2] : p
    }
    if (Array.isArray(r.weekdays)) {
      r.weekdays = r.weekdays.map((d) => typeof d === 'string' && !/^[0-9]$/.test(d) ? WEEKDAY_NAMES.findIndex((n) => n.toLowerCase() === d.slice(0, 3).toLowerCase()) : Number(d))
    }
    return r
  }

  const findPlace = (v: unknown): string | undefined => {
    if (typeof v !== 'string' || !v.trim()) return undefined
    return data.places?.items.find((p) => p.id === v || p.name.toLowerCase() === v.trim().toLowerCase())?.id
  }
  const findPlaces = (row: Record<string, unknown>): string[] =>
    Array.isArray(row.placeIds) ? [...new Set(row.placeIds.flatMap((v) => { const id = findPlace(v); return id ? [id] : [] }))] : []
  const habitFields = (habit: PlannerData['habits'][number]): MultiPlaceItem => {
    const own = ownPlaces(habit)
    return placeFields(own)
  }
  const tweakRows = rows(raw.tweaks ?? raw.habits)
  for (const original of tweakRows) {
    const row = normalizeDuration(original)
    const habit = data.habits.find((h) => h.id === row.habitId)
    if (!habit || out.some((i) => i.habitId === habit.id)) continue
    const schedule = sanitizeHabitSchedule(row)
    const goalId = habit.goalId
    const chosenPlace = findPlace(row.placeId ?? row.place)
    const chosenPlaces = findPlaces(row as Record<string, unknown>)
    const currentPlaces = places.habitPlaces(habit.id)
    const selectedPlaces = chosenPlaces.length
      ? chosenPlaces
      : chosenPlace && !currentPlaces.includes(chosenPlace)
        ? (currentPlaces.length > 1 ? currentPlaces : [chosenPlace])
        : ownPlaces(habit)
    const item: HabitPlanItem = {
      key: 'h-' + out.length,
      habitId: habit.id,
      name: habit.name,
      categoryId: habit.categoryId,
      goalId,
      ...(data.places?.items.length ? { placeId: selectedPlaces[0], ...(selectedPlaces.length ? { placeIds: selectedPlaces } : {}) } : {}),
      durationMinutes: schedule.durationMinutes ?? habit.durationMinutes ?? 30,
      preferredTime: schedule.preferredTime ?? habit.preferredTime,
      weekdays: schedule.weekdays ?? habit.weekdays,
      reason: typeof row.reason === 'string' ? row.reason.slice(0, 240) : '',
      include: true,
    }
    out.push(item)
  }
  // Keep every existing habit in the preview, even if the model omitted one.
  for (const habit of data.habits) {
    if (out.some((i) => i.habitId === habit.id)) continue
    out.push({
      key: 'h-' + out.length,
      habitId: habit.id,
      name: habit.name,
      categoryId: habit.categoryId,
      goalId: habit.goalId,
      ...(data.places?.items.length ? { placeId: ownPlaces(habit)[0], ...habitFields(habit) } : {}),
      durationMinutes: habit.durationMinutes ?? 30,
      preferredTime: habit.preferredTime,
      weekdays: habit.weekdays,
      reason: 'Keeps your current schedule for this habit.',
      include: true,
    })
  }

  for (const original of suggestNew ? rows(raw.newHabits).slice(0, 6) : []) {
    const row = normalizeDuration(original)
    const name = typeof row.name === 'string' ? row.name.trim().slice(0, 80) : ''
    if (!name) continue
    if ([...data.habits.map((h) => h.name), ...out.map((i) => i.name)].some((n) => n.trim().toLowerCase() === name.toLowerCase())) continue
    const schedule = sanitizeHabitSchedule(row)
    const goal = typeof row.goalId === 'string' ? goalMap.get(row.goalId) : undefined
    out.push({
      key: 'h-' + out.length,
      name,
      categoryId: category(row.categoryId) ?? goal?.categoryId,
      goalId: goal?.id,
      ...placeField(data, findPlaces(row as Record<string, unknown>).length ? findPlaces(row as Record<string, unknown>) : findPlace(row.placeId ?? row.place) ? [findPlace(row.placeId ?? row.place)!] : places.goalPlaces(goal?.id)),
      durationMinutes: schedule.durationMinutes ?? 30,
      preferredTime: schedule.preferredTime ?? 'morning',
      weekdays: schedule.weekdays && schedule.weekdays.length < 7 ? schedule.weekdays : undefined,
      reason: typeof row.reason === 'string' ? row.reason.slice(0, 240) : '',
      include: true,
    })
  }
  if (out.length === 0) throw new AiError('The AI did not suggest any habit changes. Your current routine may already fit your goals.')
  return out
}
