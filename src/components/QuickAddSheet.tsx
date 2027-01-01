import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../PlannerContext'
import { defaultQuickAddGoalScope, defaultQuickAddKind, type QuickAddKind } from '../quickAdd'
import { uid } from '../time'
import type { PriorityScopeAll } from '../completedPriorities'
import type { GoalScope } from '../quickAdd'

type Props = {
  open: boolean
  onClose: () => void
  onAdded?: (label: string) => void
}

export function QuickAddSheet({ open, onClose, onAdded }: Props) {
  const { view, date, addDump, addGoal, updatePriorityQueue } = usePlanner()
  const [kind, setKind] = useState<QuickAddKind>(() => defaultQuickAddKind(view))
  const [goalScope, setGoalScope] = useState<GoalScope>(() => defaultQuickAddGoalScope(view))
  const [text, setText] = useState('')

  useEffect(() => {
    if (!open) return
    setKind(defaultQuickAddKind(view))
    setGoalScope(defaultQuickAddGoalScope(view))
    setText('')
  }, [open, view])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const priorityScope: PriorityScopeAll =
    view === 'year' || view === 'month' || view === 'week' ? view : 'day'

  function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = text.trim()
    if (!trimmed) return
    if (kind === 'dump') {
      addDump(trimmed)
      onAdded?.('Added to brain dump')
    } else if (kind === 'priority') {
      updatePriorityQueue(priorityScope, date, {
        type: 'save',
        item: { id: uid(), text: trimmed, done: false },
      })
      onAdded?.('Added priority')
    } else {
      addGoal(goalScope, trimmed)
      onAdded?.('Added ' + goalScope + ' goal')
    }
    setText('')
    onClose()
  }

  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet quick-add-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-add-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head">
          <h2 id="quick-add-title">Quick add</h2>
          <button type="button" className="icon-btn" aria-label="Close quick add" onClick={onClose}>
            ×
          </button>
        </div>
        <form className="quick-add-form" onSubmit={submit}>
          <div className="quick-add-kinds" role="radiogroup" aria-label="Item type">
            {(
              [
                ['dump', 'Brain dump'],
                ['priority', 'Priority'],
                ['goal', 'Goal'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                className={'quick-add-pill' + (kind === k ? ' active' : '')}
                onClick={() => setKind(k)}
              >
                {label}
              </button>
            ))}
          </div>
          {kind === 'goal' ? (
            <div className="quick-add-scope" role="radiogroup" aria-label="Goal period">
              <span className="fine-print">Period:</span>
              {(['year', 'month', 'week'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={goalScope === s}
                  className={'quick-add-scope-btn' + (goalScope === s ? ' active' : '')}
                  onClick={() => setGoalScope(s)}
                >
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
          ) : null}
          <input
            className="quick-add-input"
            autoFocus
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              kind === 'dump'
                ? 'Capture a thought for today…'
                : kind === 'priority'
                  ? 'Add a ' + priorityScope + ' priority…'
                  : 'Add a ' + goalScope + ' goal…'
            }
            aria-label="Item text"
          />
          <div className="quick-add-actions">
            <span className="fine-print">Press Enter to save · N to open</span>
            <button type="submit" className="primary-btn" disabled={!text.trim()}>
              Add
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
