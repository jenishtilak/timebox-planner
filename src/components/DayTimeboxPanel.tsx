import { GoalNumber } from './GoalNumber'
import { useEffect, useState } from 'react'
import { PlaceChips } from './Places'
import { resolver } from '../places'
import { goalsForLevel } from '../aiTimebox'
import { usePlanner } from '../PlannerContext'
import { useAiSelection } from './PlannerMenu'

export function DayTimeboxPanel() {
  const { data, date } = usePlanner()
  const [selected, setSelected] = useState<string[]>([])
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 959px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 959px)')
    const change = () => setCompact(media.matches)
    change()
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  useEffect(() => { setSelected([]) }, [date])
  const goals = goalsForLevel(data, 'day', date).filter((goal) => !goal.done)
  const chosen = selected.filter((id) => goals.some((goal) => goal.id === id))
  useAiSelection(compact ? [] : chosen)
  if (compact) return null
  return (
    <section id="day-timebox-panel" className="panel day-timebox" aria-labelledby="day-timebox-heading">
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
                  <span className="setup-goal-text"><GoalNumber id={goal.linkedGoalId ?? goal.id} />{goal.text}</span>
                  <span className={'priority-chip static priority-' + goal.priority}>{goal.priority}</span>
                  <PlaceChips data={data} placeIds={resolver(data).goalPlaces(goal.id)} />
                  <small>{goal.source === 'priority' ? 'Top 3' : goal.source === 'week' ? 'Week' : goal.source === 'year' ? 'Year' : 'Month'}{category ? ' · ' + category.name : ''}</small>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <p className="fine-print">{chosen.length ? chosen.length + ' selected. ' : ''}Use Plan with AI at the top to timebox {chosen.length ? 'these items' : 'your day'}.</p>
    </section>
  )
}
