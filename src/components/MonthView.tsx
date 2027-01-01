import { JourneyBadge } from './JourneyBadge'
import { ParentAllocations } from './ParentAllocations'
import { BookedPeriodGoals } from './BookedPeriods'
import { LaterWeeks } from './SubgoalVisibility'
import { PriorityLayout } from './PriorityQueue'
import { blockPlaceOnDay } from "./Places"
import { BlockGoalNumber } from './GoalNumber'
import { PeriodPriorities } from './PeriodPriorities'
import { blockedHours, hours } from '../blockedHours'
import { BlockPlaceChip, PlaceChip } from './Places'
import { daysInMonth, formatDayLabel, formatMinutes } from '../time'
import { placeName } from '../places'
import { tripOn } from '../trips'
import { MonthCapacityPanel } from './MonthCapacityPanel'
import { usePlanner } from '../PlannerContext'
import { dayCompletion, monthGrid, monthKey, todayKey, yearKey } from '../time'
import { GoalList } from './GoalList'
import { MonthTargetSuggestions } from './MonthTargetSuggestions'
import { HabitStrip } from './HabitStrip'
import type { GoalItem } from '../types'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function MonthView({ onBreakDown, onChat, onTimebox, timeboxBusy, onOpenBlock }: {
  onOpenBlock?: (date: string, id: string) => void; onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void; onTimebox?: (ids: string[]) => void; timeboxBusy?: boolean }) {
  const { data, date, monthPage, yearPage, openDay } = usePlanner()
  const month = monthKey(date)
  const today = todayKey()
  const cells = monthGrid(month)
  const dayPlaces = (day: string) => [...new Set((data.days[day]?.blocks ?? []).flatMap((block) => {
    if (block.travel) {
      const to = placeName(data, block.travel.to) || block.travel.to
      return to ? [to] : []
    }
    const trip = block.portable ? tripOn(data, day) : undefined
    const id = blockPlaceOnDay(data, block, day)
    if (id) return [placeName(data, id)]
    return trip ? [trip.to] : []
  }).filter(Boolean))]
  const monthDays = daysInMonth(month).filter((day) => (data.days[day]?.blocks.length ?? 0) > 0)

  return (
    <div className="horizon-stack month-layout">
      <PriorityLayout scope="month" date={date}
        top={<PeriodPriorities scope="month" onTimebox={onTimebox} timeboxBusy={timeboxBusy} />}
        extra={<MonthCapacityPanel key={'capacity-' + month} month={month} />} />
      <HabitStrip />
      <BookedPeriodGoals scope="month" />
      <GoalList
        scope="month"
        heading="Month focus"
        lead="Choose what this month is for. Link a focus to a year goal when it belongs to one."
        goals={monthPage.goals}
        parents={yearPage.goals.map((goal) => ({ id: goal.id, text: goal.text }))}
        parentLabel="Year goal"
        onBreakDown={onBreakDown}
        onChat={onChat}
        onTimebox={onTimebox}
        timeboxBusy={timeboxBusy}
      />
      <LaterWeeks />
      <MonthTargetSuggestions onTimebox={onTimebox} />
      <section className="panel" aria-labelledby="month-calendar-heading">
        <div className="panel-head">
          <h2 id="month-calendar-heading">Calendar</h2>
        </div>
        <p className="panel-lead">Days with priorities or time boxes show how complete they are. Tap a day to open it.</p>
        <div className="calendar-weekdays" aria-hidden="true">
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="calendar-grid">
          {cells.map((day, index) => {
            if (!day) return <span key={`blank-${index}`} className="calendar-blank" />
            const completion = dayCompletion(data.days[day])
            const number = Number(day.slice(8))
            const blocked = blockedHours(data, [day]).blocked
            return (
              <button
                key={day}
                type="button"
                className={`calendar-day${day === today ? ' current' : ''}${completion.planned ? ' planned' : ''}`}
                aria-label={`${day}${completion.planned ? `, ${Math.round(completion.ratio * 100)} percent complete` : ', no plans'}, ${hours(blocked)} hours blocked`}
                onClick={() => openDay(day)}
              >
                <span>{number}</span>
                <span className={'calendar-blocked-hours' + (blocked ? ' has-hours' : '')}>{hours(blocked)}h</span>
                {completion.planned ? (
                  <span className="progress-track" aria-hidden="true">
                    <span className="progress-fill" style={{ width: `${Math.round(completion.ratio * 100)}%` }} />
                  </span>
                ) : (
                  <span className="calendar-empty" aria-hidden="true" />
                )}
                {dayPlaces(day).length ? (
                  <span className="calendar-places">
                    {dayPlaces(day).slice(0, 2).map((name) => <PlaceChip key={name} data={data} name={name} />)}
                    {dayPlaces(day).length > 2 ? <small>+{dayPlaces(day).length - 2}</small> : null}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <p className="fine-print">Year {yearKey(date)}</p>
      </section>
      {monthDays.length ? (
        <section className="panel" aria-labelledby="month-boxes-heading">
          <div className="panel-head"><h2 id="month-boxes-heading">Time boxes this month</h2></div>
          {monthDays.map((day) => (
            <div className="month-box-day" key={day}>
              <button type="button" className="text-btn" onClick={() => openDay(day)}>{formatDayLabel(day)}</button>
              <ul className="week-box-list month-box-list" aria-label={'Time boxes for ' + formatDayLabel(day)}>
                {[...data.days[day]!.blocks].sort((a, b) => a.startMinutes - b.startMinutes).map((block) => (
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
            </div>
          ))}
        </section>
      ) : null}
    </div>
  )
}
