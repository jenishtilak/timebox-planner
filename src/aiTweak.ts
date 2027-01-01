import { AiError, chatNemotronJson } from './nvidia'
import { CapacityLedger, capacitySummary } from './capacity'
import { WeekCapacityLedger, weekCapacitySummary } from './weekCapacity'
import { isPastTime } from './capacityTime'
import { isSkipDay, isDateKey } from './skipDays'
import { applyRecurring } from './follow'
import { plainBlocks, resolver, travelDay } from './places'
import { goalPortable, habitPortable, tripOn, tripDates } from './trips'
import { habitContext } from './habitSchedule'
import { goalCatalog, hierarchy, effectiveGoalId, priorityBreadcrumb } from './priorityHierarchy'
import { addDays, formatDayLabel, formatMinutes, getDay, monthKey, parseDateKey, todayKey, uid, weekStartKey } from './time'
import type { PlannerData, TimeBlock, Trip } from './types'
import type { TimeboxOptions } from './aiTimebox'

export type Row = Record<string, unknown>
export type TweakItem = { ref: string; group: string; value: Row }
export type TweakKind = 'timebox' | 'breakdown' | 'habits' | 'reschedule' | 'children' | 'travel' | 'day-plan' | 'list'
export type TweakMessage = { role: 'user' | 'assistant'; text: string }
export type TweakChange = { ref: string; kind: 'added' | 'moved' | 'removed' | 'changed'; title: string; before?: string; after?: string }

export type TweakContext = {
  kind: TweakKind
  data: PlannerData
  /** Dates allowed for each group. Omit a group when dates do not apply. */
  allowed?: Record<string, string[]>
  options?: TimeboxOptions
  trip?: Trip
  extra?: Record<string, unknown>
  level?: 'day' | 'week' | 'month'
  now?: Date
}

const COMMON = ['include', 'placeId', 'placeIds']
export const TWEAK_FIELDS: Record<string, string[]> = {
  blocks: ['title', 'date', 'startMinutes', 'durationMinutes', 'goalId', ...COMMON],
  subGoals: ['text', 'weekStart', 'hours', ...COMMON],
  breakdown: ['text', 'estimatedHours', 'target', ...COMMON],
  habits: ['name', 'durationMinutes', 'preferredTime', 'weekdays', 'reason', ...COMMON],
  reschedule: ['toDate', 'toStart', 'durationMinutes', 'include', 'placeId'],
  children: ['text', 'period', 'include', 'goalId'],
  itinerary: ['title', 'date', 'startMinutes', 'durationMinutes', 'kind', 'place', 'from', 'to', 'include', 'goalId'],
  prep: ['title', 'date', 'destination', 'include'],
  packing: ['text', 'include'],
  dayBlocks: ['title', 'startMinutes', 'durationMinutes', 'include', 'placeId'],
  list: ['text', 'include'],
  priorities: ['text'],
  review: ['text'],
}
const NO_ADD = new Set(['reschedule', 'priorities', 'review'])

const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => typeof v === 'string' ? v : v == null ? '' : String(v)
const num = (v: unknown) => typeof v === 'number' ? v : Number(v)
export const tweakTitle = (i: TweakItem) => str(i.value.title ?? i.value.text ?? i.value.name) || 'Suggestion'

export function groupItems(group: string, items: readonly object[], idField: 'key' | 'id' = 'key'): TweakItem[] {
  return items.map((item) => {
    const value = item as Row
    return { ref: group + ':' + str(value[idField]), group, value: { ...value } }
  })
}

export function ungroup<T>(group: string, items: TweakItem[]): T[] {
  return items.filter((i) => i.group === group).map((i) => ({ ...i.value }) as T)
}

function clock(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return NaN
  const m = v.trim().toLowerCase().replace(/\s+/g, '').match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/)
  if (!m) return NaN
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  if (m[3] === 'pm' && h < 12) h += 12
  if (m[3] === 'am' && h === 12) h = 0
  return h * 60 + min
}

export function describeTweakItem(i: TweakItem): string {
  const v = i.value
  const parts: string[] = []
  const date = str(v.date ?? v.toDate ?? v.period ?? v.weekStart ?? v.target)
  if (date) parts.push(isDateKey(date) ? formatDayLabel(date) : date)
  const start = v.startMinutes ?? v.toStart
  if (typeof start === 'number') parts.push(formatMinutes(start))
  if (typeof v.durationMinutes === 'number') parts.push(v.durationMinutes + ' min')
  if (typeof v.hours === 'number') parts.push(v.hours + ' h')
  if (typeof v.estimatedHours === 'number') parts.push(v.estimatedHours + ' h')
  if (v.preferredTime) parts.push(str(v.preferredTime))
  if (Array.isArray(v.weekdays)) parts.push((v.weekdays as number[]).map((d) => DAYS[d]?.slice(0, 3)).join(', '))
  if (v.place) parts.push(str(v.place))
  if (v.include === false) parts.push('excluded')
  return parts.join(' · ')
}

export function diffTweaks(before: TweakItem[], after: TweakItem[]): TweakChange[] {
  const old = new Map(before.map((i) => [i.ref, i]))
  const next = new Map(after.map((i) => [i.ref, i]))
  const out: TweakChange[] = []
  for (const b of before) {
    const a = next.get(b.ref)
    if (!a || (b.value.include !== false && a.value.include === false)) {
      out.push({ ref: b.ref, kind: 'removed', title: tweakTitle(b), before: describeTweakItem(b) })
      continue
    }
    if (JSON.stringify(b.value) === JSON.stringify(a.value)) continue
    const moved = ['date', 'startMinutes', 'toDate', 'toStart', 'period', 'weekStart', 'target', 'preferredTime', 'weekdays']
      .some((k) => JSON.stringify(b.value[k]) !== JSON.stringify(a.value[k]))
    out.push({
      ref: b.ref,
      kind: b.value.include === false && a.value.include !== false ? 'added' : moved ? 'moved' : 'changed',
      title: tweakTitle(a),
      before: describeTweakItem(b),
      after: describeTweakItem(a),
    })
  }
  for (const a of after) {
    if (!old.has(a.ref)) out.push({ ref: a.ref, kind: 'added', title: tweakTitle(a), after: describeTweakItem(a) })
  }
  const commonBefore = before.filter((i) => next.has(i.ref)).map((i) => i.ref)
  const commonAfter = after.filter((i) => old.has(i.ref)).map((i) => i.ref)
  commonAfter.forEach((ref, index) => {
    if (commonBefore[index] !== ref && !out.some((c) => c.ref === ref)) {
      out.push({ ref, kind: 'moved', title: tweakTitle(next.get(ref)!), before: 'Position ' + (commonBefore.indexOf(ref) + 1), after: 'Position ' + (index + 1) })
    }
  })
  return out
}

export function mergeTweak(current: TweakItem[], raw: unknown, groups: string[], context?: TweakContext): TweakItem[] {
  if (!object(raw)) throw new AiError('The AI reply could not be read. Your preview has not changed.')
  if (!['changes', 'remove', 'add', 'order'].some((k) => Array.isArray(raw[k]))) {
    throw new AiError(typeof raw.summary === 'string' && raw.summary.trim() ? raw.summary : 'The AI did not return any changes.')
  }
  let out = current.map((i) => ({ ...i, value: { ...i.value } }))
  const find = (ref: unknown) => {
    const i = out.find((x) => x.ref === ref)
    if (!i) throw new AiError('The AI referred to an item that is not in this preview. Your preview has not changed.')
    return i
  }
  const apply = (item: TweakItem, patch: unknown) => {
    if (!object(patch)) throw new AiError('The AI returned an invalid change.')
    const fields = TWEAK_FIELDS[item.group] ?? []
    for (const [key, original] of Object.entries(patch)) {
      if (!fields.includes(key)) throw new AiError('This preview does not support changing ' + key + '.')
      let value = original
      if (value === null && ['placeId', 'placeIds', 'place', 'from', 'to', 'weekdays'].includes(key)) {
        delete item.value[key]
        continue
      }
      if (key === 'startMinutes' || key === 'toStart') value = clock(value)
      if (['startMinutes', 'toStart', 'durationMinutes', 'hours', 'estimatedHours'].includes(key)) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new AiError('The AI returned an invalid time or duration.')
        if (key === 'startMinutes' || key === 'toStart') {
          if (value >= 1440) throw new AiError('The AI returned an invalid start time.')
        } else if (value <= 0 || value > (key === 'durationMinutes' ? 1440 : 200)) {
          throw new AiError('The AI returned an invalid duration.')
        }
      } else if (key === 'include') {
        if (typeof value !== 'boolean') throw new AiError('The AI returned an invalid selection.')
      } else if (key === 'weekdays') {
        if (!Array.isArray(value) || !value.length || value.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
          throw new AiError('Choose at least one valid weekday, or remove the habit.')
        }
        value = [...new Set(value as number[])].sort()
      } else if (key === 'placeIds') {
        if (!Array.isArray(value) || value.some((p) => typeof p !== 'string')) throw new AiError('The AI returned invalid places.')
      } else {
        if (typeof value !== 'string' || (!value.trim() && key !== 'target')) throw new AiError('The AI returned an invalid ' + key + '.')
        value = value.trim().slice(0, key === 'name' ? 80 : 500)
      }
      if (context && (key === 'placeId' || key === 'placeIds')) {
        const ids = Array.isArray(value) ? value as string[] : [value as string]
        for (const id of ids) if (!context.data.places?.items.some((p) => p.id === id)) throw new AiError('The suggested place does not exist.')
      }
      if (context && key === 'goalId' && !goalCatalog(context.data).has(str(value))) {
        // Synthetic priority identifiers already present in a preview may be reused.
        if (!current.some((i) => i.value.goalId === value)) throw new AiError('The suggested goal does not exist.')
      }
      if (key === 'preferredTime' && !/^(morning|afternoon|evening|([01]\d|2[0-3]):[0-5]\d)$/.test(str(value))) throw new AiError('Invalid habit time.')
      if (key === 'destination' && value !== 'dump' && value !== 'box') throw new AiError('Invalid preparation destination.')
      if (key === 'kind' && !['travel', 'meeting', 'visit', 'free', 'meal', 'habit'].includes(str(value))) throw new AiError('Invalid trip item type.')
      item.value[key] = value
      if (key === 'placeId') item.value.placeIds = [value]
      if (key === 'placeIds') {
        const ids = value as string[]
        if (ids.length) item.value.placeId = ids[0]
        else delete item.value.placeId
      }
    }
  }

  const removed = new Set<string>()
  for (const ref of Array.isArray(raw.remove) ? raw.remove : []) removed.add(find(ref).ref)
  for (const change of Array.isArray(raw.changes) ? raw.changes : []) {
    if (!object(change)) throw new AiError('The AI returned an invalid change.')
    const item = find(change.ref)
    if (removed.has(item.ref)) continue
    apply(item, change.set)
  }
  out = out.filter((i) => !removed.has(i.ref))
  for (const addition of Array.isArray(raw.add) ? raw.add : []) {
    if (!object(addition) || typeof addition.group !== 'string' || !groups.includes(addition.group) || NO_ADD.has(addition.group)) {
      throw new AiError('New items cannot be added to this part of the preview.')
    }
    const group = addition.group
    const id = 'tweak-' + uid()
    const trip = context?.trip
    const template: Row = { ...current.find((i) => i.group === group)?.value }
    // Do not copy identity or hierarchy metadata from another suggestion.
    for (const k of ['hierarchyDays', 'hierarchyPriority', 'hierarchyText', 'habitId', 'portable', 'goalId', 'placeId', 'placeIds']) delete template[k]
    const defaults: Row = {
      ...template,
      include: true,
    }
    if (['itinerary', 'prep', 'packing'].includes(group)) defaults.id = id
    else defaults.key = id
    if (group === 'blocks') Object.assign(defaults, {
      title: '', date: context?.allowed?.blocks?.[0] ?? '', startMinutes: context?.data.settings.dayStartMinutes ?? 540,
      durationMinutes: 60, goalId: current.find((i) => i.group === 'blocks' && !i.value.habitId)?.value.goalId ?? '',
      color: template.color ?? 'sage', priority: 'medium',
    })
    if (group === 'habits') Object.assign(defaults, { name: '', durationMinutes: 30, preferredTime: 'morning', reason: 'Added in preview chat.' })
    if (group === 'itinerary') Object.assign(defaults, { title: '', date: trip && context?.allowed?.itinerary?.[0] || '', startMinutes: 600, durationMinutes: 60, kind: 'visit' })
    if (group === 'prep') Object.assign(defaults, { title: '', date: context?.allowed?.prep?.[0] ?? '', destination: 'dump' })
    if (group === 'packing') Object.assign(defaults, { text: '', done: false })
    if (group === 'breakdown') Object.assign(defaults, { text: '', estimatedHours: 1, target: context?.allowed?.breakdown?.[0] ?? '' })
    if (group === 'children') Object.assign(defaults, { text: '', period: context?.allowed?.children?.[0] ?? '' })
    if (group === 'subGoals') Object.assign(defaults, { text: '', weekStart: context?.allowed?.subGoals?.[0] ?? '', hours: 1 })
    const item: TweakItem = { ref: group + ':' + id, group, value: defaults }
    apply(item, addition.set)
    if (!(item.value.title || item.value.text || item.value.name)) throw new AiError('A new suggestion needs a name.')
    if (group === 'blocks' && context) {
      const g = goalCatalog(context.data).get(str(item.value.goalId))
      if (g?.categoryId) item.value.categoryId = g.categoryId
      else delete item.value.categoryId
    }
    out.push(item)
  }
  if (out.length > current.length + 20) throw new AiError('Too many new items in one change.')
  if (Array.isArray(raw.order)) {
    const ordered: TweakItem[] = []
    for (const ref of raw.order) {
      const i = out.find((x) => x.ref === ref)
      if (i && !ordered.includes(i)) ordered.push(i)
    }
    out = [...ordered, ...out.filter((i) => !ordered.includes(i))]
  }
  return out
}

type Schedule = { date: string; start: number; duration: number }
function schedule(i: TweakItem): Schedule | null {
  const v = i.value
  if (i.group === 'blocks' || i.group === 'itinerary') return { date: str(v.date), start: num(v.startMinutes), duration: num(v.durationMinutes) }
  if (i.group === 'reschedule' && v.toDate && v.toStart != null) return { date: str(v.toDate), start: num(v.toStart), duration: num(v.durationMinutes) }
  if (i.group === 'dayBlocks') return { date: str(v.date), start: num(v.startMinutes), duration: num(v.durationMinutes) }
  return null
}
const overlap = (a: { startMinutes: number; durationMinutes: number }, b: { startMinutes: number; durationMinutes: number }) =>
  a.startMinutes < b.startMinutes + b.durationMinutes && b.startMinutes < a.startMinutes + a.durationMinutes

/** Validate a merged preview. Conflicting times are moved to the nearest valid time on the requested day. */
export function validateTweaks(before: TweakItem[], after: TweakItem[], ctx: TweakContext): { items: TweakItem[]; notes: string[] } {
  const { data } = ctx
  const now = ctx.now ?? new Date()
  const today = todayKey(now)
  const previous = new Map(before.map((i) => [i.ref, i]))
  const changed = new Set(after.filter((i) => JSON.stringify(previous.get(i.ref)?.value) !== JSON.stringify(i.value)).map((i) => i.ref))
  const out = after.map((i) => ({ ...i, value: { ...i.value } }))
  const notes: string[] = []
  const fail = (message: string): never => { throw new AiError(message + ' Your preview has not changed.') }

  for (const i of out) {
    if (!changed.has(i.ref) || i.value.include === false) continue
    const v = i.value
    const field = ({ subGoals: 'weekStart', breakdown: 'target', children: 'period', reschedule: 'toDate' } as Record<string, string>)[i.group] ?? 'date'
    const date = str(v[field])
    const allowed = ctx.allowed?.[i.group]
    if (allowed && !allowed.includes(date)) fail('“' + tweakTitle(i) + '” must stay within the available dates for this preview.')
    if (Array.isArray(v.hierarchyDays)) {
      const fresh = hierarchyDaysFor(data, v)
      const days = fresh ?? v.hierarchyDays as string[]
      if (!days.includes(date)) fail('“' + tweakTitle(i) + '” must stay within its priority hierarchy: ' + str(v.hierarchyText || days.join(', ')) + '.')
    }
    if (i.group === 'reschedule') {
      const source = data.days[str(v.fromDate)]?.blocks.find((b) => b.id === v.blockId) ?? (v.newHabit as TimeBlock | undefined)
      if (isSkipDay(data, str(v.fromDate)) && !v.newHabit) fail('The original day is a skip day, so this box cannot be rescheduled.')
      if (source?.sourceKind === 'priority' && source.sourceId) {
        const p = hierarchy(data).nodes.find((n) => n.scope === 'day' && n.key === v.fromDate && n.item.id === source.sourceId)
        if (p && (p.item.parent || hierarchy(data).nodes.some((n) => n.item.parent?.id === p.item.id)) && date !== p.key) {
          fail('“' + tweakTitle(i) + '” belongs to a linked daily priority on ' + formatDayLabel(p.key) + '.')
        }
      }
    }
    if (i.group === 'children' && v.goalId && ctx.extra && Array.isArray(ctx.extra.allowedGoalIds)) {
      if (!(ctx.extra.allowedGoalIds as string[]).includes(str(v.goalId))) fail('Choose a sub-goal of the parent priority’s goal.')
    }
    if (i.group === 'prep') {
      if (!isDateKey(date) || date < today || (ctx.trip && date > ctx.trip.startDate) || data.settings.skipDays?.[date]) {
        fail('Preparation must be on a future day before or at the start of the trip.')
      }
    }
    if (i.group === 'habits') {
      const p = str(v.preferredTime)
      if (/^\d\d:\d\d$/.test(p)) {
        const start = clock(p)
        if (start < data.settings.dayStartMinutes || start + num(v.durationMinutes) > data.settings.dayEndMinutes) {
          fail('“' + tweakTitle(i) + '” must fit within your day hours.')
        }
      }
      if (num(v.durationMinutes) > data.settings.dayEndMinutes - data.settings.dayStartMinutes) fail('The habit is longer than your day.')
    }
    if (i.group === 'children' && ctx.extra?.childLevel === 'day' && isDateKey(date)) {
      if (date < today) fail('“' + tweakTitle(i) + '” is in the past.')
    }
  }

  const scheduled = out.filter((i) => i.value.include !== false && schedule(i))
  const existingFor = (i: TweakItem, date: string): TimeBlock[] => {
    let blocks = plainBlocks(getDay(applyRecurring(data, date), date).blocks)
    if (i.group === 'reschedule') {
      // Original missed boxes that this preview moves are removed from their source day.
      blocks = blocks.filter((b) => !scheduled.some((m) => m.group === 'reschedule' && !m.value.newHabit && m.value.fromDate === date && m.value.blockId === b.id))
    }
    if (i.group === 'itinerary' && ctx.trip) blocks = blocks.filter((b) => b.tripId !== ctx.trip!.id || b.done)
    return blocks
  }
  const problem = (i: TweakItem, start?: number): string => {
    const s = schedule(i)!
    const at = start ?? s.start
    const v = i.value
    const candidate = { id: 'preview-' + i.ref, title: tweakTitle(i), startMinutes: at, durationMinutes: s.duration, ...(typeof v.placeId === 'string' ? { placeId: v.placeId } : {}), ...(typeof v.goalId === 'string' ? { goalId: v.goalId } : {}) }
    if (!isDateKey(s.date)) return 'has no valid date'
    if (isPastTime(s.date, at, now)) return 'is in the past'
    if (i.group === 'itinerary') {
      if (ctx.trip && !tripDates(ctx.trip).includes(s.date)) return 'is outside the trip'
      if (data.settings.skipDays?.[s.date]) return 'is on a skip day'
    } else if (isSkipDay(data, s.date)) return 'is on a skip day'
    if (ctx.options?.skipWeekdays.includes(parseDateKey(s.date).getDay())) return 'is on a weekday skipped for this plan'
    const min = Math.max(data.settings.dayStartMinutes, ctx.options?.windowStart ?? 0)
    const max = Math.min(data.settings.dayEndMinutes, ctx.options?.windowEnd ?? 1440)
    if (i.group === 'itinerary') {
      if (at < 0 || at + s.duration > 1440) return 'does not fit in the day'
    } else if (at < min || at + s.duration > max) return 'is outside your planning hours'
    if (Array.isArray(v.hierarchyDays) && !(v.hierarchyDays as string[]).includes(s.date)) return 'is outside its priority hierarchy'
    const trip = tripOn(data, s.date)
    if (i.group !== 'itinerary' && trip) {
      const portable = v.habitId ? habitPortable(data, str(v.habitId), trip) : goalPortable(data, str(v.goalId), trip)
      if (!portable && !v.portable) return 'is on a trip day and cannot be done while travelling'
    }
    const existing = existingFor(i, s.date)
    const others = scheduled.filter((o) => o.ref !== i.ref && schedule(o)!.date === s.date).map((o) => {
      const os = schedule(o)!
      return {
        id: 'preview-' + o.ref, title: tweakTitle(o), startMinutes: os.start, durationMinutes: os.duration,
        color: 'sage' as const, done: false, priority: false,
        ...(typeof o.value.placeId === 'string' ? { placeId: o.value.placeId } : {}),
        ...(typeof o.value.goalId === 'string' ? { goalId: o.value.goalId } : {}),
      }
    })
    if ([...existing, ...others].some((b) => overlap(candidate, b))) return 'overlaps another time box or habit'
    if (i.group !== 'itinerary' && data.places?.items.length) {
      const r = resolver(data)
      const place = (typeof v.placeId === 'string' ? v.placeId : undefined) ?? r.goalPlaces(str(v.goalId))[0]
      const all = [...existing, ...others]
      if (!travelDay(data, all).check(candidate, place).ok) return 'does not leave enough travel time between places'
    }
    return ''
  }

  for (const i of scheduled) {
    if (!changed.has(i.ref)) continue
    const issue = problem(i)
    if (!issue) continue
    if (!isDateKey(schedule(i)!.date) || isSkipDay(data, schedule(i)!.date) && i.group !== 'itinerary' || data.settings.skipDays?.[schedule(i)!.date]) {
      fail('“' + tweakTitle(i) + '” ' + issue + '.')
    }
    const s = schedule(i)!
    const candidates: number[] = []
    for (let t = 0; t + s.duration <= 1440; t += 30) candidates.push(t)
    candidates.sort((a, b) => Math.abs(a - s.start) - Math.abs(b - s.start) || a - b)
    const replacement = candidates.find((t) => !problem(i, t))
    if (replacement === undefined) {
      fail('“' + tweakTitle(i) + '” ' + issue + ', and no other time fits on ' + formatDayLabel(s.date) + '.')
    }
    if (i.group === 'reschedule') i.value.toStart = replacement!
    else i.value.startMinutes = replacement!
    notes.push('“' + tweakTitle(i) + '” was placed at ' + formatMinutes(replacement!) + ' because the requested time ' + issue + '.')
  }

  // Capacity of included proposals.
  const monthly = new CapacityLedger(data, now)
  const weekly = new WeekCapacityLedger(data, now)
  const subMonthly = new CapacityLedger(data, now)
  for (const i of out) {
    const v = i.value
    if (v.include === false) continue
    if (i.group === 'blocks' && !v.habitId) {
      const date = str(v.date), duration = num(v.durationMinutes)
      const cat = typeof v.categoryId === 'string' ? v.categoryId : undefined
      if (monthly.available(monthKey(date), cat) < duration) fail('“' + tweakTitle(i) + '” exceeds the remaining monthly capacity.')
      if ((ctx.level === 'week') && weekly.available(date, cat) < duration) fail('“' + tweakTitle(i) + '” exceeds the remaining weekly capacity.')
      monthly.add(monthKey(date), cat, duration)
      weekly.add(date, cat, duration)
    }
    if (i.group === 'subGoals') {
      const ws = str(v.weekStart)
      const day = ctx.allowed?.subGoalDays?.find((d) => weekStartKey(d) === ws) ?? ws
      const cat = typeof v.categoryId === 'string' ? v.categoryId : undefined
      const duration = num(v.hours) * 60
      if (subMonthly.available(monthKey(day), cat) < duration) fail('“' + tweakTitle(i) + '” exceeds the remaining monthly capacity.')
      subMonthly.add(monthKey(day), cat, duration)
    }
    if (i.group === 'reschedule' && changed.has(i.ref) && !v.newHabit && v.toDate) {
      const source = data.days[str(v.fromDate)]?.blocks.find((b) => b.id === v.blockId)
      const target = str(v.toDate)
      const duration = num(v.durationMinutes)
      if (source && !source.habitId) {
        const sameMonth = monthKey(target) === str(v.fromDate).slice(0, 7)
        if (!sameMonth && monthly.available(monthKey(target), source.categoryId) < duration) fail('“' + tweakTitle(i) + '” exceeds the remaining monthly capacity.')
      }
    }
  }
  if (ctx.options && ctx.kind === 'timebox') {
    const dates = new Set(out.filter((i) => changed.has(i.ref) && i.group === 'blocks').map((i) => str(i.value.date)))
    for (const date of dates) {
      const total = out.filter((i) => i.group === 'blocks' && i.value.include !== false && !i.value.habitId && i.value.date === date)
        .reduce((sum, i) => sum + num(i.value.durationMinutes), 0)
      const old = before.filter((i) => i.group === 'blocks' && i.value.include !== false && !i.value.habitId && i.value.date === date)
        .reduce((sum, i) => sum + num(i.value.durationMinutes), 0)
      if (total > ctx.options.minutesPerDay && total > old) fail(formatDayLabel(date) + ' would exceed the daily planning limit of ' + ctx.options.minutesPerDay / 60 + ' hours.')
    }
  }
  return { items: out, notes }
}

function hierarchyDaysFor(data: PlannerData, v: Row): string[] | undefined {
  if (!object(v.hierarchyPriority)) return undefined
  const p = v.hierarchyPriority
  const n = hierarchy(data).nodes.find((x) => x.scope === p.scope && x.key === p.key && x.item.id === p.id)
  if (!n) return []
  let days = [...(v.hierarchyDays as string[])]
  let current: typeof n | undefined = n
  let depth = 0
  while (current && depth++ < 4) {
    const c: NonNullable<typeof current> = current
    days = days.filter((d) => c.scope === 'day' ? d === c.key : c.scope === 'week' ? weekStartKey(d) === c.key : monthKey(d) === c.key)
    const parent: import('./types').PriorityItem['parent'] = c.item.parent
    current = parent ? hierarchy(data).nodes.find((x) => x.scope === parent.scope && x.key === parent.key && x.item.id === parent.id) : undefined
  }
  return days
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const STOP = new Set(['the', 'a', 'an', 'my', 'to', 'in', 'on', 'at', 'for', 'of', 'and', 'please', 'this', 'that', 'item', 'items', 'all', 'it'])
function itemDate(i: TweakItem): string {
  return str(i.value.date ?? i.value.toDate ?? i.value.period ?? i.value.weekStart ?? i.value.target)
}
function dateField(group: string): string | undefined {
  const fields = TWEAK_FIELDS[group] ?? []
  return ['date', 'toDate', 'period', 'weekStart', 'target'].find((f) => fields.includes(f))
}
function durationField(group: string): string | undefined {
  const fields = TWEAK_FIELDS[group] ?? []
  return ['durationMinutes', 'estimatedHours', 'hours'].find((f) => fields.includes(f))
}

/** Deterministic offline revision for the mock key and local previews. */
export function mockTweak(current: TweakItem[], request: string, ctx: TweakContext, groups: string[]): Row {
  const changes = new Map<string, Row>()
  const remove = new Set<string>()
  const add: Row[] = []
  const set = (i: TweakItem, key: string, value: unknown) => {
    changes.set(i.ref, { ...(changes.get(i.ref) ?? {}), [key]: value })
  }
  const clauses = request.split(/[,;\n]+|\s+and\s+then\s+|\s+then\s+|(?<=\S)\s+and\s+(?=(?:move|drop|remove|delete|make|set|add|change|rename|shorten|extend)\b)/i)
    .map((s) => s.trim()).filter(Boolean)
  const candidates = (text: string): TweakItem[] => {
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => w.length > 1 && !STOP.has(w)) ?? []
    let best = 0
    let found: TweakItem[] = []
    for (const i of current) {
      const title = tweakTitle(i).toLowerCase()
      const goal = goalCatalog(ctx.data).get(str(i.value.goalId))?.text.toLowerCase() ?? ''
      let score = words.reduce((sum, w) => sum + (title.includes(w) ? 2 : goal.includes(w) ? 1 : 0), 0)
      if (title && text.toLowerCase().includes(title)) score += 10
      if (score > best) { best = score; found = [i] }
      else if (score > 0 && score === best) found.push(i)
    }
    return found
  }

  if (current.length === 1 && current[0]!.group === 'review') {
    const replacement = request.match(/^(?:please\s+)?(?:replace(?: it)? with|set(?: it)? to|change(?: it)? to|rewrite(?: it)? as)\s+(.+)$/i)
    if (replacement) return { changes: [{ ref: current[0]!.ref, set: { text: replacement[1]!.trim() } }] }
  }
  for (const clause of clauses) {
    const lower = clause.toLowerCase()
    const weekday = DAYS.findIndex((d) => new RegExp('\\b' + d.toLowerCase() + '\\b').test(lower))
    if (/^(please\s+)?(drop|remove|delete|cancel|skip|exclude)\b/.test(lower)) {
      if (weekday >= 0) {
        for (const i of current) {
          const d = itemDate(i)
          if (isDateKey(d) && parseDateKey(d).getDay() === weekday) remove.add(i.ref)
          else if (i.group === 'habits') {
            const days = (Array.isArray(i.value.weekdays) ? i.value.weekdays as number[] : [0, 1, 2, 3, 4, 5, 6]).filter((x) => x !== weekday)
            if (days.length) set(i, 'weekdays', days)
            else remove.add(i.ref)
          }
        }
      } else {
        const found = candidates(clause.replace(/^(please\s+)?(drop|remove|delete|cancel|skip|exclude)\s*/i, ''))
        found.forEach((i) => remove.add(i.ref))
      }
      continue
    }
    if (/^(please\s+)?add\s+/.test(lower)) {
      const text = clause.replace(/^(please\s+)?add\s+/i, '').trim()
      if (!text) continue
      const group = current[0]?.group ?? groups[0]!
      if (NO_ADD.has(group)) continue
      const fields = TWEAK_FIELDS[group] ?? []
      const name = fields.includes('title') ? 'title' : fields.includes('name') ? 'name' : 'text'
      add.push({ group, set: { [name]: text } })
      continue
    }
    const rename = clause.match(/^(?:please\s+)?rename\s+(.+?)\s+to\s+(.+)$/i)
    if (rename) {
      for (const i of candidates(rename[1]!)) {
        const fields = TWEAK_FIELDS[i.group] ?? []
        const name = fields.includes('title') ? 'title' : fields.includes('name') ? 'name' : 'text'
        set(i, name, rename[2]!.trim())
      }
      continue
    }
    const duration = lower.match(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/)
    if (duration && /^(please\s+)?(make|set|change|shorten|extend|increase|reduce|give)\b/.test(lower)) {
      const found = candidates(clause.slice(0, duration.index))
      const minutes = Number(duration[1]) * (duration[2]!.startsWith('h') ? 60 : 1)
      const i = found[0]
      if (i) {
        const field = durationField(i.group)
        if (field) set(i, field, field === 'durationMinutes' ? minutes : minutes / 60)
      }
      continue
    }
    if (/^(please\s+)?(move|shift|put|reschedule|change|schedule)\b/.test(lower)) {
      const split = clause.match(/^(?:please\s+)?(?:move|shift|put|reschedule|change|schedule)\s+(.+?)\s+(?:to|into|until|at)\s+(.+)$/i)
      if (!split) continue
      const found = candidates(split[1]!)
      const dest = split[2]!.toLowerCase()
      for (const i of found) {
        const fields = TWEAK_FIELDS[i.group] ?? []
        const dayName = DAYS.findIndex((d) => new RegExp('\\b' + d.toLowerCase() + '\\b').test(dest))
        const iso = dest.match(/\d{4}-\d{2}-\d{2}/)?.[0]
        const df = dateField(i.group)
        if (df && (iso || dayName >= 0 || /\btomorrow\b/.test(dest))) {
          const allowed = ctx.allowed?.[i.group] ?? []
          let target = iso
          if (!target && /\btomorrow\b/.test(dest)) target = addDays(todayKey(ctx.now), 1)
          if (!target) target = allowed.find((d) => isDateKey(d) && parseDateKey(d).getDay() === dayName)
          if (!target) throw new AiError('That day is not available in this preview.')
          set(i, df, target)
        }
        let start: number | undefined
        if (/evening|night/.test(dest)) start = 18 * 60
        else if (/afternoon/.test(dest)) start = 14 * 60
        else if (/morning/.test(dest)) start = Math.max(9 * 60, ctx.data.settings.dayStartMinutes)
        else {
          const t = dest.match(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b/)
          if (t) start = clock(t[0])
        }
        if (start !== undefined) {
          if (i.group === 'habits') {
            set(i, 'preferredTime', /evening|night/.test(dest) ? 'evening' : /afternoon/.test(dest) ? 'afternoon' : /morning/.test(dest) ? 'morning' :
              String(Math.floor(start / 60)).padStart(2, '0') + ':' + String(start % 60).padStart(2, '0'))
          } else if (fields.includes('startMinutes')) set(i, 'startMinutes', start)
          else if (fields.includes('toStart')) set(i, 'toStart', start)
        }
        if (i.group === 'habits' && dayName >= 0) set(i, 'weekdays', [dayName])
        if (fields.includes('placeId')) {
          const place = ctx.data.places?.items.find((p) => dest.includes(p.name.toLowerCase()))
          if (place) set(i, 'placeId', place.id)
        }
      }
    }
  }
  for (const ref of remove) changes.delete(ref)
  if (!changes.size && !remove.size && !add.length) {
    throw new AiError('I couldn’t match that request to this preview. Try naming an item, for example “move gym to evening” or “drop Saturday”.')
  }
  return { changes: [...changes].map(([ref, set]) => ({ ref, set })), remove: [...remove], add }
}

export function tweakContextPayload(ctx: TweakContext, items: TweakItem[], groups: string[]) {
  const { data } = ctx
  const now = ctx.now ?? new Date()
  const dates = new Set<string>()
  for (const list of Object.values(ctx.allowed ?? {})) for (const d of list) if (isDateKey(d)) dates.add(d)
  for (const i of items) { const d = itemDate(i); if (isDateKey(d)) dates.add(d) }
  const dayList = [...dates].sort().slice(0, 42)
  const months = [...new Set(dayList.map(monthKey))]
  const weeks = [...new Set(dayList.map(weekStartKey))]
  const goals = goalCatalog(data)
  const linked = new Set(items.map((i) => str(i.value.goalId)).filter(Boolean))
  function daysContains(n: { scope: string; key: string }): boolean {
    return dayList.some((d) => n.scope === 'day' ? n.key === d : n.scope === 'week' ? n.key === weekStartKey(d) : n.key === monthKey(d))
  }
  const priorities = hierarchy(data).nodes.filter((n) => !n.item.done && daysContains(n)).slice(0, 40)
  return {
    now: { date: todayKey(now), time: formatMinutes(now.getHours() * 60 + now.getMinutes()) },
    dayHours: { start: data.settings.dayStartMinutes, end: data.settings.dayEndMinutes },
    options: ctx.options,
    allowedDates: ctx.allowed,
    editableFields: Object.fromEntries(groups.map((g) => [g, TWEAK_FIELDS[g] ?? []])),
    places: (data.places?.items ?? []).map((p) => ({ id: p.id, name: p.name })),
    routes: data.places?.routes,
    days: dayList.map((d) => ({
      date: d, weekday: DAYS[parseDateKey(d).getDay()],
      skipped: isSkipDay(data, d),
      busy: plainBlocks(getDay(applyRecurring(data, d), d).blocks).map((b) => ({
        title: b.title, start: b.startMinutes, minutes: b.durationMinutes, habit: !!b.habitId, placeId: resolver(data).blockPlace(b),
      })),
    })),
    habits: habitContext(data, dayList.slice(0, 14)),
    monthlyCapacity: months.map((m) => {
      const c = capacitySummary(data, m, now)
      return { month: m, remainingMinutes: c.remaining, limited: c.available !== undefined }
    }),
    weeklyCapacity: weeks.map((w) => {
      const c = weekCapacitySummary(data, w, now)
      return { week: w, remainingMinutes: c.remaining, limited: c.available !== undefined }
    }),
    goals: [...goals.values()].filter((g) => linked.has(g.id) || !g.done).slice(0, 40).map((g) => ({ id: g.id, text: g.text, parentId: g.parentId, brief: g.brief?.slice(0, 200) })),
    priorities: priorities.map((n) => ({ text: n.item.text, level: n.scope, period: n.key, rank: n.rank, path: priorityBreadcrumb(data, n), goalId: effectiveGoalId(data, n) })),
    trip: ctx.trip ? { title: ctx.trip.title, from: ctx.trip.from, to: ctx.trip.to, startDate: ctx.trip.startDate, endDate: ctx.trip.endDate, notes: ctx.trip.notes } : undefined,
    ...ctx.extra,
  }
}

export async function revisePreview(input: {
  current: TweakItem[]
  request: string
  history: TweakMessage[]
  context: TweakContext
  apiKey: string
  groups?: string[]
  chat?: (messages: Array<{ role: 'system' | 'user'; content: string }>) => Promise<unknown>
}): Promise<{ items: TweakItem[]; changes: TweakChange[]; summary: string }> {
  const { current, context } = input
  const groups = input.groups ?? [...new Set(current.map((i) => i.group))]
  const request = input.request.trim()
  if (!request) throw new AiError('Write a change first.')
  let raw: unknown
  if (input.apiKey.trim() === 'mock' && !input.chat) raw = mockTweak(current, request, context, groups)
  else {
    const payload = {
      currentProposal: current,
      conversation: input.history.slice(-12),
      request,
      constraints: tweakContextPayload(context, current, groups),
    }
    // Keep the relay request bounded while retaining the current proposal.
    let user = JSON.stringify(payload)
    if (new TextEncoder().encode(user).length > 48000) {
      payload.constraints.days = payload.constraints.days.map((d) => ({ ...d, busy: d.busy.map((b) => ({ ...b, title: b.title.slice(0, 24) })) })) as typeof payload.constraints.days
      payload.constraints.habits = []
      payload.constraints.goals = payload.constraints.goals.slice(0, 15).map((g) => ({ ...g, brief: undefined }))
      user = JSON.stringify(payload)
    }
    if (new TextEncoder().encode(user).length > 54000) throw new AiError('This preview is too large to revise at once. Try a smaller plan.')
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [
      { role: 'system', content:
        'Revise the user\'s current unsaved preview according to the latest request and the conversation. ' +
        'Return JSON only: {"changes":[{"ref":"existing ref","set":{"field":"value"}}],"remove":["existing ref"],"add":[{"group":"group name","set":{}}],"summary":"short explanation"}. ' +
        'To reorder, return an optional \"order\" array of existing refs. Only change what the user asks; omitted items remain unchanged. Use only editableFields. Dates are YYYY-MM-DD; startMinutes and toStart are minutes after midnight; durations are minutes except hours and estimatedHours; weekdays are 0 Sunday to 6 Saturday. ' +
        'Respect all constraints: remaining monthly and weekly capacity, future time only, day hours, skip days, existing blocks, habits, places and travel time, and priority hierarchy. Never change hierarchy metadata. If a request is impossible, return {"summary":"why it cannot be done"}.' },
      { role: 'user', content: user },
    ]
    raw = input.chat ? await input.chat(messages) : await chatNemotronJson(context.data.settings, input.apiKey, messages, 1800, context.data)
  }
  const merged = mergeTweak(current, raw, groups, context)
  const checked = validateTweaks(current, merged, context)
  const changes = diffTweaks(current, checked.items)
  const summary = object(raw) && typeof raw.summary === 'string' && raw.summary.trim()
    ? raw.summary.trim().slice(0, 500)
    : changes.length ? 'Updated the preview.' : 'No changes were made.'
  return { items: checked.items, changes, summary: [summary, ...checked.notes].join(' ') }
}
