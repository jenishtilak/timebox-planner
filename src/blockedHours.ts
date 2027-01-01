import type { DayPage, PlannerData } from './types'

type Interval = Pick<DayPage['blocks'][number], 'startMinutes' | 'durationMinutes'>

export function unionMinutes(blocks: Interval[], from = -Infinity, to = Infinity): number {
  const ranges = blocks
    .map((b) => [Math.max(from, b.startMinutes), Math.min(to, b.startMinutes + b.durationMinutes)] as const)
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

export type BlockedHours = { blocked: number; available: number; free: number; outside: number };

export function blockedHours(data: PlannerData, dates: string[]): BlockedHours {
  const { dayStartMinutes: start, dayEndMinutes: end } = data.settings;
  const result: BlockedHours = { blocked: 0, available: 0, free: 0, outside: 0 };
  for (const date of dates) {
    const blocks = data.days[date]?.blocks ?? [];
    const blocked = unionMinutes(blocks);
    const inside = unionMinutes(blocks, start, end);
    const available = Math.max(0, end - start);
    result.blocked += blocked;
    result.available += available;
    result.free += Math.max(0, available - inside);
    result.outside += blocked - inside;
  }
  return result;
}

export function hours(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}
