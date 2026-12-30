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

export type PlannerData = {
  version: 1
  settings: Settings
  days: Record<string, DayPage>
}

export type DragPayload = {
  kind: 'dump' | 'priority'
  id: string
  text: string
  priority: boolean
}
