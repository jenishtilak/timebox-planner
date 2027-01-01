import { RestoreDismissedPriorities } from './AutoPriorityControls'
import { planningIndex, planningKey } from '../goalHealth'
import { priorityKey as planningPeriodKey } from '../completedPriorities'
import { UnplannedPriority, useUnplannedFilter } from './GoalHealth'
import { LinkFields, initialLinks, savedLinks, type LinkDraft } from './HierarchyPickers'
import { PriorityHierarchyInfo } from './PriorityHierarchy'
import { priorityGoal, goalCatalog } from '../priorityHierarchy'
import { topPriorityCount } from '../prioritySlots'
import { LinkedPriorityNumbers, PriorityRank } from './PriorityRank'
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { priorityKey, priorityPage, rankedPriorities, type PriorityScopeAll } from '../completedPriorities'
import { ownPlaces, placeFields, resolver } from '../places'
import { usePlanner } from '../PlannerContext'
import { uid } from '../time'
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
  const { data, updatePriorityQueue } = usePlanner()
  const onlyUnplanned = useUnplannedFilter() && (scope === 'month' || scope === 'week')
  const heading = useId()
  const page = priorityPage(data, scope, date)
  const all = rankedPriorities(page)
  const goals = goalCatalog(data)
  const drag = usePriorityDrag(scope, date)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [text, setText] = useState('')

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
      <input className="inline-edit" autoFocus maxLength={500} aria-label={'Edit ' + scope + ' queue priority'} value={draft.text}
        placeholder="Write a priority" onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
      <LinkFields scope={scope} date={date} value={draft.links} goalLabel={'Linked goal for ' + scope + ' queue priority'}
        onChange={(links) => setDraft((current) => current ? { ...current, links, goalId: links.goalId } : current)}
        onGoalText={(text) => setDraft((current) => current && !current.text.trim() ? { ...current, text } : current)} />
      <PlaceMultiSelect compact label={'Places for ' + scope + ' queue priority'} item={draft}
        inherited={resolver(data).goalPlaces(draft.goalId)}
        onChange={(placeIds) => setDraft((d) => d ? { ...d, placeIds } : d)} />
      <div className="period-priority-editor-actions">
        <button className="primary-btn" type="submit" disabled={!draft.text.trim()}>Save</button>
        <button className="text-btn" type="button" onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </form>
  )

  return (
    <section className="panel priority-queue" aria-labelledby={heading} data-priority-section="queue" data-priority-scope={scope}>
      <div className="panel-head">
        <p className="eyebrow">{all.length}</p>
        <h2 id={heading}>Priorities</h2>
      </div>
      <RestoreDismissedPriorities scope={scope} date={date} />
      <p className="panel-lead">Ranked for this {scope}. {topPriorityCount(data, scope) === 3 ? 'The first three are your top priorities.' : 'The first ' + topPriorityCount(data, scope) + (topPriorityCount(data, scope) === 1 ? ' is your top priority.' : ' are your top priorities.')}</p>
      <form className="queue-add" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input className="inline-edit" maxLength={500} aria-label={'Add ' + scope + ' priority to queue'} placeholder="Add a priority"
          value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary-btn" disabled={!text.trim()}>Add</button>
        <button type="button" className="text-btn" onClick={() => { setDraft({ text, links: initialLinks(data, scope, date), goalId: '', placeIds: [] }); setText('') }}>Details</button>
      </form>
      {draft && !draft.original && editor}
      {all.length === 0 ? <p className="queue-empty">Add priorities in the order you want to do them.</p> : (
        <ol className="queue-list">
          {all.map((item, index) => {
            const limit = topPriorityCount(data, scope)
            const links = queuePriorityLinks(data, scope, date, item)
            if (draft?.original?.id === item.id) return <li key={item.id} className="queue-item" data-priority-rank={index}>{editor}</li>
            return (
              <li key={item.id} className={'queue-item' + (index < limit ? ' is-top' : '') + (drag.dragging === item.id ? ' is-dragging' : '') + (planningIndex(data).get(planningKey.priority(scope, planningPeriodKey(scope, date), item.id)) ? ' unplanned-card' : '')}
                hidden={onlyUnplanned && !planningIndex(data).get(planningKey.priority(scope, planningPeriodKey(scope, date), item.id))}
                data-priority-rank={index} data-priority-id={item.id}>
                <div className="queue-item-main">
                  <button type="button" className="icon-btn priority-drag" aria-label={'Drag queued priority ' + (index + 1)}
                    onPointerDown={(e) => drag.start(e, item.id)}><GripIcon /></button>
                  <PriorityRank index={index} />
                  <button type="button" className="check" aria-label={'Complete queued priority: ' + item.text}
                    onClick={() => updatePriorityQueue(scope, date, { type: 'complete', id: item.id })}></button>
                  <button type="button" className="item-text" onClick={() => setDraft({ original: item, text: item.text, links: initialLinks(data, scope, date, item), placeIds: ownPlaces(item) })}>{item.text}</button>
                  <button type="button" className="icon-btn" aria-label={'Remove queued priority: ' + item.text}
                    onClick={() => updatePriorityQueue(scope, date, { type: 'remove', id: item.id })}><CloseIcon /></button>
                </div>
                {scope !== 'day' && <UnplannedPriority scope={scope} date={date} id={item.id} />}
                <PriorityHierarchyInfo scope={scope} date={date} item={item} compact />
                <div className="period-priority-meta queue-meta">
                  {index < limit && <span className="queue-top-badge">Top</span>}
                  {item.dumpId && <LinkedPriorityNumbers index={index} id={item.dumpId} />}
                  {links.goalId && goals.has(links.goalId) && <span className="period-priority-goal">{item.dumpId !== links.goalId && <LinkedPriorityNumbers index={index} id={links.goalId} />}{goals.get(links.goalId)!.text}</span>}
                  <PlaceChips data={data} placeIds={links.places} />
                  <span className="queue-order">
                    {index >= limit && (
                      <button type="button" className="text-btn" aria-label={'Move queued priority ' + (index + 1) + ' to Top priorities'}
                        onClick={() => updatePriorityQueue(scope, date, { type: 'swap', id: item.id, targetId: all[limit - 1]!.id })}>Top</button>
                    )}
                    <button type="button" className="icon-btn" aria-label={'Move queued priority ' + (index + 1) + ' up'} disabled={index === 0}
                      onClick={() => updatePriorityQueue(scope, date, { type: 'move', id: item.id, rank: index - 1 })}>↑</button>
                    <button type="button" className="icon-btn" aria-label={'Move queued priority ' + (index + 1) + ' down'} disabled={index === all.length - 1}
                      onClick={() => updatePriorityQueue(scope, date, { type: 'move', id: item.id, rank: index + 1 })}>↓</button>
                  </span>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

export function PriorityLayout({ scope, date, top, dump, extra }: { scope: PriorityScopeAll; date: string; top: ReactNode; dump?: ReactNode; extra?: ReactNode }) {
  const [tab, setTab] = useState<'top' | 'queue' | 'dump'>('top')
  return (
    <div className={'priority-layout ' + (scope === 'day' ? 'capture-grid priority-layout-day' : 'priority-layout-period')} data-priority-tab={tab}>
      <div className="priority-mobile-tabs" role="tablist" aria-label={scope + ' priority sections'}>
        <button type="button" role="tab" aria-selected={tab === 'top'} onClick={() => setTab('top')}>Top priorities</button>
        <button type="button" role="tab" aria-selected={tab === 'queue'} onClick={() => setTab('queue')}>Priorities</button>
        {dump && <button type="button" role="tab" aria-selected={tab === 'dump'} onClick={() => setTab('dump')}>Brain dump</button>}
      </div>
      <div className="priority-column priority-column-top">{top}</div>
      <div className="priority-column priority-column-queue"><PriorityQueue key={scope + priorityKey(scope, date)} scope={scope} date={date} /></div>
      {dump && <div className="priority-column priority-column-dump">{dump}</div>}
      {extra && <div className="priority-column-extra period-priority-row">{extra}</div>}
    </div>
  )
}
