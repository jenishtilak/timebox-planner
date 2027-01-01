import { usePlanner } from '../PlannerContext'
import { bookedBoxes, bookedGroups, bookedTimeLabel, type BookedPeriod } from '../bookedPeriods'
import { locatedGoals } from '../subgoalVisibility'
import { formatDayLabel, formatMonthLabel, formatWeekLabelShort, monthKey, weekStartKey } from '../time'
import { fmtHours } from '../capacity'
import { GoalNumber } from './GoalNumber'
import { goalDescendants } from '../priorityHierarchy'

export function BookedTimes({ goalId }: { goalId: string }) {
  const { data, openDay } = usePlanner()
  const boxes = bookedBoxes(data, goalId)
  if (!boxes.length) return null
  const location = locatedGoals(data).find((g) => g.goal.id === goalId)
  const groups = location && location.scope !== 'year'
    ? bookedGroups(data, goalId, location.scope === 'day' ? 'day' : location.scope)
    : []
  return (
    <div className="booked-times" aria-label="Booked time boxes">
      <div className="booked-time-list">
        {boxes.map(({ date, block }) => (
          <button type="button" key={date + ':' + block.id} className={'booked-time' + (block.done ? ' done' : '')}
            title={formatDayLabel(date) + ' · ' + block.title} onClick={() => openDay(date)}>
            {bookedTimeLabel(date, block.startMinutes, block.durationMinutes)}
            <span> · {fmtHours(block.durationMinutes)}h</span>
          </button>
        ))}
      </div>
      {groups.length > 1 && location && (
        <p className="booked-periods">
          {groups.map((g) => (location.scope === 'month' ? formatMonthLabel(g.key) : location.scope === 'week' ? 'Week of ' + formatWeekLabelShort(g.key) : formatDayLabel(g.key)) + ': ' + fmtHours(g.minutes) + 'h').join(' · ')}
        </p>
      )}
    </div>
  )
}

/** Sub-goals whose canonical period is elsewhere but which also have boxes in this period. */
export function BookedPeriodGoals({ scope }: { scope: BookedPeriod['scope'] }) {
  const { data, date, setDate, setView } = usePlanner()
  const key = scope === 'month' ? monthKey(date) : scope === 'week' ? weekStartKey(date) : date
  const rank = { year: 0, month: 1, week: 2, day: 3 } as const
  const items = locatedGoals(data).flatMap((l) => {
    if (!l.goal.parentId) return []
    if (rank[l.scope] < rank[scope] && goalDescendants(data, l.goal.id).length > 0) return []
    if (scope !== 'day' && (l.scope !== scope || l.key === key)) return []
    const boxes = bookedBoxes(data, l.goal.id, scope !== 'day').filter((b) =>
      scope === 'day' ? b.date === key : scope === 'week' ? weekStartKey(b.date) === key : monthKey(b.date) === key)
    if (!boxes.length) return []
    return [{ l, minutes: boxes.reduce((s, b) => s + b.block.durationMinutes, 0), boxes }]
  })
  if (!items.length) return null
  return (
    <section className="panel booked-period-goals" aria-label={scope === 'day' ? 'Sub-goals booked today' : 'Sub-goals booked across periods'}>
      <h2>{scope === 'day' ? 'Sub-goals booked for this day' : 'Sub-goals also booked in this ' + scope}</h2>
      <ul>
        {items.map(({ l, minutes, boxes }) => (
          <li key={l.goal.id}>
            <button type="button" className="subgoal-link" onClick={() => {
              setDate(l.scope === 'year' ? l.key + '-01-01' : l.scope === 'month' ? l.key + '-01' : l.key)
              setView(l.scope)
            }}>
              <GoalNumber id={l.goal.id} />{l.goal.done ? '✓ ' : ''}{l.goal.text}
            </button>
            <span className="booked-period-hours">{fmtHours(minutes)}h</span>
            <small>{boxes.map((b) => bookedTimeLabel(b.date, b.block.startMinutes, b.block.durationMinutes)).join(', ')}</small>
          </li>
        ))}
      </ul>
    </section>
  )
}
