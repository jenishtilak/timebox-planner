export type ThemePreference = 'light' | 'dark' | 'system'

export type BlockColor = 'blue' | 'purple' | 'green' | 'amber' | 'rose' | 'teal' | 'sage' | 'clay' | 'ink' | 'ochre'

export type Recurrence = 'daily' | 'weekdays' | 'weekly'

export type Category = {
  id: string
  name: string
  color: BlockColor
}

export type MonthCapacity = {
  /** Hours available for goals. */
  hours: number
  /** Optional split per category id. */
  categories?: Record<string, number>
  updatedAt?: number
  /** Saved reset marker: use the default from Settings. */
  useDefault?: boolean
}

export type SkipReason = 'sick' | 'holiday' | 'travel'
export type SkipDays = Record<string, SkipReason>

export type Settings = {
  skipDays?: SkipDays
  /** Default monthly hours for goals. Missing means no limit. */
  monthlyCapacity?: MonthCapacity
  /** Default weekly hours for goals. Missing means no limit. */
  weeklyCapacity?: MonthCapacity
  topPriorities?: import('./prioritySlots').PrioritySlotSettings
  dayStartMinutes: number
  dayEndMinutes: number
  theme: ThemePreference
  remindersEnabled: boolean
  nvidiaModel: string
  nvidiaProxyUrl: string
  planReminderEnabled: boolean
  planReminderMinutes: number
  focusMinutes: number
  /** Auto-reschedule missed boxes when the app opens. Off by default. */
  autoRescheduleMissed?: boolean
  /** Missing means enabled. */
  autoAddPriorities?: boolean
  /** Custom daily limit for new work in the Timebox tab. */
  timeboxDailyHours?: number
}

export type DumpItem = {
  numberFrom?: string
  createdAt?: number
  tripId?: string
  parentId?: string
  /** Primary place, kept for compatibility with older versions. */
  placeId?: string
  /** All places where this item can be done. Absent means inherit. */
  placeIds?: string[]
  id: string
  text: string
  done: boolean
}

export type PriorityItem = {
  autoGoalId?: string
  autoText?: string
  autoParentLocked?: boolean
  priorityReopened?: boolean
  completedWithGoal?: boolean
  parent?: import('./priorityHierarchy').PriorityRef
  /** Inherit follows the parent priority's goal; own and none are explicit choices. */
  goalMode?: 'inherit' | 'own' | 'none'
  hierarchyMigrated?: boolean
  id: string
  text: string
  done: boolean
  dumpId?: string
  goalId?: string
  /** Primary place, kept for compatibility with older versions. */
  placeId?: string
  /** All places where this item can be done. Absent means inherit. */
  placeIds?: string[]
}

export type PeriodPriority = PriorityItem

export type PeriodPrioritySlots = [PeriodPriority | null, PeriodPriority | null, PeriodPriority | null]

export type Place = { id: string; name: string }
export type TravelRoute = { from: string; to: string; minutes: number }
export type PlaceBook = {
  items: Place[]
  defaultPlaceId?: string
  /** Manual, two-way travel times between pairs of places. */
  routes: TravelRoute[]
  defaultMinutes: number
  updatedAt: number
  deleted?: string[]
}
export type TravelInfo = { from: string; to: string; auto?: boolean }

export type TripStatus = 'planned' | 'booked' | 'completed' | 'cancelled'
export type TripItemKind = 'travel' | 'meeting' | 'visit' | 'free' | 'meal' | 'habit'

export type TripItem = {
  id: string
  date: string
  startMinutes: number
  durationMinutes: number
  title: string
  kind: TripItemKind
  tripLeg?: 'outbound' | 'return'
  place?: string
  from?: string
  to?: string
  goalId?: string
}

export type TripPrep = {
  id: string
  date: string
  title: string
  destination: 'dump' | 'box'
}

export type TripPacking = { id: string; text: string; done: boolean }

export type TripPlan = {
  itinerary: TripItem[]
  packing: TripPacking[]
  prep: TripPrep[]
}

export type Trip = {
  id: string
  title: string
  from: string
  to: string
  startDate: string
  endDate: string
  purpose: string
  goalIds: string[]
  notes: string
  status: TripStatus
  updatedAt: number
  plan?: TripPlan
  /** This trip creates its own outbound and optional return travel boxes. */
  journeys?: boolean
  departureMinutes?: number
  journeyMinutes?: number
  returnTrip?: { date: string; startMinutes: number; to?: string; minutes?: number }
}

export type TripBook = { items: Trip[]; deleted?: string[] }

export type JourneyInfo = {
  id: string
  date: string
  startMinutes: number
  durationMinutes: number
  part: number
  parts: number
}

export type TimeBlock = {
  /** A daily segment of one journey that crosses midnight. */
  journey?: JourneyInfo
  tripLeg?: 'outbound' | 'return'
  autoHabit?: boolean
  tripId?: string
  /** Can be done anywhere, such as a portable activity during a trip. */
  portable?: boolean
  placeId?: string
  travel?: TravelInfo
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
  /** Goal this box was planned for (AI timeboxing). */
  goalId?: string
  /** Goal whose entire-term plan created this box. */
  termGoalId?: string
  /** Auto-placed from a Day priority when no parent box exists today. */
  autoPriorityBox?: boolean
  /** User moved/resized an auto-placed priority box; preserve their slot. */
  autoPriorityMoved?: boolean
  /** Original duration before an auto-placed box was ticked done early; restored on untick. */
  originalDurationMinutes?: number
  /** Actual elapsed minutes used when an auto-placed box was ticked done early (0 if done before start). */
  doneUsedMinutes?: number
  /** Habit this box is reserved for. */
  habitId?: string
}

export type DonePriority<T extends PriorityItem = PriorityItem> = T & {
  doneAt?: number
  originalSlot?: number
  /** Ranked unfinished priorities immediately before this item was completed. */
  previousOrder?: string[]
}

export type DayPage = {
  autoPriorities?: import('./autoPriorities').AutoPriorityMeta
  donePriorities?: DonePriority<PriorityItem>[]
  /** Unfinished priorities after the first three. */
  priorityQueue?: PriorityItem[]
  date: string
  dump: DumpItem[]
  priorities: [PriorityItem | null, PriorityItem | null, PriorityItem | null]
  blocks: TimeBlock[]
  skippedRecurring: string[]
  skippedHabits?: string[]
}

export type PlannerView = 'year' | 'month' | 'week' | 'day' | 'timebox' | 'habits' | 'stats' | 'travel'

export type GoalPriority = 'high' | 'medium' | 'low'

export type GoalChatMessage = { role: 'user' | 'assistant'; text: string; at: string }

export type GoalItem = {
  createdAt?: number
  portable?: boolean
  /** Primary place, kept for compatibility with older versions. */
  placeId?: string
  /** All places where this item can be done. Absent means inherit. */
  placeIds?: string[]
  id: string
  text: string
  done: boolean
  parentId?: string
  /** Optional; missing means medium. */
  priority?: GoalPriority
  /** Manual term. Missing means suggested automatically from the target month. */
  term?: GoalTerm
  /** Saved allocation across the goal's whole term. */
  termPlan?: TermPlan
  /** Optional target month, 'YYYY-MM'. */
  targetMonth?: string
  /** Optional estimated hours of work (from AI breakdown). */
  estimatedHours?: number
  /** Optional AI goal brief: outcome, success criteria, constraints, notes. */
  brief?: string
  /** Optional AI chat history for this goal, capped at 50 messages. */
  chat?: GoalChatMessage[]
  categoryId?: string
}

export type GoalTerm = 'short' | 'medium' | 'long'

export type TermNear = 'today' | 'week' | 'month'
export type TermReservation = { month: string; week: string; date: string; minutes: number }
export type TermBoxRange =
  | { kind: 'term' }
  | { kind: 'week' }
  | { kind: 'month' }
  | { kind: 'custom'; from: string; until: string }

export type TermPlan = {
  /** Target hours per available day across the term (0.5h steps). */
  hoursPerDay?: number
  /** Optional restriction for which days receive real time boxes; defaults to entire term. */
  boxRange?: TermBoxRange
  totalMinutes: number
  targetMonth: string
  near: TermNear
  reservations: TermReservation[]
  queuedMinutes: number
  reason?: string
  earliestStart?: string
}

export type YearPage = {
  autoPriorities?: import('./autoPriorities').AutoPriorityMeta
  priorities?: PeriodPrioritySlots
  priorityQueue?: PeriodPriority[]
  priorityBacklog?: PeriodPriority[]
  donePriorities?: DonePriority<PeriodPriority>[]
  year: string
  goals: GoalItem[]
}

export type MonthPage = {
  autoPriorities?: import('./autoPriorities').AutoPriorityMeta
  priorityQueue?: PeriodPriority[]
  donePriorities?: DonePriority<PeriodPriority>[]
  priorityBacklog?: PeriodPriority[]
  month: string
  priorities?: PeriodPrioritySlots
  goals: GoalItem[]
  /** Overrides the Settings default for this month. */
  capacity?: MonthCapacity
}

export type WeekPage = {
  autoPriorities?: import('./autoPriorities').AutoPriorityMeta
  /** Overrides the Settings default for this week, keyed by its Monday. */
  capacity?: MonthCapacity
  priorityQueue?: PeriodPriority[]
  donePriorities?: DonePriority<PeriodPriority>[]
  priorityBacklog?: PeriodPriority[]
  weekStart: string
  priorities?: PeriodPrioritySlots
  goals: GoalItem[]
  reviewWell: string
  reviewImprove: string
  /** Optional saved AI weekly review. */
  aiReview?: WeeklyReview
}

export type WeeklyReview = {
  at: string
  text: string
  nextFocus: Array<{ goalId?: string; text: string; hours: number }>
}

export type Habit = {
  portable?: boolean
  /** Primary place, kept for compatibility with older versions. */
  placeId?: string
  /** All places where this item can be done. Absent means inherit. */
  placeIds?: string[]
  id: string
  name: string
  categoryId?: string
  durationMinutes?: number
  /** morning, afternoon, evening, or a specific HH:MM time. */
  preferredTime?: string
  /** 0 = Sunday ... 6 = Saturday. Missing means daily. */
  weekdays?: number[]
  goalId?: string
  updatedAt?: number
}

export type RecurringBox = {
  /** Day the repeating box was created. Earlier days are not scheduled or counted as missed. */
  createdOn?: string
  placeId?: string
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

export type GoalNumberEntry = { code: string; parentId?: string; alias?: string }
export type GoalNumberBook = {
  /** Last root number allocated. Entries remain after deletion so numbers are never reused. */
  counter: number
  childCounters: Record<string, number>
  entries: Record<string, GoalNumberEntry>
  owner?: string
  pending?: string[]
}

export type QueuedDayPriority = {
  id: string
  priorityId: string
  text: string
  goalId?: string
  sourceDate: string
  durationMinutes: number
  addedAt: number
}

export type PlannerData = {
  queuedDayPriorities?: QueuedDayPriority[]
  recovery?: import('./recovery').RecoveryBook
  goalNumbers?: GoalNumberBook,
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
  places?: PlaceBook
  trips?: TripBook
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
    habitId?: string
    placeId?: string
  }>
}
