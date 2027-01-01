import { PlaceChip } from './Places'
import { resolver } from '../places'
import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { monthKey, todayKey, yearKey } from '../time'
import { monthShort } from './GoalList'

/** Year goals targeted at this month, or overdue and not done, offered as suggestions to timebox. */
export function MonthTargetSuggestions({ onTimebox, busy }: { onTimebox?: (ids: string[]) => void; busy?: boolean }) {
  const { data, date } = usePlanner()
  const month = monthKey(date)
  const year = yearKey(date)
  const [selected, setSelected] = useState<string[]>([])
  const goals = (data.years[year]?.goals ?? []).filter(
    (goal) => !goal.done && goal.targetMonth && (goal.targetMonth === month || goal.targetMonth < month),
  )
  if (goals.length === 0) return null
  const chosen = selected.filter((id) => goals.some((goal) => goal.id === id))
  return (
    <section className="panel target-suggestions" aria-labelledby="target-suggestions-heading">
      <div className="panel-head">
        <h2 id="target-suggestions-heading">Year goals for this month</h2>
      </div>
      <p className="panel-lead">Year goals targeted at this month, plus overdue ones that are not done.</p>
      <ul className="day-goal-picks">
        {goals.map((goal) => {
          const overdue = (goal.targetMonth ?? '') < month
          return (
            <li key={goal.id}>
              <label>
                {onTimebox ? (
                  <input
                    type="checkbox"
                    checked={chosen.includes(goal.id)}
                    aria-label={'Select ' + goal.text + ' for AI timeboxing'}
                    onChange={() =>
                      setSelected((current) =>
                        current.includes(goal.id) ? current.filter((id) => id !== goal.id) : [...current, goal.id],
                      )
                    }
                  />
                ) : null}
                <span className="setup-goal-text">{goal.text}</span>
<PlaceChip data={data} placeId={resolver(data).goalPlace(goal.id)} />
                <span className={'priority-chip static priority-' + (goal.priority ?? 'medium')}>{goal.priority ?? 'medium'}</span>
                <span className={overdue ? 'target-chip static overdue' : 'target-chip static'}>
                  {overdue ? 'Overdue · ' : 'Target: '}
                  {monthShort(goal.targetMonth ?? todayKey())}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {onTimebox ? (
        <div className="timebox-bar">
          <span>{chosen.length > 0 ? chosen.length + ' selected' : 'Tick year goals to include them'}</span>
          <button type="button" className="primary-btn" disabled={chosen.length === 0 || busy} onClick={() => onTimebox(chosen)}>
            {busy ? 'Asking Nemotron…' : 'Timebox with AI'}
          </button>
        </div>
      ) : null}
    </section>
  )
}
