import { RestoreDismissedPriorities } from './AutoPriorityControls'
import { planningIndex, planningKey } from '../goalHealth'
import { priorityKey as planningPeriodKey } from '../completedPriorities'
import { UnplannedPriority, useUnplannedFilter } from './GoalHealth'
import { LinkFields, initialLinks, savedLinks, type LinkDraft } from './HierarchyPickers'
import { PriorityHierarchyInfo } from './PriorityHierarchy'
import { priorityGoal, goalCatalog } from '../priorityHierarchy'
import { topPriorityCount } from '../prioritySlots'
import { PriorityRank } from './PriorityRank'
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { CollapsibleSection } from './CollapsibleSection'
import { DonePriorities } from './DonePriorities'
import { InfoTip } from './InfoTip'
import { GoalNumber } from './GoalNumber'
import { resolveCategoryColor } from '../categoryColors'
import { dayPriorityStatuses, manualPrioritySlotWarnings } from '../dayPriorityBoxer'
import { addDays, formatMinutes, nowMinutes, SLOT_MINUTES, todayKey, uid } from '../time'
import { priorityKey, priorityPage, rankedPriorities, type PriorityScopeAll } from '../completedPriorities'
import { ownPlaces, placeFields, resolver } from '../places'
import { usePlanner } from '../PlannerContext'
import type { PeriodPriority, PlannerData } from '../types'
import '../priority-queue.css'
import { CloseIcon, GripIcon } from './Icons'
import { PlaceChips, PlaceMultiSelect } from './Places'

export function queuePriorityLinks(data: PlannerData, scope: PriorityScopeAll, date: string, item: PeriodPriority) {
  const day = scope === 'day' ? data.days[date] : undefined
  const dump = item.dumpId ? day?.dump.find((d) => d.id === item.dumpId) : undefined
  const goalId = priorityGoal(data, scope, date, item)
  const r = resolver(data)
  let places = r.validPlaces(item)
  if (!places.length) places = r.validPlaces(dump)
  if (!places.length) places = r.goalPlaces(goalId)
  return { goalId, places }
}

function destinationRank(scope: PriorityScopeAll, x: number, y: number, current: number, count: number, limit: number): { rank: number; swap?: boolean } | null {
  const element = document.elementFromPoint(x, y)
  const section = element?.closest<HTMLElement>('[data-priority-section]')
  if (!section || section.dataset.priorityScope !== scope) return null
  const item = element?.closest<HTMLElement>('[data-priority-rank]')
  if (item && section.contains(item)) {
    const rank = Number(item.dataset.priorityRank)
    if (!Number.isFinite(rank)) return null
    const crossing = (current < limit) !== (rank < limit)
    return { rank, swap: crossing }
  }
  if (section.dataset.prioritySection === 'top') {
    if (current >= limit && count > limit) return { rank: limit - 1, swap: true }
    return { rank: Math.min(current, limit - 1, count - 1) }
  }
  if (section.dataset.prioritySection === 'queue') {
    if (current < limit && count > limit) return { rank: limit }
    return { rank: count - 1 }
  }
  return null
}

export function usePriorityDrag(scope: PriorityScopeAll, date: string) {
  const { data, updatePriorityQueue } = usePlanner()
  const cleanup = useRef<(() => void) | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const latest = useRef({ data, updatePriorityQueue })
  latest.current = { data, updatePriorityQueue }
  useEffect(() => () => cleanup.current?.(), [])

  return {
    dragging,
    start(event: PointerEvent<HTMLElement>, id: string) {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      cleanup.current?.()
      const pointerId = event.pointerId
      const startX = event.clientX
      const startY = event.clientY
      let moved = false
      let highlighted: HTMLElement | null = null
      setDragging(id)
      const stop = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', end)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', key)
        highlighted?.classList.remove('priority-drop-target')
        highlighted = null
        cleanup.current = null
        setDragging(null)
      }
      const move = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== pointerId) return
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 5) moved = true
        highlighted?.classList.remove('priority-drop-target')
        highlighted = null
        if (!moved) return
        const under = document.elementFromPoint(e.clientX, e.clientY)
        const section = under?.closest<HTMLElement>('[data-priority-section]')
        if (section?.dataset.priorityScope === scope) {
          highlighted = under?.closest<HTMLElement>('[data-priority-rank]') ?? section
          highlighted.classList.add('priority-drop-target')
        }
      }
      const end = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== pointerId) return
        stop()
        if (!moved) return
        const all = rankedPriorities(priorityPage(latest.current.data, scope, date))
        const current = all.findIndex((p) => p.id === id)
        if (current < 0) return
        const target = destinationRank(scope, e.clientX, e.clientY, current, all.length, topPriorityCount(latest.current.data, scope))
        if (!target) return
        if (target.swap) {
          const other = all[target.rank]
          if (other) latest.current.updatePriorityQueue(scope, date, { type: 'swap', id, targetId: other.id })
        } else {
          latest.current.updatePriorityQueue(scope, date, { type: 'move', id, rank: target.rank })
        }
      }
      const cancel = () => stop()
      const key = (e: KeyboardEvent) => { if (e.key === 'Escape') stop() }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', end)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', key)
      cleanup.current = stop
    },
  }
}

export function TopPriorityMove({ scope, date, item, index }: { scope: PriorityScopeAll; date: string; item: PeriodPriority; index: number }) {
  const { data, updatePriorityQueue } = usePlanner()
  const drag = usePriorityDrag(scope, date)
  const all = rankedPriorities(priorityPage(data, scope, date))
  const limit = topPriorityCount(data, scope)
  if (all.length < 2) return null
  return (
    <span className="top-priority-move">
      <button type="button" className="text-btn priority-drag" aria-label={'Move priority ' + (index + 1) + ' between Top priorities and queue'}
        title="Drag to reorder or move to the Priorities queue"
        onPointerDown={(e) => drag.start(e, item.id)}><GripIcon /> Move</button>
      {all.length > limit && (
        <button type="button" className="text-btn" aria-label={'Move priority ' + (index + 1) + ' to queue'}
          onClick={() => updatePriorityQueue(scope, date, { type: 'swap', id: item.id, targetId: all[limit]!.id })}>To queue</button>
      )}
    </span>
  )
}

export function PriorityToQueue({ scope, date, item, index }: { scope: PriorityScopeAll; date: string; item: PeriodPriority; index: number }) {
  const { data, updatePriorityQueue } = usePlanner()
  const all = rankedPriorities(priorityPage(data, scope, date))
  const limit = topPriorityCount(data, scope)
  if (all.length <= limit) return null
  return <button type="button" className="text-btn" aria-label={'Move ' + scope + ' priority ' + (index + 1) + ' to queue'}
    onClick={() => updatePriorityQueue(scope, date, { type: 'swap', id: item.id, targetId: all[limit]!.id })}>To queue</button>
}

type Draft = { links: LinkDraft; original?: PeriodPriority; text: string; goalId?: string; placeIds: string[] }

export function PriorityQueue({ scope, date }: { scope: PriorityScopeAll; date: string }) {
  const { data, addBlock, updatePriorityQueue, enqueueDayPriorityItem, removeQueuedDayPriorityItem } = usePlanner()
  const onlyUnplanned = useUnplannedFilter() && (scope === 'month' || scope === 'week')
  const heading = useId()
  const page = priorityPage(data, scope, date)
  const all = rankedPriorities(page)
  const limit = topPriorityCount(data, scope)
  const goals = goalCatalog(data)
  const dayStatuses = scope === 'day' ? dayPriorityStatuses(data, date) : null
  const drag = usePriorityDrag(scope, date)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [text, setText] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [pickForId, setPickForId] = useState<string | null>(null)
  const [pickStart, setPickStart] = useState<number>(() => Math.max(0, Math.floor((nowMinutes() - 30) / SLOT_MINUTES) * SLOT_MINUTES))
  const [pickDur, setPickDur] = useState<number>(30)
  const [pickDone, setPickDone] = useState<boolean>(false)

  const add = () => {
    if (!text.trim()) return
    updatePriorityQueue(scope, date, { type: 'save', item: { id: uid(), text: text.trim(), done: false } })
    setText('')
  }
  const save = () => {
    if (!draft || !draft.text.trim()) return
    const base = draft.original
    const latest = base ? all.find((p) => p.id === base.id) : undefined
    const item: PeriodPriority = {
      id: base?.id ?? uid(),
      text: draft.text.trim(),
      done: false,
      ...(latest?.dumpId ? { dumpId: latest.dumpId } : {}),
      ...savedLinks(data, draft.links),
      ...placeFields(draft.placeIds.filter((id) => resolver(data).valid(id))),
    }
    updatePriorityQueue(scope, date, { type: 'save', item })
    setDraft(null)
  }

  const editor = draft && (
    <form className="period-priority-editor queue-editor" onSubmit={(e) => { e.preventDefault(); save() }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } }}>
      <input className="inline-edit" autoFocus maxLength={500} aria-label={'Edit ' + scope + ' priority'} value={draft.text}
        placeholder="Write a priority" onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
      <LinkFields scope={scope} date={date} value={draft.links} goalLabel={'Linked goal for ' + scope + ' priority'}
        onChange={(links) => setDraft((current) => current ? { ...current, links, goalId: links.goalId } : current)}
        onGoalText={(val) => setDraft((current) => current && !current.text.trim() ? { ...current, text: val } : current)} />
      <PlaceMultiSelect compact label={'Places for ' + scope + ' priority'} item={draft}
        inherited={resolver(data).goalPlaces(draft.goalId)}
        onChange={(placeIds) => setDraft((d) => d ? { ...d, placeIds } : d)} />
      <div className="period-priority-editor-actions">
        <button className="primary-btn" type="submit" disabled={!draft.text.trim()}>Save</button>
        <button className="text-btn" type="button" onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </form>
  )

  const renderRow = (item: PeriodPriority, index: number) => {
    const links = queuePriorityLinks(data, scope, date, item)
    const isExpanded = expandedId === item.id
    const goalNumId = item.dumpId || links.goalId
    const catColor = resolveCategoryColor(data, { goalId: links.goalId })
    const boxStatus = dayStatuses?.get(item.id)
    if (draft?.original?.id === item.id) {
      return <li key={item.id} className="priority-one-line" data-priority-rank={index}>{editor}</li>
    }
    return (
      <li
        key={item.id}
        className={'priority-one-line' + (index < limit ? ' is-top' : '') + (drag.dragging === item.id ? ' is-dragging' : '') + (planningIndex(data).get(planningKey.priority(scope, planningPeriodKey(scope, date), item.id)) ? ' unplanned-card' : '')}
        hidden={onlyUnplanned && !planningIndex(data).get(planningKey.priority(scope, planningPeriodKey(scope, date), item.id))}
        data-priority-rank={index}
        data-priority-id={item.id}
      >
        <div className="priority-one-line-row">
          <button type="button" className="icon-btn priority-drag" aria-label={'Drag priority ' + (index + 1)}
            onPointerDown={(e) => drag.start(e, item.id)}><GripIcon /></button>
          <PriorityRank index={index} />
          <button type="button" className="check" aria-label={'Complete priority: ' + item.text}
            onClick={() => updatePriorityQueue(scope, date, { type: 'complete', id: item.id })} />
          <button type="button" className="item-text priority-title-wrap" title={item.text} onClick={() => setExpandedId(isExpanded ? null : item.id)}>
            {catColor ? <span className="cat-dot-inline" style={{ backgroundColor: catColor.spec.accent }} title={catColor.name} aria-hidden="true" /> : null}
            <span className="priority-title-clamp">{item.text}</span>
          </button>
          {goalNumId ? <GoalNumber id={goalNumId} /> : null}
          <button
            type="button"
            className="priority-expand-btn"
            aria-label={(isExpanded ? 'Hide details for ' : 'Show details for ') + item.text}
            aria-expanded={isExpanded}
            onClick={() => setExpandedId(isExpanded ? null : item.id)}
          >
            {isExpanded ? '▴' : '▾'}
          </button>
        </div>
        {scope === 'day' && boxStatus?.status === 'no-time' ? (
          <div className="priority-not-boxed" role="status" data-not-boxed={item.id}>
            <span className="not-boxed-label">{boxStatus.reason}</span>
            <button
              type="button"
              className="text-btn not-boxed-btn"
              onClick={() => {
                if (pickForId === item.id) {
                  setPickForId(null)
                } else {
                  const defaultStart =
                    date === todayKey()
                      ? Math.max(0, Math.min(1410, Math.floor((nowMinutes() - 30) / SLOT_MINUTES) * SLOT_MINUTES))
                      : data.settings.dayStartMinutes
                  setPickStart(defaultStart)
                  setPickDur(30)
                  setPickDone(false)
                  setPickForId(item.id)
                }
              }}
            >
              Pick a time
            </button>
            <button
              type="button"
              className="text-btn not-boxed-btn"
              onClick={() => updatePriorityQueue('day', date, { type: 'complete', id: item.id })}
            >
              Mark done
            </button>
            <button
              type="button"
              className="text-btn not-boxed-btn"
              onClick={() => {
                const tomorrow = addDays(date, 1)
                updatePriorityQueue('day', tomorrow, { type: 'save', item: { ...item, id: uid(), done: false } })
                updatePriorityQueue('day', date, { type: 'remove', id: item.id })
              }}
            >
              Box tomorrow
            </button>
            <button
              type="button"
              className="text-btn not-boxed-btn"
              onClick={() => {
                enqueueDayPriorityItem(date, item)
              }}
            >
              Move to Queue
            </button>
            {pickForId === item.id ? (() => {
              const warnings = manualPrioritySlotWarnings(data, date, pickStart, pickDur)
              return (
                <form
                  className="pick-time-form"
                  onSubmit={(e) => {
                    e.preventDefault()
                    addBlock({
                      title: item.text,
                      startMinutes: pickStart,
                      durationMinutes: pickDur,
                      priority: true,
                      sourceKind: 'priority',
                      sourceId: item.id,
                      allowOverlap: true,
                      done: pickDone,
                      date,
                    })
                    if (pickDone) {
                      updatePriorityQueue('day', date, { type: 'complete', id: item.id })
                    }
                    setPickForId(null)
                  }}
                >
                  <label className="pick-time-field">
                    <span>Start</span>
                    <select
                      aria-label={'Start time for ' + item.text}
                      value={pickStart}
                      onChange={(e) => setPickStart(Number(e.target.value))}
                    >
                      {Array.from({ length: 48 }, (_, i) => i * 30).map((m) => (
                        <option key={m} value={m}>{formatMinutes(m)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="pick-time-field">
                    <span>Duration</span>
                    <select
                      aria-label={'Duration for ' + item.text}
                      value={pickDur}
                      onChange={(e) => setPickDur(Number(e.target.value))}
                    >
                      <option value={30}>30 min</option>
                      <option value={60}>1 hour</option>
                      <option value={90}>1.5 hours</option>
                      <option value={120}>2 hours</option>
                    </select>
                  </label>
                  <label className="pick-time-done-opt">
                    <input type="checkbox" checked={pickDone} onChange={(e) => setPickDone(e.target.checked)} />
                    <span>Already completed</span>
                  </label>
                  {warnings.length > 0 ? (
                    <p className="pick-time-warning" role="alert">{warnings.join(' · ')}</p>
                  ) : null}
                  <div className="pick-time-actions">
                    <button type="submit" className="primary-btn">Place box</button>
                    <button type="button" className="text-btn" onClick={() => setPickForId(null)}>Cancel</button>
                  </div>
                </form>
              )
            })() : null}
          </div>
        ) : null}
        {isExpanded ? (
          <div className="priority-one-line-details">
            {scope !== 'day' && <UnplannedPriority scope={scope} date={date} id={item.id} />}
            <PriorityHierarchyInfo scope={scope} date={date} item={item} />
            <div className="priority-one-line-actions">
              {links.goalId && goals.has(links.goalId) && goals.get(links.goalId)!.text !== item.text ? (
                <span className="fine-print">Goal: {goals.get(links.goalId)!.text}</span>
              ) : null}
              <PlaceChips data={data} placeIds={links.places} />
              <button type="button" className="text-btn" onClick={() => setDraft({ original: item, text: item.text, links: initialLinks(data, scope, date, item), placeIds: ownPlaces(item) })}>Edit</button>
              {index >= limit && (
                <button type="button" className="text-btn" aria-label={'Move priority ' + (index + 1) + ' to Top'}
                  onClick={() => updatePriorityQueue(scope, date, { type: 'swap', id: item.id, targetId: all[limit - 1]!.id })}>Move to Top</button>
              )}
              <button type="button" className="icon-btn" aria-label={'Move priority ' + (index + 1) + ' up'} disabled={index === 0}
                onClick={() => updatePriorityQueue(scope, date, { type: 'move', id: item.id, rank: index - 1 })}>↑</button>
              <button type="button" className="icon-btn" aria-label={'Move priority ' + (index + 1) + ' down'} disabled={index === all.length - 1}
                onClick={() => updatePriorityQueue(scope, date, { type: 'move', id: item.id, rank: index + 1 })}>↓</button>
              <button type="button" className="icon-btn" aria-label={'Remove priority: ' + item.text}
                onClick={() => updatePriorityQueue(scope, date, { type: 'remove', id: item.id })}><CloseIcon /></button>
            </div>
          </div>
        ) : null}
      </li>
    )
  }

  const topItems = all.slice(0, limit)
  const restItems = all.slice(limit)

  return (
    <section className="panel priority-queue priority-unified" aria-labelledby={heading} data-priority-section="queue" data-priority-scope={scope}>
      <div className="panel-head">
        <p className="eyebrow">{all.length}</p>
        <h2 id={heading}>
          Priorities
          <InfoTip
            label="About ranked priorities"
            text={'Ranked for this ' + scope + '. The first ' + limit + (limit === 1 ? ' is highlighted as Top.' : ' are highlighted as Top.') + ' Tap any item to view links, parent trail, and actions. Drag or use arrows to reorder.'}
          />
        </h2>
      </div>
      <RestoreDismissedPriorities scope={scope} date={date} />
      <form className="queue-add" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input className="inline-edit" maxLength={500} aria-label={'Add ' + scope + ' priority'} placeholder="Add a priority"
          value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary-btn" disabled={!text.trim()}>Add</button>
        <button type="button" className="text-btn" onClick={() => { setDraft({ text, links: initialLinks(data, scope, date), goalId: '', placeIds: [] }); setText('') }}>Details</button>
      </form>
      {draft && !draft.original && editor}
      {all.length === 0 ? <p className="queue-empty">Add priorities in the order you want to do them.</p> : (
        <>
          <ol className="priority-unified-list" aria-label="Top priorities">
            {topItems.map((item, idx) => renderRow(item, idx))}
          </ol>
          {restItems.length > 0 ? (
            scope === 'day' ? (
              <CollapsibleSection id="day-more-priorities" title="More priorities" badge={restItems.length} defaultOpen={false}>
                <ol className="priority-unified-list" start={limit + 1}>
                  {restItems.map((item, idx) => renderRow(item, limit + idx))}
                </ol>
              </CollapsibleSection>
            ) : (
              <ol className="priority-unified-list" start={limit + 1} aria-label="Remaining priorities">
                {restItems.map((item, idx) => renderRow(item, limit + idx))}
              </ol>
            )
          ) : null}
        </>
      )}
      {scope === 'day' && (data.queuedDayPriorities?.length ?? 0) > 0 ? (
        <div className="real-queue-panel" role="region" aria-label="Priority Queue">
          <div className="real-queue-head">
            <strong>Queue ({data.queuedDayPriorities!.length})</strong>
            <span className="fine-print">Auto-boxes when time frees up</span>
          </div>
          <ul className="real-queue-list">
            {data.queuedDayPriorities!.map((q) => (
              <li key={q.id} className="real-queue-item" data-queued-priority={q.id}>
                <span>{q.text} <small className="fine-print">({q.durationMinutes}m)</small></span>
                <button type="button" className="text-btn" aria-label={'Remove ' + q.text + ' from Queue'} onClick={() => removeQueuedDayPriorityItem(q.id)}>Remove</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <DonePriorities scope={scope} date={date} />
    </section>
  )
}

export function PriorityLayout({ scope, date, dump, extra }: { scope: PriorityScopeAll; date: string; top?: ReactNode; dump?: ReactNode; extra?: ReactNode }) {
  return (
    <div className={'priority-layout-unified ' + (scope === 'day' ? 'priority-layout-day' : 'priority-layout-period')}>
      <PriorityQueue key={scope + priorityKey(scope, date)} scope={scope} date={date} />
      {dump}
      {extra && <div className="priority-column-extra period-priority-row">{extra}</div>}
    </div>
  )
}
