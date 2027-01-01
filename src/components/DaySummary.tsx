import { dailyTravelMinutes, formatTravel } from '../places'
import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { addDays, formatDayLabel, hoursFromMinutes } from '../time'

type Props = {
  onNotice: (message: string) => void
  onReview: () => void
  onReschedule?: () => void
  missedCount?: number
  onEveningRitual?: () => void
}

export function DaySummary({ onNotice, onReview, onReschedule, missedCount = 0, onEveningRitual }: Props) {
  const { data, date, day, setDate, carryOver } = usePlanner()
  const [confirming, setConfirming] = useState(false)
  const priorities = day.priorities.filter(Boolean)
  const prioritiesDone = priorities.filter((item) => item?.done).length
  const boxed = day.blocks.reduce((sum, block) => sum + block.durationMinutes, 0)
  const boxedDone = day.blocks.filter((block) => block.done).reduce((sum, block) => sum + block.durationMinutes, 0)
  const dumpDone = day.dump.filter((item) => item.done).length
  const blocksDone = day.blocks.filter((block) => block.done).length
  const totalCount = priorities.length + day.blocks.length
  const doneCount = prioritiesDone + blocksDone
  const completion = totalCount ? Math.round((doneCount / totalCount) * 100) : 0

  return (
    <section className="panel summary-panel" aria-labelledby="summary-heading">
      <div className="panel-head">
                <h2 id="summary-heading">End of day</h2>
      </div>
      <div className="summary-hero">
        <div
          className="progress-ring"
          style={{ ['--p' as string]: String(completion) }}
          role="img"
          aria-label={completion + '% of the day complete'}
        >
          <span>{completion}%</span>
        </div>
        <div className="summary-hero-text">
          <strong>{completion === 100 && totalCount > 0 ? 'All done for today' : 'Day completion'}</strong>
          <span>
            {doneCount} of {totalCount} priorities and time boxes finished
          </span>
        </div>
      </div>
      <div className="summary-grid">
        <div>
          <strong>
            {prioritiesDone}/{priorities.length || 3}
          </strong>
          <span>Priorities done</span>
        </div>
        <div>
          <strong>{hoursFromMinutes(boxed)}h</strong>
          <span>Hours boxed</span>
        </div>
        <div>
          <strong>{hoursFromMinutes(boxedDone)}h</strong>
          <span>Hours completed</span>
        </div>
        <div>
          <strong>
            {dumpDone}/{day.dump.length}
          </strong>
          <span>Brain dump done</span>
        </div>
        {data.places?.items.length ? (
          <div className="summary-travel">
            <strong>{formatTravel(dailyTravelMinutes(data, date))}</strong>
            <span>Travel time</span>
          </div>
        ) : null}
      </div>
      {confirming ? (
        <div className="carry-confirm">
          <p>Copy unfinished priorities and brain-dump items to {formatDayLabel(addDays(date, 1))}?</p>
          <div className="sheet-actions">
            <button type="button" className="ghost-btn" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                const copied = carryOver()
                setConfirming(false)
                onNotice(copied ? `Carried ${copied} unfinished item${copied === 1 ? '' : 's'} to tomorrow.` : 'Nothing unfinished to carry over.')
              }}
            >
              Carry over
            </button>
          </div>
        </div>
      ) : (
        <div className="summary-actions">
          <button type="button" className="ghost-btn" onClick={onReview}>
            AI review
          </button>
          {onEveningRitual ? (
            <button type="button" className="ghost-btn evening-ritual" onClick={onEveningRitual}>
              Evening shutdown
            </button>
          ) : null}
          {onReschedule && missedCount > 0 ? (
            <button type="button" className="ghost-btn reschedule-open" onClick={onReschedule}>
              Reschedule missed ({missedCount})
            </button>
          ) : null}
          <button type="button" className="ghost-btn" onClick={() => setConfirming(true)}>
            Carry unfinished to tomorrow
          </button>
          <button type="button" className="text-btn" onClick={() => setDate(addDays(date, 1))}>
            Open tomorrow
          </button>
        </div>
      )}
    </section>
  )
}
