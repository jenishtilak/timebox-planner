import { BookedPeriodGoals } from './components/BookedPeriods'
import { rootGoalId } from './parentAllocation'
import { PeriodTimeboxWorkspace, TimeboxWorkspace, type WorkspaceRequest, type WorkspaceAction } from './components/TimeboxWorkspace'
import './v29.css'
import './v36.css'
import './v37.css'
import './v38.css'
import { QuickAddSheet } from './components/QuickAddSheet'
import { shouldIgnoreQuickAddShortcut } from './quickAdd'
import { evaluateSwipe, shouldIgnoreSwipeTarget } from './swipeNav'
import { SkipDaysPanel } from './components/SkipDays'
const SKIP_LABELS: Record<'sick' | 'holiday' | 'travel', string> = { sick: 'Sick', holiday: 'Holiday', travel: 'Travel' }
import { CollapsibleSection } from './components/CollapsibleSection'
import { NowAndNext } from './components/NowAndNext'
import { StaleClientGuard } from './components/RecoverySettings'
import { ApplyResultPanel } from './components/SubgoalVisibility'
import { publishApplyResult } from './subgoalVisibility'
import { goalsNeedingAttention } from './goalHealth'
import { GoalHealthProvider } from './components/GoalHealth'
import { PriorityLayout } from './components/PriorityQueue'
import { numberedText } from './goalNumbers'
import { computeReviewStats, writeWeeklyReview } from './weeklyReview'
import { collectAiSelection, HeaderNotifications, PlanWithAiMenu, useBannerDismissals, usePlannerClock, type BannerItem, type MenuAction } from './components/PlannerMenu'
import { suggestHabitPlan, type HabitPlanItem } from './aiHabitPlan'
import { HabitPlanSheet } from './components/HabitPlanSheet'
import { getMonth, getWeek } from './time'
import { skipDayInfo } from './skipDays'
import { TravelView } from './components/TravelView'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react'
import { PlannerProvider, usePlanner } from './PlannerContext'
import { SyncProvider } from './SyncContext'
import { BrainDump } from './components/BrainDump'
import { Timeline } from './components/Timeline'
import { Header } from './components/Header'
import { BlockSheet } from './components/BlockSheet'
import { SettingsSheet } from './components/SettingsSheet'
import { YearView } from './components/YearView'
import { MonthView } from './components/MonthView'
import { WeekView } from './components/WeekView'
import { ReferenceStrip } from './components/ReferenceStrip'
import { HabitsView } from './components/HabitsView'
import { StatsView } from './components/StatsView'
import { HabitStrip } from './components/HabitStrip'
import { RecurringPanel } from './components/RecurringPanel'
import { BottomNav } from './components/BottomNav'
import { Onboarding } from './components/Onboarding'
import { RitualSheet } from './components/RitualSheet'
import { FocusTimer } from './components/FocusTimer'
import { DayPlanPreview, ListPreview, ReviewPreview } from './components/AiPreview'
import { startPlanReminderLoop, startReminderLoop } from './reminders'
import { suggestGoalBreakdown, type BreakdownDraft } from './aiBreakdown'
import { BreakdownPreview } from './components/BreakdownPreview'
import { ReschedulePreview } from './components/ReschedulePreview'
import { reviewBannerWeek } from './weeklyReview'
import { findMissed, planReschedule, type RescheduleMove } from './reschedule'
import type { WeeklyReview } from './types'
import { GoalChatSheet } from './components/GoalChatSheet'
import { findGoal } from './aiGoalChat'
import { weeksOfMonth } from './aiBreakdown'
import { AiError, chatNemotronJson, suggestDayPlan, suggestReview } from './nvidia'
import {
  buildTimeboxProposal,
  defaultTimeboxOptions,
  goalsForLevel,
  type SelectableGoal,
  type TimeboxLevel,
  type TimeboxOptions,
  type TimeboxProposal,
} from './aiTimebox'
import { TimeboxSetupSheet } from './components/TimeboxSetupSheet'
import { TimeboxPreviewSheet } from './components/TimeboxPreviewSheet'
import { DayTimeboxPanel } from './components/DayTimeboxPanel'
import { dayStats, weekDates } from './follow'
import { SLOT_MINUTES, addDays, monthKey, todayKey, weekStartKey } from './time'
import { haptic } from './haptic'
import type { DayPlanDraft, DragPayload, GoalItem } from './types'

const ONBOARD_KEY = 'timebox-planner-onboarded'

function resolveTheme(preference: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (preference === 'light' || preference === 'dark') return preference
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function PlannerApp() {
  const planner = usePlanner()
  const {
    ready,
    data,
    date,
    view,
    day,
    nvidiaKey,
    undoLabel,
    undoVersion,
    undo,
    redo,
    canUndo,
    canRedo,
    undoDirection,
    dismissUndo,
    promoteDump,
    placeOnTimeline,
    applyDayPlan,
    applyAiTimebox,

    ensureWeekGoals,
    applyReschedule,
    applyGoalBreakdown,
    applyBreakdown,
    setWeekReview,
    shiftPeriod,
  } = planner
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [skipManageOpen, setSkipManageOpen] = useState(false)
  const [periodPlanOpen, setPeriodPlanOpen] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key.toLowerCase() !== 'n') return
      if (shouldIgnoreQuickAddShortcut(event.target)) return
      event.preventDefault()
      setQuickAddOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [workspaceRequest, setWorkspaceRequest] = useState<WorkspaceRequest | null>(null)
  const [workspaceMounted, setWorkspaceMounted] = useState(false)
  useEffect(() => {
    if (view === 'timebox') setWorkspaceMounted(true)
  }, [view])
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ selected?: string[] }>).detail
      setWorkspaceRequest((old) => ({ version: (old?.version ?? 0) + 1, scope: { kind: 'month' }, selected: detail?.selected }))
      setWorkspaceMounted(true)
      planner.setView('timebox')
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('timebox-open-workspace', open)
    return () => window.removeEventListener('timebox-open-workspace', open)
  }, [planner.setView])
  const [openBlockId, setOpenBlockId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [drag, setDrag] = useState<DragPayload | null>(null)
  const [ghost, setGhost] = useState({ x: 0, y: 0 })
  const [dropMinutes, setDropMinutes] = useState<number | null>(null)
    const [onboarding, setOnboarding] = useState(() => localStorage.getItem(ONBOARD_KEY) !== 'yes')
  const [ritual, setRitual] = useState<'morning' | 'evening' | null>(null)
  const [planDraft, setPlanDraft] = useState<DayPlanDraft | null>(null)
  const [listDraft, setListDraft] = useState<{ title: string; items: string[]; scope: 'month' | 'week' | 'day'; parentId?: string } | null>(null)
  const [reviewDraft, setReviewDraft] = useState<{ title: string; text: string; scope: 'day' | 'week' } | null>(null)
  const [busy, setBusy] = useState(false)
  const dragRef = useRef<DragPayload | null>(null)
  const dataRef = useRef(data)
  const swipeRef = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    dataRef.current = data
  }, [data])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [view])

  const theme = useMemo(() => resolveTheme(data.settings.theme), [data.settings.theme])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const next = resolveTheme(data.settings.theme)
      document.documentElement.dataset.theme = next
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) meta.setAttribute('content', next === 'dark' ? '#171512' : '#f4efe6')
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [data.settings.theme])

  useEffect(() => {
    if (!notice && !undoLabel) return
    const timer = window.setTimeout(() => {
      setNotice('')
      if (undoLabel) dismissUndo()
    }, undoLabel ? 8000 : 3200)
    return () => window.clearTimeout(timer)
  }, [notice, undoLabel, undoVersion, dismissUndo])

  const toast = undoLabel || notice

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key !== 'z') return
      const targets = [...event.composedPath(), event.target]
      if (targets.some((target) => target instanceof HTMLElement &&
          (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
           target.getAttribute('role') === 'textbox'))) return
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  useEffect(() => {
    if (!ready) return
    const stopBlocks = startReminderLoop(
      () => dataRef.current,
      (block) => setNotice(`${block.title} starts now.`),
    )
    const stopPlan = startPlanReminderLoop(
      () => dataRef.current,
      () => setNotice('Time to plan the day.'),
    )
    return () => {
      stopBlocks()
      stopPlan()
    }
  }, [ready])

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!dragRef.current) return
      setGhost({ x: event.clientX, y: event.clientY })
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slotEl = target?.closest('[data-minutes]')
      const priorityEl = target?.closest('[data-priority-slot]')
      if (slotEl instanceof HTMLElement && slotEl.dataset.minutes) {
        setDropMinutes(Number(slotEl.dataset.minutes))
        void 0
      } else if (priorityEl instanceof HTMLElement && priorityEl.dataset.prioritySlot) {
        setDropMinutes(null)
      } else {
        setDropMinutes(null)
        void 0
      }
      if (event.clientY > window.innerHeight - 72) window.scrollBy(0, 18)
      if (event.clientY < 72) window.scrollBy(0, -18)
    }
    const onUp = (event: PointerEvent) => {
      const payload = dragRef.current
      if (!payload) return
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slotEl = target?.closest('[data-minutes]')
      const priorityEl = target?.closest('[data-priority-slot]')
      if (slotEl instanceof HTMLElement && slotEl.dataset.minutes) {
        const placed = placeOnTimeline(payload, Number(slotEl.dataset.minutes))
        setNotice(placed ? `Boxed “${payload.text}”.` : 'That stretch is already taken.')
        if (placed) haptic()
      } else if (payload.kind === 'dump' && priorityEl instanceof HTMLElement && priorityEl.dataset.prioritySlot) {
        const result = promoteDump(payload.id, Number(priorityEl.dataset.prioritySlot))
        if (result === 'ok') {
          setNotice(`Pinned “${payload.text}” as a priority.`)
          haptic()
        }
        if (result === 'full') setNotice('That priority slot is taken.')
        if (result === 'already') setNotice('That item is already a priority.')
      }
      dragRef.current = null
      setDrag(null)
      setDropMinutes(null)
      void 0
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [placeOnTimeline, promoteDump])

  function startDrag(payload: DragPayload, event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = payload
    setDrag(payload)
    setGhost({ x: event.clientX, y: event.clientY })
  }

  function finishOnboarding() {
    localStorage.setItem(ONBOARD_KEY, 'yes')
    setOnboarding(false)
  }

  async function runAi(task: () => Promise<void>) {
    setBusy(true)
    try {
      await task()
    } catch (error) {
      setNotice(error instanceof AiError ? error.message : 'The AI helper could not finish that request.')
    } finally {
      setBusy(false)
    }
  }

  function suggestPlan() {
    void runAi(async () => {
      const draft = await suggestDayPlan(data, date, nvidiaKey)
      setPlanDraft(draft)
    })
  }

  function breakDown(goal: GoalItem) {
    const breakScope = view === 'year' ? 'year' : view === 'month' ? 'month' : 'week'
    void runAi(async () => {
      setBreakdownDraft(await suggestGoalBreakdown(data, breakScope, goal, date, nvidiaKey))
    })
  }

  function review(scope: 'day' | 'week') {
    void runAi(async () => {
      const summary =
        scope === 'day'
          ? dayStats(data, date)
          : weekDates(weekStartKey(date)).map((item) => ({ date: item, ...dayStats(data, item) }))
      const text = await suggestReview(data, nvidiaKey, { scope, summary })
      setReviewDraft({
        title: scope === 'day' ? 'End of day' : 'End of week',
        text,
        scope,
      })
    })
  }

  const [timeboxSetup, setTimeboxSetup] = useState<{ level: TimeboxLevel; selected: string[] } | null>(null)
  const [timeboxOptions, setTimeboxOptions] = useState<TimeboxOptions>(() => defaultTimeboxOptions(data))
  const [timeboxProposal, setTimeboxProposal] = useState<TimeboxProposal | null>(null)
  const [chatGoalId, setChatGoalId] = useState<string | null>(null)
  const [breakdownDraft, setBreakdownDraft] = useState<BreakdownDraft | null>(null)
  const [timeboxError, setTimeboxError] = useState('')
  const [statsWeek, setStatsWeek] = useState<string | null>(null)
  const [rescheduleMoves, setRescheduleMoves] = useState<RescheduleMove[] | null>(null)
  const [habitPlan, setHabitPlan] = useState<HabitPlanItem[] | null>(null)
  const autoRan = useRef(false)

  function openTimebox(level: TimeboxLevel, ids: string[], note = '', anchor = date) {
    setTimeboxOptions((current) => ({
      ...defaultTimeboxOptions(data),
      monthMode: current.monthMode,
      notes: note,
      skipWeekdays: level === 'day' ? [] : [0],
    }))
    setTimeboxError('')
    const parentIds = [...new Set(ids.map((id) => rootGoalId(data, id)))]
    let selected = parentIds
    if (level === 'week' || level === 'month') {
      const top = goalsForLevel(data, level, anchor).filter((goal) => goal.topPriority !== undefined && !goal.done)
      const remaining = parentIds.map((id) => top.find((goal) => goal.id === id || goal.linkedGoalId === id)?.id ?? id)
      selected = [...new Set([...top.map((goal) => goal.id), ...remaining])]
    }
    setTimeboxSetup({ level, selected })
  }

  function generateTimebox() {
    if (!timeboxSetup) return
    const level = timeboxSetup.level
    const all = goalsForLevel(data, level, date)
    const goals: SelectableGoal[] = all.filter((goal) => timeboxSetup.selected.includes(goal.id))
    if (timeboxOptions.windowEnd - timeboxOptions.windowStart < 30) {
      setTimeboxError('The latest end must be after the earliest start.')
      return
    }
    setTimeboxError('')
    void runAi(async () => {
      try {
        const proposal = await buildTimeboxProposal({
          data,
          level,
          anchor: date,
          goals,
          options: timeboxOptions,
          apiKey: nvidiaKey,
          today: todayKey(),
          chat: (messages, maxTokens) => chatNemotronJson(data.settings, nvidiaKey, messages, maxTokens),
        })
        setTimeboxProposal(proposal)
      } catch (error) {
        setTimeboxError(error instanceof AiError ? error.message : 'The AI helper could not finish that request.')
        throw error
      }
    })
  }


  const bannerNow = usePlannerClock()
  const bannerDay = todayKey(bannerNow)
  const bannerDismissals = useBannerDismissals(bannerDay)
  const bannerWeek = reviewBannerWeek(data, bannerNow)
  const missedRecent = findMissed(data, bannerNow)

  useEffect(() => {
    if (!ready || autoRan.current) return
    autoRan.current = true
    if (!data.settings.autoRescheduleMissed) return
    const missed = findMissed(data)
    if (missed.length === 0) return
    const moves = planReschedule(data, missed, [])
    const moved = applyReschedule(moves)
    if (moved) setNotice('Rescheduled ' + moved + ' missed box' + (moved === 1 ? '' : 'es') + '.')
  }, [ready])

  function openReschedule() {
    setRescheduleMoves(planReschedule(data, findMissed(data), []))
  }

  function timeboxNextWeek(weekStart: string, items: WeeklyReview['nextFocus']) {
    const next = addDays(weekStart, 7)
    const ids = ensureWeekGoals(next, items)
    const hours = items.map((item) => item.text + ' ' + item.hours + 'h').join('; ')
    planner.setDate(next)
    planner.setView('week')
    openTimebox('week', ids, hours ? 'Planned hours for next week: ' + hours + '.' : '', next)
  }

  function beginSwipe(x: number, y: number, target: EventTarget | null) {
    if (dragRef.current) return
    if (shouldIgnoreSwipeTarget(target)) return
    swipeRef.current = { x, y }
  }

  function finishSwipe(x: number, y: number) {
    const start = swipeRef.current
    swipeRef.current = null
    if (!start) return
    const hasSelection = !!window.getSelection?.()?.toString().trim()
    const dir = evaluateSwipe({
      dx: x - start.x,
      dy: y - start.y,
      view,
      dragging: !!dragRef.current,
      hasSelection,
    })
    if (dir === 0) return
    shiftPeriod(dir)
    haptic()
  }

  function onSwipeStart(event: ReactPointerEvent<HTMLElement>) {
    beginSwipe(event.clientX, event.clientY, event.target)
  }

  function onSwipeEnd(event: ReactPointerEvent<HTMLElement>) {
    finishSwipe(event.clientX, event.clientY)
  }

  function onTouchStart(event: ReactTouchEvent<HTMLElement>) {
    const touch = event.changedTouches[0]
    if (touch) beginSwipe(touch.clientX, touch.clientY, event.target)
  }

  function onTouchEnd(event: ReactTouchEvent<HTMLElement>) {
    const touch = event.changedTouches[0]
    if (touch) finishSwipe(touch.clientX, touch.clientY)
  }

  if (!ready) {
    return (
      <div className="boot">
        <p>Opening today’s page…</p>
      </div>
    )
  }


  function showWeeklyReview(week: string) {
    setStatsWeek(week)
    planner.setView('stats')
    window.setTimeout(() => document.getElementById('stats-weekly-review')?.scrollIntoView({ block: 'start' }), 60)
  }

  function startUnifiedTimebox(level: TimeboxLevel) {
    const available = goalsForLevel(data, level, date).filter((g) => !g.done)
    const chosen = collectAiSelection().filter((id) => available.some((g) => g.id === id))
    let ids = chosen
    if (!ids.length) {
      const top = available.filter((g) => g.source === 'priority')
      if (top.length) ids = top.map((g) => g.id)
      else {
        const own = available.filter((g) => g.source === (level === 'day' ? 'week' : level))
        ids = (own.length ? own : available).map((g) => g.id)
      }
    }
    openTimebox(level, ids)
  }

  const aiActions: MenuAction[] = []
  if (view === 'day' && date === todayKey()) {
    aiActions.push({
      id: 'plan-ritual',
      label: 'Plan ritual',
      hint: new Date().getHours() < 15 ? 'Morning check-in' : 'Evening wrap-up',
      run: () => setRitual(new Date().getHours() < 15 ? 'morning' : 'evening'),
    })
  }
  {
    const planningOff = view === 'day' ? skipDayInfo(data, date) : undefined
    const reviewWeek = view === 'stats' ? (statsWeek ?? weekStartKey(todayKey())) : weekStartKey(date)
    if (view === 'day' || view === 'week' || view === 'month') {
      aiActions.push({
        id: 'timebox', label: 'Timebox with AI', disabled: busy || !!planningOff,
        hint: planningOff ? 'Skip day: ' + planningOff.label : undefined,
        run: () => startUnifiedTimebox(view as TimeboxLevel),
      })
    }
    if (view === 'day') {
      aiActions.push({
        id: 'suggest-day', label: 'Suggest today’s plan', disabled: busy || !!planningOff,
        hint: planningOff ? 'Skip day: ' + planningOff.label : undefined,
        run: suggestPlan,
      })
    }
    if (view === 'day' || view === 'week' || view === 'month' || view === 'year') {
      const groups: Array<{ scope: 'year' | 'month' | 'week'; goals: GoalItem[] }> =
        view === 'year' ? [{ scope: 'year', goals: data.years[date.slice(0, 4)]?.goals ?? [] }]
        : view === 'month' ? [{ scope: 'month', goals: getMonth(data, monthKey(date)).goals }]
        : view === 'week' ? [{ scope: 'week', goals: getWeek(data, weekStartKey(date)).goals }]
        : [
            { scope: 'week', goals: getWeek(data, weekStartKey(date)).goals },
            { scope: 'month', goals: getMonth(data, monthKey(date)).goals },
          ]
      const children = groups.flatMap((group) => group.goals.filter((g) => !g.done).map((goal) => ({
        id: goal.id, label: numberedText(data, goal.id, goal.text),
        run: () => {
          void runAi(async () => {
            setBreakdownDraft(await suggestGoalBreakdown(data, group.scope, goal, date, nvidiaKey))
          })
        },
      })))
      aiActions.push({ id: 'breakdown', label: 'Break down', children, disabled: busy, hint: children.length ? undefined : 'Add a goal to this period first' })
    }
    if (view === 'travel') {
      const trips = (data.trips?.items ?? []).filter((t) => t.status !== 'cancelled' && t.status !== 'completed')
        .sort((a, b) => a.startDate.localeCompare(b.startDate))
      aiActions.push({
        id: 'trips', label: 'Plan trip with AI',
        children: trips.map((trip) => ({
          id: trip.id, label: trip.title,
          warning: Object.keys(data.settings.skipDays ?? {}).some((d) => d >= trip.startDate && d <= trip.endDate),
          run: () => window.dispatchEvent(new CustomEvent('timebox-plan-trip', { detail: trip.id })),
        })),
        hint: trips.length ? undefined : 'Add a trip first',
      })
    }
    if (view !== 'travel' && view !== 'year' && view !== 'stats') {
      aiActions.push({
        id: 'habits', label: 'Plan habits', disabled: busy || data.habits.length === 0,
        hint: data.habits.length === 0 ? 'Add a habit first' : undefined,
        run: () => {
          void runAi(async () => { setHabitPlan(await suggestHabitPlan(data, date, nvidiaKey)) })
        },
      })
    }
    if (view !== 'year') {
      aiActions.push({
        id: 'reschedule', label: 'Reschedule missed', disabled: busy || missedRecent.length === 0,
        hint: missedRecent.length ? missedRecent.length + ' missed' : 'No missed boxes',
        run: openReschedule,
      })
    }
    if (view === 'week' || view === 'stats') {
      {
        const target = view === 'stats' ? reviewWeek : (bannerWeek ?? reviewWeek)
        aiActions.push({
          id: 'weekly-review', label: 'Weekly review',
          children: [
            { id: 'open-review', label: 'Open weekly review', run: () => showWeeklyReview(target) },
            ...(!busy ? [
              { id: 'write-review', label: data.weeks[target]?.aiReview ? 'Rewrite review with AI' : 'Write review with AI', run: () => {
                showWeeklyReview(target)
                void runAi(async () => {
                  planner.saveWeeklyReview(target, await writeWeeklyReview(data, computeReviewStats(data, target), nvidiaKey))
                })
              } },
              { id: 'week-summary', label: 'AI review of the week', run: () => review('week') },
            ] : []),
          ],
        })
      }
      aiActions.push({
        id: 'next-week', label: 'Timebox next week', disabled: busy,
        run: () => {
          const saved = data.weeks[reviewWeek]?.aiReview
          if (saved?.nextFocus.length) {
            timeboxNextWeek(reviewWeek, saved.nextFocus)
            return
          }
          const next = addDays(reviewWeek, 7)
          const available = goalsForLevel(data, 'week', next).filter((g) => !g.done)
          const top = available.filter((g) => g.topPriority !== undefined)
          const own = available.filter((g) => g.source === 'week')
          const ids = (top.length ? top : own.length ? own : available).map((g) => g.id)
          planner.setDate(next)
          planner.setView('week')
          openTimebox('week', ids, '', next)
        },
      })
    }
    if (view === 'stats') {
      aiActions.push({ id: 'day-review', label: 'AI review of the day', disabled: busy, run: () => review('day') })
    }
  }

  aiActions.push({
    id: 'ai-plan-period',
    label: view === 'week' ? 'AI plan this week' : view === 'month' ? 'AI plan this month' : 'AI plan this day',
    hint: 'Open AI period planner',
    run: () => setPeriodPlanOpen(true),
  })
  if (view === 'day') {
    const manualSkip = data.settings.skipDays?.[date]
    const setSkip = (reason: 'sick' | 'holiday' | 'travel' | null) => {
      const next = { ...data.settings.skipDays }
      if (reason) next[date] = reason
      else delete next[date]
      planner.updateSettings({ skipDays: next })
    }
    aiActions.push({
      id: 'day-skip',
      label: manualSkip ? 'Skip day (' + SKIP_LABELS[manualSkip] + ')' : 'Skip this day',
      children: [
        ...(['sick', 'holiday', 'travel'] as const).map((r) => ({
          id: 'skip-' + r,
          label: 'Mark as ' + SKIP_LABELS[r] + (manualSkip === r ? ' ✓' : ''),
          run: () => setSkip(r),
        })),
        ...(manualSkip ? [{ id: 'skip-clear', label: 'Remove skip day', run: () => setSkip(null) }] : []),
        { id: 'skip-manage', label: 'Manage skip days…', run: () => setSkipManageOpen(true) },
      ],
    })
  }
  const banners: BannerItem[] = []
  if (missedRecent.length > 0 && !data.settings.autoRescheduleMissed) {
    banners.push({
      id: 'missed', className: 'missed-banner',
      text: missedRecent.length + ' missed box' + (missedRecent.length === 1 ? '' : 'es') + ' from the last 7 days.',
      action: 'Reschedule missed', run: openReschedule, dismissLabel: 'Dismiss missed boxes banner',
    })
  }
  if (bannerWeek) {
    banners.push({
      id: 'review',
      text: bannerNow.getDay() === 0 ? 'It is Sunday. Review your week?' : "You missed Sunday's weekly review.",
      action: 'Weekly review',
      run: () => { showWeeklyReview(bannerWeek); bannerDismissals.dismiss('review') },
      dismissLabel: 'Dismiss weekly review banner',
    })
  }
  if (view === 'day' && date === bannerDay && bannerNow.getHours() >= 15) {
    banners.push({
      id: 'evening', className: 'evening-banner',
      text: 'Evening shutdown: see how today went.',
      action: 'End of day',
      run: () => {
        planner.setView('stats')
        bannerDismissals.dismiss('evening')
        window.setTimeout(() => document.getElementById('stats-end-of-day')?.scrollIntoView({ block: 'start' }), 60)
      },
      dismissLabel: 'Dismiss evening banner',
    })
  }

  // Low-priority notification: always after the existing banners.
  const attentionGoals = goalsNeedingAttention(data, bannerNow)
  if (attentionGoals.length) {
    const first = attentionGoals[0]!
    banners.push({
      id: 'goal-health', className: 'goal-health-banner',
      text: attentionGoals.length === 1
        ? first.goal.text + ' — ' + first.reason
        : attentionGoals.length + ' goals need attention. ' + first.goal.text + ' — ' + first.reason,
      action: 'View goals',
      run: () => {
        planner.setView('stats')
        window.setTimeout(() => document.getElementById('stats-goal-health')?.scrollIntoView({ block: 'start' }), 60)
      },
      dismissLabel: 'Dismiss goal health banner',
    })
  }

  const focusBlock = focusId ? day.blocks.find((block) => block.id === focusId) : null

  const renderAdd = (kind: 'fab' | 'desktop-add') => {
    const inactive = view === 'stats'
    if (inactive && kind === 'desktop-add') return null
    const text = view === 'timebox' ? 'Add a goal' : view === 'travel' ? 'Add a trip' : view === 'habits' ? 'Add a habit' : view === 'year' || view === 'month' || view === 'week' ? 'Add a goal' : 'Add a brain dump item'
    return (
      <button
        type="button"
        className={kind}
        disabled={inactive}
        title={inactive ? 'Open another section to add an item' : text}
        aria-label={inactive ? 'Add an item (unavailable in Stats)' : text}
        onClick={() => {
          if (inactive) return
          if (view === 'travel') {
            window.dispatchEvent(new Event('timebox-add-trip'))
            haptic()
            return
          }
          const field = document.querySelector<HTMLInputElement>(
            'input[aria-label="New brain dump item"], input[aria-label="Add a goal"], input[aria-label="Add a habit"]',
          )
          field?.focus()
          field?.scrollIntoView({
            block: 'center',
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          })
          haptic()
        }}
      >
        <span className="add-plus" aria-hidden="true">+</span>
        {kind === 'desktop-add' ? <span>{text}</span> : null}
      </button>
    )
  }

  return (
    <div className={`app-shell theme-${theme} view-${view}${view === 'stats' ? ' view-stats' : ''}`}>
      <a className="skip-link" href="#main-content">
        Skip to planner
      </a>
      <Header onOpenSettings={() => setSettingsOpen(true)} addButton={<button type="button" className="primary-btn quick-add-trigger" aria-label="Add" title="Add (N)" onClick={() => setQuickAddOpen(true)}><span aria-hidden="true">+</span><span className="quick-add-label">Add</span></button>} notifications={<HeaderNotifications items={banners} day={bannerDay} dismissed={bannerDismissals.current} onDismiss={bannerDismissals.dismiss} />} planningActions={<>
        <div className="planner-toolbar" aria-label={(view === 'day' ? 'Day' : view.charAt(0).toUpperCase() + view.slice(1)) + ' planning actions'}>
          <span className="planner-toolbar-spacer" />
          <PlanWithAiMenu key={view + ':' + date} actions={aiActions} busy={busy} />
        </div>
</>} />
      <div
        id="main-content"
        className="swipe-surface"
        onPointerDown={onSwipeStart}
        onPointerUp={onSwipeEnd}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {view === 'day' ? (
          <main className="day-focus-stack">
            <NowAndNext onOpenBlock={setOpenBlockId} />
            <div className="day-focus-main">
              <div className="day-focus-left">
                <PriorityLayout key={'priorities-' + date} scope="day" date={date} />
              </div>
              <div className="area-timeline">
                <Timeline
                  dropMinutes={dropMinutes === null ? null : Math.round(dropMinutes / SLOT_MINUTES) * SLOT_MINUTES}
                  onOpenBlock={setOpenBlockId}
                  onCreated={setOpenBlockId}
                />
              </div>
            </div>
            <div className="day-focus-secondary">
              <CollapsibleSection id="day-brain-dump" title="Brain dump" badge={day.dump.filter((d) => !d.done).length || undefined} defaultOpen={false}>
                <BrainDump onDragStart={startDrag} onNotice={setNotice} />
              </CollapsibleSection>
              <CollapsibleSection id="day-reference-strips" title="This week & this month" defaultOpen={false}>
                <HabitStrip />
                <ReferenceStrip />
              </CollapsibleSection>
              <CollapsibleSection id="day-hours-details" title="Hours blocked & recurring" defaultOpen={false}>
                <DayTimeboxPanel />
                <BookedPeriodGoals scope="day" />
                <RecurringPanel />
              </CollapsibleSection>
            </div>
          </main>
        ) : (
          <main className="horizon-main">
            {view === 'timebox' || workspaceMounted ? (
              <div hidden={view !== 'timebox'}>
                <TimeboxWorkspace
                  request={workspaceRequest}
                  actions={[
                    { id: 'reschedule', label: 'Reschedule missed', description: missedRecent.length ? missedRecent.length + ' missed boxes' : 'No missed boxes', run: openReschedule, disabled: missedRecent.length === 0 },
                    { id: 'habits', label: 'Plan habits', description: data.habits.length ? 'Suggest a schedule for your habits' : 'Add a habit first', disabled: data.habits.length === 0,
                      run: () => { void runAi(async () => { setHabitPlan(await suggestHabitPlan(data, date, nvidiaKey)) }) } },
                    { id: 'weekly-review', label: 'Weekly review', description: 'Review your week and choose the next focus', run: () => showWeeklyReview(weekStartKey(date)) },
                  ] satisfies WorkspaceAction[]}
                  breakdownGoals={[
                    ...Object.entries(data.years).filter(([k]) => k >= todayKey().slice(0, 4)).flatMap(([, p]) => p.goals.map((goal) => ({ scope: 'year' as const, goal }))),
                    ...Object.entries(data.months).filter(([k]) => k >= monthKey(todayKey())).flatMap(([, p]) => p.goals.map((goal) => ({ scope: 'month' as const, goal }))),
                    ...Object.entries(data.weeks).filter(([k]) => k >= weekStartKey(todayKey())).flatMap(([, p]) => p.goals.map((goal) => ({ scope: 'week' as const, goal }))),
                  ].filter((g) => !g.goal.done)}
                  onBreakDown={(scope, goal) => {
                    void runAi(async () => { setBreakdownDraft(await suggestGoalBreakdown(data, scope, goal, date, nvidiaKey)) })
                  }}
                  onNextWeek={() => window.scrollTo({ top: 0 })}
                />
              </div>
            ) : null}
            {view === 'year' ? <YearView onBreakDown={breakDown} onChat={(goal) => setChatGoalId(goal.id)} /> : null}
            {view === 'month' ? <MonthView onOpenBlock={(day, id) => { planner.openDay(day); setOpenBlockId(id) }} onBreakDown={breakDown} onChat={(goal) => setChatGoalId(goal.id)} onTimebox={(ids) => openTimebox('month', ids)} timeboxBusy={busy} /> : null}
            {view === 'week' ? <WeekView onOpenBlock={(day, id) => { planner.openDay(day); setOpenBlockId(id) }} onBreakDown={breakDown} onChat={(goal) => setChatGoalId(goal.id)} onTimebox={(ids) => openTimebox('week', ids)} timeboxBusy={busy} /> : null}
            {view === 'habits' ? <HabitsView /> : null}
            {view === 'travel' ? <TravelView /> : null}
            {view === 'stats' ? <StatsView
              reviewWeek={statsWeek ?? weekStartKey(todayKey())}
              onChangeReviewWeek={setStatsWeek}
              onTimeboxNextWeek={(items: WeeklyReview['nextFocus']) => timeboxNextWeek(statsWeek ?? weekStartKey(todayKey()), items)}
              onNotice={setNotice}
              onReviewDay={() => review('day')}
              onReviewWeek={() => review('week')}
              onReschedule={openReschedule}
              missedCount={missedRecent.length}
              onEveningRitual={() => setRitual('evening')}
            /> : null}
          </main>
        )}
      </div>
      <BottomNav addButton={renderAdd("fab")} onOpenSettings={() => setSettingsOpen(true)} />
      {openBlockId ? (
        <BlockSheet key={openBlockId} blockId={openBlockId} onClose={() => setOpenBlockId(null)} onFocus={setFocusId} />
      ) : null}
      {focusBlock ? (
        <FocusTimer blockId={focusBlock.id} title={focusBlock.title} onClose={() => setFocusId(null)} onNotice={setNotice} />
      ) : null}
      {timeboxSetup && !timeboxProposal ? (
        <TimeboxSetupSheet
          anchor={date}
          level={timeboxSetup.level}
          goals={goalsForLevel(data, timeboxSetup.level, date)}
          selected={timeboxSetup.selected}
          options={timeboxOptions}
          data={data}
          busy={busy}
          error={timeboxError}
          onChangeSelected={(ids) => setTimeboxSetup({ ...timeboxSetup, selected: ids })}
          onChangeOptions={setTimeboxOptions}
          onCancel={() => setTimeboxSetup(null)}
          onGenerate={generateTimebox}
        />
      ) : null}
      {timeboxSetup && timeboxProposal ? (
        <TimeboxPreviewSheet
          proposal={timeboxProposal}
          data={data}
          options={timeboxOptions}
          onChange={setTimeboxProposal}
          onBack={() => setTimeboxProposal(null)}
          onCancel={() => {
            setTimeboxProposal(null)
            setTimeboxSetup(null)
          }}
          onApply={() => {
            applyAiTimebox(timeboxProposal)
            setTimeboxProposal(null)
            setTimeboxSetup(null)
          }}
        />
      ) : null}
      {habitPlan ? <HabitPlanSheet items={habitPlan} onClose={() => setHabitPlan(null)} /> : null}
      {settingsOpen ? <SettingsSheet onClose={() => setSettingsOpen(false)} onNotice={setNotice} /> : null}
      <QuickAddSheet open={quickAddOpen} onClose={() => setQuickAddOpen(false)} onAdded={setNotice} />
      {periodPlanOpen ? (
        <div className="sheet-backdrop" onClick={() => setPeriodPlanOpen(false)}>
          <div className="sheet period-plan-sheet" role="dialog" aria-modal="true" aria-labelledby="period-plan-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setPeriodPlanOpen(false) }}>
            <div className="sheet-head">
              <h2 id="period-plan-title">AI period planner</h2>
              <button type="button" className="icon-btn" aria-label="Close AI period planner" onClick={() => setPeriodPlanOpen(false)}>×</button>
            </div>
            <PeriodTimeboxWorkspace
                  request={workspaceRequest}
                  actions={[
                    { id: 'reschedule', label: 'Reschedule missed', description: missedRecent.length ? missedRecent.length + ' missed boxes' : 'No missed boxes', run: openReschedule, disabled: missedRecent.length === 0 },
                    { id: 'habits', label: 'Plan habits', description: data.habits.length ? 'Suggest a schedule for your habits' : 'Add a habit first', disabled: data.habits.length === 0,
                      run: () => { void runAi(async () => { setHabitPlan(await suggestHabitPlan(data, date, nvidiaKey)) }) } },
                    { id: 'weekly-review', label: 'Weekly review', description: 'Review your week and choose the next focus', run: () => showWeeklyReview(weekStartKey(date)) },
                  ] satisfies WorkspaceAction[]}
                  breakdownGoals={[
                    ...Object.entries(data.years).filter(([k]) => k >= todayKey().slice(0, 4)).flatMap(([, p]) => p.goals.map((goal) => ({ scope: 'year' as const, goal }))),
                    ...Object.entries(data.months).filter(([k]) => k >= monthKey(todayKey())).flatMap(([, p]) => p.goals.map((goal) => ({ scope: 'month' as const, goal }))),
                    ...Object.entries(data.weeks).filter(([k]) => k >= weekStartKey(todayKey())).flatMap(([, p]) => p.goals.map((goal) => ({ scope: 'week' as const, goal }))),
                  ].filter((g) => !g.goal.done)}
                  onBreakDown={(scope, goal) => {
                    void runAi(async () => { setBreakdownDraft(await suggestGoalBreakdown(data, scope, goal, date, nvidiaKey)) })
                  }}
                  onNextWeek={() => window.scrollTo({ top: 0 })}
                />
          </div>
        </div>
      ) : null}
      {skipManageOpen ? (
        <div className="sheet-backdrop" onClick={() => setSkipManageOpen(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="day-skip-manage-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setSkipManageOpen(false) }}>
            <div className="sheet-head">
              <h2 id="day-skip-manage-title">Skip days</h2>
              <button type="button" className="icon-btn" aria-label="Close skip days" onClick={() => setSkipManageOpen(false)}>×</button>
            </div>
            <SkipDaysPanel />
          </div>
        </div>
      ) : null}
      {rescheduleMoves ? (
        <ReschedulePreview
          moves={rescheduleMoves}
          onCancel={() => setRescheduleMoves(null)}
          onApply={(moves) => {
            const moved = applyReschedule(moves)
            setRescheduleMoves(null)
            setNotice(moved ? 'Moved ' + moved + ' missed box' + (moved === 1 ? '' : 'es') + '.' : 'Nothing was moved.')
          }}
        />
      ) : null}
      {ritual ? (
        <RitualSheet
          kind={ritual}
          onClose={() => setRitual(null)}
          onSuggest={() => {
            setRitual(null)
            suggestPlan()
          }}
          onReview={() => {
            setRitual(null)
            review('day')
          }}
        />
      ) : null}
      {planDraft ? (
        <DayPlanPreview
          title="Suggested day plan"
          draft={planDraft}
          onCancel={() => setPlanDraft(null)}
          onApply={(draft) => {
            applyDayPlan(draft)
            setPlanDraft(null)
            setNotice('Plan applied.')
          }}
        />
      ) : null}
      {listDraft ? (
        <ListPreview
          title={listDraft.title}
          items={listDraft.items}
          onCancel={() => setListDraft(null)}
          onApply={(items) => {
            applyBreakdown(listDraft.scope, items, listDraft.parentId)
            setListDraft(null)
            setNotice('Added after preview.')
          }}
        />
      ) : null}
      {chatGoalId ? (
        <GoalChatSheet
          goalId={chatGoalId}
          apiKey={nvidiaKey}
          onClose={() => setChatGoalId(null)}
          onBreakdown={async (goalId) => {
            const parent = findGoal(data, goalId)
            if (!parent) throw new AiError('This goal no longer exists.')
            const scope = Object.values(data.years).some((page) => page.goals.some((g) => g.id === goalId))
              ? 'year'
              : Object.values(data.months).some((page) => page.goals.some((g) => g.id === goalId))
                ? 'month'
                : 'week'
            const result = await suggestGoalBreakdown(data, scope, parent, date, nvidiaKey)
            // The chat may have been closed or changed while the AI was working.
            setChatGoalId((current) => (current === goalId ? null : current))
            setBreakdownDraft(result)
          }}
          onSubgoals={(goalId, items) => {
            const parent = findGoal(data, goalId)
            if (!parent) return
            const scope = data.years[date.slice(0, 4)]?.goals.some((g) => g.id === goalId) || Object.values(data.years).some((page) => page.goals.some((g) => g.id === goalId))
              ? 'year'
              : Object.values(data.months).some((page) => page.goals.some((g) => g.id === goalId))
                ? 'month'
                : 'week'
            const weeks = weeksOfMonth(monthKey(date))
            setChatGoalId(null)
            setBreakdownDraft({
              scope,
              parent,
              anchor: date,
              destination: 'week',
              items: items.map((item, index) => ({
                key: 'chat-' + index,
                text: item.text,
                estimatedHours: item.estimatedHours ?? 2,
                target: scope === 'year' ? parent.targetMonth ?? monthKey(date) : scope === 'month' ? weeks[Math.min(index, weeks.length - 1)] ?? weekStartKey(date) : '',
                include: true,
              })),
            })
          }}
          onTimebox={(goalId, hours) => {
            setChatGoalId(null)
            openTimebox('week', [rootGoalId(data, goalId)], hours ? 'Schedule about ' + hours + ' hours this week for the selected goal.' : '')
          }}
        />
      ) : null}
      {breakdownDraft ? (
        <BreakdownPreview
          draft={breakdownDraft}
          onCancel={() => setBreakdownDraft(null)}
          onApply={(draft) => {
            applyGoalBreakdown(draft)
            setBreakdownDraft(null)
          }}
        />
      ) : null}
      {reviewDraft ? (
        <ReviewPreview
          title={reviewDraft.title}
          text={reviewDraft.text}
          onCancel={() => setReviewDraft(null)}
          onApply={(text) => {
            if (reviewDraft.scope === 'week') setWeekReview('reviewImprove', text)
            setReviewDraft(null)
            setNotice(reviewDraft.scope === 'day' ? text : 'Weekly improvement saved.')
          }}
        />
      ) : null}
      {onboarding ? (
        <Onboarding
          onDone={finishOnboarding}
          onOpenSettings={() => {
            finishOnboarding()
            setSettingsOpen(true)
          }}
          onOpenHabits={() => {
            finishOnboarding()
            planner.setView('habits')
          }}
        />
      ) : null}
      <ApplyResultPanel />
      <StaleClientGuard />
      {toast ? (
        <div className={'toast' + (undoLabel ? ' history-toast' : '')} role="status">
          <span>{toast}</span>
          {undoLabel && undoDirection === 'change' && canUndo ? (
            <button
              type="button"
              className="toast-undo"
              onClick={() => {
                undo()
                publishApplyResult(null)
                setNotice('')
              }}
            >
              Undo
            </button>
          ) : null}
          {undoLabel && undoDirection === 'undo' && canRedo ? (
            <button
              type="button"
              className="toast-undo"
              onClick={() => {
                redo()
                setNotice('')
              }}
            >
              Redo
            </button>
          ) : null}
        </div>
      ) : null}
      {drag ? (
        <div className="drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
          {drag.text}
        </div>
      ) : null}
    </div>
  )
}

export default function App() {
  return (
    <PlannerProvider>
      <SyncProvider>
        <GoalHealthProvider><PlannerApp /></GoalHealthProvider>
      </SyncProvider>
    </PlannerProvider>
  )
}
