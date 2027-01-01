import { usePlanner } from '../PlannerContext'
import { AnalyticsPanels } from './AnalyticsPanels'
import { dayStats, habitStreak, hoursByCategory, recentWeekStarts, weekDates } from '../follow'
import { hoursFromMinutes, todayKey, weekStartKey } from '../time'

export function StatsView({ onOpenReview }: { onOpenReview?: (weekStart: string) => void }) {
  const { data } = usePlanner()
  const today = todayKey()
  const week = weekDates(weekStartKey(today))
  const weekStats = week.map((date) => dayStats(data, date))
  const planned = weekStats.reduce((sum, item) => sum + item.planned, 0)
  const done = weekStats.reduce((sum, item) => sum + item.done, 0)
  const rate = planned === 0 ? 0 : Math.round((done / planned) * 100)
  const categories = hoursByCategory(data, week)
  const trend = recentWeekStarts(today).map((start) => {
    const stats = weekDates(start).map((date) => dayStats(data, date))
    const weekPlanned = stats.reduce((sum, item) => sum + item.planned, 0)
    const weekDone = stats.reduce((sum, item) => sum + item.done, 0)
    return {
      start,
      rate: weekPlanned === 0 ? 0 : weekDone / weekPlanned,
    }
  })
  const maxRate = Math.max(0.01, ...trend.map((item) => item.rate))

  return (
    <div className="horizon-stack stats-layout analytics-layout">
      <AnalyticsPanels />
      <section className="panel weekly-review-entry">
        <div className="panel-head">
          <h2>Weekly review</h2>
        </div>
        <p className="panel-lead">Plan vs done for this week, missed boxes, habits, goals at risk, and an AI review with next week's focus.</p>
        <button type="button" className="primary-btn" onClick={() => onOpenReview?.(weekStartKey(today))}>
          Open weekly review
        </button>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>This week</h2>
        </div>
        <div className="summary-grid">
          <div>
            <strong>{rate}%</strong>
            <span>Planned vs done</span>
          </div>
          <div>
            <strong>
              {done}/{planned || 0}
            </strong>
            <span>Items finished</span>
          </div>
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Boxed hours</h2>
        </div>
        {categories.length === 0 ? (
          <div className="empty-state">
            <strong>No boxed hours this week</strong>
            <span>Place a few time boxes on Day view and they will show up here by category.</span>
          </div>
        ) : null}
        <ul className="stat-list">
          {categories.map((row) => (
            <li key={row.id}>
              <span>{row.name}</span>
              <strong>{hoursFromMinutes(row.minutes)}h</strong>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Streaks</h2>
        </div>
        {data.habits.length === 0 ? (
          <div className="empty-state">
            <strong>No habit streaks yet</strong>
            <span>Check off a habit on consecutive days to start a streak.</span>
          </div>
        ) : null}
        <ul className="stat-list">
          {data.habits.map((habit) => (
            <li key={habit.id}>
              <span>{habit.name}</span>
              <strong>{habitStreak(data, habit.id)} days</strong>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Weekly trend</h2>
        </div>
        <div className="trend-chart" aria-label="Completion rate for the last six weeks">
          {trend.map((item) => (
            <div key={item.start} className="trend-bar">
              <span style={{ height: `${Math.round((item.rate / maxRate) * 100)}%` }} />
              <small>{Math.round(item.rate * 100)}%</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
