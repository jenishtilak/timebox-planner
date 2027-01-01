import { PlaceChip, PlaceSelect } from './Places'
import { resolver } from '../places'
import { habitDone, habitStreak } from '../follow'
import { useState, type FormEvent } from 'react'
import { suggestHabitPlan, type HabitPlanItem } from '../aiHabitPlan'
import { habitDue, preferredLabel, WEEKDAY_NAMES } from '../habitSchedule'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import { addDays, formatDayLabel, formatMinutes, parseDateKey, weekStartKey } from '../time'
import type { Habit } from '../types'
import { HabitPlanSheet } from './HabitPlanSheet'
import { HabitLinks, HabitScheduleFields, scheduleSummary } from './HabitScheduleFields'

function HabitEditor({ habit }: { habit: Habit }) {
  const { data, setHabitDetails, setItemPlace } = usePlanner()
  const [open, setOpen] = useState(false)
  const goal = habit.goalId
    ? [...Object.values(data.years), ...Object.values(data.months), ...Object.values(data.weeks)].flatMap((p) => p.goals).find((g) => g.id === habit.goalId)
    : undefined
  return (
    <>
      <div className="habit-schedule-row">
        <span>{scheduleSummary(habit)} <PlaceChip data={data} placeId={resolver(data).habitPlace(habit.id)} /></span>
        <button type="button" className="text-btn" aria-expanded={open} aria-label={(open ? 'Close schedule for ' : 'Edit schedule for ') + habit.name} onClick={() => setOpen(!open)}>
          {open ? 'Done' : 'Schedule'}
        </button>
      </div>
      {goal && !open ? <p className="goal-linked">Goal: {goal.text}</p> : null}
      {open ? (
        <div className="habit-editor">
          <HabitScheduleFields value={habit} label={habit.name} onChange={(patch) => setHabitDetails(habit.id, patch)} />
          <HabitLinks value={habit} label={habit.name} onChange={(patch) => setHabitDetails(habit.id, patch)} />
          <PlaceSelect label={'Place for ' + habit.name} value={habit.placeId} inherited={resolver(data).goalPlace(habit.goalId)} onChange={(value) => setItemPlace('habit', habit.id, value)} />
        </div>
      ) : null}
    </>
  )
}

export function HabitsView() {
  const { data, date, addHabit, updateHabit, deleteHabit, toggleHabit, nvidiaKey } = usePlanner()
  const [draft, setDraft] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [plan, setPlan] = useState<HabitPlanItem[] | null>(null)
  const week = Array.from({ length: 7 }, (_, index) => addDays(weekStartKey(date), index))

  function submit(event: FormEvent) {
    event.preventDefault()
    addHabit(draft, categoryId || undefined)
    setDraft('')
  }

  async function planWithAi() {
    setBusy(true)
    setError('')
    try {
      setPlan(await suggestHabitPlan(data, date, nvidiaKey))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not plan habits. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="horizon-stack">
      <section className="panel">
        <div className="panel-head habit-panel-head">
          <h2>Daily habits</h2>
          <button type="button" className="primary-btn" disabled={busy} onClick={() => void planWithAi()}>
            {busy ? 'Asking Nemotron…' : 'Plan habits with AI'}
          </button>
        </div>
        <p className="panel-lead">Check a habit for {formatDayLabel(date)}. Streaks count consecutive days.</p>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        {data.habits.length === 0 ? (
          <div className="empty-state">
            <strong>No habits yet</strong>
            <span>Add a daily habit such as study, exercise, or teaching. Streaks grow when you check it off.</span>
          </div>
        ) : null}
        <ul className="goal-list">
          {data.habits.map((habit) => (
            <li key={habit.id} className={'goal-item' + (habitDone(data, date, habit.id) ? ' done' : '')}>
              <button
                type="button"
                className="check"
                aria-pressed={habitDone(data, date, habit.id)}
                aria-label={'Toggle ' + habit.name}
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
                  key={habit.name}
                  aria-label={'Rename ' + habit.name}
                  onBlur={(event) => { if (event.target.value.trim() !== habit.name) updateHabit(habit.id, event.target.value) }}
                />
                <p className="goal-linked">{habitStreak(data, habit.id)} day streak</p>
                <div className="habit-week" aria-hidden="true">
                  {week.map((day) => (
                    <span key={day} className={habitDone(data, day, habit.id) ? 'on' : ''} />
                  ))}
                </div>
                <HabitEditor habit={habit} />
              </div>
              <button type="button" className="icon-btn" aria-label={'Delete ' + habit.name} onClick={() => deleteHabit(habit.id)}>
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

      <section className="panel habit-week-panel" aria-labelledby="habit-week-heading">
        <div className="panel-head"><h2 id="habit-week-heading">Weekly habit schedule</h2></div>
        <p className="panel-lead">AI timeboxing reserves these habits before fitting in your goals.</p>
        {data.habits.length === 0 ? <p className="fine-print">Add a habit to see your week.</p> : (
          <table className="habit-grid">
            <thead>
              <tr>
                <th scope="col">Habit</th>
                {week.map((d) => (
                  <th scope="col" key={d} className={d === date ? 'current' : ''}>
                    {WEEKDAY_NAMES[parseDateKey(d).getDay()]}
                    <small>{Number(d.slice(8))}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.habits.map((habit) => (
                <tr key={habit.id}>
                  <th scope="row">
                    <span>{habit.name}</span>
                    <small>{habit.durationMinutes ?? 30} min · {preferredLabel(habit)}</small>
                    <PlaceChip data={data} placeId={resolver(data).habitPlace(habit.id)} />
                  </th>
                  {week.map((d) => {
                    const due = habitDue(habit, d)
                    const done = habitDone(data, d, habit.id)
                    const block = data.days[d]?.blocks.find((b) => b.habitId === habit.id)
                    const description = habit.name + ', ' + formatDayLabel(d) + ': ' + (done ? 'done' : due ? 'planned' : 'not scheduled') + (block ? ', ' + formatMinutes(block.startMinutes) : '')
                    return (
                      <td key={d} className={d === date ? 'current' : ''} title={description}>
                        <span className={'habit-grid-cell' + (done ? ' done' : due ? ' due' : '')} aria-label={description}>
                          {done ? '✓' : due ? (block ? formatShort(block.startMinutes) : habit.preferredTime?.includes(':') ? formatShort(Number(habit.preferredTime.slice(0, 2)) * 60 + Number(habit.preferredTime.slice(3))) : habit.preferredTime === 'morning' ? 'AM' : habit.preferredTime === 'afternoon' ? 'PM' : habit.preferredTime === 'evening' ? 'Eve' : '•') : ''}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="fine-print">✓ done · coloured cells are scheduled. Times show when a habit has a time box or a specific time.</p>
      </section>
      {plan ? <HabitPlanSheet items={plan} onClose={() => setPlan(null)} /> : null}
    </div>
  )
}

function formatShort(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const hour = h % 12 === 0 ? 12 : h % 12
  return hour + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'a' : 'p')
}
