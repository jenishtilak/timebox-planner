import { PlaceChip } from './Places'
import { usePlanner } from '../PlannerContext'
import { useState } from 'react'
import type { RescheduleMove } from '../reschedule'
import { formatDayLabel, formatMinutes } from '../time'

type Props = {
  moves: RescheduleMove[]
  onCancel: () => void
  onApply: (moves: RescheduleMove[]) => void
}

export function ReschedulePreview({ moves, onCancel, onApply }: Props) {
  const [items, setItems] = useState(moves)
  const { data } = usePlanner()
  const included = items.filter((m) => m.include && m.toDate && !m.newHabit)
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet timebox-sheet reschedule-sheet" role="dialog" aria-modal="true" aria-labelledby="reschedule-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="reschedule-title">Reschedule missed</h2>
          <button type="button" className="icon-btn" aria-label="Close reschedule preview" onClick={onCancel}>×</button>
        </div>
        <p className="panel-lead">Missed boxes move into the next free slots from now on. High priority and nearer target months go first. Untick any you want to leave.</p>
        {items.length === 0 ? <p>No missed boxes in the last 7 days.</p> : null}
        <ul className="reschedule-list">
          {items.map((m) => (
            <li key={m.key} className={(m.include ? 'reschedule-item' : 'reschedule-item off') + (m.newHabit ? ' habit-preview' : '')}>
              <label className="preview-check">
                <input
                  type="checkbox"
                  checked={m.include}
                  disabled={!m.toDate}
                  aria-label={'Move ' + m.title}
                  onChange={() => setItems(items.map((x) => (x.key === m.key ? { ...x, include: !x.include } : x)))}
                />
              </label>
              <div className="reschedule-body">
                <strong>{m.title}</strong>
                <PlaceChip data={data} placeId={m.placeId} />
                {m.newHabit ? <span className="habit-badge">Habit</span> : <span className={'priority-chip static priority-' + m.priority}>{m.priority}</span>}
                <small>
                  {m.newHabit ? 'Reserve habit:' : formatDayLabel(m.fromDate) + ' ' + formatMinutes(m.fromStart) + ' →'}{' '}
                  {m.toDate && m.toStart !== null ? formatDayLabel(m.toDate) + ' ' + formatMinutes(m.toStart) : 'no free slot in the next 2 weeks'}
                </small>
              </div>
            </li>
          ))}
        </ul>
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary-btn" disabled={included.length === 0} onClick={() => onApply(items)}>
            Move {included.length} box{included.length === 1 ? '' : 'es'}
          </button>
        </div>
      </div>
    </div>
  )
}
