import { topPrioritySlots, topPriorityCount } from '../prioritySlots'
import { usePlanner } from '../PlannerContext'

type Props = {
  kind: 'morning' | 'evening'
  onClose: () => void
  onSuggest: () => void
  onReview: () => void
}

export function RitualSheet({ kind, onClose, onSuggest, onReview }: Props) {
  const { data, day, setPriorityText } = usePlanner()
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-labelledby="ritual-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ritual-title">{kind === 'morning' ? 'Morning plan' : 'Evening shutdown'}</h2>
          <button type="button" className="icon-btn" aria-label="Close ritual" onClick={onClose}>
            ×
          </button>
        </div>
        {kind === 'morning' ? (
          <>
            <p className="panel-lead">{topPriorityCount(data, 'day') === 3 ? 'Name the three things' : 'Name the ' + topPriorityCount(data, 'day') + (topPriorityCount(data, 'day') === 1 ? ' thing' : ' things')} that would make today feel finished.</p>
            {topPrioritySlots(data, 'day', day).map((priority, index) => (
              <label key={index} className="field">
                <span>Priority {index + 1}</span>
                <input
                  defaultValue={priority?.text ?? ''}
                  onBlur={(event) => setPriorityText(index, event.target.value)}
                />
              </label>
            ))}
            <button type="button" className="ghost-btn" onClick={onSuggest}>
              Suggest from brain dump
            </button>
          </>
        ) : (
          <>
            <p className="panel-lead">Look at what got done, check the habits, and leave one note for tomorrow.</p>
            <button type="button" className="ghost-btn" onClick={onReview}>
              Ask for one improvement
            </button>
          </>
        )}
        <div className="sheet-actions">
          <button type="button" className="primary-btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
