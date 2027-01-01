import { GoalNumber } from './GoalNumber'
import { PlaceChips } from './Places'
import { resolver } from '../places'
import { periodDays } from '../aiTimebox'
import { CapacityLedger, capacitySummary, effectiveCapacity, fmtHours } from '../capacity'
import { formatMonthLabel, monthKey, todayKey } from '../time'
import { useState } from 'react'
import type { MonthMode, SelectableGoal, TimeboxLevel, TimeboxOptions } from '../aiTimebox'
import { formatMinutes, hourOptions } from '../time'
import type { PlannerData } from '../types'

type Props = {
  anchor: string
  level: TimeboxLevel
  goals: SelectableGoal[]
  selected: string[]
  options: TimeboxOptions
  data: PlannerData
  busy: boolean
  error: string
  onChangeSelected: (ids: string[]) => void
  onChangeOptions: (options: TimeboxOptions) => void
  onCancel: () => void
  onGenerate: () => void
}

const WEEKDAYS = [
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
  { id: 0, label: 'Sun' },
]

const SOURCE_LABEL: Record<SelectableGoal['source'], string> = {
  year: 'Year goal',
  month: 'Month goal',
  week: 'Week priority',
  priority: 'Top 3',
}

export function TimeboxSetupSheet({
  anchor,
  level,
  goals,
  selected,
  options,
  data,
  busy,
  error,
  onChangeSelected,
  onChangeOptions,
  onCancel,
  onGenerate,
}: Props) {
  const [showGoals, setShowGoals] = useState(level === 'day')
  const open = goals.filter((goal) => !goal.done)
  const hoursChoices: number[] = []
  for (let minutes = 30; minutes <= 12 * 60; minutes += 30) hoursChoices.push(minutes)
  const capacityMonths = [...new Set(periodDays(level, anchor, todayKey()).map(monthKey))]
    .map((month) => ({ month, summary: effectiveCapacity(data, month).capacity ? capacitySummary(data, month) : undefined }))
    .filter((item) => item.summary !== undefined)
  const title = level === 'day' ? 'Timebox this day with AI' : level === 'week' ? 'Timebox this week with AI' : 'Timebox this month with AI'

  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet timebox-sheet" role="dialog" aria-modal="true" aria-labelledby="timebox-setup-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="timebox-setup-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onCancel}>
            ×
          </button>
        </div>

        <div className="setup-goals">
          <button type="button" className="setup-goals-toggle" aria-expanded={showGoals} onClick={() => setShowGoals((value) => !value)}>
            <strong>
              {selected.length} goal{selected.length === 1 ? '' : 's'} selected
            </strong>
            <span>{showGoals ? 'Hide' : 'Change'}</span>
          </button>
          {showGoals ? (
            <ul className="setup-goal-list">
              {open.length === 0 ? <li className="fine-print">No open goals here yet.</li> : null}
              {open.map((goal) => {
                const category = data.categories.find((item) => item.id === goal.categoryId)
                return (
                  <li key={goal.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.includes(goal.id)}
                        onChange={() =>
                          onChangeSelected(
                            selected.includes(goal.id) ? selected.filter((id) => id !== goal.id) : [...selected, goal.id],
                          )
                        }
                      />
                      <span className="setup-goal-text"><GoalNumber id={goal.linkedGoalId ?? goal.id} />{goal.text}</span>
<PlaceChips data={data} placeIds={resolver(data).goalPlaces(goal.id)} />
                      <span className={'priority-chip static priority-' + goal.priority}>{goal.priority}</span>
                      {level === 'day' || goal.source !== level ? <small>{SOURCE_LABEL[goal.source]}</small> : null}
                      {category ? <small>{category.name}</small> : null}
                      {goal.targetMonth ? <small>Target {goal.targetMonth}</small> : null}
                    </label>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>

        <div className="field-row">
          <label className="field">
            <span>Earliest start</span>
            <select
              value={options.windowStart}
              onChange={(event) => onChangeOptions({ ...options, windowStart: Number(event.target.value) })}
            >
              {hourOptions(0, 23).map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatMinutes(minutes)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Latest end</span>
            <select
              value={options.windowEnd}
              onChange={(event) => onChangeOptions({ ...options, windowEnd: Number(event.target.value) })}
            >
              {hourOptions(1, 24).map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatMinutes(minutes)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {capacityMonths.length > 0 ? (
          <div className="setup-capacity">
            {capacityMonths.map(({ month, summary }) => {
              const s = summary!
              const remaining = Math.floor((s.remaining ?? 0) / 30) / 2
              const value = options.planHours?.[month] ?? remaining
              const ledger = new CapacityLedger(data)
              return (
                <div key={month} className="setup-capacity-month">
                  <label className="field">
                    <span>Hours to plan in {formatMonthLabel(month)}</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={remaining}
                      step={0.5}
                      value={Number.isFinite(value) ? value : ''}
                      onChange={(event) => {
                        const raw = event.target.value
                        const next = raw === '' ? 0 : Math.max(0, Math.min(remaining, Number(raw)))
                        onChangeOptions({ ...options, planHours: { ...options.planHours, [month]: next } })
                      }}
                    />
                  </label>
                  <p className="fine-print">
                    {fmtHours(s.remaining ?? 0)}h remaining of {fmtHours(s.available ?? 0)}h for {formatMonthLabel(month)}.
                    {level === 'month' ? ' Hours will be spread across the weeks, High priority and nearest target month first.' : ' High priority and nearest target month first.'}
                  </p>
                  {Object.keys(s.limits).length ? (
                    <p className="fine-print">
                      {Object.keys(s.limits).map((id) => (data.categories.find((c) => c.id === id)?.name ?? id) + ': ' + fmtHours(ledger.available(month, id)) + 'h left').join(' · ')}
                    </p>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}
        {data.habits.length > 0 && !(level === 'month' && options.monthMode === 'rough') ? (
          <p className="fine-print habit-setup-note">Habits due on each day are reserved first and count against your hours per day, but not your monthly goal capacity.</p>
        ) : null}
        <label className="field">
          <span>Hours per day for these goals</span>
          <select
            value={options.minutesPerDay}
            onChange={(event) => onChangeOptions({ ...options, minutesPerDay: Number(event.target.value) })}
          >
            {hoursChoices.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes / 60} h
              </option>
            ))}
          </select>
        </label>
        {level !== 'day' ? (
          <div className="field">
            <span>Days to skip</span>
            <div className="skip-days">
              {WEEKDAYS.map((day) => {
                const on = options.skipWeekdays.includes(day.id)
                return (
                  <button
                    key={day.id}
                    type="button"
                    className={on ? 'chip-toggle on' : 'chip-toggle'}
                    aria-pressed={on}
                    onClick={() =>
                      onChangeOptions({
                        ...options,
                        skipWeekdays: on
                          ? options.skipWeekdays.filter((id) => id !== day.id)
                          : [...options.skipWeekdays, day.id],
                      })
                    }
                  >
                    {day.label}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
        {level === 'month' ? (
          <div className="field">
            <span>Month plan style</span>
            <div className="segmented" role="tablist" aria-label="Month plan style">
              {(
                [
                  { id: 'rough', label: 'Rough weekly allocation' },
                  { id: 'full', label: 'Full daily boxes' },
                ] as Array<{ id: MonthMode; label: string }>
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="tab"
                  aria-selected={options.monthMode === mode.id}
                  className={options.monthMode === mode.id ? 'active' : ''}
                  onClick={() => onChangeOptions({ ...options, monthMode: mode.id })}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <label className="field">
          <span>Notes (optional)</span>
          <textarea
            rows={2}
            value={options.notes}
            placeholder="e.g. Teach Joshi after 6 PM, gym on Tue/Thu mornings"
            onChange={(event) => onChangeOptions({ ...options, notes: event.target.value })}
          />
        </label>
        <p className="fine-print">Existing time boxes and repeating boxes are kept free. High priority goals are scheduled first.</p>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary-btn" disabled={busy || selected.length === 0} onClick={onGenerate}>
            {busy ? 'Asking Nemotron…' : 'Generate preview'}
          </button>
        </div>
      </div>
    </div>
  )
}
