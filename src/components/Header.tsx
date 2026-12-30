import { usePlanner } from '../PlannerContext'
import { addDays, formatDayLabel, todayKey } from '../time'
import { ChevronIcon, GearIcon } from './Icons'

type Props = {
  onOpenSettings: () => void
}

export function Header({ onOpenSettings }: Props) {
  const { date, setDate } = usePlanner()
  const today = todayKey()

  return (
    <header className="app-header">
      <div className="brand-row">
        <div>
          <p className="brand-kicker">Daily page</p>
          <h1>Timebox</h1>
        </div>
        <button type="button" className="icon-btn header-btn" aria-label="Open settings" onClick={onOpenSettings}>
          <GearIcon />
        </button>
      </div>
      <div className="date-row">
        <button type="button" className="icon-btn" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>
          <ChevronIcon dir="left" />
        </button>
        <label className="date-picker">
          <span>{formatDayLabel(date)}</span>
          <input
            type="date"
            value={date}
            aria-label="Choose a date"
            onChange={(event) => {
              if (event.target.value) setDate(event.target.value)
            }}
          />
        </label>
        <button type="button" className="icon-btn" aria-label="Next day" onClick={() => setDate(addDays(date, 1))}>
          <ChevronIcon dir="right" />
        </button>
        <button
          type="button"
          className={`today-btn${date === today ? ' current' : ''}`}
          onClick={() => setDate(today)}
        >
          Today
        </button>
      </div>
    </header>
  )
}
