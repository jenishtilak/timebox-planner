import { priorityKey as priorityPageKey } from '../completedPriorities'
import { planningIndex, planningKey } from '../goalHealth'
import { UnplannedPriority, useUnplannedFilter } from './GoalHealth'
import { LinkFields, initialLinks, savedLinks, type LinkDraft } from './HierarchyPickers'
import { PriorityHierarchyInfo } from './PriorityHierarchy'
import { priorityGoal, goalCatalog } from '../priorityHierarchy'
import { topPrioritySlots, topPriorityCount } from '../prioritySlots'
import { LinkedPriorityNumbers, PriorityRank } from './PriorityRank'
import { priorityPage, rankedPriorities } from '../completedPriorities'
import { usePriorityDrag, PriorityToQueue } from './PriorityQueue'
import { DonePriorities } from './DonePriorities'
import { useState } from 'react'
import { haptic } from '../haptic'
import { isoWeekKey, periodPriorityPlace, periodPriorityStorageKey, type PriorityScope, periodPriorityPlaces } from '../periodPriorities'
import { usePlanner } from '../PlannerContext'
import { resolver, ownPlaces, placeFields } from '../places'
import { addDays, formatDayLabel, formatMonthLabel, monthKey, uid, weekStartKey } from '../time'
import type { PeriodPriority } from '../types'
import { CloseIcon, GripIcon } from './Icons'
import { PlaceMultiSelect, PlaceChips } from './Places'

type Draft = { links: LinkDraft; index: number; text: string; goalId: string; placeId: string; placeIds: string[] }

export function PeriodPriorities({ scope, onTimebox, timeboxBusy }: {
  scope: PriorityScope
  onTimebox?: (ids: string[]) => void
  timeboxBusy?: boolean
}) {
  const { date } = usePlanner()
  return <Panel key={periodPriorityStorageKey(scope, date)} scope={scope} date={date} onTimebox={onTimebox} timeboxBusy={timeboxBusy} />
}

function Panel({ scope, date }: {
  scope: PriorityScope
  date: string
  onTimebox?: (ids: string[]) => void
  timeboxBusy?: boolean
}) {
  const { data, completePeriodPriority, updatePriorityQueue } = usePlanner()
  const drag = usePriorityDrag(scope, date)
  const onlyUnplanned = useUnplannedFilter()
  const [draft, setDraft] = useState<Draft | null>(null)
  const slots = topPrioritySlots(data, scope, priorityPage(data, scope, date))
  const limit = topPriorityCount(data, scope)
  const heading = scope + '-top-priorities-heading'
  const week = weekStartKey(date)
  const month = monthKey(date)

  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= limit) return
    const first = slots[from]
    if (!first) return
    if (to === limit) {
      updatePriorityQueue(scope, date, { type: 'move', id: first.id, rank: limit })
    } else if (slots[to]) {
      updatePriorityQueue(scope, date, { type: 'swap', id: first.id, targetId: slots[to]!.id })
    }
    haptic()
  }
  const begin = (index: number, item: PeriodPriority | null) => {
    setDraft({ links: initialLinks(data, scope, date, item ?? undefined), index, text: item?.text ?? '', goalId: item?.goalId ?? '', placeId: item?.placeId ?? '', placeIds: ownPlaces(item) })
  }
  const save = () => {
    if (!draft) return
    const previous = rankedPriorities(priorityPage(data, scope, date))[draft.index]
    const text = draft.text.trim()
    if (text) {
      updatePriorityQueue(scope, date, {
        type: 'save',
        item: {
          id: previous?.id ?? uid(),
          text,
          done: previous?.done ?? false,
          ...(previous?.dumpId ? { dumpId: previous.dumpId } : {}),
          ...savedLinks(data, draft.links),
          ...placeFields(draft.placeIds.filter((id) => resolver(data).valid(id))),
        },
      })
    } else if (previous) {
      updatePriorityQueue(scope, date, { type: 'remove', id: previous.id })
    }
    setDraft(null)
  }
  return (
    <section className="panel period-priorities priority-top" aria-labelledby={heading} data-period-priority={scope} data-priority-section="top" data-priority-scope={scope}>
      <div className="panel-head">
        <p className="eyebrow">01</p>
        <h2 id={heading}>Top priorities</h2>
      </div>
      <p className="panel-lead">
        {limit === 3 ? 'Choose the three things' : 'Choose the ' + limit + (limit === 1 ? ' thing' : ' things')} that would make this {scope} feel finished.
        {' '}<span className="period-priority-date">{scope === 'week' ? formatDayLabel(week) + ' – ' + formatDayLabel(addDays(week, 6)) : scope === 'year' ? date.slice(0, 4) : formatMonthLabel(month)}</span>
      </p>
      <ol className="priority-list">
        {slots.map((priority, index) => {
          const editing = draft?.index === index
          const linkedId = priority ? priorityGoal(data, scope, date, priority) : undefined
          const linked = linkedId ? goalCatalog(data).get(linkedId) : undefined
          const place = priority ? periodPriorityPlace(data, priority) : undefined
          const editor = draft && editing ? (
            <form className="period-priority-editor" onSubmit={(e) => { e.preventDefault(); save() }}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } }}>
              <input className="inline-edit" autoFocus maxLength={500} aria-label={'Text for ' + scope + ' priority ' + (index + 1)}
                value={draft.text} placeholder="Write a priority" onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
              <LinkFields scope={scope} date={date} value={draft.links} goalLabel={'Linked goal for ' + scope + ' priority ' + (index + 1)}
                onChange={(links) => setDraft((current) => current ? { ...current, links, goalId: links.goalId } : current)}
                onGoalText={(text) => setDraft((current) => current && !current.text.trim() ? { ...current, text } : current)} />
              <PlaceMultiSelect compact label={'Place for ' + scope + ' priority ' + (index + 1)}
                item={draft} inherited={resolver(data).goalPlaces(draft.goalId)}
                onChange={(placeIds) => setDraft((current) => current ? { ...current, placeId: placeIds[0] ?? '', placeIds } : current)} />
              <div className="period-priority-editor-actions">
                <button type="submit" className="primary-btn">Save</button>
                <button type="button" className="text-btn" onClick={() => setDraft(null)}>Cancel</button>
              </div>
            </form>
          ) : null
          return (
            <li key={index} className={'priority-slot' + (priority?.done ? ' done' : '') + (priority && planningIndex(data).get(planningKey.priority(scope, priorityPageKey(scope, date), priority.id)) ? ' unplanned-card' : '')}
                hidden={onlyUnplanned && (!priority || (!editing && !planningIndex(data).get(planningKey.priority(scope, priorityPageKey(scope, date), priority.id))))} data-period-slot={index} data-priority-rank={priority ? index : undefined}>
              <PriorityRank index={index} />
              {priority ? (
                <>
                  <button type="button" className="check" aria-pressed={priority.done}
                    aria-label={(priority.done ? 'Mark ' : 'Mark ') + scope + ' priority ' + (index + 1) + (priority.done ? ' not done' : ' done')}
                    onClick={() => {
                      completePeriodPriority(scope, date, index)
                      haptic()
                    }}>{priority.done ? '✓' : ''}</button>
                  {editing ? <span /> : <button type="button" className="item-text" onClick={() => begin(index, priority)}>{priority.text}</button>}
                  {editor}
                  {!editing ? <><UnplannedPriority scope={scope} date={date} id={priority.id} /><PriorityHierarchyInfo scope={scope} date={date} item={priority} /></> : null}
                  {!editing && ((linked && !priority.parent) || place) ? (
                    <div className="period-priority-meta">
                      {linked && !priority.parent ? <span className="period-priority-goal" title={'Linked goal: ' + linked.text}>↳ <LinkedPriorityNumbers index={index} id={linked.id} />{linked.text}</span> : null}
                      <PlaceChips data={data} placeIds={priority ? periodPriorityPlaces(data, priority) : []} />
                    </div>
                  ) : null}
                  {!editing ? (
                    <div className="item-actions compact">
                      <button type="button" className="icon-btn grip" aria-label={'Drag ' + scope + ' priority ' + (index + 1) + ' to reorder'}
                        title="Drag to reorder, or use the arrow keys"
                        onPointerDown={(e) => drag.start(e, priority.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                            e.preventDefault()
                            move(index, index + (e.key === 'ArrowUp' ? -1 : 1))
                          }
                        }}>
                        <GripIcon />
                      </button>
                      <button type="button" className="icon-btn" disabled={index === 0} aria-label={'Move ' + scope + ' priority ' + (index + 1) + ' up'} onClick={() => move(index, index - 1)}>↑</button>
                      <button type="button" className="icon-btn" disabled={index >= rankedPriorities(priorityPage(data, scope, date)).length - 1} aria-label={'Move ' + scope + ' priority ' + (index + 1) + ' down'} onClick={() => move(index, index + 1)}>↓</button>
                      <PriorityToQueue scope={scope} date={date} item={priority} index={index} />
                      <button type="button" className="icon-btn" aria-label={'Clear ' + scope + ' priority ' + (index + 1)}
                        onClick={() => {
                          updatePriorityQueue(scope, date, { type: 'remove', id: priority.id })
                          haptic()
                        }}><CloseIcon /></button>
                    </div>
                  ) : null}
                </>
              ) : editor ?? (
                <button type="button" className="priority-empty" onClick={() => begin(index, null)}>Add priority {index + 1}</button>
              )}
            </li>
          )
        })}
      </ol>
      <DonePriorities scope={scope} date={date} />
    </section>
  )
}

export function PeriodPriorityStats() {
  const { data, date } = usePlanner()
  return (
    <section className="panel period-priority-stats" aria-labelledby="period-priority-stats-heading">
      <div className="panel-head"><h2 id="period-priority-stats-heading">Top priorities completed</h2></div>
      <div className="period-priority-stats-grid">
        {(['week', 'month'] as const).map((scope) => {
          const items: PeriodPriority[] = [...topPrioritySlots(data, scope, priorityPage(data, scope, date)).filter((p): p is PeriodPriority => p !== null), ...((scope === 'week' ? data.weeks[weekStartKey(date)] : data.months[monthKey(date)])?.donePriorities ?? [])]
          const done = items.filter((p) => p.done).length
          const percent = items.length ? Math.round(done / items.length * 100) : 0
          return (
            <div key={scope} data-priority-stat={scope}>
              <strong>{scope === 'week' ? 'Week ' + isoWeekKey(date) : formatMonthLabel(monthKey(date))}</strong>
              <span>{items.length ? done + '/' + items.length + ' completed · ' + percent + '%' : 'No priorities set'}</span>
              <progress value={done} max={items.length || 1} aria-label={(scope === 'week' ? 'Week' : 'Month') + ' priority completion'} />
            </div>
          )
        })}
      </div>
    </section>
  )
}
