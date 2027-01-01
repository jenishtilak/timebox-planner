import { CapacityAnalytics } from './MonthCapacityPanel'
import { useMemo, useState } from 'react'
import {
  goalsByCategory,
  goalsForPeriod,
  periodDates,
  periodKey,
  periodLabel,
  shiftPeriodAnchor,
  timeByCategory,
  type AnalyticsScope,
  type CategoryRow,
} from '../analytics'

import { goalHours } from '../goalHours'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import { monthShort } from './GoalList'
import { hoursFromMinutes, todayKey } from '../time'
import { ChevronIcon } from './Icons'

const SCOPES: Array<{ id: AnalyticsScope; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
]

function colorVar(color: CategoryRow['color']): string {
  if (color === 'none') return 'var(--muted)'
  if (color === 'ink') return 'var(--inkblue)'
  return `var(--${color})`
}

function Donut({ slices, centerTop, centerBottom }: { slices: Array<{ id: string; color: CategoryRow['color']; value: number }>; centerTop: string; centerBottom: string }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const radius = 54
  const circumference = 2 * Math.PI * radius
  let offset = 0
  return (
    <svg className="donut" viewBox="0 0 140 140" role="img" aria-label={`${centerTop} ${centerBottom} by category`}>
      <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--rule)" strokeWidth="18" />
      {total > 0
        ? slices
            .filter((slice) => slice.value > 0)
            .map((slice) => {
              const length = (slice.value / total) * circumference
              const dash = `${Math.max(length - 1.5, 0.5)} ${circumference}`
              const element = (
                <circle
                  key={slice.id}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke={colorVar(slice.color)}
                  strokeWidth="18"
                  strokeDasharray={dash}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 70 70)"
                />
              )
              offset += length
              return element
            })
        : null}
      <text x="70" y="68" textAnchor="middle" className="donut-top">
        {centerTop}
      </text>
      <text x="70" y="86" textAnchor="middle" className="donut-bottom">
        {centerBottom}
      </text>
    </svg>
  )
}

export function AnalyticsPanels() {
  const { data, date } = usePlanner()
  const [scope, setScope] = useState<AnalyticsScope>('month')
  const [anchor, setAnchor] = useState(() => date || todayKey())

  const goals = useMemo(() => goalsByCategory(data, goalsForPeriod(data, scope, anchor)), [data, scope, anchor])
  const time = useMemo(() => timeByCategory(data, periodDates(scope, anchor)), [data, scope, anchor])
  const maxPlanned = Math.max(1, ...time.rows.map((row) => row.plannedMinutes))
  const label = periodLabel(scope, anchor)
  const isCurrent = periodKey(scope, anchor) === periodKey(scope, todayKey())
  const timeRows = time.rows.filter((row) => row.plannedMinutes > 0)
  const completionRate = time.plannedMinutes ? Math.round((time.doneMinutes / time.plannedMinutes) * 100) : 0

  function move(amount: number) {
    setAnchor((current) => shiftPeriodAnchor(scope, current, amount))
    haptic()
  }

  return (
    <>
      <section className="panel analytics-controls" aria-label="Analytics period">
        <div className="segmented" role="tablist" aria-label="Analytics range">
          {SCOPES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={scope === item.id}
              className={scope === item.id ? 'active' : ''}
              onClick={() => {
                setScope(item.id)
                haptic()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="period-nav">
          <button type="button" className="icon-btn" aria-label={`Previous ${scope}`} onClick={() => move(-1)}>
            <ChevronIcon dir="left" />
          </button>
          <div className="period-nav-label" aria-live="polite">
            <strong>{label}</strong>
            {!isCurrent ? (
              <button type="button" className="text-btn" onClick={() => setAnchor(todayKey())}>
                Back to current
              </button>
            ) : (
              <span>Current {scope}</span>
            )}
          </div>
          <button type="button" className="icon-btn" aria-label={`Next ${scope}`} onClick={() => move(1)}>
            <ChevronIcon dir="right" />
          </button>
        </div>
      </section>

      <section className="panel" aria-labelledby="goals-category-heading">
        <div className="panel-head">
          <h2 id="goals-category-heading">Goals by category</h2>
        </div>
        <p className="panel-lead">
          {scope === 'year' ? 'Year' : scope === 'month' ? 'Month' : 'Week'} goals for {label}: how many, and how many are done.
        </p>
        {goals.total.total === 0 ? (
          <div className="empty-state">
            <strong>No goals for this {scope}</strong>
            <span>Add goals on the {scope === 'year' ? 'Year' : scope === 'month' ? 'Month' : 'Week'} page and tag them with a category.</span>
          </div>
        ) : null}
        <ul className="cat-bars">
          {goals.rows.map((row) => (
            <li key={row.id} className={row.total === 0 ? 'is-empty' : ''}>
              <div className="cat-bar-head">
                <span className="cat-name">
                  <span className="category-dot" style={{ background: colorVar(row.color) }} />
                  {row.name}
                </span>
                <span className="cat-figures">
                  <strong>{row.total}</strong> goal{row.total === 1 ? '' : 's'} · {row.done} done · {row.completion}%
                </span>
              </div>
              {row.highTotal > 0 ? (
                <div className="cat-high">
                  <span className="priority-chip static priority-high">high</span> {row.highDone}/{row.highTotal} high-priority done
                </div>
              ) : null}
              <div className="cat-track" aria-hidden="true">
                {row.completion > 0 ? (
                  <span className="cat-fill" style={{ width: row.completion + '%', background: colorVar(row.color) }} />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        <div className="cat-total">
          <span>Total</span>
          <span>
            <strong>{goals.total.total}</strong> goal{goals.total.total === 1 ? '' : 's'} · {goals.total.done} done ·{' '}
            {goals.total.completion}%
          </span>
        </div>
        {goals.total.highTotal > 0 ? (
          <p className="fine-print cat-high-total">
            High priority: {goals.total.highDone} of {goals.total.highTotal} done
          </p>
        ) : null}
      </section>

      <CapacityAnalytics scope={scope} anchor={anchor} />

      <GoalProgressPanel scope={scope} anchor={anchor} />

      <TargetStatusPanel scope={scope} anchor={anchor} />

      <section className="panel" aria-labelledby="time-category-heading">
        <div className="panel-head">
          <h2 id="time-category-heading">Time by category</h2>
        </div>
        <p className="panel-lead">Hours planned in time boxes, and hours completed, for {label}.</p>
        <div className="time-overview">
          <Donut
            slices={time.rows.map((row) => ({ id: row.id, color: row.color, value: row.plannedMinutes }))}
            centerTop={`${hoursFromMinutes(time.plannedMinutes)}h`}
            centerBottom="planned"
          />
          <div className="summary-grid time-kpis">
            <div>
              <strong>{hoursFromMinutes(time.plannedMinutes)}h</strong>
              <span>Planned</span>
            </div>
            <div>
              <strong>{hoursFromMinutes(time.doneMinutes)}h</strong>
              <span>Completed</span>
            </div>
            <div>
              <strong>{completionRate}%</strong>
              <span>Of planned time done</span>
            </div>
            <div>
              <strong>{timeRows.length}</strong>
              <span>Categories used</span>
            </div>
          </div>
        </div>
        {timeRows.length === 0 ? (
          <div className="empty-state">
            <strong>No time boxes in this {scope}</strong>
            <span>Place time boxes on the Day view and give them a category to see the split here.</span>
          </div>
        ) : (
          <>
            <div className="legend-inline" aria-hidden="true">
              <span>
                <i className="legend-swatch planned" /> Planned
              </span>
              <span>
                <i className="legend-swatch done" /> Completed
              </span>
            </div>
            <ul className="cat-bars time-bars">
              {timeRows.map((row) => (
                <li key={row.id}>
                  <div className="cat-bar-head">
                    <span className="cat-name">
                      <span className="category-dot" style={{ background: colorVar(row.color) }} />
                      {row.name}
                    </span>
                    <span className="cat-figures">
                      <strong>{hoursFromMinutes(row.plannedMinutes)}h</strong> planned · {hoursFromMinutes(row.doneMinutes)}h done ·{' '}
                      {row.share}%
                    </span>
                  </div>
                  <div className="time-track" aria-hidden="true">
                    <span
                      className="time-planned"
                      style={{
                        width: `${(row.plannedMinutes / maxPlanned) * 100}%`,
                        background: `color-mix(in srgb, ${colorVar(row.color)} 32%, var(--card))`,
                      }}
                    />
                    <span
                      className="time-done"
                      style={{ width: `${(row.doneMinutes / maxPlanned) * 100}%`, background: colorVar(row.color) }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  )
}

function GoalProgressPanel({ scope, anchor }: { scope: AnalyticsScope; anchor: string }) {
  const { data } = usePlanner()
  const hours = goalHours(data)
  const goals = goalsForPeriod(data, scope, anchor)
  const linked = goals.filter((goal) => (hours.get(goal.id)?.scheduled ?? 0) > 0)
  return (
    <section className="panel" aria-labelledby="goal-progress-heading">
      <div className="panel-head">
        <h2 id="goal-progress-heading">Goal progress</h2>
      </div>
      <p className="panel-lead">Hours scheduled and done in time boxes linked to each goal.</p>
      {linked.length === 0 ? (
        <div className="empty-state">
          <strong>No linked time boxes yet</strong>
          <span>Use Timebox with AI on your goals and the hours will show up here.</span>
        </div>
      ) : (
        <ul className="goal-progress-list">
          {linked.map((goal) => {
            const time = hours.get(goal.id) ?? { scheduled: 0, done: 0 }
            const category = data.categories.find((item) => item.id === goal.categoryId)
            const pct = time.scheduled ? Math.round((time.done / time.scheduled) * 100) : 0
            const priority = goal.priority ?? 'medium'
            return (
              <li key={goal.id}>
                <div className="cat-bar-head">
                  <span className="cat-name">
                    <span className="category-dot" style={{ background: colorVar(category?.color ?? 'none') }} />
                    {goal.text}
                    <span className={'priority-chip static priority-' + priority}>{priority}</span>
                  </span>
                  <span className="cat-figures">
                    <strong>{hoursFromMinutes(time.done)}h</strong> done / {hoursFromMinutes(time.scheduled)}h scheduled
                  </span>
                </div>
                <div className="cat-track" aria-hidden="true">
                  {pct > 0 ? <span className="cat-fill" style={{ width: pct + '%', background: colorVar(category?.color ?? 'none') }} /> : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function TargetStatusPanel({ scope, anchor }: { scope: AnalyticsScope; anchor: string }) {
  const { data } = usePlanner()
  const currentMonth = todayKey().slice(0, 7)
  const goals = goalsForPeriod(data, scope, anchor).filter((goal) => goal.targetMonth)
  if (goals.length === 0) return null
  const done = goals.filter((goal) => goal.done)
  const overdue = goals.filter((goal) => !goal.done && (goal.targetMonth ?? '') < currentMonth)
  const onTrack = goals.filter((goal) => !goal.done && (goal.targetMonth ?? '') >= currentMonth)
  const groups = [
    { id: 'ontrack', label: 'On track', items: onTrack },
    { id: 'overdue', label: 'Overdue', items: overdue },
    { id: 'done', label: 'Done', items: done },
  ]
  return (
    <section className="panel" aria-labelledby="target-status-heading">
      <div className="panel-head">
        <h2 id="target-status-heading">Target months</h2>
      </div>
      <p className="panel-lead">Goals with a target month: on track, or overdue when the target month has passed and the goal is not done.</p>
      <div className="summary-grid target-kpis">
        {groups.map((group) => (
          <div key={group.id} className={'target-kpi ' + group.id}>
            <strong>{group.items.length}</strong>
            <span>{group.label}</span>
          </div>
        ))}
      </div>
      <ul className="target-status-list">
        {[...overdue, ...onTrack, ...done].map((goal) => {
          const status = goal.done ? 'done' : (goal.targetMonth ?? '') < currentMonth ? 'overdue' : 'ontrack'
          return (
            <li key={goal.id}>
              <span className="setup-goal-text">{goal.text}</span>
              <span className={'target-chip static ' + status}>
                {status === 'overdue' ? 'Overdue · ' : status === 'done' ? 'Done · ' : 'Target: '}
                {monthShort(goal.targetMonth ?? '')}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
