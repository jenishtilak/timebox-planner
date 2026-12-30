export type ThemePreference = 'light' | 'dark' | 'system'

export type BlockColor = 'sage' | 'clay' | 'ink' | 'ochre' | 'rose' | 'teal'

export type Settings = {
  dayStartMinutes: number
  dayEndMinutes: number
  theme: ThemePreference
  remindersEnabled: boolean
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
}

export type DayPage = {
  date: string
  dump: DumpItem[]
  priorities: [PriorityItem | null, PriorityItem | null, PriorityItem | null]
  blocks: TimeBlock[]
}

export type PlannerView = 'year' | 'month' | 'week' | 'day'

export type GoalItem = {
  id: string
  text: string
  done: boolean
  parentId?: string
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

export type PlannerData = {
  version: 1
  settings: Settings
  days: Record<string, DayPage>
  years: Record<string, YearPage>
  months: Record<string, MonthPage>
  weeks: Record<string, WeekPage>
}

export type DragPayload = {
  kind: 'dump' | 'priority'
  id: string
  text: string
  priority: boolean
}
