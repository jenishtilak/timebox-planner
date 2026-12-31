import { useState, type FormEvent } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import { habitDone, habitStreak } from '../follow'
import { addDays, formatDayLabel, weekStartKey } from '../time'

export function HabitsView() {
  const { data, date, addHabit, updateHabit, deleteHabit, toggleHabit } = usePlanner()
  const [draft, setDraft] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const week = Array.from({ length: 7 }, (_, index) => addDays(weekStartKey(date), index))

  function submit(event: FormEvent) {
    event.preventDefault()
    addHabit(draft, categoryId || undefined)
    setDraft('')
  }

  return (
    <div className="horizon-stack">
      <section className="panel">
        <div className="panel-head">
          <h2>Daily habits</h2>
        </div>
        <p className="panel-lead">Check a habit for {formatDayLabel(date)}. Streaks count consecutive days.</p>
        {data.habits.length === 0 ? (
          <div className="empty-state">
            <strong>No habits yet</strong>
            <span>Add a daily habit such as study, exercise, or teaching. Streaks grow when you check it off.</span>
          </div>
        ) : null}
        <ul className="goal-list">
          {data.habits.map((habit) => (
            <li key={habit.id} className={`goal-item${habitDone(data, date, habit.id) ? ' done' : ''}`}>
              <button
                type="button"
                className="check"
                aria-pressed={habitDone(data, date, habit.id)}
                aria-label={`Toggle ${habit.name}`}
                onClick={() => {
                  toggleHabit(habit.id, date)
                  haptic()
                }}
              >
                {habitDone(data, date, habit.id) ? '✓' : ''}
              </button>
              <div className="goal-body">
                <input
                  className="goal-edit"
                  defaultValue={habit.name}
                  aria-label={`Rename ${habit.name}`}
                  onBlur={(event) => updateHabit(habit.id, event.target.value)}
                />
                <p className="goal-linked">{habitStreak(data, habit.id)} day streak</p>
                <div className="habit-week" aria-hidden="true">
                  {week.map((day) => (
                    <span key={day} className={habitDone(data, day, habit.id) ? 'on' : ''} />
                  ))}
                </div>
              </div>
              <button type="button" className="icon-btn" aria-label={`Delete ${habit.name}`} onClick={() => deleteHabit(habit.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <form className="composer goal-composer" onSubmit={submit}>
          <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add a habit" aria-label="Add a habit" />
          <select value={categoryId} aria-label="Habit category" onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">No category</option>
            {data.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <button type="submit" className="primary-btn">
            Add
          </button>
        </form>
      </section>
    </div>
  )
}
