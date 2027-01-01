import { TermQueue } from './TermPlanning'
import { BeyondYear } from './GoalTerms'
import { PriorityLayout } from './PriorityQueue'
import { PeriodPriorities } from './PeriodPriorities'
import { usePlanner } from '../PlannerContext'
import { dayCompletion, daysInMonth, getMonth, monthKey, todayKey, yearKey } from '../time'
import { GoalList } from './GoalList'
import type { GoalItem } from '../types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function monthProgress(data: ReturnType<typeof usePlanner>['data'], month: string) {
  const goals = getMonth(data, month).goals
  const count = goals.length === 1 ? '1 goal' : goals.length + ' goals'
  if (goals.length > 0) {
    const done = goals.filter((goal) => goal.done).length
    return { ratio: done / goals.length, label: count, detail: done + ' of ' + count + ' done' }
  }
  let planned = 0
  let score = 0
  for (const day of daysInMonth(month)) {
    const completion = dayCompletion(data.days[day])
    if (!completion.planned) continue
    planned += 1
    score += completion.ratio
  }
  if (planned === 0) return { ratio: 0, label: '0 goals', detail: 'No plans' }
  const ratio = score / planned
  return { ratio, label: '0 goals', detail: Math.round(ratio * 100) + '% of planned days complete' }
}

export function YearView({ onBreakDown, onChat }: { onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void }) {
  const { data, date, yearPage, openMonth } = usePlanner()
  const year = yearKey(date)
  const currentMonth = monthKey(todayKey())

  return (
    <div className="horizon-stack year-layout">
      <PriorityLayout scope="year" date={date} top={<PeriodPriorities scope="year" />} />
      <section className="panel year-months" aria-labelledby="year-months-heading">
        <h2 id="year-months-heading">Months in {year}</h2>
        <div className="year-month-grid">
          {MONTHS.map((label, index) => {
            const month = year + '-' + String(index + 1).padStart(2, '0')
            const progress = monthProgress(data, month)
            return (
              <button
                key={month}
                type="button"
                className={'month-card year-month-chip' + (month === currentMonth ? ' current' : '')}
                onClick={() => openMonth(month)}
                aria-label={'Open ' + label + ' ' + year + ', ' + progress.label + ', ' + progress.detail}
                title={label + ' ' + year + ': ' + progress.detail}
                aria-current={month === currentMonth ? 'date' : undefined}
              >
                <span className="year-month-top">
                  <span className="month-name">{label}</span>
                  <span className="month-meta">{progress.label}</span>
                </span>
                <span className="progress-track" aria-hidden="true">
                  <span className="progress-fill" style={{ width: Math.round(progress.ratio * 100) + '%' }} />
                </span>
              </button>
            )
          })}
        </div>
      </section>
      <div className="year-goals">
        <GoalList
          scope="year"
          heading="Year goals"
          lead="Set the year’s direction. Check a goal off when it is done."
          goals={yearPage.goals}
          onBreakDown={onBreakDown}
          onChat={onChat}
        />
      </div>
      <TermQueue compact />
      <BeyondYear year={year} />
    </div>
  )
}
