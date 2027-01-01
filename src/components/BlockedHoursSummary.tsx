import { useMemo } from 'react';
import { usePlanner } from '../PlannerContext';
import { blockedHours, hours } from '../blockedHours';
import { TimeCapacityBar, useCapacityClock } from './TimeCapacity';

export function BlockedHoursSummary({ dates, period }: { dates: string[]; period: 'day' | 'week' | 'month' }) {
  const { data } = usePlanner();
  const now = useCapacityClock();
  const key = dates.join(',');
  const s = useMemo(() => blockedHours(data, key ? key.split(',') : [], now), [data, key, now]);
  const label = period === 'day' ? 'Daily blocked hours' : period === 'week' ? 'Weekly blocked hours' : 'Monthly blocked hours';
  return (
    <div className={'blocked-hours blocked-hours-' + period} role="group" aria-label={label}>
      <div className="blocked-hours-text">
        <strong>{period === 'day' ? '' : period === 'week' ? 'Week: ' : 'Month: '}{hours(s.blocked)} h blocked of {hours(s.available)} h</strong>
        <span className="blocked-hours-free">{hours(s.free)} h free</span>
      </div>
      <TimeCapacityBar available={s.available} used={s.blocked} remaining={s.free} elapsed={s.elapsed} period={period}
        futureCapacity={Math.max(0, s.available - s.pastBlocked - s.elapsed)} futureUsed={s.futureBlocked} />
      <small>Includes habits and travel. Overlapping time is counted once.
        {s.skippedDays > 0 ? ' ' + s.skippedDays + ' skip day' + (s.skippedDays === 1 ? '' : 's') + ' excluded.' : ''}
        {s.outside > 0 ? ' ' + hours(s.outside) + ' h is outside your day hours.' : ''}
      </small>
    </div>
  );
}
