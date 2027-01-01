import { isSkipDay } from './skipDays'
import { todayKey } from './time'
import type { PlannerData } from './types'

export function currentMinute(now: Date): number {
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
}

/** Portion of a block that has not happened yet. */
export function futureBlockMinutes(block: { startMinutes: number; durationMinutes: number }, date: string, now: Date): number {
  const today = todayKey(now)
  if (date > today) return block.durationMinutes
  if (date < today) return 0
  return Math.max(0, block.startMinutes + block.durationMinutes - Math.max(block.startMinutes, currentMinute(now)))
}

export function isPastTime(date: string, startMinutes: number, now = new Date()): boolean {
  const today = todayKey(now)
  return date < today || (date === today && startMinutes < currentMinute(now))
}

export function periodTime(data: PlannerData, dates: string[], now = new Date()) {
  const start = data.settings.dayStartMinutes
  const end = data.settings.dayEndMinutes
  const span = Math.max(0, end - start)
  const today = todayKey(now)
  let active = 0
  let future = 0
  const skipped: string[] = []
  for (const date of dates) {
    if (isSkipDay(data, date)) {
      skipped.push(date)
      continue
    }
    active += span
    if (date > today) future += span
    else if (date === today) future += Math.max(0, end - Math.max(start, currentMinute(now)))
  }
  const total = span * dates.length
  return {
    skipped,
    active,
    future,
    activeFraction: dates.length ? (total ? active / total : (dates.length - skipped.length) / dates.length) : 0,
    futureFraction: active ? future / active : dates.length - skipped.length > 0
      ? dates.filter((d) => !isSkipDay(data, d) && d > today).length / (dates.length - skipped.length)
      : 0,
  }
}

export function minFutureStart(date: string, now = new Date()): number {
  const today = todayKey(now)
  if (date < today) return 1440
  if (date > today) return 0
  const minute = currentMinute(now)
  return Math.ceil(minute / 30) * 30
}
