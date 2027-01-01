import { usePlanner } from '../PlannerContext';
import { blockedHours, hours } from '../blockedHours';

export function BlockedHoursSummary({ dates, period }: { dates: string[]; period: 'day' | 'week' | 'month' }) {
  const { data } = usePlanner();
  const s = blockedHours(data, dates);
  const ratio = s.available > 0 ? Math.min(100, ((s.available - s.free) / s.available) * 100) : 0;
  const label = period === 'day' ? 'Daily blocked hours' : period === 'week' ? 'Weekly blocked hours' : 'Monthly blocked hours';
  return (
    <div className={'blocked-hours blocked-hours-' + period} role="group" aria-label={label}>
      <div className="blocked-hours-text">
        <strong>{period === 'day' ? '' : period === 'week' ? 'Week: ' : 'Month: '}{hours(s.blocked)} h blocked of {hours(s.available)} h</strong>
        <span className="blocked-hours-free">{hours(s.free)} h free</span>
      </div>
      <div className="blocked-hours-track" aria-hidden="true"><span style={{ width: ratio + '%' }} /></div>
      <small>Includes habits and travel. Overlapping time is counted once.{s.outside > 0 ? ' ' + hours(s.outside) + ' h is outside your day hours.' : ''}</small>
    </div>
  );
}
