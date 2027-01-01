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
  return undefined
}

export function isSkipDay(data: PlannerData, date: string): boolean {
  return skipDayInfo(data, date) !== undefined
}
