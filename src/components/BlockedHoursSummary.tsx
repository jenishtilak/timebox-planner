import { useMemo } from 'react'
import { usePlanner } from '../PlannerContext'
import { blockedHours, hours } from '../blockedHours'
import { useCapacityClock } from './TimeCapacity'
import { InfoTip } from './InfoTip'

export function BlockedHoursSummary({ dates, period }: { dates: string[]; period: 'day' | 'week' | 'month' }) {
  const { data } = usePlanner()
  const now = useCapacityClock()
  const key = dates.join(',')
  const s = useMemo(() => blockedHours(data, key ? key.split(',') : [], now), [data, key, now])
  const label = period === 'day' ? 'Daily booked hours' : period === 'week' ? 'Weekly booked hours' : 'Monthly booked hours'
  const pct = s.available > 0 ? Math.min(100, Math.round((s.blocked / s.available) * 100)) : 0
  const prefix = period === 'day' ? '' : period === 'week' ? 'Week: ' : 'Month: '
  const detailParts = [
    `Booked: ${hours(s.blocked)}h of ${hours(s.available)}h (${pct}%).`,
    `Remaining free: ${hours(s.free)}h.`,
    s.elapsed > 0 ? `Elapsed unused: ${hours(s.elapsed)}h.` : '',
    'Includes habits and travel; overlapping time is counted once.',
    s.skippedDays > 0 ? `${s.skippedDays} skip day${s.skippedDays === 1 ? '' : 's'} excluded.` : '',
    s.outside > 0 ? `${hours(s.outside)}h is outside your day hours.` : '',
  ].filter(Boolean)

  return (
    <div className={'blocked-hours blocked-hours-v37 blocked-hours-' + period} role="group" aria-label={label}>
      <div className="blocked-hours-line">
        <span className="blocked-hours-primary">
          {prefix}<strong>{hours(s.blocked)}h booked</strong> · {hours(s.free)}h free
        </span>
        <span className="blocked-hours-of">of {hours(s.available)}h</span>
        <InfoTip label={label + ' details'} text={detailParts.join(' ')} />
      </div>
      <div className="hours-bar-single" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="hours-bar-fill" style={{ width: pct + '%' }} />
      </div>
    </div>
  )
}
