import { lastJourneyDay } from './journeys'
import { journeyDuration, returnPlace } from './tripLocation'
import { parseDateKey, todayKey } from './time'
import type { PlannerData, SkipDays, SkipReason } from './types'

export const SKIP_LABELS: Record<SkipReason, string> = {
  sick: 'Sick',
  holiday: 'Holiday',
  travel: 'Travel',
}

export function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && todayKey(parseDateKey(value)) === value
}

export function sanitizeSkipDays(value: unknown): SkipDays | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: SkipDays = {}
  for (const [date, reason] of Object.entries(value)) {
    if (isDateKey(date) && (reason === 'sick' || reason === 'holiday' || reason === 'travel')) out[date] = reason
  }
  return out
}

export function skipDayInfo(data: PlannerData, date: string): { reason: SkipReason; label: string; trip: boolean } | undefined {
  const manual = data.settings.skipDays?.[date]
  if (manual) return { reason: manual, label: SKIP_LABELS[manual], trip: false }
  const trip = data.trips?.items.find((t) => t.status !== 'cancelled' && t.startDate <= date && date <= t.endDate)
  if (trip) return { reason: 'travel', label: 'Travel: ' + trip.title, trip: true }
  for (const t of data.trips?.items ?? []) {
    if (t.status === 'cancelled' || !t.journeys || date < t.startDate) continue
    const start = t.departureMinutes ?? 0
    const outMinutes = t.journeyMinutes ?? journeyDuration(data, t.from, t.to)
    if (outMinutes > 0 && date <= lastJourneyDay(t.startDate, start, outMinutes)) return { reason: 'travel', label: 'Travel: ' + t.title, trip: true }
    if (t.returnTrip && date >= t.returnTrip.date) {
      const retMinutes = t.returnTrip.minutes ?? journeyDuration(data, t.to, returnPlace(t))
      if (retMinutes > 0 && date <= lastJourneyDay(t.returnTrip.date, t.returnTrip.startMinutes, retMinutes)) return { reason: 'travel', label: 'Travel: ' + t.title, trip: true }
    }
  }
  const journey = data.days[date]?.blocks.find((b) => b.journey && b.travel)
  if (journey) return { reason: 'travel', label: journey.title, trip: true }
  return undefined
}

export function isSkipDay(data: PlannerData, date: string): boolean {
  return skipDayInfo(data, date) !== undefined
}
