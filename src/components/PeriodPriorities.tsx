import { topPrioritySlots, topPriorityCount } from '../prioritySlots'
import { LinkedPriorityNumbers, PriorityRank } from './PriorityRank'
import { priorityPage, rankedPriorities } from '../completedPriorities'
import { usePriorityDrag, PriorityToQueue } from './PriorityQueue'
import { DonePriorities } from './DonePriorities'
import { numberedText } from '../goalNumbers'
import { useState } from 'react'
import { allGoals } from '../capacity'
import { haptic } from '../haptic'
import { isoWeekKey, periodPriorityPlace, periodPriorityStorageKey, type PriorityScope, periodPriorityPlaces } from '../periodPriorities'
import { usePlanner } from '../PlannerContext'
import { resolver, ownPlaces, placeFields } from '../places'
import { addDays, formatDayLabel, formatMonthLabel, monthKey, uid, weekStartKey } from '../time'
import type { GoalItem, PeriodPriority } from '../types'
import { CloseIcon, GripIcon } from './Icons'
import { PlaceMultiSelect, PlaceChips } from './Places'

type Draft = { index: number; text: string; goalId: string; placeId: string; placeIds: string[] }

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
  const [draft, setDraft] = useState<Draft | null>(null)
  const slots = topPrioritySlots(data, scope, priorityPage(data, scope, date))
  const limit = topPriorityCount(data, scope)
  const goals = allGoals(data)
  const heading = scope + '-top-priorities-heading'
  const week = weekStartKey(date)
  const month = monthKey(date)

  const groups: Array<{ label: string; goals: GoalItem[] }> = []
  const seen = new Set<string>()
  const addGroup = (label: string, items: GoalItem[] | undefined) => {
    const unique = (items ?? []).filter((g) => {
      if (seen.has(g.id)) return false
      seen.add(g.id)
      return true
    })
    if (unique.length) groups.push({ label, goals: unique })
  }
  if (scope === 'week') addGroup('This week', data.weeks[week]?.goals)
  const months = new Set([month, ...(scope === 'week' ? [monthKey(week), monthKey(addDays(week, 6))] : [])])
  for (const m of months) addGroup(formatMonthLabel(m), data.months[m]?.goals)
  addGroup(date.slice(0, 4), data.years[date.slice(0, 4)]?.goals)
  for (const [key, page] of Object.entries(data.years)) addGroup(key, page.goals)
  for (const [key, page] of Object.entries(data.months)) addGroup(formatMonthLabel(key), page.goals)
  for (const [key, page] of Object.entries(data.weeks)) addGroup('Week ' + isoWeekKey(key), page.goals)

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
    setDraft({ index, text: item?.text ?? '', goalId: item?.goalId ?? '', placeId: item?.placeId ?? '', placeIds: ownPlaces(item) })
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
          ...(draft.goalId ? { goalId: draft.goalId } : {}),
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
        {' '}<span className="period-priority-date">{scope === 'week' ? formatDayLabel(week) + ' – ' + formatDayLabel(addDays(week, 6)) : formatMonthLabel(month)}</span>
      </p>
      <ol className="priority-list">
        {slots.map((priority, index) => {
          const editing = draft?.index === index
          const linked = priority?.goalId ? goals.get(priority.goalId) : undefined
          const place = priority ? periodPriorityPlace(data, priority) : undefined
          const editor = draft && editing ? (
            <form className="period-priority-editor" onSubmit={(e) => { e.preventDefault(); save() }}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } }}>
              <input className="inline-edit" autoFocus maxLength={500} aria-label={'Text for ' + scope + ' priority ' + (index + 1)}
                value={draft.text} placeholder="Write a priority" onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
              <label>
                <span>Goal (optional)</span>
                <select aria-label={'Linked goal for ' + scope + ' priority ' + (index + 1)} value={goals.has(draft.goalId) ? draft.goalId : ''}
                  onChange={(e) => {
                    const goalId = e.target.value
                    const goal = goals.get(goalId)
                    setDraft({ ...draft, goalId, text: draft.text.trim() || !goal ? draft.text : goal.text })
                  }}>
                  <option value="">No linked goal</option>
                  {groups.map((group, i) => (
                    <optgroup key={group.label + i} label={group.label}>
                      {group.goals.map((g) => <option key={g.id} value={g.id}>{numberedText(data, g.id, g.text)}</option>)}
                    </optgroup>
                  ))}
                </select>
              </label>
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
            <li key={index} className={'priority-slot' + (priority?.done ? ' done' : '')} data-period-slot={index} data-priority-rank={priority ? index : undefined}>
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
                  {!editing && (linked || place) ? (
                    <div className="period-priority-meta">
                      {linked ? <span className="period-priority-goal" title={'Linked goal: ' + linked.text}>↳ <LinkedPriorityNumbers index={index} id={linked.id} />{linked.text}</span> : null}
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
