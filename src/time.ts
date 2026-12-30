import type { BlockColor, DayPage, PlannerData, Settings, TimeBlock } from './types'

export const SLOT_MINUTES = 30
export const BLOCK_COLORS: BlockColor[] = ['sage', 'clay', 'ink', 'ochre', 'rose', 'teal']

export function uid(): string {
  return crypto.randomUUID()
}

export function todayKey(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseDateKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, (month ?? 1) - 1, day ?? 1)
}

export function addDays(key: string, amount: number): string {
  const date = parseDateKey(key)
  date.setDate(date.getDate() + amount)
  return todayKey(date)
}

export function formatDayLabel(key: string): string {
  const date = parseDateKey(key)
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }
  if (date.getFullYear() !== new Date().getFullYear()) {
    options.year = 'numeric'
  }
  return date.toLocaleDateString(undefined, options)
}

export function formatLongDay(key: string): string {
  return parseDateKey(key).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
}

export function formatMinutes(total: number): string {
  const normalized = ((total % (24 * 60)) + 24 * 60) % (24 * 60)
  const hours24 = Math.floor(normalized / 60)
  const minutes = normalized % 60
  const suffix = hours24 >= 12 ? 'PM' : 'AM'
  const hours = hours24 % 12 || 12
  return `${hours}:${String(minutes).padStart(2, '0')} ${suffix}`
}

export function formatHourChoice(total: number): string {
  return formatMinutes(total)
}

export function nowMinutes(date = new Date()): number {
  return date.getHours() * 60 + date.getMinutes()
}

export function defaultSettings(): Settings {
  return {
    dayStartMinutes: 5 * 60,
    dayEndMinutes: 23 * 60,
    theme: 'system',
    remindersEnabled: false,
  }
}

export function emptyDay(date: string): DayPage {
  return {
    date,
    dump: [],
    priorities: [null, null, null],
    blocks: [],
  }
}

export function defaultData(): PlannerData {
  return {
    version: 1,
    settings: defaultSettings(),
    days: {},
  }
}

export function getDay(data: PlannerData, date: string): DayPage {
  return data.days[date] ?? emptyDay(date)
}

export function slotCount(settings: Settings): number {
  return Math.max(1, Math.round((settings.dayEndMinutes - settings.dayStartMinutes) / SLOT_MINUTES))
}

export function slotToMinutes(settings: Settings, slot: number): number {
  return settings.dayStartMinutes + slot * SLOT_MINUTES
}

export function minutesToSlot(settings: Settings, minutes: number): number {
  return Math.round((minutes - settings.dayStartMinutes) / SLOT_MINUTES)
}

export function snapMinutes(minutes: number): number {
  return Math.round(minutes / SLOT_MINUTES) * SLOT_MINUTES
}

export function nextColor(blocks: TimeBlock[]): BlockColor {
  return BLOCK_COLORS[blocks.length % BLOCK_COLORS.length] ?? 'sage'
}

export function blocksOverlap(a: Pick<TimeBlock, 'startMinutes' | 'durationMinutes'>, b: Pick<TimeBlock, 'startMinutes' | 'durationMinutes'>): boolean {
  const aEnd = a.startMinutes + a.durationMinutes
  const bEnd = b.startMinutes + b.durationMinutes
  return a.startMinutes < bEnd && b.startMinutes < aEnd
}

export function canPlace(
  blocks: TimeBlock[],
  candidate: Pick<TimeBlock, 'startMinutes' | 'durationMinutes'>,
  ignoreId?: string,
): boolean {
  return blocks.every((block) => block.id === ignoreId || !blocksOverlap(block, candidate))
}

export function findFreeStart(
  settings: Settings,
  blocks: TimeBlock[],
  durationMinutes: number,
  preferredStart: number,
): number | null {
  const duration = Math.max(SLOT_MINUTES, durationMinutes)
  const fits = (start: number) =>
    start >= settings.dayStartMinutes &&
    start + duration <= settings.dayEndMinutes &&
    canPlace(blocks, { startMinutes: start, durationMinutes: duration })

  const preferred = snapMinutes(preferredStart)
  for (let start = preferred; start + duration <= settings.dayEndMinutes; start += SLOT_MINUTES) {
    if (fits(start)) return start
  }
  for (let start = preferred - SLOT_MINUTES; start >= settings.dayStartMinutes; start -= SLOT_MINUTES) {
    if (fits(start)) return start
  }
  return null
}

export function hoursFromMinutes(minutes: number): string {
  const hours = minutes / 60
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(1)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function isSameDay(key: string, date = new Date()): boolean {
  return key === todayKey(date)
}

export function hourOptions(fromHour: number, toHour: number): number[] {
  const options: number[] = []
  for (let hour = fromHour; hour <= toHour; hour += 1) {
    options.push(hour * 60)
  }
  return options
}
