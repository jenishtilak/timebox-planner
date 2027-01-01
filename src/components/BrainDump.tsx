import { GoalNumber } from './GoalNumber'
import { PlaceChip, PlaceSelect } from './Places'
import { dumpPlace, resolver } from '../places'
import { useState, type FormEvent, type PointerEvent } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import type { DragPayload } from '../types'
import { BoxIcon, CloseIcon, GripIcon, StarIcon } from './Icons'

type Props = {
  onDragStart: (payload: DragPayload, event: PointerEvent<HTMLButtonElement>) => void
  onNotice: (message: string) => void
}

export function BrainDump({ onDragStart, onNotice }: Props) {
  const { data, day, setDumpPlace, addDump, updateDump, toggleDump, deleteDump, promoteDump, placeOnTimeline } = usePlanner()
  const priorityDumpIds = new Set(day.priorities.flatMap((priority) => (priority?.dumpId ? [priority.dumpId] : [])))
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    addDump(draft)
    setDraft('')
  }

  function startEdit(id: string, text: string) {
    setEditingId(id)
    setEditingText(text)
  }

  function commitEdit() {
    if (editingId) updateDump(editingId, editingText)
    setEditingId(null)
  }

  return (
    <section className="panel" aria-labelledby="dump-heading">
      <div className="panel-head">
        <p className="eyebrow">01</p>
        <h2 id="dump-heading">Brain dump</h2>
      </div>
      <p className="panel-lead">Jot everything on your mind. Check it off, pin a priority, or box it on the day.</p>
      <form className="composer" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Add a task"
          aria-label="New brain dump item"
          enterKeyHint="done"
        />
        <button type="submit" className="primary-btn">
          Add
        </button>
      </form>
      {day.dump.length === 0 ? (
        <div className="empty-state">
          <strong>Nothing here yet</strong>
          <span>Start with whatever is loudest. Pin three priorities, then give them a time.</span>
        </div>
      ) : (
        <ul className="item-list">
          {day.dump.map((item) => (
            <li key={item.id} className={item.done ? 'item done' : 'item'}>
              <button
                type="button"
                className="check"
                aria-pressed={item.done}
                aria-label={item.done ? `Mark ${item.text} not done` : `Mark ${item.text} done`}
                onClick={() => toggleDump(item.id)}
              >
                {item.done ? '✓' : ''}
              </button>
              {editingId === item.id ? (
                <input
                  className="inline-edit"
                  value={editingText}
                  autoFocus
                  onChange={(event) => setEditingText(event.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitEdit()
                    if (event.key === 'Escape') setEditingId(null)
                  }}
                />
              ) : (
                <button type="button" className="item-text" onClick={() => startEdit(item.id, item.text)}>
                  <GoalNumber id={item.id} />{item.text}
                </button>
              )}
              <div className="dump-place">
                {(() => {
                  const id = dumpPlace(data, item)
                  if (id) return <PlaceChip data={data} placeId={id} />
                  const trip = item.tripId ? data.trips?.items.find((t) => t.id === item.tripId) : undefined
                  if (!trip) return null
                  const entry = trip.plan?.itinerary.find((i) => item.id === 'trip-' + trip.id + '-' + i.id)
                  return <PlaceChip data={data} name={entry?.kind === 'travel' ? (entry.from || trip.from) + ' → ' + (entry.to || trip.to) : entry?.place || trip.to} />
                })()}
                {item.parentId || item.placeId ? (
                  <PlaceSelect compact hideWhenEmpty label={'Place for ' + item.text} value={item.placeId} inherited={resolver(data).goalPlace(item.parentId)} onChange={(value) => setDumpPlace(item.id, value)} />
                ) : (
                  <details className="dump-place-edit">
                    <summary aria-label={'Edit place for ' + item.text}>Add place</summary>
                    <PlaceSelect compact hideWhenEmpty label={'Place for ' + item.text} value={item.placeId} onChange={(value) => setDumpPlace(item.id, value)} />
                  </details>
                )}
              </div>
              <div className="item-actions">
                <button
                  type="button"
                  className={`icon-btn${priorityDumpIds.has(item.id) ? ' pinned' : ''}`}
                  aria-label={`Make ${item.text} a top priority`}
                  aria-pressed={priorityDumpIds.has(item.id)}
                  onClick={() => {
                    const result = promoteDump(item.id)
                    if (result === 'full') onNotice('Top priorities already holds three items.')
                    if (result === 'already') onNotice('That item is already a priority.')
                  }}
                >
                  <StarIcon />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Box ${item.text} on the timeline`}
                  onClick={() => {
                    const placed = placeOnTimeline({ kind: 'dump', id: item.id, text: item.text, priority: false })
                    onNotice(placed ? `Boxed “${item.text}”.` : 'No free hour left on today’s timeline.')
                    if (placed) {
                      haptic()
                      document.getElementById('timeline-panel')?.scrollIntoView({
                        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                        block: 'start',
                      })
                    }
                  }}
                >
                  <BoxIcon />
                </button>
                <button
                  type="button"
                  className="icon-btn grip"
                  aria-label={`Drag ${item.text} to a priority or the timeline`}
                  onPointerDown={(event) =>
                    onDragStart({ kind: 'dump', id: item.id, text: item.text, priority: false }, event)
                  }
                >
                  <GripIcon />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete ${item.text}`}
                  onClick={() => {
                    deleteDump(item.id)
                    haptic()
                  }}
                >
                  <CloseIcon />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
