import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { computeReviewStats } from '../weeklyReview'
import { addDays, formatWeekLabel, hoursFromMinutes } from '../time'
import type { WeeklyReview } from '../types'

type Props = {
  weekStart: string
  apiKey?: string
  onTimeboxNextWeek?: (items: WeeklyReview['nextFocus']) => void
}

export function WeeklyReviewSheet({ weekStart, onChangeWeek, manualReview }: Props & { onChangeWeek?: (weekStart: string) => void; manualReview?: { well: string; improve: string; onChange: (field: 'reviewWell' | 'reviewImprove', text: string) => void }; onAiReview?: () => void }) {
  const { data } = usePlanner()
  const stats = computeReviewStats(data, weekStart)
  const saved = data.weeks[weekStart]?.aiReview
  const past = Object.entries(data.weeks)
    .filter(([start, page]) => page.aiReview && start !== weekStart)
    .sort((a, b) => b[0].localeCompare(a[0]))
  const [showPast, setShowPast] = useState<string | null>(null)
  const rate = stats.plannedMinutes ? Math.round((stats.doneMinutes / stats.plannedMinutes) * 100) : 0

  return (
    <section className="panel weekly-review" id="stats-weekly-review" aria-labelledby="weekly-review-title">
        <div className="panel-head">
          <h2 id="weekly-review-title">Weekly review</h2>
        </div>
        <div className="stats-day-nav">
          <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => onChangeWeek?.(addDays(weekStart, -7))}>‹</button>
          <span>Week of {formatWeekLabel(weekStart)}</span>
          <button type="button" className="icon-btn" aria-label="Next week" onClick={() => onChangeWeek?.(addDays(weekStart, 7))}>›</button>
        </div>
        <div className="summary-grid review-kpis">
          <div><strong>{hoursFromMinutes(stats.plannedMinutes)}h</strong><span>Planned</span></div>
          <div><strong>{hoursFromMinutes(stats.doneMinutes)}h</strong><span>Done · {rate}%</span></div>
          <div><strong>{stats.missedCount}</strong><span>Missed boxes</span></div>
          <div><strong>{stats.goalsCompleted.length}</strong><span>Goals completed</span></div>
        </div>

        {stats.byCategory.length ? (
          <section className="review-section">
            <h3>Hours by category</h3>
            <ul className="review-list">
              {stats.byCategory.map((c) => (
                <li key={c.id}><span>{c.name}</span><span>{hoursFromMinutes(c.done)}h done / {hoursFromMinutes(c.planned)}h planned</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {stats.byGoal.length ? (
          <section className="review-section">
            <h3>Hours by goal</h3>
            <ul className="review-list">
              {stats.byGoal.map((g) => (
                <li key={g.id}><span>{g.text} <span className={'priority-chip static priority-' + g.priority}>{g.priority}</span></span><span>{hoursFromMinutes(g.done)}h / {hoursFromMinutes(g.planned)}h</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {stats.goalsCompleted.length ? (
          <section className="review-section">
            <h3>Goals completed</h3>
            <p>{stats.goalsCompleted.join(' · ')}</p>
          </section>
        ) : null}
        {stats.habits.length ? (
          <section className="review-section">
            <h3>Habits</h3>
            <ul className="review-list">
              {stats.habits.map((h) => (
                <li key={h.name}><span>{h.name}</span><span>{h.doneDays}/7 days · streak {h.streak}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
        {stats.atRisk.length ? (
          <section className="review-section">
            <h3>Goals at risk</h3>
            <ul className="review-list">
              {stats.atRisk.map((g) => (
                <li key={g.text}><span>{g.text}</span><span className={g.overdue ? 'target-chip static overdue' : 'target-chip static'}>{g.overdue ? 'Overdue · ' : 'Target: '}{g.targetMonth}</span></li>
              ))}
            </ul>
          </section>
        ) : null}

        {manualReview ? (
          <section className="review-section">
            <label className="review-field">
              <span>What went well</span>
              <textarea value={manualReview.well} rows={3} onChange={(e) => manualReview.onChange('reviewWell', e.target.value)} />
            </label>
            <label className="review-field">
              <span>What to improve</span>
              <textarea value={manualReview.improve} rows={3} onChange={(e) => manualReview.onChange('reviewImprove', e.target.value)} />
            </label>
          </section>
        ) : null}
        <section className="review-section">
          <h3>AI review</h3>
          {saved ? <p className="review-text">{saved.text}</p> : <p className="fine-print">Nemotron writes wins, what slipped, and 3 suggestions, then proposes next week's focus.</p>}
        </section>

        {saved && saved.nextFocus.length ? (
          <section className="review-section">
            <h3>Next week's focus</h3>
            <ul className="review-list">
              {saved.nextFocus.map((f) => (
                <li key={f.text}><span>{f.text}</span><span>{f.hours}h</span></li>
              ))}
            </ul>
          </section>
        ) : null}

        {past.length ? (
          <section className="review-section">
            <h3>Past reviews</h3>
            <ul className="review-list past">
              {past.map(([start, page]) => (
                <li key={start}>
                  <button type="button" className="text-btn" onClick={() => setShowPast(showPast === start ? null : start)}>
                    Week of {formatWeekLabel(start)}
                  </button>
                  {showPast === start ? <p className="review-text">{page.aiReview?.text}</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <p className="fine-print">Next week starts {addDays(weekStart, 7)}.</p>
    </section>
  )
}
