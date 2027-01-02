import type { DayPage, PlannerData } from './types'
import { currentMinute } from './capacityTime'
import { isSkipDay } from './skipDays'
import { todayKey } from './time'
import { effectiveBlockDuration } from './dayPriorityBoxer'

type Interval = Pick<DayPage['blocks'][number], 'startMinutes' | 'durationMinutes' | 'done' | 'doneUsedMinutes'>

export function unionMinutes(blocks: Interval[], from = -Infinity, to = Infinity): number {
  const ranges = blocks
    .map((b) => {
      const dur = effectiveBlockDuration(b as DayPage['blocks'][number])
      return [Math.max(from, b.startMinutes), Math.min(to, b.startMinutes + dur)] as const
    })
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let start = 0;
  let end = 0;
  let active = false;
  for (const [a, b] of ranges) {
    if (!active) { start = a; end = b; active = true; }
    else if (a <= end) end = Math.max(end, b);
    else { total += end - start; start = a; end = b; }
  }
  return active ? total + end - start : 0;
}

export type BlockedHours = {
  blocked: number; available: number; free: number; outside: number;
  elapsed: number; pastBlocked: number; futureBlocked: number; skippedDays: number;
};

export function blockedHours(data: PlannerData, dates: string[], now?: Date): BlockedHours {
  const { dayStartMinutes: start, dayEndMinutes: end } = data.settings;
  const result: BlockedHours = { blocked: 0, available: 0, free: 0, outside: 0, elapsed: 0, pastBlocked: 0, futureBlocked: 0, skippedDays: 0 };
  const today = now ? todayKey(now) : '';
  for (const date of dates) {
    const blocks = data.days[date]?.blocks ?? [];
    const blocked = unionMinutes(blocks);
    const inside = unionMinutes(blocks, start, end);
    result.blocked += blocked;
    result.outside += blocked - inside;
    if (now && isSkipDay(data, date)) {
      result.skippedDays += 1;
      continue;
    }
    const available = Math.max(0, end - start);
    result.available += available;
    const cutoff = !now || date > today ? start : date < today ? end : Math.min(end, Math.max(start, currentMinute(now)));
    const past = unionMinutes(blocks, start, cutoff);
    const future = unionMinutes(blocks, cutoff, end);
    result.free += Math.max(0, end - cutoff - future);
    result.elapsed += Math.max(0, cutoff - start - past);
    result.pastBlocked += past;
    result.futureBlocked += future;
  }
  return result;
}

export function hours(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}
