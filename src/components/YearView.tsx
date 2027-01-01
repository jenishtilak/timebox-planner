import { usePlanner } from '../PlannerContext'
import { dayCompletion, daysInMonth, getMonth, monthKey, todayKey, yearKey } from '../time'
import { GoalList } from './GoalList'
import type { GoalItem } from '../types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function monthProgress(data: ReturnType<typeof usePlanner>['data'], month: string) {
  const goals = getMonth(data, month).goals
  if (goals.length > 0) {
    const done = goals.filter((goal) => goal.done).length
    return { ratio: done / goals.length, label: `${done}/${goals.length} goals` }
  }
  const days = daysInMonth(month)
  let planned = 0
  let score = 0
  for (const day of days) {
    const completion = dayCompletion(data.days[day])
    if (!completion.planned) continue
    planned += 1
    score += completion.ratio
  }
  if (planned === 0) return { ratio: 0, label: 'No plans' }
  return { ratio: score / planned, label: planned === 1 ? '1 planned day' : `${planned} planned days` }
}

export function YearView({ onBreakDown, onChat }: { onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void }) {
  const { data, date, yearPage, openMonth } = usePlanner()
  const year = yearKey(date)
  const currentMonth = monthKey(todayKey())

  return (
    <div className="horizon-stack year-layout">
      <GoalList
        scope="year"
        heading="Year goals"
        lead="Set the year’s direction. Check a goal off when it is done."
        goals={yearPage.goals}
        onBreakDown={onBreakDown}
        onChat={onChat}
      />
      <section className="panel" aria-labelledby="year-months-heading">
        <div className="panel-head">
          <h2 id="year-months-heading">Months</h2>
        </div>
        <p className="panel-lead">Each month shows goal progress, or how complete its planned days are.</p>
        <div className="month-grid">
          {MONTHS.map((label, index) => {
            const month = `${year}-${String(index + 1).padStart(2, '0')}`
            const progress = monthProgress(data, month)
            return (
              <button
                key={month}
                type="button"
                className={`month-card${month === currentMonth ? ' current' : ''}`}
                onClick={() => openMonth(month)}
              >
                <span className="month-name">{label}</span>
                <span className="progress-track" aria-hidden="true">
                  <span className="progress-fill" style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
                </span>
                <span className="month-meta">{progress.label}</span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
