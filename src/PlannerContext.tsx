import { deleteJourney, setJourneyDone } from './journeys'
import { migrateSubgoalTimeboxes, rootGoalId } from './parentAllocation'
import { migrateTrips } from './tripLocation'
import { autoReallocateTerms } from './termPlan'
import { syncBookedPeriods } from './bookedPeriods'
import { applyWorkspacePlan as buildAppliedWorkspace, revalidateWorkspacePlan, type WorkspacePlan } from './timeboxWorkspace'
import { syncAutoPriorities } from './autoPriorities'
import { applyDoneToAutoBox, dayPriorityBoxId, isAutoPriorityBox, syncDayPriorityBoxes } from './dayPriorityBoxer'
import { collectGoalDescendants, deleteGoalWithChoice } from './goalDelete'
import { enqueueDayPriority, promoteQueuedDayPriorities, removeQueuedDayPriority } from './dayPriorityQueue'
import { trackAutoPriorityChanges } from './recovery'
import { mergeById } from './recovery'
import { canonical, collectItems, enforceTombstones, isGenerated, mergeRecovery, trackLocalChanges, restoreEntries, type ItemEntry } from './recovery'
import { takeSnapshot, flushSnapshots } from './snapshots'
import { checkClientVersion, subscribeTabs } from './clientGuard'
import { onLocalMerge, readOtherTabState, setLatestDataReader } from './storage'
import { publishApplyResult, uniqueDestinations, periodLabel, type ApplySkipped, type Destination } from './subgoalVisibility'
import { createPortal } from 'react-dom'
import { descendantsOf } from './priorityHierarchy'
import { childrenOf, deleteHierarchyPriority, findPriority, stampNewPriorities, migratePriorityHierarchy } from './priorityHierarchy'
import { topPriorityCount } from './prioritySlots'
import { completePriorityById as completeRankedPriority } from './completedPriorities'
import { isPastTime } from './capacityTime'
import { WeekCapacityLedger } from './weekCapacity'
import { UndoHistory, applyHistory } from './undoHistory'
import { applyQueueAction, normalizePriorityPlanner, type QueueAction } from './completedPriorities'
import type { PeriodPriority } from "./types"
import { rankedPriorities, priorityPage, restorePriority, type PriorityScopeAll } from './completedPriorities'
import { applyCloudGoalNumberBook, assignGoalNumbers } from './goalNumbers'
import type { GoalNumberBook } from './types'
import { isSkipDay } from './skipDays'
import { getPeriodPriorities, setPeriodPriorities, type PriorityScope } from './periodPriorities'
import type { PeriodPrioritySlots as PlannerPeriodPrioritySlots } from './types'
import { applyScheduledHabits, reconcileScheduledHabits } from './autoHabits'
import type { PlannerData as TripPlannerData } from './types'
import { goalPortable, habitPortable, tripOn } from './trips'
import { choosePlaceAt, emptyPlaces, dumpPlaces, migratePlaces, ownPlaces, placeFields, setPlaces, type MultiPlaceItem,isAutoTravel, plainBlocks, resolver, withTravel, TRAVEL_CATEGORY, travelCategory } from './places'
import type { PlaceBook } from './types'
import { CapacityLedger } from './capacity'
import type { MonthCapacity } from './types'
import type { WeeklyReview } from './types'
import { applyMoves, type RescheduleMove } from './reschedule'
import type { BreakdownDraft } from './aiBreakdown'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { applyRecurring } from './follow'
import { carryUnfinished, withDay } from './model'
import { applyRecurring as materializeRecurring } from './follow'
import type { TimeboxProposal } from './aiTimebox'
import type { HabitPlanItem } from './aiHabitPlan'
import { loadNvidiaKey, loadPlanner, saveNvidiaKey, savePlanner, sanitizePlanner } from './storage'
import {
  SLOT_MINUTES,
  addDays,
  canPlace,
  daysInMonth,
  defaultData,
  findFreeStart,
  getDay,
  getMonth,
  getWeek,
  getYear,
  monthKey,
  nextColor,
  nowMinutes,
  shiftDateKey,
  todayKey,
  uid,
  weekStartKey,
  yearKey,
} from './time'
import type {
  GoalPriority,
  BlockColor,
  Category,
  DayPage,
  DayPlanDraft,
  DragPayload,
  GoalItem,
  GoalChatMessage,
  Habit,
  MonthPage,
  PlannerData,
  PlannerView,
  RecurringBox,
  Settings,
  TimeBlock,
  WeekPage,
  YearPage,
} from './types'

type GoalScope = 'year' | 'month' | 'week'

type PlannerContextValue = {
  ready: boolean
  data: PlannerData
  date: string
  day: DayPage
  view: PlannerView
  yearPage: YearPage
  monthPage: MonthPage
  weekPage: WeekPage
  setDate: (date: string) => void
  setView: (view: PlannerView) => void
  openMonth: (month: string) => void
  openDay: (date: string) => void
  shiftPeriod: (amount: number) => void
  goCurrent: () => void
  nvidiaKey: string
  setNvidiaKey: (key: string) => void
  addGoal: (scope: GoalScope, text: string, parentId?: string, categoryId?: string) => void
  setGoalCategory: (scope: GoalScope, id: string, categoryId: string) => void
  setItemPlace: (kind: GoalScope | 'habit', id: string, placeId: string | string[]) => void
  savePlaces: (book: PlaceBook | ((current: PlaceBook) => PlaceBook)) => void
  updateTravelData: (update: (data: TripPlannerData) => TripPlannerData, undoLabel?: string) => void
  setGoalPriority: (scope: GoalScope, id: string, priority: GoalPriority) => void
  setGoalTargetMonth: (scope: GoalScope, id: string, targetMonth: string) => void
  addHabit: (name: string, categoryId?: string) => void
  updateHabit: (id: string, name: string) => void
  deleteHabit: (id: string) => void
  toggleHabit: (habitId: string, date?: string) => void
  addCategory: (name: string, color: BlockColor) => void
  updateCategoryColor: (id: string, color: BlockColor) => void
  deleteCategory: (id: string) => void
  addRecurring: (box: Omit<RecurringBox, 'id'>) => void
  deleteRecurring: (id: string) => void
  applyDayPlan: (draft: DayPlanDraft) => void
  applyAiTimebox: (proposal: TimeboxProposal) => { blocks: number; subGoals: number }
  applyWorkspace: (plan: WorkspacePlan) => { ok: true; goals: number; boxes: number } | { ok: false; error: string; plan?: WorkspacePlan; conflicts?: import("./timeboxWorkspace").WorkspaceConflict[] }
  applyGoalBreakdown: (draft: BreakdownDraft) => number
  setGoalBrief: (goalId: string, brief: string) => void
  appendGoalChat: (goalId: string, messages: GoalChatMessage[]) => void
  saveWeeklyReview: (weekStart: string, review: WeeklyReview) => void
  ensureWeekGoals: (weekStart: string, items: Array<{ goalId?: string; text: string }>) => string[]
  applyReschedule: (moves: RescheduleMove[]) => number
  applyBreakdown: (scope: 'month' | 'week' | 'day', items: string[], parentId?: string) => void
  markBlockDone: (id: string) => void
  undoLabel: string
  undoVersion: number
  undo: () => void
  dismissUndo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  undoActionLabel: string
  redoActionLabel: string
  undoDirection: 'change' | 'undo' | 'redo'
  updateGoal: (scope: GoalScope, id: string, text: string) => void
  toggleGoal: (scope: GoalScope, id: string) => void
  deleteGoal: (scope: GoalScope, id: string) => void
  setGoalParent: (scope: 'month' | 'week', id: string, parentId: string) => void
  setWeekReview: (field: 'reviewWell' | 'reviewImprove', text: string, weekStart?: string) => void
  setMonthCapacity: (month: string, capacity: MonthCapacity | null) => void
  setWeekCapacity: (date: string, capacity: MonthCapacity | null) => void
  setHabitDetails: (id: string, patch: Partial<Pick<Habit, 'name' | 'categoryId' | 'durationMinutes' | 'preferredTime' | 'weekdays' | 'goalId'>>) => void
  applyHabitPlan: (items: HabitPlanItem[]) => void
  addDump: (text: string) => void
  updateDump: (id: string, text: string) => void
  setDumpPlace: (id: string, placeId: string | string[]) => void
  toggleDump: (id: string) => void
  deleteDump: (id: string) => void
  changePeriodPriorities: (scope: PriorityScope, date: string, update: (slots: PlannerPeriodPrioritySlots) => PlannerPeriodPrioritySlots) => void
  setPriorityText: (index: number, text: string) => void
  togglePriority: (index: number) => void
  completePeriodPriority: (scope: PriorityScope, date: string, index: number) => void
  reopenPriority: (scope: PriorityScopeAll, date: string, id: string) => void
  updatePriorityQueue: (scope: PriorityScopeAll, date: string, action: QueueAction) => void
  clearPriority: (index: number) => void
  promoteDump: (dumpId: string, slot?: number) => 'ok' | 'full' | 'already' | 'missing'
  placeOnTimeline: (payload: DragPayload, startMinutes?: number) => TimeBlock | null
  addBlock: (input: {
    title: string
    startMinutes: number
    durationMinutes: number
    color?: BlockColor
    priority?: boolean
    sourceKind?: 'dump' | 'priority'
    sourceId?: string
    categoryId?: string
    recurringId?: string
    placeId?: string
    allowOverlap?: boolean
    done?: boolean
    date?: string
  }) => TimeBlock | null
  updateBlock: (id: string, patch: Partial<TimeBlock>) => boolean
  deleteBlock: (id: string) => void
  toggleBlock: (id: string) => void
  toggleBlockOnDate: (targetDate: string, id: string) => void
  moveBlockToDay: (fromDate: string, blockId: string, toDate: string) => boolean
  enqueueDayPriorityItem: (date: string, item: PeriodPriority) => void
  removeQueuedDayPriorityItem: (id: string) => void
  updateSettings: (patch: Partial<Settings>) => void
  replaceData: (raw: unknown) => boolean
  restoreMissing: (entries: ItemEntry[]) => Promise<void>
  clearPlanner: (next: PlannerData) => void
  applySyncedData: (next: PlannerData) => void
  applyCloudGoalNumbers: (book: GoalNumberBook, uid: string) => void
  carryOver: () => number
  pendingPriorityDelete: { scope: PriorityScopeAll; date: string; id: string } | null
  resolvePriorityDelete: (choice: 'keep' | 'delete' | 'cancel') => void
}

const PlannerContext = createContext<PlannerContextValue | null>(null)

export function PlannerProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [data, setData] = useState<PlannerData>(defaultData)
  const [date, setDate] = useState(todayKey)
  const [view, setView] = useState<PlannerView>('day')
  const [nvidiaKey, setNvidiaKeyState] = useState('')
  const [undoLabel, setUndoLabel] = useState('')
  const [undoVersion, setUndoVersion] = useState(0)
  const dataRef = useRef(data)
  const dateRef = useRef(date)
  const undoRef = useRef(new UndoHistory())
  const pendingTermBasis = useRef<PlannerData | null>(null)
  const [termReconcileVersion, setTermReconcileVersion] = useState(0)
  const lastGroup = useRef<string | null>(null)
  const groupTimer = useRef(false)
  const coalesce = useRef<{ key: string; at: number } | null>(null)
  const [historyStatus, setHistoryStatus] = useState({ undo: '', redo: '', canUndo: false, canRedo: false })
  useEffect(() => {
    const history = undoRef.current
    const next = {
      undo: history.past.at(-1)?.label ?? '',
      redo: history.future.at(-1)?.label ?? '',
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
    }
    setHistoryStatus((old) => old.undo === next.undo && old.redo === next.redo && old.canUndo === next.canUndo && old.canRedo === next.canRedo ? old : next)
  }, [undoVersion, data])
  const [undoDirection, setUndoDirection] = useState<'change' | 'undo' | 'redo'>('change')
  const [pendingPriorityDelete, setPendingPriorityDelete] = useState<{ scope: PriorityScopeAll; date: string; id: string } | null>(null)
  const [pendingGoalDelete, setPendingGoalDelete] = useState<{ scope: GoalScope; id: string } | null>(null)

  useEffect(() => {
    dataRef.current = data
    dateRef.current = date
  }, [data, date])

  const commit = useCallback((next: PlannerData, incoming = false, reason?: string, label?: string) => {
    if (!checkClientVersion()) return
    const previous = dataRef.current
    const incomingMarked = incoming ? migratePriorityHierarchy(next) : stampNewPriorities(next, previous)
    const normalized = normalizePriorityPlanner(incoming ? incomingMarked : reconcileScheduledHabits(incomingMarked, previous), previous)
    const placesMigrated = migrateSubgoalTimeboxes(migrateTrips(migratePlaces(normalized)))
    const prepared = withTravel(placesMigrated, previous)
    const booked = incoming || reason === "undo" || reason === "auto" || reason === "import" || reason === "clear" || reason === "chat"
      ? prepared : syncBookedPeriods(previous, prepared)
    let synced = assignGoalNumbers(booked, previous.goalNumbers)

    if (incoming) {
      const book = reason === 'clear' ? undefined : mergeRecovery(previous.recovery, synced.recovery)
      synced = enforceTombstones(synced, book)
      if (reason === 'clear' && synced.recovery) {
        synced = { ...synced }
        delete synced.recovery
      }
    } else {
      synced = trackLocalChanges(previous, synced)
      // Incoming sync applies automatic priorities afterwards as a local change,
      // so those derived changes are uploaded to other devices.
      if (reason !== 'undo') {
        synced = trackAutoPriorityChanges(synced, syncAutoPriorities(synced, {
          previous,
          dates: [dateRef.current],
          trackManual: reason !== 'import',
        }))
        synced = syncDayPriorityBoxes(synced, [dateRef.current, todayKey()])
        synced = promoteQueuedDayPriorities(synced, dateRef.current)
      }
    }

    let termMessage: string | undefined
    const ownTermChange = label === 'Term plan applied' || label === 'Term plan removed'
    if (!incoming && !ownTermChange && (reason === undefined || reason.startsWith('review:'))) {
      const beforeTerm = synced
      const result = autoReallocateTerms(previous, synced)
      if (result.data !== synced) {
        synced = trackAutoPriorityChanges(beforeTerm, withTravel(result.data, beforeTerm))
        termMessage = result.message
      }
    } else if (!incoming && (reason === 'undo' || reason === 'auto')) {
      // Later callers pass the state before the merged change through the pending reference.
      const basis = reason === 'auto' ? (pendingTermBasis.current ?? synced) : previous
      if (reason === 'undo' || pendingTermBasis.current) {
        pendingTermBasis.current = null
        const beforeTerm = synced
        const result = autoReallocateTerms(basis, synced, new Date(), true)
        if (result.data !== synced) {
          synced = trackAutoPriorityChanges(beforeTerm, withTravel(result.data, beforeTerm))
          termMessage = result.message
        }
      }
    }

    const before = collectItems(previous)
    const after = collectItems(synced)
    let removed = false
    for (const [key, entry] of before) {
      if (!after.has(key) && !isGenerated(entry)) { removed = true; break }
    }
    const migrated = placesMigrated !== normalized || (incoming && incomingMarked !== next)
    if (reason === 'import') void takeSnapshot(previous, 'Before importing a backup')
    else if (reason === 'clear') void takeSnapshot(previous, 'Before clearing this device')
    else if (incoming && previous !== next) void takeSnapshot(previous, 'Before applying synced data')
    else if (removed) void takeSnapshot(previous, 'Before deleting items')
    else if (migrated) void takeSnapshot(previous, 'Before migration')

    const history = undoRef.current
    if (reason === 'clear') {
      history.clear()
      setUndoLabel('')
      lastGroup.current = null
    } else if (incoming || reason === 'auto' || reason === 'undo' || reason === 'chat') {
      lastGroup.current = null
    } else {
      const review = reason?.startsWith('review:') ? reason : null
      const merge = lastGroup.current === 'event' ||
        (review !== null && lastGroup.current === review) ||
        (review !== null && coalesce.current?.key === review && Date.now() - coalesce.current.at < 1500 && history.past.length > 0)
      const recorded = history.record(previous, synced, termMessage ?? label, merge)
      if (recorded) {
        setUndoLabel(history.past.at(-1)?.label ?? '')
        setUndoVersion((v) => v + 1)
        setUndoDirection('change')
        lastGroup.current = 'event'
        coalesce.current = review ? { key: review, at: Date.now() } : null
        if (!groupTimer.current) {
          groupTimer.current = true
          queueMicrotask(() => {
            lastGroup.current = null
            groupTimer.current = false
          })
        }
      }
    }
    if (incoming && reason !== 'clear') {
      if (!pendingTermBasis.current) pendingTermBasis.current = previous
    } else if (reason === 'clear' || reason === 'import' || ownTermChange) {
      pendingTermBasis.current = null
    }
    if (reason === 'auto' && (synced === previous || canonical(synced) === canonical(previous))) return
    dataRef.current = synced
    setData(synced)
  }, [])

  const commitUndoable = useCallback((next: PlannerData, label: string) => {
    const batch = ['Travel added', 'Journey updated', 'Journey deleted', 'Trip saved', 'Term plan applied', 'Term plan removed', 'AI breakdown applied', 'AI timebox applied', 'Missed boxes rescheduled', 'Habit plan applied', 'Restored dismissed'].includes(label)
    commit(next, false, undefined, batch || label.startsWith('Dismissed priorities restored') ? label : undefined)
  }, [commit])

  const travelHistory = useCallback((direction: 'undo' | 'redo') => {
    if (!checkClientVersion()) return
    const history = undoRef.current
    const from = direction === 'undo' ? history.past : history.future
    const to = direction === 'undo' ? history.future : history.past
    const entry = from.at(-1)
    if (!entry) return
    from.pop()
    to.push(entry)
    lastGroup.current = null
    coalesce.current = null
    void takeSnapshot(dataRef.current, direction === 'undo' ? 'Before undo' : 'Before redo')
    commit(applyHistory(dataRef.current, entry, direction), false, 'undo')
    setUndoLabel((direction === 'undo' ? 'Undone: ' : 'Redone: ') + entry.label)
    setUndoDirection(direction)
    setUndoVersion((v) => v + 1)
  }, [commit])

  const undo = useCallback(() => travelHistory('undo'), [travelHistory])
  const redo = useCallback(() => travelHistory('redo'), [travelHistory])

  const dismissUndo = useCallback(() => {
    setUndoLabel('')
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadPlanner().then((loaded) => {
      if (cancelled) return
      const withRecurring = promoteQueuedDayPriorities(syncDayPriorityBoxes(syncAutoPriorities(assignGoalNumbers(migrateSubgoalTimeboxes(withTravel(applyRecurring(loaded, todayKey())))), { dates: [dateRef.current] }), [dateRef.current, todayKey()]), dateRef.current)
      dataRef.current = withRecurring
      setData(withRecurring)
      setNvidiaKeyState(loadNvidiaKey())
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    setLatestDataReader(() => dataRef.current)
    let running = false
    let again = false
    const receive = async () => {
      if (running) { again = true; return }
      running = true
      try {
        do {
          again = false
          const before = dataRef.current
          const merged = await readOtherTabState(before)
          if (merged && checkClientVersion()) {
            if (dataRef.current === before) commit(merged, true)
            else {
              const latest = dataRef.current
              const now = Date.now()
              commit(mergeById(latest, merged, (side) => side === 'local' ? now + 1 : now, now), false, 'auto')
            }
          }
        } while (again)
      } finally {
        running = false
      }
    }
    onLocalMerge((merged) => { if (checkClientVersion()) commit(merged, true) })
    const off = subscribeTabs((message) => {
      if (message.type === 'saved') void receive()
    })
    const visible = () => { if (document.visibilityState === 'visible') void receive() }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('focus', visible)
    return () => {
      off()
      onLocalMerge(null)
      setLatestDataReader(null)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('focus', visible)
    }
  }, [ready, commit])

  useEffect(() => {
    if (!ready) return
    const timer = window.setTimeout(() => {
      void savePlanner(data)
    }, 180)
    const flush = () => {
      void savePlanner(dataRef.current)
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [data, ready])

  useEffect(() => {
    if (!ready) return
    let next = applyRecurring(dataRef.current, date)
    const dates = [date]
    if (view === 'week') {
      const start = weekStartKey(date)
      for (let i = 0; i < 7; i++) dates.push(addDays(start, i))
    } else if (view === 'month') {
      dates.push(...daysInMonth(monthKey(date)))
    }
    next = applyScheduledHabits(next, dates)
    if (next !== dataRef.current) commit(next, false, 'auto')
  }, [ready, date, view, data, commit])

  useEffect(() => {
    if (!ready || !checkClientVersion()) return
    const current = dataRef.current
    const next = syncAutoPriorities(current, { dates: [date] })
    if (next !== current) {
      // Apply priority changes first; term reconciliation follows on the next render
      // so the derived result is uploaded as a local change.
      const basis = pendingTermBasis.current
      pendingTermBasis.current = null
      commit(next, false, 'auto')
      pendingTermBasis.current = basis
      if (basis) setTermReconcileVersion((v) => v + 1)
    } else if (pendingTermBasis.current) {
      commit(current, false, 'auto')
    }
  }, [ready, date, data, commit, termReconcileVersion])

  const day = useMemo(() => getDay(data, date), [data, date])

  const setNvidiaKey = useCallback((key: string) => {
    saveNvidiaKey(key)
    setNvidiaKeyState(key.trim())
  }, [])
  const yearPage = useMemo(() => getYear(data, yearKey(date)), [data, date])
  const monthPage = useMemo(() => getMonth(data, monthKey(date)), [data, date])
  const weekPage = useMemo(() => getWeek(data, weekStartKey(date)), [data, date])

  const openMonth = useCallback((month: string) => {
    const today = todayKey()
    setDate(today.startsWith(month) ? today : `${month}-01`)
    setView('month')
  }, [])

  const openDay = useCallback((next: string) => {
    setDate(next)
    setView('day')
  }, [])

  const shiftPeriod = useCallback((amount: number) => {
    setDate((current) => shiftDateKey(current, view === 'habits' || view === 'stats' || view === 'travel' || view === 'timebox' ? 'day' : view, amount))
  }, [view])

  const goCurrent = useCallback(() => {
    setDate(todayKey())
  }, [])

  const mutateGoals = useCallback((scope: GoalScope, update: (goals: GoalItem[]) => GoalItem[]) => {
    const current = dataRef.current
    const anchor = dateRef.current
    if (scope === 'year') {
      const year = yearKey(anchor)
      const page = getYear(current, year)
      commit({ ...current, years: { ...current.years, [year]: { ...page, goals: update(page.goals) } } })
      return
    }
    if (scope === 'month') {
      const month = monthKey(anchor)
      const page = getMonth(current, month)
      commit({ ...current, months: { ...current.months, [month]: { ...page, goals: update(page.goals) } } })
      return
    }
    const weekStart = weekStartKey(anchor)
    const page = getWeek(current, weekStart)
    commit({ ...current, weeks: { ...current.weeks, [weekStart]: { ...page, goals: update(page.goals) } } })
  }, [commit])

  const addGoal = useCallback((scope: GoalScope, text: string, parentId?: string, categoryId?: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    mutateGoals(scope, (goals) => [
      ...goals,
      { id: uid(), text: trimmed, done: false, createdAt: Date.now(), ...(parentId ? { parentId } : {}), ...(categoryId ? { categoryId } : {}) },
    ])
  }, [mutateGoals])

  const setGoalCategory = useCallback((scope: GoalScope, id: string, categoryId: string) => {
    mutateGoals(scope, (goals) =>
      goals.map((goal) => {
        if (goal.id !== id) return goal
        if (!categoryId) {
          const next = { ...goal }
          delete next.categoryId
          return next
        }
        return { ...goal, categoryId }
      }),
    )
  }, [mutateGoals])

  const setItemPlace = useCallback((kind: GoalScope | 'habit', id: string, value: string | string[]) => {
    const ids = Array.isArray(value) ? value : value ? [value] : []
    const set = <T extends MultiPlaceItem & { id: string }>(item: T): T => item.id === id ? setPlaces(item, ids) : item
    if (kind === 'habit') {
      const current = dataRef.current
      let next: PlannerData = { ...current, habits: current.habits.map((h) => h.id === id ? { ...set(h), updatedAt: Date.now() } : h) }
      // Upcoming unfinished habit boxes follow the habit unless their chosen place is still available.
      const available = ids.length ? ids : resolver(next).habitPlaces(id)
      const days = { ...next.days }
      for (const [d, page] of Object.entries(days)) {
        if (d < todayKey()) continue
        if (page.blocks.some((b) => b.habitId === id && !b.done && b.placeId)) {
          days[d] = { ...page, blocks: page.blocks.map((b) => {
            if (b.habitId !== id || b.done || !b.placeId) return b
            if (available.length > 1 && available.includes(b.placeId)) return b
            const copy = { ...b }
            delete copy.placeId
            return copy
          }) }
        }
      }
      next = { ...next, days }
      commit(next)
    } else {
      mutateGoals(kind, (goals) => goals.map(set))
    }
  }, [commit, mutateGoals])

  const savePlaces = useCallback((input: PlaceBook | ((current: PlaceBook) => PlaceBook)) => {
    const current = dataRef.current
    const book = typeof input === 'function' ? input(current.places ?? emptyPlaces()) : input
    const kept = new Set(book.items.map((p) => p.id))
    const removed = new Set((current.places?.items ?? []).filter((p) => !kept.has(p.id)).map((p) => p.id))
    const deleted = [...new Set([...(current.places?.deleted ?? []), ...(book.deleted ?? []), ...removed])]
    const places: PlaceBook = {
      ...book,
      routes: book.routes.filter((r) => kept.has(r.from) && kept.has(r.to)),
      updatedAt: Math.max(Date.now(), (current.places?.updatedAt ?? 0) + 1),
      ...(deleted.length ? { deleted } : {}),
    }
    const clear = <T extends { placeId?: string }>(item: T): T => {
      if (!item.placeId || !removed.has(item.placeId)) return item
      const copy = { ...item }
      delete copy.placeId
      return copy
    }
    const clearMulti = <T extends MultiPlaceItem>(item: T): T => {
      const ids = ownPlaces(item)
      if (!ids.some((id) => removed.has(id))) return item
      return setPlaces(item, ids.filter((id) => !removed.has(id)))
    }
    const mapPages = <P extends { goals: GoalItem[]; priorities?: PlannerPeriodPrioritySlots }>(pages: Record<string, P>): Record<string, P> =>
      Object.fromEntries(Object.entries(pages).map(([k, p]) => [k, {
        ...p,
        goals: p.goals.map(clearMulti),
        ...(p.priorities ? { priorities: p.priorities.map((priority) => priority ? clearMulti(priority) : priority) as PlannerPeriodPrioritySlots } : {}),
        ...('donePriorities' in p && Array.isArray(p.donePriorities) ? { donePriorities: (p.donePriorities as PeriodPriority[]).map(clearMulti) } : {}),
        ...('priorityQueue' in p && Array.isArray(p.priorityQueue) ? { priorityQueue: (p.priorityQueue as PeriodPriority[]).map(clearMulti) } : {}),
        ...('priorityBacklog' in p && Array.isArray(p.priorityBacklog) ? { priorityBacklog: (p.priorityBacklog as PeriodPriority[]).map(clearMulti) } : {}),
      }]))
    let categories = current.categories
    if (book.items.length && !categories.some((c) => c.id === travelCategory(current))) {
      categories = [...categories, { id: TRAVEL_CATEGORY, name: 'Travel', color: 'ink' }]
    }
    let next: PlannerData = { ...current, places, categories }
    if (removed.size) {
      next = {
        ...next,
        years: mapPages(current.years),
        months: mapPages(current.months),
        weeks: mapPages(current.weeks),
        habits: current.habits.map(clearMulti),
        recurring: current.recurring.map(clear),
        days: Object.fromEntries(Object.entries(current.days).map(([k, p]) => [k, {
          ...p,
          blocks: p.blocks.map(clear),
          dump: p.dump.map(clearMulti),
          priorities: p.priorities.map((item) => item ? clearMulti(item) : null) as DayPage['priorities'],
          ...(p.priorityQueue ? { priorityQueue: p.priorityQueue.map(clearMulti) } : {}),
          ...(p.donePriorities ? { donePriorities: p.donePriorities.map(clearMulti) } : {}),
        }])),
      }
    }
    commit(next)
  }, [commit])

  const updateTravelData = useCallback((update: (data: PlannerData) => PlannerData, undoLabel?: string) => {
    const next = update(dataRef.current)
    if (undoLabel) commitUndoable(next, undoLabel)
    else commit(next)
  }, [commit, commitUndoable])

  const setGoalPriority = useCallback((scope: GoalScope, id: string, priority: GoalPriority) => {
    mutateGoals(scope, (goals) =>
      goals.map((goal) => {
        if (goal.id !== id) return goal
        if (priority === 'medium') {
          const next = { ...goal }
          delete next.priority
          return next
        }
        return { ...goal, priority }
      }),
    )
  }, [mutateGoals])

  const setGoalTargetMonth = useCallback((scope: GoalScope, id: string, targetMonth: string) => {
    mutateGoals(scope, (goals) =>
      goals.map((goal) => {
        if (goal.id !== id) return goal
        if (!targetMonth) {
          const next = { ...goal }
          delete next.targetMonth
          return next
        }
        return { ...goal, targetMonth }
      }),
    )
  }, [mutateGoals])

  const updateGoal = useCallback((scope: GoalScope, id: string, text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    mutateGoals(scope, (goals) => goals.map((goal) => (goal.id === id ? { ...goal, text: trimmed } : goal)))
  }, [mutateGoals])

  const toggleGoal = useCallback((scope: GoalScope, id: string) => {
    mutateGoals(scope, (goals) => goals.map((goal) => (goal.id === id ? { ...goal, done: !goal.done } : goal)))
  }, [mutateGoals])

  const deleteGoal = useCallback((scope: GoalScope, id: string) => {
    const summary = collectGoalDescendants(dataRef.current, id)
    if (summary.subGoals.length > 0) {
      setPendingGoalDelete({ scope, id })
      return
    }
    commitUndoable(deleteGoalWithChoice(dataRef.current, scope, id, 'delete'), 'Goal deleted')
  }, [commitUndoable])

  const resolveGoalDelete = useCallback((choice: 'delete' | 'keep' | 'cancel') => {
    if (!pendingGoalDelete) return
    const pending = pendingGoalDelete
    setPendingGoalDelete(null)
    if (choice === 'cancel') return
    commitUndoable(
      deleteGoalWithChoice(dataRef.current, pending.scope, pending.id, choice),
      choice === 'delete' ? 'Goal and sub-goals deleted' : 'Goal deleted (sub-goals kept)',
    )
  }, [pendingGoalDelete, commitUndoable])

  const setGoalParent = useCallback((scope: 'month' | 'week', id: string, parentId: string) => {
    mutateGoals(scope, (goals) =>
      goals.map((goal) => {
        if (goal.id !== id) return goal
        if (!parentId) {
          const next = { ...goal }
          delete next.parentId
          return next
        }
        return { ...goal, parentId }
      }),
    )
  }, [mutateGoals])

  const setMonthCapacity = useCallback((month: string, capacity: MonthCapacity | null) => {
    const current = dataRef.current
    const page = getMonth(current, month)
    const nextCapacity: MonthCapacity = capacity
      ? { hours: capacity.hours, ...(capacity.categories && Object.keys(capacity.categories).length ? { categories: capacity.categories } : {}), updatedAt: Date.now() }
      : { hours: 0, useDefault: true, updatedAt: Date.now() }
    commit({ ...current, months: { ...current.months, [month]: { ...page, capacity: nextCapacity } } })
  }, [commit])

  const setWeekCapacity = useCallback((date: string, capacity: MonthCapacity | null) => {
    const current = dataRef.current
    const key = weekStartKey(date)
    const page = getWeek(current, key)
    const nextCapacity: MonthCapacity = capacity
      ? { hours: capacity.hours, ...(capacity.categories && Object.keys(capacity.categories).length ? { categories: capacity.categories } : {}), updatedAt: Date.now() }
      : { hours: 0, useDefault: true, updatedAt: Date.now() }
    commit({ ...current, weeks: { ...current.weeks, [key]: { ...page, capacity: nextCapacity } } })
  }, [commit])

  const setHabitDetails = useCallback((id: string, patch: Partial<Pick<Habit, 'name' | 'categoryId' | 'durationMinutes' | 'preferredTime' | 'weekdays' | 'goalId'>>) => {
    const current = dataRef.current
    commit({
      ...current,
      habits: current.habits.map((habit) => {
        if (habit.id !== id) return habit
        const next: Habit = { ...habit, ...patch, updatedAt: Date.now() }
        for (const key of Object.keys(next) as Array<keyof Habit>) {
          if (next[key] === undefined) delete next[key]
        }
        return next
      }),
    })
  }, [commit])

  const applyHabitPlan = useCallback((items: HabitPlanItem[]) => {
    const current = dataRef.current
    const habits = current.habits.map((habit) => ({ ...habit }))
    let changed = 0
    for (const item of items) {
      if (!item.include || !item.name.trim()) continue
      const base: Habit = {
        id: item.habitId ?? uid(),
        name: item.name.trim(),
        durationMinutes: item.durationMinutes,
        ...(item.categoryId ? { categoryId: item.categoryId } : {}),
        ...(item.preferredTime ? { preferredTime: item.preferredTime } : {}),
        ...(item.weekdays ? { weekdays: item.weekdays } : {}),
        ...(item.goalId ? { goalId: item.goalId } : {}),
        ...placeFields(ownPlaces(item)),
        updatedAt: Date.now(),
      }
      if (item.habitId) {
        const index = habits.findIndex((habit) => habit.id === item.habitId)
        if (index < 0) continue
        const previousPlaces = ownPlaces(habits[index]!)
        const places = 'placeId' in item || 'placeIds' in item ? ownPlaces(item) : previousPlaces
        habits[index] = setPlaces(base, places)
      } else {
        if (habits.some((habit) => habit.name.trim().toLowerCase() === base.name.toLowerCase())) continue
        habits.push(base)
      }
      changed += 1
    }
    if (changed) commitUndoable({ ...current, habits }, 'Habit plan applied')
  }, [commitUndoable])

  const setWeekReview = useCallback((field: 'reviewWell' | 'reviewImprove', text: string, forWeek?: string) => {
    const current = dataRef.current
    const weekStart = forWeek ?? weekStartKey(dateRef.current)
    const page = getWeek(current, weekStart)
    commit({
      ...current,
      weeks: { ...current.weeks, [weekStart]: { ...page, [field]: text } },
    }, false, 'review:' + weekStart + ':' + field)
  }, [commit])

  const addDump = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: [...page.dump, { id: uid(), text: trimmed, done: false }],
      })),
    )
  }, [commit])

  const updateDump = useCallback((id: string, text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: page.dump.map((item) => (item.id === id ? { ...item, text: trimmed } : item)),
        priorities: page.priorities.map((priority) =>
          priority?.dumpId === id ? { ...priority, text: trimmed } : priority,
        ) as DayPage['priorities'],
        ...(page.priorityQueue ? { priorityQueue: page.priorityQueue.map((p) => p.dumpId === id ? { ...p, text: trimmed } : p) } : {}),
        blocks: page.blocks.map((block) =>
          block.sourceKind === 'dump' && block.sourceId === id ? { ...block, title: trimmed } : block,
        ),
      })),
    )
  }, [commit])

  const setDumpPlace = useCallback((id: string, value: string | string[]) => {
    const current = dataRef.current
    const date = dateRef.current
    const page = getDay(current, date)
    const item = page.dump.find((entry) => entry.id === id)
    if (!item) return
    const ids = Array.isArray(value) ? value : value ? [value] : []
    const updated = setPlaces(item, ids)
    const previous = dumpPlaces(current, item)
    const resolvedPlaces = dumpPlaces(current, updated)
    const priorityIds = new Set(rankedPriorities(page).flatMap((p) => p?.dumpId === id ? [p.id] : []))
    commit(withDay(current, date, (d) => ({
      ...d,
      dump: d.dump.map((entry) => entry.id === id ? updated : entry),
      blocks: d.blocks.map((block) => {
        const linked = (block.sourceKind === 'dump' && block.sourceId === id) ||
          (block.sourceKind === 'priority' && !!block.sourceId && priorityIds.has(block.sourceId))
        if (!linked || block.done || (block.placeId && !previous.includes(block.placeId))) return block
        const copy = { ...block }
        const resolved = block.placeId && resolvedPlaces.includes(block.placeId) && previous.length > 1
          ? block.placeId
          : choosePlaceAt(current, resolvedPlaces, date, block.startMinutes, block.durationMinutes)
        if (resolved) copy.placeId = resolved
        else delete copy.placeId
        return copy
      }),
    })))
  }, [commit])

  const toggleDump = useCallback((id: string) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: page.dump.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
      })),
    )
  }, [commit])

  const deleteDump = useCallback((id: string) => {
    commitUndoable(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: page.dump.filter((item) => item.id !== id),
        priorities: page.priorities.map((priority) =>
          priority?.dumpId === id ? { ...priority, dumpId: undefined } : priority,
        ) as DayPage['priorities'],
        ...(page.priorityQueue ? { priorityQueue: page.priorityQueue.map((p) => p.dumpId === id ? { ...p, dumpId: undefined } : p) } : {}),
      })),
      'Item deleted',
    )
  }, [commitUndoable])

  const setPriorityText = useCallback((index: number, text: string) => {
    const current = dataRef.current
    const date = dateRef.current
    const existing = rankedPriorities(getDay(current, date))[index]
    const trimmed = text.trim()
    if (!trimmed) {
      if (existing) {
        const n = findPriority(current, 'day', date, existing.id)
        if (n && childrenOf(current, n).length) setPendingPriorityDelete({ scope: 'day', date, id: existing.id })
        else commitUndoable(applyQueueAction(current, 'day', date, { type: 'remove', id: existing.id }), 'Priority removed')
      }
      return
    }
    commit(applyQueueAction(current, 'day', date, {
      type: 'save',
      item: existing ? { ...existing, text: trimmed } : { id: uid(), text: trimmed, done: false },
    }))
  }, [commit, commitUndoable])

  const togglePriority = useCallback((index: number) => {
    const current = dataRef.current
    const date = dateRef.current
    const priority = rankedPriorities(getDay(current, date))[index]
    if (!priority) return
    commitUndoable(completeRankedPriority(current, 'day', date, priority.id), 'Moved to Done: ' + priority.text)
  }, [commitUndoable])

  const completePeriodPriority = useCallback((scope: PriorityScopeAll, date: string, index: number) => {
    const current = dataRef.current
    const page = priorityPage(current, scope, date)
    const priority = rankedPriorities(page)[index]
    if (!priority) return
    commitUndoable(completeRankedPriority(current, scope, date, priority.id), 'Moved to Done: ' + priority.text)
  }, [commitUndoable])

  const reopenPriority = useCallback((scope: PriorityScopeAll, date: string, id: string) => {
    const result = restorePriority(dataRef.current, scope, date, id)
    if (result.destination === 'missing') return
    let next = result.data
    if (scope === 'day') {
      next = withDay(next, date, (page) => ({
        ...page,
        blocks: page.blocks.map((b) =>
          b.sourceKind === 'priority' && b.sourceId === id && b.done
            ? applyDoneToAutoBox(b, date, false)
            : b,
        ),
      }))
    }
    commitUndoable(next, 'Priority and previous order restored')
  }, [commitUndoable])

  const updatePriorityQueue = useCallback((scope: PriorityScopeAll, date: string, action: QueueAction) => {
    const current = dataRef.current
    if (action.type === 'remove') {
      const n = findPriority(current, scope, date, action.id)
      if (n && childrenOf(current, n).length) {
        setPendingPriorityDelete({ scope, date, id: action.id })
        return
      }
    }
    let next = applyQueueAction(current, scope, date, action)
    if (next === current) return
    if (action.type === 'complete' && scope === 'day') {
      const now = new Date()
      next = withDay(next, date, (page) => ({
        ...page,
        blocks: page.blocks.map((b) =>
          b.sourceKind === 'priority' && b.sourceId === action.id && !b.done
            ? applyDoneToAutoBox(b, date, true, now)
            : b,
        ),
      }))
    }
    if (action.type === 'move' || action.type === 'swap') commitUndoable(next, 'Priority order changed')
    else if (action.type === 'remove') commitUndoable(next, 'Priority removed')
    else if (action.type === 'complete') {
      const item = rankedPriorities(priorityPage(current, scope, date)).find((p) => p.id === action.id)
      commitUndoable(next, 'Moved to Done: ' + (item?.text ?? 'priority'))
    } else commit(next)
  }, [commit, commitUndoable])

  const changePeriodPriorities = useCallback((scope: PriorityScope, anchor: string, update: (slots: PlannerPeriodPrioritySlots) => PlannerPeriodPrioritySlots) => {
    const current = dataRef.current
    commit(setPeriodPriorities(current, scope, anchor, update(getPeriodPriorities(current, scope, anchor))))
  }, [commit])

  const clearPriority = useCallback((index: number) => {
    const current = dataRef.current
    const date = dateRef.current
    const item = rankedPriorities(getDay(current, date))[index]
    if (!item) return
    const n = findPriority(current, 'day', date, item.id)
    if (n && childrenOf(current, n).length) {
      setPendingPriorityDelete({ scope: 'day', date, id: item.id })
      return
    }
    commitUndoable(applyQueueAction(current, 'day', date, { type: 'remove', id: item.id }), 'Priority cleared')
  }, [commitUndoable])

  const promoteDump = useCallback((dumpId: string, slot?: number) => {
    const current = dataRef.current
    const page = getDay(current, dateRef.current)
    const item = page.dump.find((entry) => entry.id === dumpId)
    if (!item) return 'missing'
    const all = rankedPriorities(page)
    if (all.some((priority) => priority.dumpId === dumpId)) return 'already'
    const target = slot ?? all.length
    const count = topPriorityCount(current, 'day')
    if (target < 0 || target >= count || target > all.length || (slot !== undefined && all[target])) return 'full'
    if (all.length >= count && target >= count) return 'full'
    commit(applyQueueAction(current, 'day', dateRef.current, {
      type: 'save',
      item: { id: uid(), text: item.text, done: item.done, dumpId: item.id },
    }))
    return 'ok'
  }, [commit])

  const addBlock = useCallback((input: {
    title: string
    startMinutes: number
    durationMinutes: number
    color?: BlockColor
    priority?: boolean
    sourceKind?: 'dump' | 'priority'
    sourceId?: string
    categoryId?: string
    recurringId?: string
    placeId?: string
    allowOverlap?: boolean
    done?: boolean
    date?: string
  }) => {
    const current = dataRef.current
    const targetDate = input.date ?? dateRef.current
    const page = getDay(current, targetDate)
    const durationMinutes = Math.max(SLOT_MINUTES, input.durationMinutes)
    const candidate = { startMinutes: input.startMinutes, durationMinutes }
    if (input.allowOverlap) {
      if (input.startMinutes < 0 || input.startMinutes + durationMinutes > 1440) return null
    } else if (
      input.startMinutes < current.settings.dayStartMinutes ||
      input.startMinutes + durationMinutes > current.settings.dayEndMinutes ||
      !canPlace(plainBlocks(page.blocks), candidate)
    ) {
      return null
    }
    const created: TimeBlock = {
      id: uid(),
      title: input.title.trim() || 'Time box',
      startMinutes: input.startMinutes,
      durationMinutes,
      color: input.color ?? nextColor(page.blocks),
      done: Boolean(input.done),
      priority: Boolean(input.priority),
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      categoryId: input.categoryId,
      recurringId: input.recurringId,
      ...(input.placeId ? { placeId: input.placeId } : {}),
    }
    commit(
      withDay(current, targetDate, (dayPage) => ({
        ...dayPage,
        blocks: [...dayPage.blocks, created],
      })),
    )
    return created
  }, [commit])

  const placeOnTimeline = useCallback((payload: DragPayload, startMinutes?: number) => {
    const current = dataRef.current
    const page = getDay(current, dateRef.current)
    const preferred =
      startMinutes ??
      (dateRef.current === todayKey()
        ? Math.max(current.settings.dayStartMinutes, Math.ceil(nowMinutes() / SLOT_MINUTES) * SLOT_MINUTES)
        : current.settings.dayStartMinutes)
    const hourStart = findFreeStart(current.settings, plainBlocks(page.blocks), 60, preferred)
    const halfStart = hourStart ?? findFreeStart(current.settings, plainBlocks(page.blocks), SLOT_MINUTES, preferred)
    if (halfStart === null) return null
    const dumpId = payload.kind === 'dump' ? payload.id : rankedPriorities(page).find((p) => p?.id === payload.id)?.dumpId
    const sourceDump = page.dump.find((item) => item.id === dumpId)
    const sourcePlace = sourceDump ? choosePlaceAt(current, dumpPlaces(current, sourceDump), dateRef.current, halfStart, hourStart === null ? SLOT_MINUTES : 60) : undefined
    return addBlock({
      title: payload.text,
      ...(sourcePlace ? { placeId: sourcePlace } : {}),
      startMinutes: halfStart,
      durationMinutes: hourStart === null ? SLOT_MINUTES : 60,
      priority: payload.priority,
      sourceKind: payload.kind,
      sourceId: payload.id,
      color: payload.priority ? 'ochre' : undefined,
    })
  }, [addBlock])

  const updateBlock = useCallback((id: string, patch: Partial<TimeBlock>) => {
    const current = dataRef.current
    const page = getDay(current, dateRef.current)
    const existing = page.blocks.find((block) => block.id === id)
    if (!existing) return false
    if (isAutoTravel(existing)) {
      // Automatic travel follows its neighbouring boxes; only completion can be changed here.
      if (Object.keys(patch).some((k) => k !== 'done')) return false
    }
    if (existing.journey) {
      // Linked journeys are edited as a whole through the journey editor.
      return false
    }
    const safePatch = patch.goalId ? { ...patch, goalId: rootGoalId(current, patch.goalId) } : patch
    const next = { ...existing, ...safePatch, id: existing.id }
    if (existing.autoHabit && Object.keys(patch).some((key) => {
      const k = key as keyof TimeBlock
      return k !== 'done' && next[k] !== existing[k]
    })) delete next.autoHabit
    for (const key of Object.keys(next) as Array<keyof TimeBlock>) {
      if (next[key] === undefined) delete next[key]
    }
    next.title = next.title.trim() || existing.title
    next.durationMinutes = existing.travel ? Math.max(1, next.durationMinutes) : Math.max(SLOT_MINUTES, next.durationMinutes)
    const sameTime = next.startMinutes === existing.startMinutes && next.durationMinutes === existing.durationMinutes
    if (!sameTime && isAutoPriorityBox(existing)) {
      next.autoPriorityMoved = true
    }
    // Renaming or recategorising an existing box must work even if day hours changed later.
    if (
      !sameTime && (
        next.startMinutes < current.settings.dayStartMinutes ||
        next.startMinutes + next.durationMinutes > current.settings.dayEndMinutes ||
        !canPlace(existing.travel ? page.blocks : plainBlocks(page.blocks), next, id)
      )
    ) {
      return false
    }
    commit(
      withDay(current, dateRef.current, (dayPage) => ({
        ...dayPage,
        blocks: dayPage.blocks.map((block) => (block.id === id ? next : block)),
      })),
    )
    return true
  }, [commit])

  const deleteBlock = useCallback((id: string) => {
    const linked = getDay(dataRef.current, dateRef.current).blocks.find((block) => block.id === id)
    if (linked?.journey) {
      commitUndoable(deleteJourney(dataRef.current, id), 'Journey deleted')
      return
    }
    commitUndoable(
      withDay(dataRef.current, dateRef.current, (page) => {
        const existing = page.blocks.find((block) => block.id === id)
        const skipped = [...(page.skippedRecurring ?? [])]
        if (existing?.recurringId && !skipped.includes(existing.recurringId)) skipped.push(existing.recurringId)
        return {
          ...page,
          ...(existing?.habitId ? { skippedHabits: [...new Set([...(page.skippedHabits ?? []), existing.habitId])] } : {}),
          blocks: page.blocks.filter((block) => block.id !== id),
          skippedRecurring: skipped,
        }
      }),
      'Time box deleted',
    )
  }, [commitUndoable])

  const setBlockDoneOnDate = useCallback((targetDate: string, id: string, onlyDone: boolean) => {
    const current = dataRef.current
    const date = targetDate
    const block = getDay(current, date).blocks.find((item) => item.id === id)
    if (!block) return
    const done = onlyDone ? true : !block.done
    if (block.journey) {
      commitUndoable(setJourneyDone(current, block, done), done ? 'Journey marked done' : 'Journey marked not done')
      return
    }
    const now = new Date()
    let next = withDay(current, date, (page) => ({
      ...page,
      blocks: page.blocks.map((item) => (item.id === id ? applyDoneToAutoBox(item, date, done, now) : item)),
    }))
    if (block.habitId && next.habits.some((habit) => habit.id === block.habitId)) {
      const existing = next.habitLog[date] ?? []
      const logged = done
        ? (existing.includes(block.habitId) ? existing : [...existing, block.habitId])
        : existing.filter((id) => id !== block.habitId)
      next = { ...next, habitLog: { ...next.habitLog, [date]: logged } }
      next = withDay(next, date, (page) => ({
        ...page,
        blocks: page.blocks.map((item) => item.habitId === block.habitId ? { ...item, done } : item),
      }))
    }
    if (block.sourceKind === 'priority' && block.sourceId) {
      if (done) {
        next = applyQueueAction(next, 'day', date, { type: 'complete', id: block.sourceId })
      } else {
        const restored = restorePriority(next, 'day', date, block.sourceId)
        if (restored.destination !== 'missing') next = restored.data
      }
    } else if (block.sourceKind === 'dump' && block.sourceId) {
      const dumpId = block.sourceId
      next = withDay(next, date, (page) => ({
        ...page,
        dump: page.dump.map((item) => (item.id === dumpId ? { ...item, done } : item)),
      }))
    }
    commit(next)
  }, [commit])

  const markBlockDone = useCallback((id: string) => setBlockDoneOnDate(dateRef.current, id, true), [setBlockDoneOnDate])
  const toggleBlock = useCallback((id: string) => setBlockDoneOnDate(dateRef.current, id, false), [setBlockDoneOnDate])
  const toggleBlockOnDate = useCallback((targetDate: string, id: string) => setBlockDoneOnDate(targetDate, id, false), [setBlockDoneOnDate])

  const moveBlockToDay = useCallback((fromDate: string, blockId: string, toDate: string): boolean => {
    if (!fromDate || !toDate || fromDate === toDate) return false
    const current = dataRef.current
    const fromDay = getDay(current, fromDate)
    const block = fromDay.blocks.find((b) => b.id === blockId)
    if (!block || block.travel || block.journey) return false
    const toDay = getDay(current, toDate)
    let targetStart = block.startMinutes
    const occupied = toDay.blocks.filter((b) => !b.travel)
    if (!canPlace(occupied, { startMinutes: targetStart, durationMinutes: block.durationMinutes })) {
      let found: number | null = null
      for (let m = current.settings.dayStartMinutes; m + block.durationMinutes <= current.settings.dayEndMinutes; m += SLOT_MINUTES) {
        if (canPlace(occupied, { startMinutes: m, durationMinutes: block.durationMinutes })) { found = m; break }
      }
      if (found === null) return false
      targetStart = found
    }
    let nextState = current
    let moved: TimeBlock = { ...block, startMinutes: targetStart }
    if (isAutoPriorityBox(block)) {
      const srcId = block.sourceKind === 'priority' ? block.sourceId : undefined
      const srcPriority = srcId
        ? [...fromDay.priorities, ...(fromDay.priorityQueue ?? [])].find((p) => p?.id === srcId)
        : undefined
      if (srcPriority && srcId) {
        // Move the linked priority to toDate so toDate's auto-boxer keeps the moved box and fromDate does not recreate it.
        nextState = applyQueueAction(nextState, 'day', fromDate, { type: 'remove', id: srcId })
        nextState = applyQueueAction(nextState, 'day', toDate, { type: 'save', item: srcPriority })
        moved = {
          ...moved,
          id: dayPriorityBoxId(toDate, srcId),
          autoPriorityBox: true,
          autoPriorityMoved: true,
        }
      } else {
        // Detach as a normal manual block so syncDayPriorityBoxes on toDate never deletes it.
        const detached: TimeBlock = { ...moved, id: uid() }
        delete detached.autoPriorityBox
        delete detached.autoPriorityMoved
        moved = detached
      }
    }
    const updatedFrom = getDay(nextState, fromDate)
    const updatedTo = getDay(nextState, toDate)
    commitUndoable(
      {
        ...nextState,
        days: {
          ...nextState.days,
          [fromDate]: { ...updatedFrom, blocks: updatedFrom.blocks.filter((b) => b.id !== blockId) },
          [toDate]: { ...updatedTo, blocks: [...updatedTo.blocks.filter((b) => b.id !== moved.id), moved].sort((a, b) => a.startMinutes - b.startMinutes) },
        },
      },
      'Box moved to ' + toDate,
    )
    return true
  }, [commitUndoable])

  const enqueueDayPriorityItem = useCallback((d: string, item: PeriodPriority) => {
    commitUndoable(enqueueDayPriority(dataRef.current, d, item), 'Moved to Queue')
  }, [commitUndoable])

  const removeQueuedDayPriorityItem = useCallback((id: string) => {
    commitUndoable(removeQueuedDayPriority(dataRef.current, id), 'Removed from Queue')
  }, [commitUndoable])

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const current = dataRef.current
    const settings = { ...current.settings, ...patch }
    if (settings.dayEndMinutes <= settings.dayStartMinutes) return
    commit({ ...current, settings })
  }, [commit])

  const replaceData = useCallback((raw: unknown) => {
    const parsed = sanitizePlanner(raw)
    if (!parsed) return false
    commit(parsed, false, 'import', 'Imported backup')
    return true
  }, [commit])

  const restoreMissing = useCallback(async (entries: ItemEntry[]) => {
    await takeSnapshot(dataRef.current, 'Before restoring items')
    await flushSnapshots()
    commit(restoreEntries(dataRef.current, entries), false, undefined, 'Restored missing items')
  }, [commit])

  const clearPlanner = useCallback((next: PlannerData) => {
    commit(next, true, 'clear')
  }, [commit])

  const applyCloudGoalNumbers = useCallback((book: GoalNumberBook, uid: string) => {
    const next = applyCloudGoalNumberBook(dataRef.current, book, uid)
    if (next === dataRef.current) return
    dataRef.current = next
    setData(next)
  }, [])

  const applySyncedData = useCallback((next: PlannerData) => {
    commit(next, true)
  }, [commit])

  const carryOver = useCallback(() => {
    const result = carryUnfinished(dataRef.current, dateRef.current)
    commit(result.data)
    return result.copied
  }, [commit])

  const addHabit = useCallback((name: string, categoryId?: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const current = dataRef.current
    const habit: Habit = { id: uid(), name: trimmed, ...(categoryId ? { categoryId } : {}) }
    commit({ ...current, habits: [...current.habits, habit] })
  }, [commit])

  const updateHabit = useCallback((id: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const current = dataRef.current
    commit({ ...current, habits: current.habits.map((habit) => (habit.id === id ? { ...habit, name: trimmed, updatedAt: Date.now() } : habit)) })
  }, [commit])

  const deleteHabit = useCallback((id: string) => {
    const current = dataRef.current
    const habitLog: Record<string, string[]> = {}
    for (const [date, ids] of Object.entries(current.habitLog)) {
      habitLog[date] = ids.filter((habitId) => habitId !== id)
    }
    commitUndoable({ ...current, habits: current.habits.filter((habit) => habit.id !== id), habitLog }, 'Habit deleted')
  }, [commitUndoable])

  const toggleHabit = useCallback((habitId: string, date = dateRef.current) => {
    const current = dataRef.current
    const existing = current.habitLog[date] ?? []
    const done = !existing.includes(habitId)
    const next = done ? [...existing, habitId] : existing.filter((id) => id !== habitId)
    const page = current.days[date]
    const days = page && page.blocks.some((b) => b.habitId === habitId && b.done !== done)
      ? { ...current.days, [date]: { ...page, blocks: page.blocks.map((b) => b.habitId === habitId ? { ...b, done } : b) } }
      : current.days
    commit({ ...current, days, habitLog: { ...current.habitLog, [date]: next } })
  }, [commit])

  const addCategory = useCallback((name: string, color: BlockColor) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const current = dataRef.current
    const category: Category = { id: uid(), name: trimmed, color }
    commit({ ...current, categories: [...current.categories, category] })
  }, [commit])

  const updateCategoryColor = useCallback((id: string, color: BlockColor) => {
    const current = dataRef.current
    commitUndoable(
      {
        ...current,
        categories: current.categories.map((c) => (c.id === id ? { ...c, color } : c)),
      },
      'Category colour updated',
    )
  }, [commitUndoable])

  const deleteCategory = useCallback((id: string) => {
    const current = dataRef.current
    if (current.categories.length <= 1) return
    commitUndoable(
      {
        ...current,
        categories: current.categories.filter((category) => category.id !== id),
      },
      'Category deleted',
    )
  }, [commitUndoable])

  const addRecurring = useCallback((box: Omit<RecurringBox, 'id'>) => {
    const current = dataRef.current
    const created = { ...box, id: uid(), title: box.title.trim() || 'Repeating box', createdOn: todayKey() }
    commit(applyRecurring({ ...current, recurring: [...current.recurring, created] }, dateRef.current))
  }, [commit])

  const deleteRecurring = useCallback((id: string) => {
    const current = dataRef.current
    commitUndoable({ ...current, recurring: current.recurring.filter((box) => box.id !== id) }, 'Repeating box removed')
  }, [commitUndoable])

  const applyDayPlan = useCallback((draft: DayPlanDraft) => {
    const current = dataRef.current
    const date = dateRef.current
    let next = withDay(current, date, (page) => {
      const priorities = [...page.priorities] as DayPage['priorities']
      draft.priorities.forEach((text, index) => {
        const trimmed = text.trim()
        if (!trimmed || priorities[index]) return
        priorities[index] = { id: uid(), text: trimmed, done: false }
      })
      return { ...page, priorities }
    })
    const dailyLedger = new CapacityLedger(next)
    for (const block of [...draft.blocks].sort((a, b) => Number(!!b.habitId) - Number(!!a.habitId))) {
      if (isSkipDay(next, date) || isPastTime(date, block.startMinutes)) continue
      next = materializeRecurring(next, date)
      const page = getDay(next, date)
      const durationMinutes = Math.max(30, block.durationMinutes)
      const dailyMonth = monthKey(date)
      if (block.habitId && page.blocks.some((item) => item.habitId === block.habitId)) continue
      if (!block.habitId && dailyLedger.available(dailyMonth, block.categoryId) < durationMinutes) continue
      if (
        block.startMinutes < next.settings.dayStartMinutes ||
        block.startMinutes + durationMinutes > next.settings.dayEndMinutes ||
        !canPlace(plainBlocks(page.blocks), { startMinutes: block.startMinutes, durationMinutes })
      ) {
        continue
      }
      const category = next.categories.find((item) => item.id === block.categoryId)
      if (!block.habitId) dailyLedger.add(dailyMonth, block.categoryId, durationMinutes)
      next = withDay(next, date, (dayPage) => ({
        ...dayPage,
        blocks: [
          ...dayPage.blocks,
          {
            id: uid(),
            title: block.title.trim() || 'Time box',
            startMinutes: block.startMinutes,
            durationMinutes,
            color: category?.color ?? (block.habitId ? 'teal' : 'sage'),
            done: false,
            priority: false,
            categoryId: block.categoryId,
            ...(block.habitId ? { habitId: block.habitId } : {}),
            ...(block.placeId && !tripOn(next, date) ? { placeId: block.placeId } : {}),
            ...(tripOn(next, date) ? { portable: true } : {}),
          },
        ],
      }))
    }
    commit(next)
  }, [commit])

  const applyGoalBreakdown = useCallback((draft: BreakdownDraft) => {
    const items = draft.items.filter((item) => item.include && item.text.trim())
    const skipped: ApplySkipped[] = draft.items.filter((item) => !item.include || !item.text.trim()).map((item) => ({
      text: item.text.trim() || 'Untitled sub-goal', reason: item.include ? 'the text is empty' : 'not selected in the preview',
    }))
    const destinations: Destination[] = []
    const record = (destination: Destination) => { destinations.push(destination); added += 1 }
    if (items.length === 0) {
      publishApplyResult({ kind: 'breakdown', added: 0, destinations: [], skipped })
      return 0
    }
    let next = dataRef.current
    const parent = draft.parent
    let added = 0
    const itemPlaces = (item: BreakdownDraft['items'][number]) => {
      const r = resolver(next)
      const own = r.validPlaces(item)
      if (own.length) return own
      const inherited = r.goalPlaces(parent.id)
      return inherited.length ? inherited : r.goalPlaces(parent.parentId).length ? r.goalPlaces(parent.parentId) : ownPlaces(parent).filter((id) => r.valid(id))
    }
    const make = (item: BreakdownDraft['items'][number]): GoalItem => ({
      id: uid(),
      text: item.text.trim(),
      done: false,
      parentId: parent.id,
      ...placeFields(itemPlaces(item)),
      ...(parent.categoryId ? { categoryId: parent.categoryId } : {}),
      ...(parent.priority && parent.priority !== 'medium' ? { priority: parent.priority } : {}),
      ...(item.estimatedHours > 0 ? { estimatedHours: item.estimatedHours } : {}),
      ...(draft.scope === 'year' && item.target ? { targetMonth: item.target } : {}),
    })
    if (draft.scope === 'year') {
      const months = { ...next.months }
      for (const item of items) {
        const month = item.target || monthKey(draft.anchor)
        const page = months[month] ?? { month, goals: [] }
        if (page.goals.some((goal) => goal.parentId === parent.id && goal.text.trim().toLowerCase() === item.text.trim().toLowerCase())) {
          skipped.push({ text: item.text.trim(), reason: 'already exists under this parent in ' + periodLabel({ scope: 'month', key: month }) })
          continue
        }
        months[month] = { ...page, goals: [...page.goals, make(item)] }
        record({ scope: 'month', key: month })
      }
      next = { ...next, months }
    } else if (draft.scope === 'month' || draft.destination === 'week') {
      const weeks = { ...next.weeks }
      const fallback = weekStartKey(draft.anchor)
      for (const item of items) {
        const weekStart = item.target && /^\d{4}-\d{2}-\d{2}$/.test(item.target) ? weekStartKey(item.target) : fallback
        const page = weeks[weekStart] ?? { weekStart, goals: [], reviewWell: '', reviewImprove: '' }
        if (page.goals.some((goal) => goal.parentId === parent.id && goal.text.trim().toLowerCase() === item.text.trim().toLowerCase())) {
          skipped.push({ text: item.text.trim(), reason: 'already exists under this parent in ' + periodLabel({ scope: 'week', key: weekStart }) })
          continue
        }
        weeks[weekStart] = { ...page, goals: [...page.goals, make(item)] }
        record({ scope: 'week', key: weekStart })
      }
      next = { ...next, weeks }
    } else {
      const day = dateRef.current
      const page = getDay(next, day)
      const fresh: typeof items = []
      for (const item of items) {
        const same = (entry: { text: string }) => entry.text.trim().toLowerCase() === item.text.trim().toLowerCase()
        if (page.dump.some(same) || fresh.some(same)) skipped.push({ text: item.text.trim(), reason: 'already exists in the brain dump for ' + day + ' or earlier in this preview' })
        else fresh.push(item)
      }
      next = withDay(next, day, (dayPage) => ({
        ...dayPage,
        dump: [...dayPage.dump, ...fresh.map((item) => ({ id: uid(), text: item.text.trim(), done: false, parentId: parent.id, ...placeFields(resolver(next).validPlaces(item)) }))],
      }))
      for (const _item of fresh) record({ scope: 'day', key: day, dump: true })
    }
    // Store the parent's estimated hours as the sum of its sub-goals when it has none yet.
    const totalHours = items.reduce((sum, item) => sum + item.estimatedHours, 0)
    if (!parent.estimatedHours && totalHours > 0) {
      const patch = (goals: GoalItem[]) => goals.map((goal) => (goal.id === parent.id ? { ...goal, estimatedHours: Math.round(totalHours * 2) / 2 } : goal))
      next = {
        ...next,
        years: Object.fromEntries(Object.entries(next.years).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
        months: Object.fromEntries(Object.entries(next.months).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
        weeks: Object.fromEntries(Object.entries(next.weeks).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
      }
    }
    if (added) commitUndoable(next, 'AI breakdown applied')
    publishApplyResult({ kind: 'breakdown', added, destinations: uniqueDestinations(destinations), skipped })
    return added
  }, [commitUndoable])

  const appendGoalChat = useCallback((goalId: string, messages: GoalChatMessage[]) => {
    if (messages.length === 0) return
    const patch = (goals: GoalItem[]) =>
      goals.map((goal) => (goal.id === goalId ? { ...goal, chat: [...(goal.chat ?? []), ...messages].slice(-50) } : goal))
    const current = dataRef.current
    commit({
      ...current,
      years: Object.fromEntries(Object.entries(current.years).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
      months: Object.fromEntries(Object.entries(current.months).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
      weeks: Object.fromEntries(Object.entries(current.weeks).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
    })
  }, [commit])

  const saveWeeklyReview = useCallback((weekStart: string, review: WeeklyReview) => {
    const current = dataRef.current
    const page = current.weeks[weekStart] ?? { weekStart, goals: [], reviewWell: '', reviewImprove: '' }
    commit({ ...current, weeks: { ...current.weeks, [weekStart]: { ...page, aiReview: review } } })
  }, [commit])

  const ensureWeekGoals = useCallback((weekStart: string, items: Array<{ goalId?: string; text: string }>) => {
    const current = dataRef.current
    const page = current.weeks[weekStart] ?? { weekStart, goals: [], reviewWell: '', reviewImprove: '' }
    const goals = [...page.goals]
    const ids: string[] = []
    const lookup = (id?: string) => {
      if (!id) return undefined
      for (const pages of [current.weeks, current.months, current.years]) {
        for (const p of Object.values(pages)) {
          const hit = p.goals.find((g: GoalItem) => g.id === id)
          if (hit) return hit
        }
      }
      return undefined
    }
    for (const item of items) {
      const text = item.text.trim()
      if (!text) continue
      const existing = goals.find((g) => g.id === item.goalId || g.text.trim().toLowerCase() === text.toLowerCase())
      if (existing) {
        ids.push(existing.id)
        continue
      }
      const source = lookup(item.goalId)
      const id = uid()
      goals.push({
        id,
        text,
        done: false,
        ...(source && source.id !== id ? { parentId: source.parentId ?? source.id } : {}),
        ...(source?.categoryId ? { categoryId: source.categoryId } : {}),
        ...(source?.priority && source.priority !== 'medium' ? { priority: source.priority } : {}),
        ...(source?.targetMonth ? { targetMonth: source.targetMonth } : {}),
        ...(source?.brief ? { brief: source.brief } : {}),
      })
      ids.push(id)
    }
    if (goals.length !== page.goals.length) commit({ ...current, weeks: { ...current.weeks, [weekStart]: { ...page, goals } } })
    return ids
  }, [commit])

  const applyReschedule = useCallback((moves: RescheduleMove[]) => {
    const result = applyMoves(dataRef.current, moves)
    if (result.moved) commitUndoable(result.data, 'Missed boxes rescheduled')
    return result.moved
  }, [commitUndoable])

  const setGoalBrief = useCallback((goalId: string, brief: string) => {
    const trimmed = brief.trim().slice(0, 1200)
    const patch = (goals: GoalItem[]) =>
      goals.map((goal) => {
        if (goal.id !== goalId) return goal
        const copy = { ...goal }
        if (trimmed) copy.brief = trimmed
        else delete copy.brief
        return copy
      })
    const current = dataRef.current
    commit({
      ...current,
      years: Object.fromEntries(Object.entries(current.years).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
      months: Object.fromEntries(Object.entries(current.months).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
      weeks: Object.fromEntries(Object.entries(current.weeks).map(([k, page]) => [k, { ...page, goals: patch(page.goals) }])),
    })
  }, [commit])

  const applyWorkspace = useCallback((plan: WorkspacePlan): { ok: true; goals: number; boxes: number } | { ok: false; error: string; plan?: WorkspacePlan; conflicts?: import('./timeboxWorkspace').WorkspaceConflict[] } => {
    try {
      if (!checkClientVersion()) return { ok: false, error: 'Reload to update Timebox Planner before applying.' }
      const current = dataRef.current
      const checked = revalidateWorkspacePlan(current, plan)
      if (checked.conflicts.length) return { ok: false, error: 'Some items conflict with your current planner.', plan: checked.plan, conflicts: checked.conflicts }
      const next = buildAppliedWorkspace(current, plan)
      const oldGoals = new Set([...Object.values(current.months), ...Object.values(current.weeks)].flatMap((p) => p.goals.map((g) => g.id)))
      const goals = [...Object.values(next.months), ...Object.values(next.weeks)].flatMap((p) => p.goals).filter((g) => !oldGoals.has(g.id)).length
      const proposed = new Set(plan.boxes.filter((b) => b.fresh).map((b) => b.id))
      const boxes = Object.values(next.days).flatMap((d) => d.blocks).filter((b) => proposed.has(b.id)).length
      commit(next, false, undefined, 'AI timebox applied')
      return { ok: true, goals, boxes }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Could not apply the plan.' }
    }
  }, [commit])

  const applyAiTimebox = useCallback((proposal: TimeboxProposal) => {
    let next = dataRef.current
    let blocksAdded = 0
    let subGoalsAdded = 0
    const skipped: ApplySkipped[] = []
    const destinations: Destination[] = []
    const skipBlock = (block: TimeboxProposal['blocks'][number], reason: string) => {
      skipped.push({ text: (block.title.trim() || 'Time box') + ' (' + periodLabel({ scope: 'day', key: block.date }) + ')', reason })
    }
    const ledger = new CapacityLedger(next)
    const subLedger = new CapacityLedger(next)
    const weeklyLedger = new WeekCapacityLedger(next)
    const byDate = new Map<string, TimeboxProposal['blocks']>()
    // Save habit reservations before goal boxes.
    const ordered = [...proposal.blocks].sort((a, b) => Number(!!b.habitId) - Number(!!a.habitId))
    for (const block of ordered) {
      if (!block.include) { skipBlock(block, 'not selected in the preview'); continue }
      if (isSkipDay(dataRef.current, block.date)) { skipBlock(block, 'the day is marked as a skip day'); continue }
      if (isPastTime(block.date, block.startMinutes)) { skipBlock(block, 'the time has already passed'); continue }
      byDate.set(block.date, [...(byDate.get(block.date) ?? []), block])
    }
    for (const [date, blocks] of byDate) {
      next = materializeRecurring(next, date)
      for (const block of blocks) {
        const page = getDay(next, date)
        const trip = tripOn(next, date)
        if (trip && !(block.habitId ? habitPortable(next, block.habitId, trip) : goalPortable(next, block.goalId, trip))) { skipBlock(block, 'conflicts with a trip on that day'); continue }
        const durationMinutes = Math.max(30, block.durationMinutes)
        const month = monthKey(date)
        if (block.habitId) {
          if (page.blocks.some((item) => item.habitId === block.habitId)) { skipBlock(block, 'this habit is already scheduled that day'); continue }
          if (!next.habits.some((habit) => habit.id === block.habitId)) { skipBlock(block, 'the habit no longer exists'); continue }
          if ((next.habitLog[date] ?? []).includes(block.habitId)) { skipBlock(block, 'the habit is already completed that day'); continue }
        } else if (ledger.available(month, block.categoryId) < durationMinutes) {
          skipBlock(block, 'not enough monthly capacity remains')
          continue
        } else if (proposal.level === 'week' && weeklyLedger.available(date, block.categoryId) < durationMinutes) {
          skipBlock(block, 'not enough weekly capacity remains')
          continue
        }
        if (block.startMinutes < next.settings.dayStartMinutes || block.startMinutes + durationMinutes > next.settings.dayEndMinutes) {
          skipBlock(block, 'outside your day hours')
          continue
        }
        if (!canPlace(plainBlocks(page.blocks), { startMinutes: block.startMinutes, durationMinutes })) {
          skipBlock(block, 'overlaps an existing time box')
          continue
        }
        const goalId = block.goalId.startsWith('priority:') || block.habitId ? undefined : block.goalId
        if (!block.habitId) {
          ledger.add(month, block.categoryId, durationMinutes)
          weeklyLedger.add(date, block.categoryId, durationMinutes)
        }
        next = withDay(next, date, (dayPage) => ({
          ...dayPage,
          blocks: [
            ...dayPage.blocks,
            {
              id: uid(),
              title: block.title.trim() || 'Time box',
              startMinutes: block.startMinutes,
              durationMinutes,
              color: block.color,
              done: false,
              priority: block.priority === 'high',
              ...(block.categoryId ? { categoryId: block.categoryId } : {}),
              ...(goalId ? { goalId } : {}),
                    ...(block.habitId ? { habitId: block.habitId } : {}),
                    ...(block.hierarchyPriority?.scope === 'day' && block.hierarchyPriority.key === date
                      ? { sourceKind: 'priority' as const, sourceId: block.hierarchyPriority.id } : {}),
                    ...(block.placeId && !tripOn(next, date) ? { placeId: block.placeId } : {}),
                    ...(tripOn(next, date) ? { portable: true } : {}),
            },
          ],
        }))
        blocksAdded += 1
        destinations.push({ scope: 'day', key: date })
      }
    }
    for (const item of proposal.subGoals) if (!item.include) skipped.push({ text: item.text, reason: 'not selected in the preview' })
    const subGoals = proposal.subGoals.filter((item) => item.include)
    if (subGoals.length > 0) {
      const weeks = { ...next.weeks }
      const subMonth = monthKey(proposal.anchor)
      for (const item of subGoals) {
        const page = weeks[item.weekStart] ?? { weekStart: item.weekStart, goals: [], reviewWell: '', reviewImprove: '' }
        if (page.goals.some((goal) => goal.text.trim().toLowerCase() === item.text.trim().toLowerCase())) {
          skipped.push({ text: item.text, reason: 'already exists in ' + periodLabel({ scope: 'week', key: item.weekStart }) })
          continue
        }
        if (proposal.level === 'month' && subLedger.limited(subMonth)) {
          if (subLedger.available(subMonth, item.categoryId) < item.hours * 60) {
            skipped.push({ text: item.text, reason: 'not enough monthly capacity remains' })
            continue
          }
          subLedger.add(subMonth, item.categoryId, item.hours * 60)
        }
        weeks[item.weekStart] = {
          ...page,
          goals: [
            ...page.goals,
            {
              id: uid(),
              text: item.text.trim(),
              done: false,
              ...(item.parentId ? { parentId: item.parentId } : {}),
              ...placeFields(resolver(next).validPlaces(item).length ? resolver(next).validPlaces(item) : resolver(next).goalPlaces(item.parentId).length ? resolver(next).goalPlaces(item.parentId) : resolver(next).goalPlaces(item.goalId)),
              ...(item.categoryId ? { categoryId: item.categoryId } : {}),
              ...(item.priority !== 'medium' ? { priority: item.priority } : {}),
            },
          ],
        }
        subGoalsAdded += 1
        destinations.push({ scope: 'week', key: item.weekStart })
      }
      next = { ...next, weeks }
    }
    if (blocksAdded || subGoalsAdded) commitUndoable(next, 'AI timebox applied')
    publishApplyResult({ kind: 'timebox', added: blocksAdded + subGoalsAdded, destinations: uniqueDestinations(destinations), skipped })
    return { blocks: blocksAdded, subGoals: subGoalsAdded }
  }, [commitUndoable])

  const applyBreakdown = useCallback((scope: 'month' | 'week' | 'day', items: string[], parentId?: string) => {
    const cleaned = items.map((item) => item.trim()).filter(Boolean)
    if (cleaned.length === 0) return
    if (scope === 'day') {
      commit(
        withDay(dataRef.current, dateRef.current, (page) => ({
          ...page,
          dump: [...page.dump, ...cleaned.map((text) => ({ id: uid(), text, done: false, ...(parentId ? { parentId } : {}) }))],
        })),
      )
      return
    }
    const current = dataRef.current
    const anchor = dateRef.current
    if (scope === 'month') {
      const month = monthKey(anchor)
      const page = getMonth(current, month)
      commit({
        ...current,
        months: {
          ...current.months,
          [month]: {
            ...page,
            goals: [...page.goals, ...cleaned.map((text) => ({ id: uid(), text, done: false, ...(parentId ? { parentId } : {}) }))],
          },
        },
      })
      return
    }
    const weekStart = weekStartKey(anchor)
    const page = getWeek(current, weekStart)
    commit({
      ...current,
      weeks: {
        ...current.weeks,
        [weekStart]: {
          ...page,
          goals: [...page.goals, ...cleaned.map((text) => ({ id: uid(), text, done: false, ...(parentId ? { parentId } : {}) }))],
        },
      },
    })
  }, [commit])

  const resolvePriorityDelete = useCallback((choice: 'keep' | 'delete' | 'cancel') => {
    if (!pendingPriorityDelete) return
    if (choice !== 'cancel') {
      const p = pendingPriorityDelete
      const next = deleteHierarchyPriority(dataRef.current, p.scope, p.date, p.id, choice === 'delete')
      commitUndoable(next, choice === 'delete' ? 'Priority and children deleted' : 'Priority deleted; children kept')
    }
    setPendingPriorityDelete(null)
  }, [pendingPriorityDelete, commitUndoable])

  const value = useMemo<PlannerContextValue>(
    () => ({
      ready,
      pendingPriorityDelete,
      resolvePriorityDelete,
      data,
      date,
      day,
      view,
      yearPage,
      monthPage,
      weekPage,
      setDate,
      setView,
      openMonth,
      openDay,
      shiftPeriod,
      goCurrent,
      addGoal,
      updateGoal,
      toggleGoal,
      deleteGoal,
      setGoalParent,
      setWeekReview,
      setMonthCapacity,
      setWeekCapacity,
      setHabitDetails,
      applyHabitPlan,
      addDump,
      updateDump,
      setDumpPlace,
      toggleDump,
      deleteDump,
      changePeriodPriorities,
      setPriorityText,
      togglePriority,
      completePeriodPriority,
      reopenPriority,
      updatePriorityQueue,
      clearPriority,
      promoteDump,
      placeOnTimeline,
      addBlock,
      updateBlock,
      deleteBlock,
      toggleBlock,
      toggleBlockOnDate,
      moveBlockToDay,
      enqueueDayPriorityItem,
      removeQueuedDayPriorityItem,
      updateSettings,
      replaceData,
      restoreMissing,
      clearPlanner,
      applySyncedData,
      applyCloudGoalNumbers,
      carryOver,
      nvidiaKey,
      setNvidiaKey,
      setGoalCategory,
      setItemPlace,
      savePlaces,
      updateTravelData,
      setGoalPriority,
      setGoalTargetMonth,
      addHabit,
      updateHabit,
      deleteHabit,
      toggleHabit,
      addCategory,
      updateCategoryColor,
      deleteCategory,
      addRecurring,
      deleteRecurring,
      applyDayPlan,
      applyAiTimebox,
      applyWorkspace,
      applyGoalBreakdown,
      setGoalBrief,
      appendGoalChat,
      saveWeeklyReview,
      ensureWeekGoals,
      applyReschedule,
      applyBreakdown,
      markBlockDone,
      undoLabel,
      undoVersion,
      undo,
      dismissUndo,
      redo,
      canUndo: historyStatus.canUndo,
      canRedo: historyStatus.canRedo,
      undoActionLabel: historyStatus.undo,
      redoActionLabel: historyStatus.redo,
      undoDirection,
    }),
    [
      ready,
      data,
      date,
      day,
      view,
      yearPage,
      monthPage,
      weekPage,
      openMonth,
      openDay,
      shiftPeriod,
      goCurrent,
      addGoal,
      updateGoal,
      toggleGoal,
      deleteGoal,
      setGoalParent,
      setWeekReview,
      setMonthCapacity,
      setWeekCapacity,
      setHabitDetails,
      applyHabitPlan,
      addDump,
      updateDump,
      setDumpPlace,
      toggleDump,
      deleteDump,
      changePeriodPriorities,
      setPriorityText,
      togglePriority,
      completePeriodPriority,
      reopenPriority,
      updatePriorityQueue,
      clearPriority,
      promoteDump,
      placeOnTimeline,
      addBlock,
      updateBlock,
      deleteBlock,
      toggleBlock,
      updateSettings,
      replaceData,
      restoreMissing,
      clearPlanner,
      applySyncedData,
      applyCloudGoalNumbers,
      carryOver,
      nvidiaKey,
      setNvidiaKey,
      setGoalCategory,
      setItemPlace,
      savePlaces,
      updateTravelData,
      setGoalPriority,
      setGoalTargetMonth,
      addHabit,
      updateHabit,
      deleteHabit,
      toggleHabit,
      addCategory,
      updateCategoryColor,
      deleteCategory,
      addRecurring,
      deleteRecurring,
      applyDayPlan,
      applyAiTimebox,
      applyWorkspace,
      applyGoalBreakdown,
      setGoalBrief,
      appendGoalChat,
      saveWeeklyReview,
      ensureWeekGoals,
      applyReschedule,
      applyBreakdown,
      markBlockDone,
      undoLabel,
      undoVersion,
      undo,
      dismissUndo,
      redo,
      undoDirection,
      historyStatus,
      pendingPriorityDelete,
      resolvePriorityDelete,
    ],
  )

  const deleting = pendingPriorityDelete
    ? findPriority(data, pendingPriorityDelete.scope, pendingPriorityDelete.date, pendingPriorityDelete.id)
    : undefined
  const deletingGoal = pendingGoalDelete ? collectGoalDescendants(data, pendingGoalDelete.id) : undefined
  const deletingGoalTitle = deletingGoal?.parent
    ? (deletingGoal.parent.code ? deletingGoal.parent.code + ' ' : '') +
      (deletingGoal.parent.text.length > 44 ? deletingGoal.parent.text.slice(0, 43) + '…' : deletingGoal.parent.text)
    : ''
  return <PlannerContext.Provider value={value}>
    {children}
    {deleting && createPortal(
      <div className="sheet-backdrop hierarchy-backdrop" onClick={() => resolvePriorityDelete('cancel')}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); resolvePriorityDelete('cancel') } }}>
        <div className="sheet hierarchy-dialog" role="alertdialog" aria-modal="true" aria-labelledby="priority-delete-title" onClick={(e) => e.stopPropagation()}>
          <h2 id="priority-delete-title">Delete “{deleting.item.text}”?</h2>
          <p>This priority has {descendantsOf(data, deleting).length} child {descendantsOf(data, deleting).length === 1 ? 'priority or descendant' : 'priorities and descendants'}. You can keep them as unlinked priorities or delete them too.</p>
          <div className="hierarchy-delete-actions">
            <button type="button" className="primary-btn" autoFocus onClick={() => resolvePriorityDelete('keep')}>Keep children unlinked</button>
            <button type="button" className="danger-btn" onClick={() => resolvePriorityDelete('delete')}>Delete children too</button>
            <button type="button" className="ghost-btn" onClick={() => resolvePriorityDelete('cancel')}>Cancel</button>
          </div>
        </div>
      </div>, document.body)}
    {deletingGoal?.parent && createPortal(
      <div className="sheet-backdrop hierarchy-backdrop" onClick={() => resolveGoalDelete('cancel')}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); resolveGoalDelete('cancel') } }}>
        <div className="sheet hierarchy-dialog goal-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="goal-delete-title" onClick={(e) => e.stopPropagation()}>
          <h2 id="goal-delete-title">Delete “{deletingGoalTitle}” and its {deletingGoal.subGoals.length} {deletingGoal.subGoals.length === 1 ? 'sub-goal' : 'sub-goals'}?</h2>
          <ul className="goal-delete-list" aria-label="Sub-goals">
            {deletingGoal.subGoals.map((sg) => (
              <li key={sg.id} className="goal-delete-item">
                {sg.code ? <span className="goal-code">{sg.code}</span> : null}
                <span className="goal-delete-item-text">{sg.text}</span>
                <span className="goal-delete-item-scope">{sg.scope}</span>
              </li>
            ))}
          </ul>
          <div className="hierarchy-delete-actions">
            <button type="button" className="danger-btn" onClick={() => resolveGoalDelete('delete')}>Delete all</button>
            <button type="button" className="primary-btn" autoFocus onClick={() => resolveGoalDelete('keep')}>Keep sub-goals (unlink)</button>
            <button type="button" className="ghost-btn" onClick={() => resolveGoalDelete('cancel')}>Cancel</button>
          </div>
        </div>
      </div>, document.body)}
  </PlannerContext.Provider>
}

export function usePlanner(): PlannerContextValue {
  const value = useContext(PlannerContext)
  if (!value) throw new Error('usePlanner must be used within PlannerProvider')
  return value
}
