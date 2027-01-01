import { PlaceChip } from './Places'
import { resolver } from '../places'
import { usePlanner } from '../PlannerContext'
import {
  addDays,
  dayCompletion,
  formatMinutes,
  formatDayLabel,
  getMonth,
  hoursFromMinutes,
  monthKey,
  todayKey,
  weekStartKey,
} from '../time'
import { GoalList } from './GoalList'
import { HabitStrip } from './HabitStrip'
import type { GoalItem } from '../types'

export function WeekView({ onBreakDown, onChat, onTimebox, timeboxBusy, onOpenBlock }: { onBreakDown: (goal: GoalItem) => void; onChat?: (goal: GoalItem) => void; onTimebox?: (ids: string[]) => void; timeboxBusy?: boolean; onOpenBlock?: (date: string, id: string) => void }) {
  const { data, date, weekPage, openDay } = usePlanner()
  const weekStart = weekStartKey(date)
  const today = todayKey()
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
  const parentGoals = [...new Set(days.map((day) => monthKey(day)))].flatMap((month) =>
    getMonth(data, month).goals.map((goal) => ({ id: goal.id, text: goal.text })),
  )

  return (
    <div className="horizon-stack week-layout">
      <HabitStrip />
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
      <section className="panel" aria-labelledby="week-days-heading">
        <div className="panel-head">
          <h2 id="week-days-heading">Seven days</h2>
        </div>
        <p className="panel-lead">Each day shows its top three and time boxes. Tap a time box to edit it, or tap a day to open it.</p>
        <div className="week-days">
          {days.map((day) => {
            const completion = dayCompletion(data.days[day])
            const priorities = data.days[day]?.priorities ?? [null, null, null]
            return (
              <div key={day} className="week-day-group">
              <button
                type="button"
                className={`week-day${day === today ? ' current' : ''}`}
                onClick={() => openDay(day)}
              >
                <span className="week-day-head">
                  <strong>{formatDayLabel(day)}</strong>
                  <span>{completion.boxedMinutes > 0 ? `${hoursFromMinutes(completion.boxedMinutes)} h boxed` : 'No boxes'}</span>
                </span>
                <ol className="week-priorities">
                  {[0, 1, 2].map((index) => {
                    const item = priorities[index]
                    return (
                      <li key={index} className={item?.done ? 'done' : ''}>
                        {item?.text || '—'}
                      </li>
                    )
                  })}
                </ol>
              </button>
              {(data.days[day]?.blocks.length ?? 0) > 0 ? (
                <ul className="week-box-list" aria-label={'Time boxes for ' + formatDayLabel(day)}>
                  {[...data.days[day]!.blocks].sort((x, y) => x.startMinutes - y.startMinutes).map((block) => (
                    <li key={block.id}>
                      <button type="button" className={'day-box-item' + (block.done ? ' done' : '')} aria-label={'Edit ' + block.title + ' on ' + formatDayLabel(day)} onClick={() => onOpenBlock ? onOpenBlock(day, block.id) : openDay(day)}>
                        <span className="day-box-time">{formatMinutes(block.startMinutes)} – {formatMinutes(block.startMinutes + block.durationMinutes)}</span>
                        <strong>{block.title}</strong>
                        <PlaceChip data={data} placeId={resolver(data).blockPlace(block)} />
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
