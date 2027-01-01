import { usePlanner } from '../PlannerContext'
import { usePlannerClock } from './PlannerMenu'
import { formatMinutes, todayKey } from '../time'
import { GoalNumber } from './GoalNumber'

function fmtDelta(mins: number): string {
  const m = Math.max(0, Math.round(mins))
  if (m < 60) return m + 'm'
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? h + 'h ' + r + 'm' : h + 'h'
}

export function NowAndNext({ onOpenBlock }: { onOpenBlock: (id: string) => void }) {
  const { date, day } = usePlanner()
  const nowDate = usePlannerClock()
  const isToday = date === todayKey(nowDate)
  const nowMin = isToday ? nowDate.getHours() * 60 + nowDate.getMinutes() : -1
  const sorted = [...day.blocks].filter((b) => !b.done).sort((a, b) => a.startMinutes - b.startMinutes)

  const current = isToday
    ? sorted.find((b) => b.startMinutes <= nowMin && nowMin < b.startMinutes + b.durationMinutes)
    : undefined
  const next = sorted.find((b) => b.id !== current?.id && (!isToday || b.startMinutes >= nowMin))

  if (!current && !next) {
    return (
      <section className="panel now-next-card now-next-empty" aria-label="Now and next">
        <span className="now-next-pill">Now &amp; Next</span>
        <span className="now-next-idle">{isToday ? 'No upcoming boxes left today.' : 'No boxes scheduled for this day yet.'}</span>
      </section>
    )
  }

  return (
    <section className="panel now-next-card" aria-label="Now and next">
      {current ? (
        <button type="button" className="now-next-item is-now" onClick={() => onOpenBlock(current.id)}>
          <span className="now-next-pill now">Now · {fmtDelta(current.startMinutes + current.durationMinutes - nowMin)} left</span>
          <span className="now-next-title"><GoalNumber id={current.goalId} />{current.title}</span>
          <span className="now-next-time">{formatMinutes(current.startMinutes)}–{formatMinutes(current.startMinutes + current.durationMinutes)}</span>
        </button>
      ) : null}
      {next ? (
        <button type="button" className="now-next-item is-next" onClick={() => onOpenBlock(next.id)}>
          <span className="now-next-pill next">
            {isToday ? 'Next in ' + fmtDelta(next.startMinutes - nowMin) : 'First up'}
          </span>
          <span className="now-next-title"><GoalNumber id={next.goalId} />{next.title}</span>
          <span className="now-next-time">{formatMinutes(next.startMinutes)}–{formatMinutes(next.startMinutes + next.durationMinutes)}</span>
        </button>
      ) : null}
    </section>
  )
}
