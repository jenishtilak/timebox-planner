import { useEffect, useState } from 'react'
import { fmtHours } from '../capacity'
import '../week-capacity.css'

export function useCapacityClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const update = () => setNow(new Date())
    const timer = window.setInterval(update, 30000)
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return now
}

export function capacityPercent(part: number, whole: number): string {
  if (whole <= 0) return part > 0 ? 'Over capacity' : '0%'
  return Math.round(part / whole * 100) + '%'
}

export function TimeCapacityBar({ available, used, remaining, elapsed, period, futureCapacity, futureUsed }: {
  available: number
  used: number
  remaining: number
  elapsed: number
  period: 'day' | 'week' | 'month'
  futureCapacity?: number
  futureUsed?: number
}) {
  const futureOver = futureCapacity !== undefined && futureUsed !== undefined ? Math.max(0, futureUsed - futureCapacity) : 0
  const totalOver = Math.max(0, used - available)
  const over = Math.max(futureOver, totalOver)
  const ratio = available > 0 ? Math.max(used / available, futureCapacity && futureUsed !== undefined ? futureUsed / futureCapacity : 0)
    : used > 0 ? Infinity : 0
  const futureRatio = futureCapacity !== undefined && futureUsed !== undefined
    ? futureCapacity > 0 ? futureUsed / futureCapacity : futureUsed > 0 ? Infinity : 0
    : 0
  const state = over > 0 || futureRatio > 1
    ? (totalOver > 0 && ratio >= 1.2) || futureRatio >= 1.2 ? 'over-red' : 'over-amber'
    : 'normal'
  const scale = Math.max(available, used + remaining + elapsed, 1)
  return (
    <div className={'time-capacity ' + state} data-capacity-state={state}>
      <div className="time-capacity-title">
        <strong>{fmtHours(remaining)} h left of {fmtHours(available)} h this {period}</strong>
        <span>{capacityPercent(used, available)} used</span>
      </div>
      <div className="time-capacity-track" role="img"
        aria-label={'Used ' + fmtHours(used) + ' hours, remaining available ' + fmtHours(remaining) + ' hours, elapsed unused ' + fmtHours(elapsed) + ' hours'}>
        <span className="time-capacity-used" style={{ width: used / scale * 100 + '%' }} />
        <span className="time-capacity-remaining" style={{ width: remaining / scale * 100 + '%' }} />
        <span className="time-capacity-elapsed" style={{ width: elapsed / scale * 100 + '%' }} />
      </div>
      <div className="time-capacity-legend">
        <span><i className="time-capacity-used" />Used: {fmtHours(used)} h</span>
        <span><i className="time-capacity-remaining" />Remaining available: {fmtHours(remaining)} h</span>
        <span><i className="time-capacity-elapsed" />Elapsed unused: {fmtHours(elapsed)} h</span>
      </div>
      {over > 0 ? <p className="time-capacity-warning" role="status">{fmtHours(over)} h over {futureOver > totalOver ? 'the time left' : 'capacity'}.</p> : null}
    </div>
  )
}
