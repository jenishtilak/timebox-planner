import { MonthCapacityPanel } from './MonthCapacityPanel'
import { usePlanner } from '../PlannerContext'
import { dayCompletion, monthGrid, monthKey, todayKey, yearKey } from '../time'
import { GoalList } from './GoalList'
import { MonthTargetSuggestions } from './MonthTargetSuggestions'
import { HabitStrip } from './HabitStrip'
import type { GoalItem } from '../types'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function MonthView({ onBreakDown, onChat, onTimebox, timeboxBusy }: { onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void; onTimebox?: (ids: string[]) => void; timeboxBusy?: boolean }) {
  const { data, date, monthPage, yearPage, openDay } = usePlanner()
  const month = monthKey(date)
  const today = todayKey()
  const cells = monthGrid(month)

  return (
    <div className="horizon-stack month-layout">
      <HabitStrip />
      <MonthCapacityPanel key={'capacity-' + month} month={month} />
      <GoalList
        scope="month"
        heading="Month focus"
        lead="Choose what this month is for. Link a focus to a year goal when it belongs to one."
        goals={monthPage.goals}
        parents={yearPage.goals.map((goal) => ({ id: goal.id, text: goal.text }))}
        parentLabel="Year goal"
        onBreakDown={onBreakDown}
        onChat={onChat}
        onTimebox={onTimebox}
        timeboxBusy={timeboxBusy}
      />
      <MonthTargetSuggestions onTimebox={onTimebox} busy={timeboxBusy} />
      <section className="panel" aria-labelledby="month-calendar-heading">
        <div className="panel-head">
          <h2 id="month-calendar-heading">Calendar</h2>
        </div>
        <p className="panel-lead">Days with priorities or time boxes show how complete they are. Tap a day to open it.</p>
        <div className="calendar-weekdays" aria-hidden="true">
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="calendar-grid">
          {cells.map((day, index) => {
            if (!day) return <span key={`blank-${index}`} className="calendar-blank" />
            const completion = dayCompletion(data.days[day])
            const number = Number(day.slice(8))
            return (
              <button
                key={day}
                type="button"
                className={`calendar-day${day === today ? ' current' : ''}${completion.planned ? ' planned' : ''}`}
                aria-label={`${day}${completion.planned ? `, ${Math.round(completion.ratio * 100)} percent complete` : ', no plans'}`}
                onClick={() => openDay(day)}
              >
                <span>{number}</span>
                {completion.planned ? (
                  <span className="progress-track" aria-hidden="true">
                    <span className="progress-fill" style={{ width: `${Math.round(completion.ratio * 100)}%` }} />
                  </span>
                ) : (
                  <span className="calendar-empty" aria-hidden="true" />
                )}
              </button>
            )
          })}
        </div>
        <p className="fine-print">Year {yearKey(date)}</p>
      </section>
    </div>
  )
}
