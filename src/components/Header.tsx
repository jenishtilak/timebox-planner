import '../v28.css'
import { UnplannedControls } from './GoalHealth'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import {
  formatDayLabel,
  formatLongDay,
  formatMonthLabel,
  formatWeekLabel,
  formatWeekLabelShort,
  monthKey,
  todayKey,
  weekStartKey,
  yearKey,
} from '../time'
import { ChevronIcon, GearIcon, NavIcon } from './Icons'
import { SyncChip } from './SyncChip'
import type { PlannerView } from '../types'

type Props = {
  onOpenSettings: () => void
  addButton?: ReactNode
  planningActions?: ReactNode
  notifications?: ReactNode
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 5) return 'Up late? Plan tomorrow'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function heroDate(view: PlannerView, date: string): string {
  if (view === 'year') return yearKey(date)
  if (view === 'month') return formatMonthLabel(monthKey(date))
  if (view === 'week') return formatWeekLabel(weekStartKey(date))
  return formatLongDay(date)
}

const PRIMARY_VIEWS: Array<{ id: PlannerView; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
  { id: 'day', label: 'Day' },
  { id: 'timebox', label: 'Timebox' },
]

const MORE_VIEWS: Array<{ id: PlannerView; label: string }> = [
  { id: 'habits', label: 'Habits' },
  { id: 'stats', label: 'Stats' },
  { id: 'travel', label: 'Travel' },
]

const KICKER: Record<PlannerView, string> = {
  year: 'Yearly page',
  month: 'Monthly page',
  week: 'Weekly page',
  day: 'Daily page',
  timebox: 'AI planning workspace',
  habits: 'Habits',
  stats: 'Stats',
  travel: 'Travel planner',
}

const CURRENT: Record<PlannerView, string> = {
  year: 'This year',
  month: 'This month',
  week: 'This week',
  day: 'Today',
  timebox: 'Today',
  habits: 'Today',
  stats: 'Today',
  travel: 'Today',
}

export function Header({ onOpenSettings, addButton, planningActions, notifications }: Props) {
  const history = usePlanner()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!moreOpen) return
    const onDown = (e: MouseEvent) => { if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [moreOpen])
  const { date, setDate, view, setView, shiftPeriod, goCurrent } = usePlanner()
  const today = todayKey()
  const isCurrent =
    view === 'day' || view === 'habits'
      ? date === today
      : view === 'week'
        ? weekStartKey(date) === weekStartKey(today)
        : view === 'month'
          ? monthKey(date) === monthKey(today)
          : yearKey(date) === yearKey(today)

  const periodLabel =
    view === 'year'
      ? yearKey(date)
      : view === 'month'
        ? formatMonthLabel(monthKey(date))
        : view === 'week'
          ? formatWeekLabel(weekStartKey(date))
          : formatDayLabel(date)

  return (
    <header className="app-header">
      <div className="brand-row">
        <div className="brand-title">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 7.5V12l3 2" />
            </svg>
          </span>
          <div>
            <p className="brand-kicker">{KICKER[view]}</p>
            <h1>Timebox</h1>
          </div>
        </div>
        <div className="header-actions">
          {notifications}
          {addButton}
          <div className="history-buttons" role="group" aria-label="Undo and redo">
            <button type="button" className="icon-btn header-btn" aria-label="Undo" disabled={!history.canUndo}
              title={history.canUndo ? 'Undo: ' + history.undoActionLabel + ' (Ctrl/Cmd+Z)' : 'Nothing to undo'}
              onClick={history.undo}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button type="button" className="icon-btn header-btn" aria-label="Redo" disabled={!history.canRedo}
              title={history.canRedo ? 'Redo: ' + history.redoActionLabel + ' (Ctrl/Cmd+Shift+Z)' : 'Nothing to redo'}
              onClick={history.redo}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>
          <SyncChip onOpenSettings={onOpenSettings} />
          <button type="button" className="icon-btn header-btn" aria-label="Open settings" onClick={onOpenSettings}>
            <GearIcon />
          </button>
        </div>
      </div>
      <p className="hero-greeting">{greeting()}</p>
      <p className="hero-date">{heroDate(view, date)}</p>
      <div className="view-switch header-switch" role="tablist" aria-label="Planner view">
        {PRIMARY_VIEWS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            className={view === item.id ? 'active' : ''}
            onClick={() => {
              setView(item.id)
              setMoreOpen(false)
              haptic()
            }}
          >
            <NavIcon name={item.id} />
            {item.label}
          </button>
        ))}
        <div className="header-more-wrap" ref={moreRef}>
          <button
            type="button"
            className={'header-more-btn' + (MORE_VIEWS.some((m) => m.id === view) ? ' active' : '')}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            aria-label="More views"
            onClick={() => setMoreOpen((v) => !v)}
          >
            {MORE_VIEWS.find((m) => m.id === view)?.label ? 'More · ' + MORE_VIEWS.find((m) => m.id === view)!.label : 'More'} ▾
          </button>
          {moreOpen ? (
            <div className="header-more-menu" role="menu" aria-label="More views">
              {MORE_VIEWS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className={view === item.id ? 'active' : ''}
                  onClick={() => {
                    setView(item.id)
                    setMoreOpen(false)
                    haptic()
                  }}
                >
                  <NavIcon name={item.id} />
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {view === 'stats' || view === 'travel' || view === 'timebox' ? null : (
        <div className="date-row">
          <button
            type="button"
            className="icon-btn"
            aria-label={`Previous ${view === 'habits' ? 'day' : view}`}
            onClick={() => {
              shiftPeriod(-1)
              haptic()
            }}
          >
            <ChevronIcon dir="left" />
          </button>
          {view === 'day' || view === 'habits' ? (
            <label className="date-picker">
              <span>{periodLabel}</span>
              <input
                type="date"
                value={date}
                aria-label="Choose a date"
                onChange={(event) => {
                  if (event.target.value) setDate(event.target.value)
                }}
              />
            </label>
          ) : (
            <div className="date-picker period-label">
              {view === 'week' ? (
                <>
                  <span className="label-full">{periodLabel}</span>
                  <span className="label-short" aria-hidden="true">
                    {formatWeekLabelShort(weekStartKey(date))}
                  </span>
                </>
              ) : (
                <span>{periodLabel}</span>
              )}
            </div>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={`Next ${view === 'habits' ? 'day' : view}`}
            onClick={() => {
              shiftPeriod(1)
              haptic()
            }}
          >
            <ChevronIcon dir="right" />
          </button>
          <button type="button" className={`today-btn${isCurrent ? ' current' : ''}`} onClick={goCurrent}>
            {view === 'habits' ? 'Today' : CURRENT[view]}
          </button>
          {planningActions}
        </div>
      )}
      <UnplannedControls />
      {view === 'stats' || view === 'travel' || view === 'timebox' ? <div className="date-row planning-only-row">{planningActions}</div> : null}
    </header>
  )
}
