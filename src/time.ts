import type { BlockColor, Category, DayPage, Habit, MonthPage, PlannerData, Settings, TimeBlock, WeekPage, YearPage } from './types'

export const DEFAULT_NVIDIA_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b'

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'work', name: 'Work', color: 'ink' },
  { id: 'study', name: 'Study', color: 'ochre' },
  { id: 'family', name: 'Family', color: 'rose' },
  { id: 'health', name: 'Health', color: 'sage' },
  { id: 'faith', name: 'Faith', color: 'teal' },
]

export const DEFAULT_HABITS: Habit[] = [
  { id: 'habit-cfa', name: 'CFA study', categoryId: 'study' },
  { id: 'habit-exercise', name: 'Exercise', categoryId: 'health' },
  { id: 'habit-teach', name: 'Teach Joshi', categoryId: 'family' },
]

export const SLOT_MINUTES = 30
export const BLOCK_COLORS: BlockColor[] = ['blue', 'purple', 'green', 'amber', 'rose', 'teal', 'sage', 'clay', 'ink', 'ochre']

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
    nvidiaModel: DEFAULT_NVIDIA_MODEL,
    nvidiaProxyUrl: '',
    planReminderEnabled: false,
    planReminderMinutes: 8 * 60,
    focusMinutes: 25,
  }
}

export function emptyDay(date: string): DayPage {
  return {
    date,
    dump: [],
    priorities: [null, null, null],
    blocks: [],
    skippedRecurring: [],
  }
}

export function defaultData(): PlannerData {
  return {
    version: 1,
    settings: defaultSettings(),
    days: {},
    years: {},
    months: {},
    weeks: {},
    categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
    habits: DEFAULT_HABITS.map((habit) => ({ ...habit })),
    habitLog: {},
    recurring: [],
  }
}

export function yearKey(dateKey: string): string {
  return dateKey.slice(0, 4)
}

export function monthKey(dateKey: string): string {
  return dateKey.slice(0, 7)
}

export function weekStartKey(dateKey: string): string {
  const date = parseDateKey(dateKey)
  const weekday = date.getDay()
  const offset = weekday === 0 ? -6 : 1 - weekday
  date.setDate(date.getDate() + offset)
  return todayKey(date)
}

export function addMonths(month: string, amount: number): string {
  const [year, monthIndex] = month.split('-').map(Number)
  const date = new Date(year, (monthIndex ?? 1) - 1 + amount, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function shiftDateKey(dateKey: string, view: 'year' | 'month' | 'week' | 'day', amount: number): string {
  if (view === 'day') return addDays(dateKey, amount)
  if (view === 'week') return addDays(dateKey, amount * 7)
  const date = parseDateKey(dateKey)
  if (view === 'month') {
    const day = date.getDate()
    date.setDate(1)
    date.setMonth(date.getMonth() + amount)
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    date.setDate(Math.min(day, last))
    return todayKey(date)
  }
  const month = date.getMonth()
  const day = date.getDate()
  date.setFullYear(date.getFullYear() + amount)
  if (date.getMonth() !== month) date.setDate(0)
  else date.setDate(day)
  return todayKey(date)
}

export function formatMonthLabel(month: string): string {
  const [year, monthIndex] = month.split('-').map(Number)
  return new Date(year, (monthIndex ?? 1) - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  })
}

/** Compact week range without the year, for narrow headers: "Dec 28 – Jan 3". */
export function formatWeekLabelShort(weekStart: string): string {
  const endDate = parseDateKey(addDays(weekStart, 6))
  const start = parseDateKey(weekStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const finish = endDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return start + ' – ' + finish
}

export function formatWeekLabel(weekStart: string): string {
  const end = addDays(weekStart, 6)
  const startDate = parseDateKey(weekStart)
  const endDate = parseDateKey(end)
  const start = startDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const finish = endDate.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: startDate.getFullYear() === endDate.getFullYear() ? undefined : 'numeric',
  })
  return `${start} – ${finish}`
}

export function daysInMonth(month: string): string[] {
  const [year, monthIndex] = month.split('-').map(Number)
  const count = new Date(year, monthIndex ?? 1, 0).getDate()
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`)
}

export function monthGrid(month: string): Array<string | null> {
  const days = daysInMonth(month)
  const firstWeekday = parseDateKey(days[0] ?? `${month}-01`).getDay()
  const lead = firstWeekday === 0 ? 6 : firstWeekday - 1
  return [...Array.from({ length: lead }, () => null), ...days]
}

export function dayCompletion(page: DayPage | undefined): {
  planned: boolean
  ratio: number
  priorities: string[]
  boxedMinutes: number
} {
  if (!page) return { planned: false, ratio: 0, priorities: [], boxedMinutes: 0 }
  const priorities = [...page.priorities.filter((item) => item !== null), ...(page.priorityQueue ?? []), ...(page.donePriorities ?? [])]
  const boxedMinutes = page.blocks.reduce((sum, block) => sum + block.durationMinutes, 0)
  const total = priorities.length + page.blocks.length
  const done = priorities.filter((item) => item.done).length + page.blocks.filter((block) => block.done).length
  return {
    planned: priorities.length > 0 || page.blocks.length > 0,
    ratio: total === 0 ? 0 : done / total,
    priorities: priorities.map((item) => item.text),
    boxedMinutes,
  }
}

export function getDay(data: PlannerData, date: string): DayPage {
  return data.days[date] ?? emptyDay(date)
}

export function getYear(data: PlannerData, year: string): YearPage {
  return data.years[year] ?? { year, goals: [] }
}

export function getMonth(data: PlannerData, month: string): MonthPage {
  return data.months[month] ?? { month, goals: [] }
}

export function getWeek(data: PlannerData, weekStart: string): WeekPage {
  return data.weeks[weekStart] ?? { weekStart, goals: [], reviewWell: '', reviewImprove: '' }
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
