import { useMemo, useState } from 'react'
import { blockedHours, hours } from '../blockedHours'
import { buildMonthCalendar, buildMonthHabitSummary, type MonthDayCell } from '../monthGrid'
import { usePlanner } from '../PlannerContext'
import { daysInMonth, formatDayLabel, formatMinutes, monthKey } from '../time'
import type { GoalItem } from '../types'
import { InfoTip } from './InfoTip'
import { PriorityQueue } from './PriorityQueue'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

type Props = {
  onOpenBlock?: (date: string, id: string) => void
  onBreakDown?: (goal: GoalItem) => void
  onChat?: (goal: GoalItem) => void
  onTimebox?: (ids: string[]) => void
  timeboxBusy?: boolean
}

export function MonthView({ onOpenBlock }: Props) {
  const { data, date, openDay, toggleBlockOnDate, updateSettings } = usePlanner()
  const month = monthKey(date)
  const now = useMemo(() => new Date(), [])
  const weeks = useMemo(() => buildMonthCalendar(data, date, now), [data, date, now])
  const habits = useMemo(() => buildMonthHabitSummary(data, date), [data, date])
  const monthStats = useMemo(() => blockedHours(data, daysInMonth(month), now), [data, month, now])

  const [selectedCell, setSelectedCell] = useState<MonthDayCell | null>(null)
  const [editingCap, setEditingCap] = useState(false)
  const capHours = data.months[month]?.capacity?.hours ?? data.settings.monthlyCapacity?.hours ?? null
  const [capInput, setCapInput] = useState(capHours ? String(capHours) : '')

  const targetHours = capHours ?? Math.round(monthStats.available / 60)
  const bookedHours = Math.round((monthStats.blocked / 60) * 10) / 10
  const pct = targetHours > 0 ? Math.min(100, Math.round((bookedHours / targetHours) * 100)) : 0

  const selectedBlocks = selectedCell
    ? [...(data.days[selectedCell.date]?.blocks ?? [])].sort((a, b) => a.startMinutes - b.startMinutes)
    : []

  function saveCapacity() {
    const num = Number(capInput)
    if (capInput.trim() === '' || !Number.isFinite(num) || num <= 0) {
      updateSettings({ monthlyCapacity: undefined })
    } else {
      updateSettings({ monthlyCapacity: { hours: Math.round(num * 10) / 10, updatedAt: Date.now() } })
    }
    setEditingCap(false)
  }

  return (
    <div className="month-v38-layout" data-month-calendar>
      <div className="month-v38-main">
        <section className="panel month-cal-panel" aria-label="Monthly calendar">
          <div className="month-cal-head-row">
            {WEEKDAYS.map((wd) => (
              <span key={wd} className="month-cal-wd">{wd}</span>
            ))}
            <span className="month-cal-wk-col">Week</span>
          </div>
          <div className="month-cal-rows">
            {weeks.map((row) => (
              <div key={row.weekStart} className="month-cal-row">
                {row.cells.map((cell) => {
                  const isSelected = selectedCell?.date === cell.date
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      className={
                        'month-cal-cell' +
                        (cell.inMonth ? '' : ' is-outside') +
                        (cell.isToday ? ' is-today' : '') +
                        (cell.skipLabel ? ' is-skip' : '') +
                        (isSelected ? ' is-selected' : '')
                      }
                      aria-label={
                        formatDayLabel(cell.date) +
                        (cell.bookedMinutes > 0 ? ', ' + hours(cell.bookedMinutes) + 'h booked' : '') +
                        (cell.tripTitle ? ', Trip: ' + cell.tripTitle : '') +
                        (cell.skipLabel ? ', ' + cell.skipLabel : '')
                      }
                      onClick={() => setSelectedCell((cur) => (cur?.date === cell.date ? null : cell))}
                    >
                      <span className="month-cell-top">
                        <span className={'month-cell-num' + (cell.isToday ? ' is-today' : '')}>{cell.dayNum}</span>
                        {cell.tripTitle ? <span className="month-cell-trip" title={cell.tripTitle} aria-hidden="true">✈</span> : null}
                      </span>
                      {cell.categoryColors.length > 0 ? (
                        <span className="month-cell-bars" aria-hidden="true">
                          {cell.categoryColors.map((hex, i) => (
                            <span key={i} className="month-cell-bar" style={{ backgroundColor: hex }} />
                          ))}
                        </span>
                      ) : null}
                      {cell.bookedMinutes > 0 ? (
                        <span className="month-cell-hrs">{hours(cell.bookedMinutes)}h</span>
                      ) : null}
                    </button>
                  )
                })}
                <div className="month-cal-wk-total" title={'Week of ' + formatDayLabel(row.weekStart)}>
                  <strong>{hours(row.weekBookedMinutes)}h</strong>
                  {row.weekCapacityHours ? <span className="fine-print">/{row.weekCapacityHours}h</span> : null}
                </div>
              </div>
            ))}
          </div>

          {/* Day quick popover when a day cell is tapped */}
          {selectedCell ? (
            <div className="month-day-popover" role="region" aria-label={'Details for ' + formatDayLabel(selectedCell.date)}>
              <div className="month-day-pop-head">
                <div>
                  <strong>{formatDayLabel(selectedCell.date)}</strong>
                  <span className="fine-print">
                    {' · '}{hours(selectedCell.bookedMinutes)}h booked · {hours(selectedCell.freeMinutes)}h free
                  </span>
                </div>
                <div className="month-day-pop-actions">
                  <button type="button" className="primary-btn" onClick={() => openDay(selectedCell.date)}>
                    Open day
                  </button>
                  <button type="button" className="icon-btn" aria-label="Close day preview" onClick={() => setSelectedCell(null)}>
                    ×
                  </button>
                </div>
              </div>
              {selectedCell.skipLabel ? <p className="fine-print">Skip day: {selectedCell.skipLabel}</p> : null}
              {selectedCell.tripTitle ? <p className="fine-print">✈ Trip: {selectedCell.tripTitle}</p> : null}
              {selectedBlocks.length > 0 ? (
                <ul className="month-day-pop-list">
                  {selectedBlocks.slice(0, 5).map((b) => (
                    <li key={b.id} className={'month-pop-block' + (b.done ? ' done' : '')}>
                      <button
                        type="button"
                        className={'month-block-done' + (b.done ? ' is-done' : '')}
                        aria-label={b.done ? 'Mark ' + b.title + ' not done' : 'Mark ' + b.title + ' done'}
                        aria-pressed={b.done}
                        onClick={() => toggleBlockOnDate(selectedCell.date, b.id)}
                      >
                        {b.done ? '✓' : ''}
                      </button>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => (onOpenBlock ? onOpenBlock(selectedCell.date, b.id) : openDay(selectedCell.date))}
                      >
                        {formatMinutes(b.startMinutes)} · {b.title}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="fine-print">No boxes scheduled yet.</p>
              )}
            </div>
          ) : null}
        </section>

        {/* Compact monthly habits completion strip */}
        {habits.length > 0 ? (
          <section className="panel month-habits-strip" aria-label="Monthly habits">
            <span className="month-habits-label">Habits</span>
            <div className="month-habits-chips">
              {habits.map((h) => (
                <span key={h.habitId} className="month-habit-chip">
                  <span className="cat-dot-inline" style={{ backgroundColor: h.accent }} aria-hidden="true" />
                  <span>{h.name}</span>
                  <strong>{h.doneDays}/{h.totalDays}</strong>
                </span>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {/* Side panel: Capacity (single line + bar + InfoTip + Set hours) + ONE unified priorities list */}
      <aside className="month-v38-side" aria-label="Month priorities and capacity">
        <section className="panel month-capacity-compact" aria-label="Monthly capacity">
          <div className="blocked-hours-line">
            <span><strong>{bookedHours}h booked</strong></span>
            <span className="blocked-hours-of">of {targetHours}h {capHours ? 'target' : 'available'}</span>
            <InfoTip
              label="Monthly capacity breakdown"
              text={`Booked: ${bookedHours}h (${pct}%). Free: ${hours(monthStats.free)}h. ${capHours ? 'Monthly target set to ' + capHours + 'h.' : 'No custom monthly cap set.'}`}
            />
            <button type="button" className="text-btn month-cap-btn" onClick={() => { setCapInput(capHours ? String(capHours) : ''); setEditingCap((v) => !v) }}>
              Set hours
            </button>
          </div>
          <div className="hours-bar-single" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="hours-bar-fill" style={{ width: pct + '%' }} />
          </div>
          {editingCap ? (
            <form className="month-cap-form" onSubmit={(e) => { e.preventDefault(); saveCapacity() }}>
              <input
                type="number"
                min={0}
                max={744}
                step={1}
                aria-label="Monthly target hours"
                placeholder="Hours (blank = auto)"
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
              />
              <button type="submit" className="primary-btn">Save</button>
              <button type="button" className="text-btn" onClick={() => setEditingCap(false)}>Cancel</button>
            </form>
          ) : null}
        </section>
        <PriorityQueue scope="month" date={date} />
      </aside>
    </div>
  )
}
