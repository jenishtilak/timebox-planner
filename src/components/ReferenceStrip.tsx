import { usePlanner } from '../PlannerContext'

export function ReferenceStrip() {
  const { monthPage, weekPage, setView } = usePlanner()
  const monthGoals = monthPage.goals.filter((goal) => !goal.done).slice(0, 2)
  const weekGoals = weekPage.goals.filter((goal) => !goal.done).slice(0, 2)
  if (monthGoals.length === 0 && weekGoals.length === 0) return null

  return (
    <aside className="reference-strip" aria-label="This week and month">
      {weekGoals.length > 0 ? (
        <button type="button" className="reference-group" onClick={() => setView('week')}>
          <span>This week</span>
          <strong>{weekGoals.map((goal) => goal.text).join(' · ')}</strong>
        </button>
      ) : null}
      {monthGoals.length > 0 ? (
        <button type="button" className="reference-group" onClick={() => setView('month')}>
          <span>This month</span>
          <strong>{monthGoals.map((goal) => goal.text).join(' · ')}</strong>
        </button>
      ) : null}
    </aside>
  )
}
