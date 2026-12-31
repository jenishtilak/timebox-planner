import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import {
  formatDayLabel,
  formatMonthLabel,
  formatWeekLabel,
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
}

const VIEWS: Array<{ id: PlannerView; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
  { id: 'day', label: 'Day' },
  { id: 'habits', label: 'Habits' },
  { id: 'stats', label: 'Stats' },
]

const KICKER: Record<PlannerView, string> = {
  year: 'Yearly page',
  month: 'Monthly page',
  week: 'Weekly page',
  day: 'Daily page',
  habits: 'Habits',
  stats: 'Stats',
}

const CURRENT: Record<PlannerView, string> = {
  year: 'This year',
  month: 'This month',
  week: 'This week',
  day: 'Today',
  habits: 'Today',
  stats: 'Today',
}

export function Header({ onOpenSettings }: Props) {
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
        <div>
          <p className="brand-kicker">{KICKER[view]}</p>
          <h1>Timebox</h1>
        </div>
        <div className="header-actions">
          <SyncChip onOpenSettings={onOpenSettings} />
          <button type="button" className="icon-btn header-btn" aria-label="Open settings" onClick={onOpenSettings}>
            <GearIcon />
          </button>
        </div>
      </div>
      <div className="view-switch header-switch" role="tablist" aria-label="Planner view">
        {VIEWS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            className={view === item.id ? 'active' : ''}
            onClick={() => {
              setView(item.id)
              haptic()
            }}
          >
            <NavIcon name={item.id} />
            {item.label}
          </button>
        ))}
      </div>
      {view === 'stats' ? null : (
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
              <span>{periodLabel}</span>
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
        </div>
      )}
    </header>
  )
}
