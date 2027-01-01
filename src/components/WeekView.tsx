import { useEffect, useState } from 'react'
import { JourneyBadge } from './JourneyBadge'
import { ParentAllocations } from './ParentAllocations'
import { BookedPeriodGoals } from './BookedPeriods'
import { topPrioritySlots, topPriorityCount } from '../prioritySlots'
import { useCapacityClock } from './TimeCapacity'
import { WeekCapacityPanel } from './WeekCapacityPanel'
import { PriorityLayout } from './PriorityQueue'
import { BlockGoalNumber } from './GoalNumber'
import { PeriodPriorities } from './PeriodPriorities'
import { BlockedHoursSummary } from './BlockedHoursSummary'
import { blockedHours, hours } from '../blockedHours'
import { BlockPlaceChip } from './Places'
import { usePlanner } from '../PlannerContext'
import {
  addDays,
  formatMinutes,
  formatDayLabel,
  getMonth,
  monthKey,
  todayKey,
  weekStartKey, nowMinutes} from '../time'
import { GoalList } from './GoalList'
import { HabitStrip } from './HabitStrip'
import type { GoalItem } from '../types'

export function WeekView({ onBreakDown, onChat, onTimebox, timeboxBusy, onOpenBlock }: { onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void; onTimebox?: (ids: string[]) => void; timeboxBusy?: boolean; onOpenBlock?: (date: string, id: string) => void }) {
  const { data, date, weekPage, openDay } = usePlanner()
  const now = useCapacityClock()
  const weekStart = weekStartKey(date)
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setClock(new Date()), 60000)
    return () => window.clearInterval(id)
  }, [])
  const today = todayKey(clock)
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
  const parentGoals = [...new Set(days.map((day) => monthKey(day)))].flatMap((month) =>
    getMonth(data, month).goals.map((goal) => ({ id: goal.id, text: goal.text })),
  )

  const weekGoals = (
        <GoalList
          scope="week"
          heading="Week priorities"
          lead="Name this week’s priorities. Link one to a monthly focus when it supports that focus."
          goals={weekPage.goals}
          parents={parentGoals}
          parentLabel="Month focus"
          onBreakDown={onBreakDown}
          onChat={onChat}
          onTimebox={onTimebox}
          timeboxBusy={timeboxBusy}
        />
  )

  return (
    <div className="horizon-stack week-layout">
      <PriorityLayout scope="week" date={date}
        top={<PeriodPriorities scope="week" onTimebox={onTimebox} timeboxBusy={timeboxBusy} />}
        extra={data.habits.length ? <HabitStrip /> : weekGoals} />
      {data.habits.length ? weekGoals : null}

      <BookedPeriodGoals scope="week" />
      <section className="panel" aria-labelledby="week-days-heading">
        <div className="panel-head">
          <h2 id="week-days-heading">Seven days</h2>
        </div>
        <BlockedHoursSummary dates={days} period="week" />
        <WeekCapacityPanel key={weekStart} weekStart={weekStart} />
        <p className="panel-lead">Each day shows its {topPriorityCount(data, 'day') === 3 ? 'top three' : 'top ' + topPriorityCount(data, 'day')} and time boxes. Tap a time box to edit it, or tap a day to open it.</p>
        <div className="week-days">
          {days.map((day) => {
            const dayHours = blockedHours(data, [day], now)
            const priorities = topPrioritySlots(data, 'day', data.days[day] ?? {})
            return (
              <div key={day} className="week-day-group">
              <button
                type="button"
                className={`week-day${day === today ? ' current' : ''}`}
                onClick={() => openDay(day)}
              >
                <span className="week-day-head">
                  <strong>{formatDayLabel(day)}</strong>
                  <span className="week-blocked-hours"><strong>{hours(dayHours.blocked)} h blocked</strong> · {hours(dayHours.free)} h free</span>
                </span>
                <ol className="week-priorities">
                  {priorities.map((_, index) => {
                    const item = priorities[index]
                    return (
                      <li key={index} className={item?.done ? 'done' : ''}>
                        {item?.text || '—'}
                      </li>
                    )
                  })}
                </ol>
              </button>
              {day === today ? (
                <div className="week-now-line" aria-label={'Current time ' + formatMinutes(nowMinutes(clock))}>
                  <span className="now-dot" aria-hidden="true" />
                  <span className="week-now-rule" aria-hidden="true" />
                  <span className="week-now-time">{formatMinutes(nowMinutes(clock))}</span>
                </div>
              ) : null}
              {(data.days[day]?.blocks.length ?? 0) > 0 ? (
                <ul className="week-box-list" aria-label={'Time boxes for ' + formatDayLabel(day)}>
                  {[...data.days[day]!.blocks].sort((x, y) => x.startMinutes - y.startMinutes).map((block) => (
                    <li key={block.id}>
                      <button type="button" className={'day-box-item' + (block.done ? ' done' : '')} aria-label={'Edit ' + block.title + ' on ' + formatDayLabel(day)} onClick={() => onOpenBlock ? onOpenBlock(day, block.id) : openDay(day)}>
                        <span className="day-box-time">{formatMinutes(block.startMinutes)} – {formatMinutes(block.startMinutes + block.durationMinutes)}</span>
                        <strong><BlockGoalNumber block={block} date={day} />{block.title}</strong>
                        <BlockPlaceChip data={data} block={block} date={day} />
                        <ParentAllocations date={day} boxId={block.id} />
                        <JourneyBadge block={block} />
                        <span className="day-box-edit">Edit</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
