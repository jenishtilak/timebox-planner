import { GoalNumber } from './GoalNumber'
import { PlaceChips } from './Places'
import { resolver } from '../places'
import { usePlanner } from '../PlannerContext'

export function ReferenceStrip() {
  const { data, monthPage, weekPage, setView } = usePlanner()
  const monthGoals = monthPage.goals.filter((goal) => !goal.done).slice(0, 2)
  const weekGoals = weekPage.goals.filter((goal) => !goal.done).slice(0, 2)
  if (monthGoals.length === 0 && weekGoals.length === 0) return null

  return (
    <aside className="reference-strip" aria-label="This week and month">
      {weekGoals.length > 0 ? (
        <button type="button" className="reference-group" onClick={() => setView('week')}>
          <span>This week</span>
          <strong className="reference-goals">{weekGoals.map((goal, index) => <span key={goal.id} className="reference-goal">{index > 0 ? <span aria-hidden="true">· </span> : null}<GoalNumber id={goal.id} />{goal.text} <PlaceChips data={data} placeIds={resolver(data).goalPlaces(goal.id)} /></span>)}</strong>
        </button>
      ) : null}
      {monthGoals.length > 0 ? (
        <button type="button" className="reference-group" onClick={() => setView('month')}>
          <span>This month</span>
          <strong className="reference-goals">{monthGoals.map((goal, index) => <span key={goal.id} className="reference-goal">{index > 0 ? <span aria-hidden="true">· </span> : null}<GoalNumber id={goal.id} />{goal.text} <PlaceChips data={data} placeIds={resolver(data).goalPlaces(goal.id)} /></span>)}</strong>
        </button>
      ) : null}
    </aside>
  )
}
