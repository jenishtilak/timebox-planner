import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react'
import { PlannerProvider, usePlanner } from './PlannerContext'
import { SyncProvider } from './SyncContext'
import { BrainDump } from './components/BrainDump'
import { Priorities } from './components/Priorities'
import { Timeline } from './components/Timeline'
import { DaySummary } from './components/DaySummary'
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
import { AiError, suggestBreakdown, suggestDayPlan, suggestReview } from './nvidia'
import { dayStats, weekDates } from './follow'
import { SLOT_MINUTES, formatLongDay, todayKey, weekStartKey } from './time'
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
    undo,
    dismissUndo,
    promoteDump,
    placeOnTimeline,
    applyDayPlan,
    applyBreakdown,
    setWeekReview,
    shiftPeriod,
  } = planner
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [openBlockId, setOpenBlockId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [drag, setDrag] = useState<DragPayload | null>(null)
  const [ghost, setGhost] = useState({ x: 0, y: 0 })
  const [dropMinutes, setDropMinutes] = useState<number | null>(null)
  const [dropSlot, setDropSlot] = useState<number | null>(null)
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
    }, undoLabel ? 5200 : 3200)
    return () => window.clearTimeout(timer)
  }, [notice, undoLabel, dismissUndo])

  const toast = notice || undoLabel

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
        setDropSlot(null)
      } else if (priorityEl instanceof HTMLElement && priorityEl.dataset.prioritySlot) {
        setDropSlot(Number(priorityEl.dataset.prioritySlot))
        setDropMinutes(null)
      } else {
        setDropMinutes(null)
        setDropSlot(null)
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
      setDropSlot(null)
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
    const scope = view === 'year' ? 'month' : view === 'month' ? 'week' : 'day'
    void runAi(async () => {
      const items = await suggestBreakdown(data, nvidiaKey, {
        level: view === 'year' ? 'year' : view === 'month' ? 'month' : 'week',
        text: goal.text,
        target: date,
      })
      setListDraft({
        title: scope === 'month' ? 'Monthly focus preview' : scope === 'week' ? 'Weekly priority preview' : 'Daily task preview',
        items,
        scope,
        parentId: goal.id,
      })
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

  function swipeBlocked(target: EventTarget | null) {
    return target instanceof HTMLElement && Boolean(target.closest('.timeline-scroll, .time-block, input, textarea, select, button'))
  }

  function beginSwipe(x: number, y: number, target: EventTarget | null) {
    if (swipeBlocked(target)) return
    swipeRef.current = { x, y }
  }

  function finishSwipe(x: number, y: number) {
    const start = swipeRef.current
    swipeRef.current = null
    if (!start || view === 'stats' || view === 'habits') return
    const dx = x - start.x
    const dy = y - start.y
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.4) return
    shiftPeriod(dx < 0 ? 1 : -1)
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

  const focusBlock = focusId ? day.blocks.find((block) => block.id === focusId) : null

  return (
    <div className={`app-shell theme-${theme}`}>
      <a className="skip-link" href="#main-content">
        Skip to planner
      </a>
      <Header onOpenSettings={() => setSettingsOpen(true)} />
      <div
        id="main-content"
        className="swipe-surface"
        onPointerDown={onSwipeStart}
        onPointerUp={onSwipeEnd}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {view === 'day' ? (
          <>
            <p className="day-caption">{formatLongDay(date)}</p>
            {date === todayKey() ? (
              <div className="ritual-row">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setRitual(new Date().getHours() < 15 ? 'morning' : 'evening')}
                >
                  Plan ritual
                </button>
                <button type="button" className="ghost-btn" onClick={suggestPlan} disabled={busy}>
                  {busy ? 'Asking Nemotron…' : 'Suggest today’s plan'}
                </button>
              </div>
            ) : null}
            <HabitStrip />
            <ReferenceStrip />
            <main className="planner-grid">
              <div className="area-dump">
                <BrainDump onDragStart={startDrag} onNotice={setNotice} />
              </div>
              <div className="area-priorities">
                <Priorities dropSlot={dropSlot} onDragStart={startDrag} onNotice={setNotice} />
              </div>
              <div className="area-timeline">
                <Timeline
                  dropMinutes={dropMinutes === null ? null : Math.round(dropMinutes / SLOT_MINUTES) * SLOT_MINUTES}
                  onOpenBlock={setOpenBlockId}
                  onCreated={setOpenBlockId}
                />
              </div>
              <div className="area-summary">
                <DaySummary onNotice={setNotice} onReview={() => review('day')} />
                <RecurringPanel />
              </div>
            </main>
          </>
        ) : (
          <main className="horizon-main">
            {view === 'year' ? <YearView onBreakDown={breakDown} /> : null}
            {view === 'month' ? <MonthView onBreakDown={breakDown} /> : null}
            {view === 'week' ? <WeekView onBreakDown={breakDown} onReview={() => review('week')} /> : null}
            {view === 'habits' ? <HabitsView /> : null}
            {view === 'stats' ? <StatsView /> : null}
          </main>
        )}
      </div>
      <button
        type="button"
        className="fab"
        aria-label={view === 'habits' ? 'Add a habit' : view === 'year' || view === 'month' || view === 'week' ? 'Add a goal' : 'Add a brain dump item'}
        onClick={() => {
          if (view === 'stats') planner.setView('day')
          const focusField = () => {
            const field = document.querySelector<HTMLInputElement>(
              'input[aria-label="New brain dump item"], input[aria-label="Add a goal"], input[aria-label="Add a habit"]',
            )
            field?.focus()
            field?.scrollIntoView({
              block: 'center',
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            })
          }
          if (view === 'stats') window.setTimeout(focusField, 40)
          else focusField()
          haptic()
        }}
      >
        +
      </button>
      <BottomNav />
      {openBlockId ? (
        <BlockSheet key={openBlockId} blockId={openBlockId} onClose={() => setOpenBlockId(null)} onFocus={setFocusId} />
      ) : null}
      {focusBlock ? (
        <FocusTimer blockId={focusBlock.id} title={focusBlock.title} onClose={() => setFocusId(null)} onNotice={setNotice} />
      ) : null}
      {settingsOpen ? <SettingsSheet onClose={() => setSettingsOpen(false)} onNotice={setNotice} /> : null}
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
      {toast ? (
        <div className="toast" role="status">
          <span>{toast}</span>
          {undoLabel ? (
            <button
              type="button"
              className="toast-undo"
              onClick={() => {
                undo()
                setNotice('Restored.')
              }}
            >
              Undo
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
        <PlannerApp />
      </SyncProvider>
    </PlannerProvider>
  )
}
