import { PlaceChip } from './Places'
import { usePlanner } from '../PlannerContext'
import { resolver } from '../places'
import { useState } from 'react'
import { formatMinutes } from '../time'
import type { DayPlanDraft } from '../types'

type PlanProps = {
  title: string
  draft: DayPlanDraft
  onCancel: () => void
  onApply: (draft: DayPlanDraft) => void
}

export function DayPlanPreview({ title, draft, onCancel, onApply }: PlanProps) {
  const { data } = usePlanner()
  const [priorities, setPriorities] = useState(draft.priorities)
  const [blocks, setBlocks] = useState(draft.blocks)

  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-labelledby="ai-plan-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ai-plan-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>
            ×
          </button>
        </div>
        <p className="panel-lead">Edit anything before it is applied. Existing priorities and time boxes stay as they are.</p>
        {priorities.map((text, index) => (
          <label key={index} className="field">
            <span>Priority {index + 1}</span>
            <input
              value={text}
              onChange={(event) => {
                const next = [...priorities] as DayPlanDraft['priorities']
                next[index] = event.target.value
                setPriorities(next)
              }}
            />
          </label>
        ))}
        <ul className="preview-list">
          {blocks.map((block, index) => (
            <li key={`${block.title}-${index}`} className={block.habitId ? 'habit-preview' : undefined}>
              <input
                value={block.title}
                aria-label={`Time box ${index + 1}`}
                onChange={(event) => {
                  const next = blocks.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, title: event.target.value } : item,
                  )
                  setBlocks(next)
                }}
              />
              <span>
                {block.habitId ? <span className="habit-badge">Habit</span> : null}{' '}
                {formatMinutes(block.startMinutes)} · {block.durationMinutes} min{' '}
                <PlaceChip data={data} placeId={resolver(data).blockPlace(block)} />
              </span>
              <button
                type="button"
                className="text-btn"
                onClick={() => setBlocks(blocks.filter((_, itemIndex) => itemIndex !== index))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary-btn" onClick={() => onApply({ priorities, blocks })}>
            Apply
          </button>
        </div>
      </div>
    </div>
  )
}

type ListProps = {
  title: string
  items: string[]
  onCancel: () => void
  onApply: (items: string[]) => void
}

export function ListPreview({ title, items, onCancel, onApply }: ListProps) {
  const [draft, setDraft] = useState(items)
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-labelledby="ai-list-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ai-list-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>
            ×
          </button>
        </div>
        <p className="panel-lead">Edit or remove items before they are added.</p>
        {draft.map((item, index) => (
          <label key={index} className="field">
            <span>Item {index + 1}</span>
            <input
              value={item}
              onChange={(event) => setDraft(draft.map((value, itemIndex) => (itemIndex === index ? event.target.value : value)))}
            />
          </label>
        ))}
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary-btn" onClick={() => onApply(draft)}>
            Apply
          </button>
        </div>
      </div>
    </div>
  )
}

type ReviewProps = {
  title: string
  text: string
  onCancel: () => void
  onApply: (text: string) => void
}

export function ReviewPreview({ title, text, onCancel, onApply }: ReviewProps) {
  const [draft, setDraft] = useState(text)
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-labelledby="ai-review-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ai-review-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>
            ×
          </button>
        </div>
        <label className="field">
          <span>Suggested improvement</span>
          <textarea value={draft} rows={4} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary-btn" onClick={() => onApply(draft)}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
