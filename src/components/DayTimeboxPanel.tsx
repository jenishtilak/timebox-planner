import { PlaceChip } from './Places'
import { resolver } from '../places'
import { useState } from 'react'
import { goalsForLevel } from '../aiTimebox'
import { usePlanner } from '../PlannerContext'

export function DayTimeboxPanel({ onTimebox, busy }: { onTimebox: (ids: string[]) => void; busy: boolean }) {
  const { data, date } = usePlanner()
  const [selected, setSelected] = useState<string[]>([])
  const goals = goalsForLevel(data, 'day', date).filter((goal) => !goal.done)
  const chosen = selected.filter((id) => goals.some((goal) => goal.id === id))
  return (
    <section className="panel day-timebox" aria-labelledby="day-timebox-heading">
      <div className="panel-head">
        <h2 id="day-timebox-heading">Timebox with AI</h2>
      </div>
      <p className="panel-lead">Pick from today&rsquo;s top 3, this week&rsquo;s priorities and this month&rsquo;s goals.</p>
      {goals.length === 0 ? (
        <div className="empty-state">
          <strong>No goals to pick yet</strong>
          <span>Add a top priority, a weekly priority, or a monthly goal first.</span>
        </div>
      ) : (
        <ul className="day-goal-picks">
          {goals.map((goal) => {
            const category = data.categories.find((item) => item.id === goal.categoryId)
            return (
              <li key={goal.id}>
                <label>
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
                  <span className="setup-goal-text">{goal.text}</span>
                  <span className={'priority-chip static priority-' + goal.priority}>{goal.priority}</span>
                  <PlaceChip data={data} placeId={resolver(data).goalPlace(goal.id)} />
                  <small>{goal.source === 'priority' ? 'Top 3' : goal.source === 'week' ? 'Week' : goal.source === 'year' ? 'Year' : 'Month'}{category ? ' · ' + category.name : ''}</small>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <div className="timebox-bar">
        <span>{chosen.length > 0 ? chosen.length + ' selected' : ''}</span>
        <button type="button" className="primary-btn" disabled={chosen.length === 0 || busy} onClick={() => onTimebox(chosen)}>
          {busy ? 'Asking Nemotron…' : 'Timebox with AI'}
        </button>
      </div>
    </section>
  )
}
