import { PriorityHierarchyInfo, HierarchyDialog } from './PriorityHierarchy'
import { uid } from '../time'
import { initialLinks, savedLinks, LinkFields, type LinkDraft } from './HierarchyPickers'
import { topPrioritySlots, topPriorityCount } from '../prioritySlots'
import { LinkedPriorityNumbers, PriorityRank } from './PriorityRank'
import { TopPriorityMove, queuePriorityLinks } from './PriorityQueue'
import { allGoals } from '../capacity'
import { DonePriorities } from './DonePriorities'
import { PlaceChips } from './Places'
import { useState, type PointerEvent } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import type { DragPayload } from '../types'
import { BoxIcon, CloseIcon, GripIcon } from './Icons'

type Props = {
  dropSlot: number | null
  onDragStart: (payload: DragPayload, event: PointerEvent<HTMLButtonElement>) => void
  onNotice: (message: string) => void
}

export function Priorities({ dropSlot, onDragStart, onNotice }: Props) {
  const { data, day, setPriorityText, togglePriority, clearPriority, placeOnTimeline, updatePriorityQueue } = usePlanner()
  const [newLinks, setNewLinks] = useState<LinkDraft>({ parent: '', goalId: '', mode: 'none' })
  const [newIndex, setNewIndex] = useState<number | null>(null)
  const [newText, setNewText] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState('')

  function begin(index: number, text: string) {
    setEditing(index)
    setDraft(text)
  }

  function commit(index: number) {
    setPriorityText(index, draft)
    setEditing(null)
  }

  return (
    <section className="panel priority-top" aria-labelledby="priority-heading" data-priority-section="top" data-priority-scope="day">
      <div className="panel-head">
        <p className="eyebrow">02</p>
        <h2 id="priority-heading">Top priorities</h2>
      </div>
      <p className="panel-lead">{topPriorityCount(data, 'day') === 3 ? 'Choose the three things that would make today feel finished.' : 'Choose the ' + topPriorityCount(data, 'day') + (topPriorityCount(data, 'day') === 1 ? ' thing' : ' things') + ' that would make today feel finished.'}</p>
      <ol className="priority-list">
        {topPrioritySlots(data, 'day', day).map((priority, index) => (
          <li
            key={index}
            className={`priority-slot${dropSlot === index ? ' drop-target' : ''}${priority?.done ? ' done' : ''}`}
            data-priority-slot={index}
            data-priority-rank={priority ? index : undefined}
          >
            <PriorityRank index={index} />
            {priority ? (
              <>
                <button
                  type="button"
                  className="check"
                  aria-pressed={priority.done}
                  aria-label={priority.done ? `Mark priority ${index + 1} not done` : `Mark priority ${index + 1} done`}
                  onClick={() => togglePriority(index)}
                >
                  {priority.done ? '✓' : ''}
                </button>
                {editing === index ? (
                  <input
                    className="inline-edit"
                    value={draft}
                    autoFocus
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={() => commit(index)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commit(index)
                      if (event.key === 'Escape') setEditing(null)
                    }}
                  />
                ) : (
                  <button type="button" className="item-text" onClick={() => begin(index, priority.text)}>
                    <LinkedPriorityNumbers index={index} id={priority.dumpId} />{priority.text}
                  </button>
                )}
                <PriorityHierarchyInfo scope="day" date={day.date} item={priority} />
                {(() => {
                  const links = queuePriorityLinks(data, 'day', day.date, priority)
                  const goal = links.goalId ? allGoals(data).get(links.goalId) : undefined
                  return links.places.length || (goal && !priority.parent) ? <div className="priority-place period-priority-meta">{goal && !priority.parent && <span className="period-priority-goal">↳ {goal.id !== priority.dumpId && <LinkedPriorityNumbers index={index} id={goal.id} />}{goal.text}</span>}<PlaceChips data={data} placeIds={links.places} /></div> : null
                })()}
                <TopPriorityMove scope="day" date={day.date} item={priority} index={index} />
                <div className="item-actions compact">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Box priority ${index + 1} on the timeline`}
                    onClick={() => {
                      const placed = placeOnTimeline({
                        kind: 'priority',
                        id: priority.id,
                        text: priority.text,
                        priority: true,
                      })
                      onNotice(placed ? `Boxed “${priority.text}”.` : 'No free hour left on today’s timeline.')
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
                    aria-label={`Drag priority ${index + 1} onto the timeline`}
                    onPointerDown={(event) =>
                      onDragStart(
                        { kind: 'priority', id: priority.id, text: priority.text, priority: true },
                        event,
                      )
                    }
                  >
                    <GripIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Clear priority ${index + 1}`}
                    onClick={() => {
                      clearPriority(index)
                      haptic()
                    }}
                  >
                    <CloseIcon />
                  </button>
                </div>
              </>
            ) : editing === index ? (
              <input
                className="inline-edit"
                value={draft}
                autoFocus
                placeholder="Write a priority"
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => commit(index)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commit(index)
                  if (event.key === 'Escape') setEditing(null)
                }}
              />
            ) : (
              <div className="hierarchy-info">
                <button type="button" className="priority-empty" onClick={() => begin(index, '')}>
                  Add priority {index + 1}, or drop a brain-dump item here
                </button>
                <button type="button" className="text-btn" onClick={() => { setNewLinks(initialLinks(data, 'day', day.date)); setNewIndex(index); setNewText('') }}>Choose parent or goal</button>
              </div>
            )}
          </li>
        ))}
      </ol>
      <DonePriorities scope="day" date={day.date} />
      {newIndex !== null && (
        <HierarchyDialog title="Add daily priority" onClose={() => setNewIndex(null)}>
          <form className="hierarchy-form" onSubmit={(e) => {
            e.preventDefault()
            if (!newText.trim()) return
            updatePriorityQueue('day', day.date, { type: 'save', item: { id: uid(), text: newText.trim(), done: false, ...savedLinks(data, newLinks) } })
            setNewIndex(null)
          }}>
            <label>Priority<input className="inline-edit" autoFocus required maxLength={500} aria-label="New daily priority" value={newText} onChange={(e) => setNewText(e.target.value)} /></label>
            <LinkFields scope="day" date={day.date} value={newLinks} onChange={setNewLinks} goalLabel="Linked goal for new daily priority" onGoalText={(t) => setNewText((current) => current.trim() ? current : t)} />
            <div className="sheet-actions">
              <button type="button" className="ghost-btn" onClick={() => setNewIndex(null)}>Cancel</button>
              <button type="submit" className="primary-btn" disabled={!newText.trim()}>Save</button>
            </div>
          </form>
        </HierarchyDialog>
      )}
    </section>
  )
}
