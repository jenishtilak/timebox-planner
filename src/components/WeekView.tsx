import { useMemo, useState, type DragEvent } from 'react'
import { usePlanner } from '../PlannerContext'
import { useMinuteClock } from '../sharedClock'
import { formatDayLabel, formatMinutes, nowMinutes, todayKey } from '../time'
import type { GoalItem } from '../types'
import { buildWeekGrid, buildWeekHabitMatrix, type WeekDayColumn } from '../weekGrid'
import { PriorityQueue } from './PriorityQueue'

type Props = {
  onBreakDown?: (goal: GoalItem) => void
  onChat?: (goal: GoalItem) => void
  onTimebox?: (ids: string[]) => void
  timeboxBusy?: boolean
  onOpenBlock?: (date: string, id: string) => void
}

function WeekNowLine() {
  const now = useMinuteClock()
  const nowMin = nowMinutes(now)
  return (
    <div className="week-now-line" aria-label={'Current time ' + formatMinutes(nowMin)}>
      <span className="now-dot" aria-hidden="true" />
      <span className="week-now-rule" aria-hidden="true" />
      <span className="week-now-time">{formatMinutes(nowMin)}</span>
    </div>
  )
}

export function WeekView({ onOpenBlock }: Props) {
  const { data, date, openDay, moveBlockToDay, toggleHabit , toggleBlockOnDate } = usePlanner()
  const [dragOverDate, setDragOverDate] = useState<string | null>(null)
  const [dragging, setDragging] = useState<{ fromDate: string; blockId: string } | null>(null)
  const today = todayKey()

  const columns = useMemo(() => buildWeekGrid(data, date, new Date()), [data, date, today])
  const habits = useMemo(() => buildWeekHabitMatrix(data, date), [data, date])

  const handleDragStart = (e: DragEvent, fromDate: string, blockId: string) => {
    setDragging({ fromDate, blockId })
    e.dataTransfer.setData('text/plain', JSON.stringify({ fromDate, blockId }))
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDrop = (e: DragEvent, toDate: string) => {
    e.preventDefault()
    setDragOverDate(null)
    let payload = dragging
    if (!payload) {
      try {
        payload = JSON.parse(e.dataTransfer.getData('text/plain')) as { fromDate: string; blockId: string }
      } catch {
        payload = null
      }
    }
    setDragging(null)
    if (payload && payload.fromDate !== toDate) {
      moveBlockToDay(payload.fromDate, payload.blockId, toDate)
    }
  }

  const renderColumnContent = (col: WeekDayColumn) => (
    <>
      <div className="week-col-hours">
        <span><strong>{String(Math.round((col.bookedMinutes / 60) * 10) / 10)}h</strong> booked</span>
        <span className="fine-print">{String(Math.round((col.freeMinutes / 60) * 10) / 10)}h free</span>
      </div>
      {col.skipLabel ? <span className="week-col-badge is-skip">{col.skipLabel}</span> : null}
      {col.tripTitle ? <span className="week-col-badge is-trip">✈ {col.tripTitle}</span> : null}
      {col.isToday ? <WeekNowLine /> : null}
      <div
        className="week-col-blocks"
        onClick={(e) => {
          if (e.target === e.currentTarget) openDay(col.date)
        }}
      >
        {col.blocks.length === 0 ? (
          <button type="button" className="week-col-empty" onClick={() => openDay(col.date)}>
            + Add box
          </button>
        ) : (
          col.blocks.map(({ block, colorSpec, goalCode }) => (
            <div
              key={block.id}
              draggable={!block.travel && !block.journey}
              onDragStart={(e) => handleDragStart(e, col.date, block.id)}
              onDragEnd={() => { setDragging(null); setDragOverDate(null) }}
              className={'week-block-card' + (block.done ? ' done' : '') + (block.travel ? ' is-travel' : '')}
              style={
                colorSpec
                  ? { borderLeftColor: colorSpec.accent, backgroundColor: colorSpec.soft }
                  : undefined
              }
            >
              <button
                type="button"
                className="week-block-main"
                aria-label={'Edit ' + block.title + ' on ' + formatDayLabel(col.date)}
                onClick={() => (onOpenBlock ? onOpenBlock(col.date, block.id) : openDay(col.date))}
              >
                <span className="week-block-time">
                  {formatMinutes(block.startMinutes)}–{formatMinutes(block.startMinutes + block.durationMinutes)}
                </span>
                <span className="week-block-title">
                  {goalCode ? <span className="week-block-code">{goalCode}</span> : null}
                  {block.title}
                </span>
              </button>
              <button
                type="button"
                className={'week-block-done' + (block.done ? ' is-done' : '')}
                aria-label={block.done ? 'Mark ' + block.title + ' not done' : 'Mark ' + block.title + ' done'}
                aria-pressed={block.done}
                title={block.done ? 'Mark not done' : 'Mark done'}
                onClick={(e) => {
                  e.stopPropagation()
                  toggleBlockOnDate(col.date, block.id)
                }}
              >
                {block.done ? '✓' : ''}
              </button>
            </div>
          ))
        )}
      </div>
    </>
  )

  // On mobile, order today first so it's expanded at the top
  const mobileOrdered = [...columns].sort((a, b) => Number(b.isToday) - Number(a.isToday))

  return (
    <div className="week-v38-layout" data-week-grid>
      <div className="week-v38-main">
        {/* Desktop 7-column grid */}
        <section className="panel week-grid-panel" aria-label="Seven-day schedule">
          <div className="week-seven-grid">
            {columns.map((col) => (
              <div
                key={col.date}
                className={
                  'week-day-col' +
                  (col.isToday ? ' is-today' : '') +
                  (col.skipLabel ? ' is-skip' : '') +
                  (col.tripTitle ? ' is-trip' : '') +
                  (dragOverDate === col.date ? ' is-drag-over' : '')
                }
                data-week-day={col.date}
                onDragOver={(e) => { e.preventDefault(); setDragOverDate(col.date) }}
                onDragLeave={() => setDragOverDate((cur) => (cur === col.date ? null : cur))}
                onDrop={(e) => handleDrop(e, col.date)}
              >
                <div className="week-col-head">
                  <button type="button" className="week-col-day-btn" onClick={() => openDay(col.date)}>
                    <span className="week-col-wd">{col.weekday}</span>
                    <span className={'week-col-num' + (col.isToday ? ' is-today' : '')}>{col.dayNum}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn week-col-add"
                    aria-label={'Add box on ' + formatDayLabel(col.date)}
                    title="Open day to add box"
                    onClick={() => openDay(col.date)}
                  >
                    +
                  </button>
                </div>
                {renderColumnContent(col)}
              </div>
            ))}
          </div>

          {/* Mobile stacked day list (today first & expanded) */}
          <div className="week-mobile-stack">
            {mobileOrdered.map((col) => (
              <details key={col.date} className={'week-mobile-day' + (col.isToday ? ' is-today' : '')} open={col.isToday}>
                <summary className="week-mobile-day-head">
                  <span>
                    <strong>{col.weekday} {col.dayNum}</strong>
                    {col.isToday ? <span className="week-today-pill">Today</span> : null}
                    {col.skipLabel ? <span className="week-col-badge is-skip">{col.skipLabel}</span> : null}
                    {col.tripTitle ? <span className="week-col-badge is-trip">✈</span> : null}
                  </span>
                  <span className="fine-print">{String(Math.round((col.bookedMinutes / 60) * 10) / 10)}h · {String(Math.round((col.freeMinutes / 60) * 10) / 10)}h free</span>
                </summary>
                <div className="week-mobile-day-body">
                  {renderColumnContent(col)}
                </div>
              </details>
            ))}
          </div>
        </section>

        {/* Compact habit tick matrix (habit x 7 days) */}
        {habits.length > 0 ? (
          <section className="panel week-habits-matrix" aria-label="Weekly habits">
            <div className="week-habits-head">
              <strong>Habits</strong>
              <div className="week-habits-days-header">
                {columns.map((c) => (
                  <span key={c.date} className={c.isToday ? 'is-today' : ''}>{c.weekday.slice(0, 1)}</span>
                ))}
              </div>
            </div>
            <ul className="week-habits-list">
              {habits.map((h) => (
                <li key={h.habitId} className="week-habit-row">
                  <span className="week-habit-name">
                    <span className="cat-dot-inline" style={{ backgroundColor: h.colorSpec?.accent ?? '#2f6bff' }} aria-hidden="true" />
                    {h.name}
                    <small className="fine-print">{h.doneCount}/7</small>
                  </span>
                  <div className="week-habit-ticks">
                    {h.days.map((d) => (
                      <button
                        key={d.date}
                        type="button"
                        className={'week-habit-tick' + (d.done ? ' done' : '')}
                        style={d.done ? { backgroundColor: h.colorSpec?.accent ?? '#2f6bff', borderColor: h.colorSpec?.accent ?? '#2f6bff' } : undefined}
                        aria-pressed={d.done}
                        aria-label={h.name + ' on ' + formatDayLabel(d.date) + (d.done ? ' done' : ' not done')}
                        onClick={() => toggleHabit(h.habitId, d.date)}
                      >
                        {d.done ? '✓' : ''}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      {/* Side panel: ONE unified priorities list */}
      <aside className="week-v38-side" aria-label="Week priorities">
        <PriorityQueue scope="week" date={date} />
      </aside>
    </div>
  )
}
