import { PeriodPriorityStats } from './PeriodPriorities'
import { dailyTravelMinutes, formatTravel } from '../places'
import { usePlanner } from '../PlannerContext'
import { AnalyticsPanels } from './AnalyticsPanels'
import { DaySummary } from './DaySummary'
import { WeeklyReviewSheet } from './WeeklyReviewSheet'
import { dayStats, habitStreak, hoursByCategory, recentWeekStarts, weekDates } from '../follow'
import { addDays, formatDayLabel, getWeek, hoursFromMinutes, todayKey, weekStartKey } from '../time'
import type { WeeklyReview } from '../types'

type Props = {
  reviewWeek: string
  onChangeReviewWeek: (weekStart: string) => void
  onTimeboxNextWeek: (items: WeeklyReview['nextFocus']) => void
  onNotice: (message: string) => void
  onReviewDay: () => void
  onReviewWeek: () => void
  onReschedule: () => void
  missedCount: number
  onEveningRitual: () => void
}

export function StatsView({
  reviewWeek,
  onChangeReviewWeek,
  onTimeboxNextWeek,
  onNotice,
  onReviewDay,
  onReviewWeek,
  onReschedule,
  missedCount,
  onEveningRitual,
}: Props) {
  const { data, date, setDate, setWeekReview, nvidiaKey } = usePlanner()
  const today = todayKey()
  const week = weekDates(weekStartKey(today))
  const weekStats = week.map((d) => dayStats(data, d))
  const planned = weekStats.reduce((sum, item) => sum + item.planned, 0)
  const done = weekStats.reduce((sum, item) => sum + item.done, 0)
  const rate = planned === 0 ? 0 : Math.round((done / planned) * 100)
  const categories = hoursByCategory(data, week)
  const trend = recentWeekStarts(today).map((start) => {
    const stats = weekDates(start).map((d) => dayStats(data, d))
    const weekPlanned = stats.reduce((sum, item) => sum + item.planned, 0)
    const weekDone = stats.reduce((sum, item) => sum + item.done, 0)
    return { start, rate: weekPlanned === 0 ? 0 : weekDone / weekPlanned }
  })
  const maxRate = Math.max(0.01, ...trend.map((item) => item.rate))
  const reviewPage = getWeek(data, reviewWeek)

  return (
    <div className="horizon-stack stats-layout analytics-layout">
      <section className="stats-end-of-day" id="stats-end-of-day" aria-label="Today and end of day">
        <div className="stats-day-nav panel">
          <button type="button" className="icon-btn" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>‹</button>
          <span>
            <strong>{date === today ? 'Today' : formatDayLabel(date)}</strong>
            <small>{formatDayLabel(date)}</small>
          </span>
          <button type="button" className="icon-btn" aria-label="Next day" onClick={() => setDate(addDays(date, 1))}>›</button>
          {date !== today ? (
            <button type="button" className="text-btn" onClick={() => setDate(today)}>Today</button>
          ) : null}
        </div>
        <DaySummary onNotice={onNotice} onReview={onReviewDay} onReschedule={onReschedule} missedCount={missedCount} onEveningRitual={onEveningRitual} />
      </section>
      {data.places?.items.length ? (
        <section className="panel travel-stats" aria-labelledby="travel-stats-heading">
          <div className="panel-head"><h2 id="travel-stats-heading">Daily travel time</h2></div>
          <ul className="stat-list">
            {week.map((d) => (
              <li key={d}><span>{formatDayLabel(d)}</span><strong>{formatTravel(dailyTravelMinutes(data, d))}</strong></li>
            ))}
          </ul>
        </section>
      ) : null}
      <PeriodPriorityStats />
      <WeeklyReviewSheet
        weekStart={reviewWeek}
        apiKey={nvidiaKey}
        onTimeboxNextWeek={onTimeboxNextWeek}
        onChangeWeek={onChangeReviewWeek}
        manualReview={{
          well: reviewPage.reviewWell,
          improve: reviewPage.reviewImprove,
          onChange: (field, text) => setWeekReview(field, text, reviewWeek),
        }}
        onAiReview={onReviewWeek}
      />
      <AnalyticsPanels />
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
              <span style={{ height: Math.round((item.rate / maxRate) * 100) + '%' }} />
              <small>{Math.round(item.rate * 100)}%</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

