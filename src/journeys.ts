import { addDays, formatDayLabel, formatMinutes, getDay, parseDateKey, todayKey } from './time'
import { withDay } from './model'
import { applyRecurring } from './follow'
import { overlap, plainBlocks, withTravel } from './places'
import { journeyDuration } from './tripLocation'
import type { JourneyInfo, PlannerData, TimeBlock } from './types'

export const MAX_JOURNEY_MINUTES = 14 * 1440

export function dayDifference(from: string, to: string): number {
  const utc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number)
    return Date.UTC(y!, m! - 1, d!)
  }
  return Math.round((utc(to) - utc(from)) / 86400000)
}

export function endOfJourney(date: string, startMinutes: number, durationMinutes: number) {
  const end = startMinutes + durationMinutes
  return { date: addDays(date, Math.floor(end / 1440)), startMinutes: end % 1440 }
}

/** Last calendar day occupied by the journey. Arriving at midnight leaves the next day free. */
export function lastJourneyDay(date: string, startMinutes: number, durationMinutes: number): string {
  return addDays(date, Math.floor(Math.max(0, startMinutes + durationMinutes - 1) / 1440))
}

export type JourneySegment = { date: string; startMinutes: number; durationMinutes: number; part: number }

export function splitJourney(date: string, startMinutes: number, durationMinutes: number): JourneySegment[] {
  const out: JourneySegment[] = []
  let left = durationMinutes
  while (left > 0 && out.length < 100) {
    const part = out.length
    const start = part === 0 ? startMinutes : 0
    const duration = Math.min(left, 1440 - start)
    out.push({ date: addDays(date, part), startMinutes: start, durationMinutes: duration, part })
    left -= duration
  }
  return out
}

export function segmentId(id: string, part: number): string {
  return part === 0 ? id : id + '-part-' + (part + 1)
}

export function journeyBlocks(base: TimeBlock, date: string): Array<{ date: string; block: TimeBlock }> {
  const segments = splitJourney(date, base.startMinutes, base.durationMinutes)
  if (segments.length === 1) {
    const block = { ...base }
    delete block.journey
    return [{ date, block }]
  }
  return segments.map((s) => ({
    date: s.date,
    block: {
      ...base,
      id: segmentId(base.id, s.part),
      startMinutes: s.startMinutes,
      durationMinutes: s.durationMinutes,
      journey: {
        id: base.id, date, startMinutes: base.startMinutes, durationMinutes: base.durationMinutes,
        part: s.part + 1, parts: segments.length,
      },
    },
  }))
}

export function sanitizeJourney(value: unknown): JourneyInfo | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const int = (n: unknown, min: number, max: number): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
  if (typeof v.id !== 'string' || !v.id || typeof v.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return undefined
  if (!int(v.startMinutes, 0, 1439) || !int(v.durationMinutes, 1, MAX_JOURNEY_MINUTES) ||
      !int(v.parts, 2, 15) || !int(v.part, 1, v.parts)) return undefined
  return { id: v.id, date: v.date, startMinutes: v.startMinutes, durationMinutes: v.durationMinutes, part: v.part, parts: v.parts }
}

export function journeyLabel(block: TimeBlock): string {
  const j = block.journey
  if (!j) return ''
  const end = endOfJourney(j.date, j.startMinutes, j.durationMinutes)
  return 'Linked journey · part ' + j.part + ' of ' + j.parts + ' · this day ' + durationLabel(block.durationMinutes) +
    ' · total ' + durationLabel(j.durationMinutes) + ' · ' + formatDayLabel(j.date) + ' ' + formatMinutes(j.startMinutes) +
    ' to ' + formatDayLabel(end.date) + ' ' + formatMinutes(end.startMinutes)
}

export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60
  return h ? h + 'h' + (m ? ' ' + m + 'm' : '') : m + 'm'
}

export function linkedJourney(data: PlannerData, block: TimeBlock): Array<{ date: string; block: TimeBlock }> {
  const id = block.journey?.id
  const out: Array<{ date: string; block: TimeBlock }> = []
  for (const [date, day] of Object.entries(data.days)) for (const b of day.blocks) {
    if (id ? b.journey?.id === id : b.id === block.id) out.push({ date, block: b })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.block.startMinutes - b.block.startMinutes)
}

/** Portion of a logical itinerary item on one date, or null if it does not touch that date. */
export function journeyOnDay<T extends { date: string; startMinutes: number; durationMinutes: number }>(item: T, date: string): T | null {
  if (item.date === date && item.startMinutes + item.durationMinutes <= 1440) return item
  const offset = dayDifference(item.date, date)
  if (offset < 0) return null
  const from = Math.max(item.startMinutes, offset * 1440)
  const to = Math.min(item.startMinutes + item.durationMinutes, (offset + 1) * 1440)
  if (to <= from) return null
  return { ...item, date, startMinutes: from - offset * 1440, durationMinutes: to - from }
}

export type JourneyEdit = { title: string; date: string; startMinutes: number; durationMinutes: number }

function withoutJourney(data: PlannerData, block: TimeBlock): PlannerData {
  const id = block.journey?.id
  const days = { ...data.days }
  for (const [date, day] of Object.entries(data.days)) {
    const blocks = day.blocks.filter((b) => !(id ? b.journey?.id === id : b.id === block.id))
    if (blocks.length !== day.blocks.length) days[date] = { ...day, blocks }
  }
  return { ...data, days }
}

function removeFromTripPlan(data: PlannerData, block: TimeBlock): PlannerData {
  if (!block.tripId || !data.trips) return data
  const id = block.journey?.id ?? block.id
  const prefix = 'trip-' + block.tripId + '-'
  return {
    ...data,
    trips: {
      ...data.trips,
      items: data.trips.items.map((t) => {
        if (t.id !== block.tripId || !t.plan) return t
        return { ...t, updatedAt: Math.max(Date.now(), t.updatedAt + 1),
          plan: { ...t.plan, itinerary: t.plan.itinerary.filter((i) => prefix + i.id !== id) } }
      }),
    },
  }
}

export function deleteJourney(data: PlannerData, blockId: string): PlannerData {
  const block = Object.values(data.days).flatMap((d) => d.blocks).find((b) => b.id === blockId)
  if (!block) return data
  return withTravel(removeFromTripPlan(withoutJourney(data, block), block), data)
}

export function editJourney(data: PlannerData, blockId: string, input: JourneyEdit): { data: PlannerData; error?: never } | { error: string; data?: never } {
  const selected = Object.values(data.days).flatMap((d) => d.blocks).find((b) => b.id === blockId)
  if (!selected?.journey) return { error: 'This journey no longer exists.' }
  const j = selected.journey
  const title = input.title.trim().slice(0, 140) || selected.title
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || todayKey(parseDateKey(input.date)) !== input.date ||
      !Number.isInteger(input.startMinutes) || input.startMinutes < 0 || input.startMinutes >= 1440 ||
      !Number.isInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > MAX_JOURNEY_MINUTES) {
    return { error: 'Enter a valid departure and a journey duration of up to 14 days.' }
  }
  let next = withoutJourney(data, selected)
  const base: TimeBlock = { ...selected, id: j.id, title, startMinutes: input.startMinutes, durationMinutes: input.durationMinutes,
    done: linkedJourney(data, selected).some((x) => x.block.done) }
  delete base.journey

  const trip = data.trips?.items.find((t) => t.id === selected.tripId)
  if (trip && data.trips) {
    const updated = { ...trip }
    const last = lastJourneyDay(input.date, input.startMinutes, input.durationMinutes)
    if (selected.tripLeg === 'outbound') {
      updated.startDate = input.date
      updated.departureMinutes = input.startMinutes
      updated.journeyMinutes = input.durationMinutes
    } else if (selected.tripLeg === 'return' && trip.returnTrip) {
      updated.returnTrip = { ...trip.returnTrip, date: input.date, startMinutes: input.startMinutes, minutes: input.durationMinutes }
      updated.endDate = last
    }
    if (last > updated.endDate && selected.tripLeg === 'return') updated.endDate = last
    if (last > updated.endDate && !updated.returnTrip) updated.endDate = last
    if (updated.endDate < updated.startDate) return { error: 'The journey must stay within the trip dates.' }
    if (dayDifference(updated.startDate, updated.endDate) >= 60) return { error: 'Choose a trip of up to 60 days.' }
    const outStart = (updated.departureMinutes ?? 0)
    if (updated.returnTrip) {
      const returnAt = dayDifference(updated.startDate, updated.returnTrip.date) * 1440 + updated.returnTrip.startMinutes
      const outMinutes = updated.journeyMinutes ?? journeyDuration(data, updated.from, updated.to)
      if (returnAt < outStart + outMinutes) return { error: 'The return journey must start after the outbound journey ends.' }
    }
    if (input.date < updated.startDate || last > updated.endDate) return { error: 'The journey must finish before the trip ends. Edit the trip to change its dates.' }
    if (trip.plan) {
      const prefix = 'trip-' + trip.id + '-'
      updated.plan = { ...trip.plan, itinerary: trip.plan.itinerary.map((i) =>
        prefix + i.id === j.id ? { ...i, title, date: input.date, startMinutes: input.startMinutes, durationMinutes: input.durationMinutes } : i)
        .sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes) }
    }
    updated.updatedAt = Math.max(Date.now(), trip.updatedAt + 1)
    next = { ...next, trips: { ...data.trips, items: data.trips.items.map((t) => t.id === trip.id ? updated : t) } }
  }

  const parts = journeyBlocks(base, input.date)
  for (const part of parts) {
    next = applyRecurring(next, part.date)
    const conflict = plainBlocks(getDay(next, part.date).blocks).find((b) => overlap(b, part.block))
    if (conflict) return { error: 'This journey overlaps “' + conflict.title + '” on ' + part.date + '. Choose another time or duration.' }
    next = withDay(next, part.date, (d) => ({ ...d, blocks: [...d.blocks, part.block].sort((a, b) => a.startMinutes - b.startMinutes) }))
  }
  return { data: withTravel(next, data) }
}

export function setJourneyDone(data: PlannerData, block: TimeBlock, done: boolean): PlannerData {
  const id = block.journey?.id
  const days = { ...data.days }
  for (const [date, day] of Object.entries(data.days)) {
    if (day.blocks.some((b) => b.journey?.id === id)) days[date] = { ...day, blocks: day.blocks.map((b) => b.journey?.id === id ? { ...b, done } : b) }
  }
  return { ...data, days }
}
