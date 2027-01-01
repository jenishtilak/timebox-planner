import { numberedText } from '../goalNumbers'
import { useState } from 'react'
import { allGoals } from '../capacity'
import { preferredLabel, WEEKDAY_NAMES, type HabitSchedule } from '../habitSchedule'
import { usePlanner } from '../PlannerContext'
import { formatMinutes } from '../time'
import type { Habit } from '../types'

const ORDER = [1, 2, 3, 4, 5, 6, 0]

export function scheduleSummary(habit: Habit): string {
  const days = !habit.weekdays || habit.weekdays.length === 7
    ? 'Daily'
    : habit.weekdays.length === 0
      ? 'No days'
      : ORDER.filter((d) => habit.weekdays!.includes(d)).map((d) => WEEKDAY_NAMES[d]).join(', ')
  return (habit.durationMinutes ?? 30) + ' min · ' + preferredLabel(habit) + ' · ' + days
}

export function HabitScheduleFields({ value, onChange, label }: { value: HabitSchedule; onChange: (patch: HabitSchedule) => void; label: string }) {
  const [specificMode, setSpecificMode] = useState(!!value.preferredTime && value.preferredTime.includes(':'))
  const p = value.preferredTime ?? ''
  const isSpecific = specificMode || p.includes(':')
  const duration = value.durationMinutes ?? 30
  const times: string[] = []
  for (let m = 0; m < 1440; m += 30) times.push(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'))
  if (p.includes(':') && !times.includes(p)) times.push(p)
  const durations = [30, 60, 90, 120, 150, 180, 240, 300, 360, 480]
  if (!durations.includes(duration)) durations.push(duration)
  durations.sort((a, b) => a - b)

  return (
    <div className="habit-schedule-fields">
      <div className="field-row">
        <label className="field">
          <span>Duration</span>
          <select aria-label={label + ' duration'} value={duration} onChange={(e) => onChange({ durationMinutes: Number(e.target.value) })}>
            {durations.map((d) => <option key={d} value={d}>{d} min</option>)}
          </select>
        </label>
        <label className="field">
          <span>Preferred time</span>
          <select
            aria-label={label + ' preferred time'}
            value={isSpecific ? 'specific' : p}
            onChange={(e) => {
              const v = e.target.value
              setSpecificMode(v === 'specific')
              onChange({ preferredTime: v === 'specific' ? (p.includes(':') ? p : '09:00') : v || undefined })
            }}
          >
            <option value="">Any time</option>
            <option value="morning">Morning</option>
            <option value="afternoon">Afternoon</option>
            <option value="evening">Evening</option>
            <option value="specific">Specific time</option>
          </select>
        </label>
      </div>
      {isSpecific ? (
        <label className="field">
          <span>Time</span>
          <select aria-label={label + ' specific time'} value={p.includes(':') ? p : '09:00'} onChange={(e) => onChange({ preferredTime: e.target.value })}>
            {times.map((t) => {
              const [h, m] = t.split(':').map(Number)
              return <option key={t} value={t}>{formatMinutes(h * 60 + m)}</option>
            })}
          </select>
        </label>
      ) : null}
      <div className="field">
        <label className="habit-days-mode">
          <span>Days</span>
          <select
            aria-label={label + ' days'}
            value={value.weekdays ? 'chosen' : 'daily'}
            onChange={(e) => onChange({ weekdays: e.target.value === 'daily' ? undefined : [1, 2, 3, 4, 5] })}
          >
            <option value="daily">Daily</option>
            <option value="chosen">Chosen weekdays</option>
          </select>
        </label>
        {value.weekdays ? (
          <div className="habit-days" role="group" aria-label={label + ' weekdays'}>
            {ORDER.map((d) => {
              const on = value.weekdays!.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  className={on ? 'habit-day on' : 'habit-day'}
                  aria-pressed={on}
                  onClick={() => onChange({ weekdays: on ? value.weekdays!.filter((x) => x !== d) : [...value.weekdays!, d].sort() })}
                >
                  {WEEKDAY_NAMES[d]}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function HabitLinks({ value, onChange, label }: {
  value: Pick<Habit, 'categoryId' | 'goalId'>
  onChange: (patch: Pick<Habit, 'categoryId' | 'goalId'>) => void
  label: string
}) {
  const { data } = usePlanner()
  const goals = [...allGoals(data).values()].filter((g) => !g.done || g.id === value.goalId)
  return (
    <div className="field-row">
      <label className="field">
        <span>Category</span>
        <select aria-label={label + ' category'} value={value.categoryId ?? ''} onChange={(e) => onChange({ categoryId: e.target.value || undefined, goalId: value.goalId })}>
          <option value="">No category</option>
          {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Linked goal</span>
        <select aria-label={label + ' linked goal'} value={value.goalId && goals.some((g) => g.id === value.goalId) ? value.goalId : ''} onChange={(e) => onChange({ categoryId: value.categoryId, goalId: e.target.value || undefined })}>
          <option value="">No linked goal</option>
          {goals.map((g) => <option key={g.id} value={g.id}>{numberedText(data, g.id, g.text)}</option>)}
        </select>
      </label>
    </div>
  )
}
