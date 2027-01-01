import { reservedMinutes } from '../termPlan'
import { TimeCapacityBar, useCapacityClock } from './TimeCapacity'
import { WeekCapacityStats } from './WeekCapacityPanel'
import { BlockedHoursSummary } from './BlockedHoursSummary'
import { useMemo, useState } from 'react'
import { applyRecurring } from '../follow'
import { categoryRows, goalsForPeriod, periodDates, type AnalyticsScope } from '../analytics'
import { allGoals, capacitySummary, effectiveCapacity, fmtHours } from '../capacity'
import { daysInMonth, formatMonthLabel } from '../time'
import { usePlanner } from '../PlannerContext'
import { CapacityEditor } from './CapacityEditor'

export function percent(part: number, whole: number): string {
  if (whole <= 0) return part > 0 ? 'Over capacity' : '0%'
  return Math.round((part / whole) * 100) + '%'
}

export function CapacityBar({ available, planned, estimated }: { available: number; planned: number; estimated?: number }) {
  const scale = Math.max(available, planned, estimated ?? 0, 1)
  return (
    <div className={'capacity-bar' + (planned > available ? ' over' : '')} role="img"
      aria-label={fmtHours(available) + ' hours available, ' + fmtHours(planned) + ' hours planned' + (estimated !== undefined ? ', ' + fmtHours(estimated) + ' hours estimated' : '')}>
      {estimated !== undefined && estimated > 0 ? <span className="capacity-estimated" style={{ width: (estimated / scale) * 100 + '%' }} /> : null}
      <span className="capacity-planned" style={{ width: (planned / scale) * 100 + '%' }} />
      {available > 0 && scale > available ? <span className="capacity-limit" style={{ left: (available / scale) * 100 + '%' }} /> : null}
    </div>
  )
}

export function MonthCapacityPanel({ month }: { month: string }) {
  const { data } = usePlanner()
  const [editing, setEditing] = useState(false)
  const now = useCapacityClock()
  const s = useMemo(() => capacitySummary(data, month, now), [data, month, now])
  const own = data.months[month]?.capacity
  const reserved = reservedMinutes(data, { month })

  const warnings: string[] = []
  if (s.available !== undefined) {
    if (s.planned > s.available) warnings.push('Time boxes exceed your capacity by ' + fmtHours(s.planned - s.available) + 'h.')
    if (s.estimated > s.available) warnings.push('Estimated goal hours exceed your capacity by ' + fmtHours(s.estimated - s.available) + 'h.')
    for (const [id, limit] of Object.entries(s.limits)) {
      const name = data.categories.find((c) => c.id === id)?.name ?? 'Category'
      if ((s.byCategory[id] ?? 0) > limit) warnings.push(name + ': time boxes exceed the category limit by ' + fmtHours((s.byCategory[id] ?? 0) - limit) + 'h.')
      if ((s.estimatedByCategory[id] ?? 0) > limit) warnings.push(name + ': estimated goal hours exceed the category limit by ' + fmtHours((s.estimatedByCategory[id] ?? 0) - limit) + 'h.')
    }
  }

  return (
    <section className="panel month-capacity" aria-labelledby="month-capacity-heading">
      <div className="panel-head capacity-head">
        <h2 id="month-capacity-heading">Monthly capacity</h2>
        {!editing ? (
          <button type="button" className="ghost-btn" onClick={() => setEditing(true)}>
            {s.available === undefined ? 'Set hours' : 'Edit hours'}
          </button>
        ) : null}
      </div>
      {editing ? <CapacityEditor key={month} month={month} initial={own && !own.useDefault ? own : effectiveCapacity(data, month).capacity} onDone={() => setEditing(false)} /> : null}
      {reserved > 0 ? (
        <div className="term-reservation" data-reserved-month={month}>
          <p><strong>{fmtHours(reserved)}h reserved</strong> for entire-term plans in {formatMonthLabel(month)}
            {s.remaining !== undefined ? ' · ' + fmtHours(Math.max(0, s.remaining - reserved)) + 'h left after reservations' : ''}</p>
          <div className="term-capacity-track" role="img" aria-label={fmtHours(s.planned) + ' hours planned, ' + fmtHours(reserved) + ' hours reserved'}>
            <span className="term-capacity-planned" style={{ width: percent(s.planned, Math.max(s.available ?? 0, s.planned + reserved)) + '%' }} />
            <span className="month-reserved" style={{ width: percent(reserved, Math.max(s.available ?? 0, s.planned + reserved)) + '%' }} />
          </div>
        </div>
      ) : null}
      {s.available === undefined ? (
        <>
        <BlockedHoursSummary dates={daysInMonth(month)} period="month" />
        <p className="panel-lead">
          Set how many hours you can give to goals in {formatMonthLabel(month)}. So far: {fmtHours(s.planned)}h planned in time boxes · {fmtHours(s.estimated)}h estimated for goals.
          {s.habits ? ' Habits: ' + fmtHours(s.habits) + 'h, counted separately.' : ''}
        </p>
        </>
      ) : (
        <>
          <p className="panel-lead">
            {formatMonthLabel(month)} · {s.source === 'month' ? 'Custom for this month' : 'Default from Settings'} ·{' '}
            <strong>{percent(s.planned, s.available)} capacity used</strong>
          </p>
          <div className="capacity-figures">
            <div><strong>{fmtHours(s.available)}h</strong><span>Available</span></div>
            <div><strong>{fmtHours(s.planned)}h</strong><span>Planned time boxes</span></div>
            <div><strong>{fmtHours(s.estimated)}h</strong><span>Estimated goal hours</span></div>
            <div><strong>{fmtHours(s.remaining ?? 0)}h</strong><span>Remaining available</span></div>
          </div>
          <BlockedHoursSummary dates={daysInMonth(month)} period="month" />
          <TimeCapacityBar available={s.available} used={s.planned} remaining={s.remaining ?? 0} elapsed={s.elapsed}
            period="month" futureCapacity={s.futureCapacity} futureUsed={s.futurePlanned} />
          {s.skipped.length > 0 ? <p className="fine-print">{s.skipped.length} skip day{s.skipped.length === 1 ? '' : 's'} reduce monthly capacity from {fmtHours(s.base ?? 0)}h to {fmtHours(s.available)}h.</p> : null}
          <div className="capacity-legend">
            <span>Monthly goal capacity</span>
            <span className="capacity-habits">Habits: {fmtHours(s.habits)}h (separate)</span>
          </div>
          {warnings.length ? <div className="capacity-warning" role="alert">{warnings.map((w) => <p key={w}>{w}</p>)}</div> : null}
          {Object.keys(s.limits).length ? (
            <ul className="capacity-categories">
              {Object.entries(s.limits).map(([id, limit]) => (
                <li key={id}>
                  <div>
                    <strong>{data.categories.find((c) => c.id === id)?.name}</strong>
                    <span>{fmtHours(s.byCategory[id] ?? 0)}h planned · {fmtHours(s.estimatedByCategory[id] ?? 0)}h estimated · {fmtHours(limit)}h available</span>
                  </div>
                  <CapacityBar available={limit} planned={s.byCategory[id] ?? 0} estimated={s.estimatedByCategory[id] ?? 0} />
                </li>
              ))}
              <OtherCapacity month={month} />
            </ul>
          ) : null}
          {s.unestimated > 0 ? <p className="fine-print">{s.unestimated} goal{s.unestimated === 1 ? ' has' : 's have'} no hour estimate and {s.unestimated === 1 ? 'is' : 'are'} not included in the estimate.</p> : null}
        </>
      )}
    </section>
  )
}

function OtherCapacity({ month }: { month: string }) {
  const { data } = usePlanner()
  const now = useCapacityClock()
  const s = capacitySummary(data, month, now)
  const otherPlanned = Object.entries(s.byCategory).filter(([id]) => !(id in s.limits)).reduce((sum, [, v]) => sum + v, 0)
  const split = Object.values(s.limits).reduce((sum, v) => sum + v, 0)
  const available = Math.max(0, (s.available ?? 0) - split)
  if (!available && !otherPlanned) return null
  return (
    <li>
      <div><strong>Other categories</strong><span>{fmtHours(otherPlanned)}h planned · {fmtHours(available)}h available</span></div>
      <CapacityBar available={available} planned={otherPlanned} />
    </li>
  )
}

export function CapacityAnalytics({ scope, anchor }: { scope: AnalyticsScope; anchor: string }) {
  return (
    <>
      <WeekCapacityStats dates={periodDates(scope, anchor)} anchor={anchor} />
      <MonthlyCapacityAnalytics scope={scope} anchor={anchor} />
    </>
  )
}

function MonthlyCapacityAnalytics({ scope, anchor }: { scope: AnalyticsScope; anchor: string }) {
  const { data } = usePlanner()
  const now = useCapacityClock()
  const result = useMemo(() => {
    const dates = periodDates(scope, anchor)
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))]
    let available = 0
    let remaining = 0
    let elapsed = 0
    let planned = 0
    let habits = 0
    let done = 0
    let enabled = 0
    let missing = 0
    const cats: Record<string, { available: number; planned: number }> = {}
    for (const month of months) {
      const s = capacitySummary(data, month, now)
      if (s.available === undefined) {
        missing += 1
        continue
      }
      enabled += 1
      const monthDates = daysInMonth(month)
      const selected = dates.filter((d) => d.startsWith(month))
      const fraction = scope === 'week' ? selected.length / monthDates.length : 1
      available += s.available * fraction
      for (const [id, limit] of Object.entries(s.limits)) {
        cats[id] ??= { available: 0, planned: 0 }
        cats[id].available += limit * fraction
      }
      if (scope !== 'week') {
        remaining += s.remaining ?? 0
        elapsed += s.elapsed
      } else {
        remaining += (s.remaining ?? 0) * fraction
        elapsed += s.elapsed * fraction
      }
      if (scope !== 'week') {
        planned += s.planned
        habits += s.habits
        done += s.done
        for (const id of Object.keys(s.limits)) cats[id].planned += s.byCategory[id] ?? 0
      } else {
        const goalMap = allGoals(data)
        for (const d of selected) {
          for (const b of applyRecurring(data, d).days[d]?.blocks ?? []) {
            if (b.habitId) {
              habits += b.durationMinutes
              continue
            }
            planned += b.durationMinutes
            if (b.done) done += b.durationMinutes
            const category = b.categoryId || (b.goalId ? goalMap.get(b.goalId)?.categoryId : undefined)
            if (category && s.limits[category] !== undefined && cats[category]) cats[category].planned += b.durationMinutes
          }
        }
      }
    }
    const goals = goalsForPeriod(data, scope, anchor)
    const estimated = goals.reduce((sum, g) => sum + (g.estimatedHours ?? 0) * 60, 0)
    return { available, planned, habits, done, enabled, missing, cats, estimated, remaining, elapsed }
  }, [data, scope, anchor, now])

  if (!result.enabled) {
    return (
      <section className="panel capacity-analytics" aria-labelledby="capacity-analytics-heading">
        <div className="panel-head"><h2 id="capacity-analytics-heading">Capacity</h2></div>
        <p className="panel-lead">No capacity set. Set monthly hours on the Month view or in Settings to see how much you use.</p>
      </section>
    )
  }
  return (
    <section className="panel capacity-analytics" aria-labelledby="capacity-analytics-heading">
      <div className="panel-head"><h2 id="capacity-analytics-heading">Capacity</h2></div>
      <div className="capacity-analytics-main">
        <strong>{percent(result.planned, result.available)}</strong>
        <span>capacity used</span>
      </div>
      {scope !== 'year' ? <TimeCapacityBar available={result.available} used={result.planned} remaining={result.remaining} elapsed={result.elapsed} period={scope} />
        : <CapacityBar available={result.available} planned={result.planned} estimated={result.estimated} />}
      <div className="capacity-figures">
        <div><strong>{fmtHours(result.available)}h</strong><span>Available</span></div>
        <div><strong>{fmtHours(result.planned)}h</strong><span>Planned · {percent(result.planned, result.available)} of capacity</span></div>
        <div><strong>{fmtHours(result.estimated)}h</strong><span>Goal estimates · {percent(result.estimated, result.available)} of capacity</span></div>
        <div><strong>{fmtHours(result.done)}h</strong><span>Done · {percent(result.done, result.available)} of capacity</span></div>
      </div>
      <p className="fine-print">
        Habits: {fmtHours(result.habits)}h, counted separately.
        {scope === 'week' ? ' Weekly capacity is each month’s capacity divided by its days.' : ''}
        {result.missing ? ' Periods without a capacity setting are not included.' : ''}
      </p>
      {Object.keys(result.cats).length ? (
        <ul className="capacity-categories">
          {categoryRows(data).filter((c) => result.cats[c.id]).map((c) => (
            <li key={c.id}>
              <div><strong>{c.name}</strong><span>{fmtHours(result.cats[c.id].planned)}h / {fmtHours(result.cats[c.id].available)}h · {percent(result.cats[c.id].planned, result.cats[c.id].available)} capacity used</span></div>
              <CapacityBar available={result.cats[c.id].available} planned={result.cats[c.id].planned} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
