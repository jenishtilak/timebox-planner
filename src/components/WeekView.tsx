import { usePlanner } from '../PlannerContext'
import {
  addDays,
  dayCompletion,
  formatDayLabel,
  getMonth,
  hoursFromMinutes,
  monthKey,
  todayKey,
  weekStartKey,
} from '../time'
import { GoalList } from './GoalList'
import { HabitStrip } from './HabitStrip'
import type { GoalItem } from '../types'

export function WeekView({ onOpenReview, onBreakDown, onChat, onReview, onTimebox, timeboxBusy }: { onOpenReview?: (weekStart: string) => void; onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void; onReview: () => void; onTimebox?: (ids: string[]) => void; timeboxBusy?: boolean }) {
  const { data, date, weekPage, openDay, setWeekReview } = usePlanner()
  const weekStart = weekStartKey(date)
  const today = todayKey()
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
  const parentGoals = [...new Set(days.map((day) => monthKey(day)))].flatMap((month) =>
    getMonth(data, month).goals.map((goal) => ({ id: goal.id, text: goal.text })),
  )

  return (
    <div className="horizon-stack week-layout">
      <HabitStrip />
      <GoalList
        scope="week"
        heading="Week priorities"
        lead="Name this week’s priorities. Link one to a monthly focus when it supports that focus."
        goals={weekPage.goals}
        parents={parentGoals}
        parentLabel="Month focus"
        onBreakDown={onBreakDown}
        onChat={onChat}
        onTimebox={onTimebox}
        timeboxBusy={timeboxBusy}
      />
      <section className="panel" aria-labelledby="week-days-heading">
        <div className="panel-head">
          <h2 id="week-days-heading">Seven days</h2>
        </div>
        <p className="panel-lead">Each day shows its top three and boxed hours. Tap a day to open it.</p>
        <div className="week-days">
          {days.map((day) => {
            const completion = dayCompletion(data.days[day])
            const priorities = data.days[day]?.priorities ?? [null, null, null]
            return (
              <button
                key={day}
                type="button"
                className={`week-day${day === today ? ' current' : ''}`}
                onClick={() => openDay(day)}
              >
                <span className="week-day-head">
                  <strong>{formatDayLabel(day)}</strong>
                  <span>{completion.boxedMinutes > 0 ? `${hoursFromMinutes(completion.boxedMinutes)} h boxed` : 'No boxes'}</span>
                </span>
                <ol className="week-priorities">
                  {[0, 1, 2].map((index) => {
                    const item = priorities[index]
                    return (
                      <li key={index} className={item?.done ? 'done' : ''}>
                        {item?.text || '—'}
                      </li>
                    )
                  })}
                </ol>
              </button>
            )
          })}
        </div>
      </section>
      <section className="panel" aria-labelledby="week-review-heading">
        <div className="panel-head">
          <h2 id="week-review-heading">Weekly review</h2>
        </div>
        <label className="review-field">
          <span>What went well</span>
          <textarea
            value={weekPage.reviewWell}
            rows={3}
            onChange={(event) => setWeekReview('reviewWell', event.target.value)}
          />
        </label>
        <label className="review-field">
          <span>What to improve</span>
          <textarea
            value={weekPage.reviewImprove}
            rows={3}
            onChange={(event) => setWeekReview('reviewImprove', event.target.value)}
          />
        </label>
        <button type="button" className="ghost-btn" onClick={onReview}>
          AI review
        </button>
        <button type="button" className="primary-btn weekly-review-open" onClick={() => onOpenReview?.(weekStart)}>
          Weekly review
        </button>
        {weekPage.aiReview ? <p className="review-text saved-review">{weekPage.aiReview.text}</p> : null}
      </section>
    </div>
  )
}
