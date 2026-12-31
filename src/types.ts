export type ThemePreference = 'light' | 'dark' | 'system'

export type BlockColor = 'sage' | 'clay' | 'ink' | 'ochre' | 'rose' | 'teal'

export type Recurrence = 'daily' | 'weekdays' | 'weekly'

export type Category = {
  id: string
  name: string
  color: BlockColor
}

export type Settings = {
  dayStartMinutes: number
  dayEndMinutes: number
  theme: ThemePreference
  remindersEnabled: boolean
  nvidiaModel: string
  nvidiaProxyUrl: string
  planReminderEnabled: boolean
  planReminderMinutes: number
  focusMinutes: number
}

export type DumpItem = {
  id: string
  text: string
  done: boolean
}

export type PriorityItem = {
  id: string
  text: string
  done: boolean
  dumpId?: string
}

export type TimeBlock = {
  id: string
  title: string
  startMinutes: number
  durationMinutes: number
  color: BlockColor
  done: boolean
  priority: boolean
  sourceKind?: 'dump' | 'priority'
  sourceId?: string
  categoryId?: string
  recurringId?: string
}

export type DayPage = {
  date: string
  dump: DumpItem[]
  priorities: [PriorityItem | null, PriorityItem | null, PriorityItem | null]
  blocks: TimeBlock[]
  skippedRecurring: string[]
}

export type PlannerView = 'year' | 'month' | 'week' | 'day' | 'habits' | 'stats'

export type GoalItem = {
  id: string
  text: string
  done: boolean
  parentId?: string
  categoryId?: string
}

export type YearPage = {
  year: string
  goals: GoalItem[]
}

export type MonthPage = {
  month: string
  goals: GoalItem[]
}

export type WeekPage = {
  weekStart: string
  goals: GoalItem[]
  reviewWell: string
  reviewImprove: string
}

export type Habit = {
  id: string
  name: string
  categoryId?: string
}

export type RecurringBox = {
  id: string
  title: string
  startMinutes: number
  durationMinutes: number
  color: BlockColor
  categoryId?: string
  recurrence: Recurrence
  weekday: number
  priority: boolean
}

export type PlannerData = {
  version: 1
  settings: Settings
  days: Record<string, DayPage>
  years: Record<string, YearPage>
  months: Record<string, MonthPage>
  weeks: Record<string, WeekPage>
  categories: Category[]
  habits: Habit[]
  habitLog: Record<string, string[]>
  recurring: RecurringBox[]
}

export type DragPayload = {
  kind: 'dump' | 'priority'
  id: string
  text: string
  priority: boolean
}

export type DayPlanDraft = {
  priorities: [string, string, string]
  blocks: Array<{
    title: string
    startMinutes: number
    durationMinutes: number
    categoryId?: string
  }>
}
