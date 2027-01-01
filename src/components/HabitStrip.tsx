import { PlaceChips } from './Places'
import { resolver } from '../places'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import { habitDone, habitStreak } from '../follow'

export function HabitStrip() {
  const { data, date, toggleHabit, setView } = usePlanner()
  if (data.habits.length === 0) return null
  return (
    <section className="habit-strip" aria-label="Habits">
      <div className="habit-strip-head">
        <strong>Habits</strong>
        <button type="button" className="text-btn" onClick={() => setView('habits')}>
          All
        </button>
      </div>
      <div className="habit-chips">
        {data.habits.map((habit) => {
          const done = habitDone(data, date, habit.id)
          const streak = habitStreak(data, habit.id)
          return (
            <button
              key={habit.id}
              type="button"
              className={`habit-chip${done ? ' done' : ''}`}
              aria-pressed={done}
              onClick={() => {
                toggleHabit(habit.id, date)
                haptic()
              }}
            >
              <span>{habit.name}</span>
              <small>{streak} day{streak === 1 ? '' : 's'}</small>
              <PlaceChips data={data} placeIds={resolver(data).habitPlaces(habit.id)} />
            </button>
          )
        })}
      </div>
    </section>
  )
}
