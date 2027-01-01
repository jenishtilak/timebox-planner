import { weekStartKey as weekKey } from '../time'
import { capacityPercent } from './TimeCapacity'
import { useState } from 'react'
import { fmtHours } from '../capacity'
import { usePlanner } from '../PlannerContext'
import { addDays, formatDayLabel } from '../time'
import { effectiveWeekCapacity, weekCapacitySummary } from '../weekCapacity'
import { CapacityEditor } from './CapacityEditor'
import { TimeCapacityBar, useCapacityClock } from './TimeCapacity'

export function WeekCapacityPanel({ weekStart }: { weekStart: string }) {
  const { data } = usePlanner()
  const now = useCapacityClock()
  const [editing, setEditing] = useState(false)
  const s = weekCapacitySummary(data, weekStart, now)
  return (
    <section className="week-capacity" aria-label="Weekly capacity">
      <div className="week-capacity-head">
        <h3>Weekly capacity</h3>
        {!editing && <button type="button" className="ghost-btn" onClick={() => setEditing(true)}>{s.available === undefined ? 'Set weekly hours' : 'Edit weekly hours'}</button>}
      </div>
      <p className="fine-print">
        {formatDayLabel(weekStart)} – {formatDayLabel(addDays(weekStart, 6))} ·{' '}
        {s.source === 'week' ? 'Custom for this week' : s.source === 'default' ? 'Default from Settings' : 'No weekly limit set'}
      </p>
      {editing && <CapacityEditor key={weekStart} week={weekStart} initial={effectiveWeekCapacity(data, weekStart).capacity} onDone={() => setEditing(false)} />}
      {s.available !== undefined ? (
        <>
          {s.skipped.length > 0 ? (
            <p className="week-capacity-skip">
              {s.skipped.length} skip day{s.skipped.length === 1 ? '' : 's'} ({s.skipped.map(formatDayLabel).join(', ')}) reduce{s.skipped.length === 1 ? 's' : ''} capacity from {fmtHours(s.base ?? 0)} h to {fmtHours(s.available)} h (−{fmtHours(s.skippedMinutes)} h).
            </p>
          ) : null}
          <TimeCapacityBar available={s.available} used={s.planned} remaining={s.remaining ?? 0} elapsed={s.elapsed}
            period="week" futureCapacity={s.futureCapacity} futureUsed={s.futurePlanned} />
          <p className="fine-print">Goal hours only. Habits and travel are counted separately, as with monthly capacity.{s.done ? ' ' + fmtHours(s.done) + ' h completed.' : ''}</p>
          {Object.keys(s.limits).length > 0 && (
            <details className="week-capacity-categories">
              <summary>By category</summary>
              {Object.entries(s.limits).map(([id, limit]) => {
                const futureLimit = Math.round(limit * s.futureFraction)
                const left = Math.max(0, futureLimit - (s.futureByCategory[id] ?? 0))
                return <p key={id}>{data.categories.find((c) => c.id === id)?.name ?? id}: {fmtHours(s.byCategory[id] ?? 0)} h used · {fmtHours(left)} h left · {fmtHours(limit)} h capacity</p>
              })}
            </details>
          )}
        </>
      ) : <p className="fine-print">Set the hours you can give to goals this week, or set a weekly default in Settings.</p>}
    </section>
  )
}

export function WeekCapacityStats({ dates, anchor }: { dates: string[]; anchor: string }) {
  const { data } = usePlanner()
  const now = useCapacityClock()
  const weeks = [...new Set(dates.map(weekKey))]
  const summaries = weeks.map((w) => weekCapacitySummary(data, w, now)).filter((s) => s.available !== undefined)
  if (!summaries.length) {
    return (
      <section className="panel week-capacity-stats" aria-label="Weekly capacity statistics">
        <div className="panel-head"><h2>Weekly capacity</h2></div>
        <p className="panel-lead">No weekly capacity set. Set weekly hours on the Week view or in Settings.</p>
      </section>
    )
  }
  const current = summaries.find((s) => s.weekStart === weekKey(anchor))
  const single = dates.length === 7 ? current ?? summaries[0] : undefined
  return (
    <section className="panel week-capacity-stats" aria-label="Weekly capacity statistics">
      <div className="panel-head"><h2>Weekly capacity</h2></div>
      {single ? (
        <>
          <p className="fine-print">Week of {formatDayLabel(single.weekStart)}</p>
          <TimeCapacityBar available={single.available!} used={single.planned} remaining={single.remaining ?? 0}
            elapsed={single.elapsed} period="week" futureCapacity={single.futureCapacity} futureUsed={single.futurePlanned} />
        </>
      ) : (
        <ul className="week-capacity-stat-list">
          {summaries.map((s) => (
            <li key={s.weekStart}>
              <strong>Week of {formatDayLabel(s.weekStart)}</strong>
              <span>{capacityPercent(s.planned, s.available!)} used · {fmtHours(s.planned)} h used · {fmtHours(s.remaining ?? 0)} h left · {fmtHours(s.elapsed)} h elapsed unused</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
