import { numberedText } from '../goalNumbers'
import { GoalNumber } from './GoalNumber'
import { useRef, useState } from 'react'
import { allGoals } from '../capacity'
import { haptic } from '../haptic'
import { getPeriodPriorities, isoWeekKey, periodPriorityPlace, periodPriorityStorageKey, type PriorityScope, periodPriorityPlaces } from '../periodPriorities'
import { usePlanner } from '../PlannerContext'
import { resolver, ownPlaces, placeFields } from '../places'
import { addDays, formatDayLabel, formatMonthLabel, monthKey, uid, weekStartKey } from '../time'
import type { GoalItem, PeriodPriority, PeriodPrioritySlots } from '../types'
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
  const { data, changePeriodPriorities } = usePlanner()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dropSlot, setDropSlot] = useState<number | null>(null)
  const dragging = useRef<number | null>(null)
  const slots = getPeriodPriorities(data, scope, date)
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

  const change = (fn: (current: PeriodPrioritySlots) => PeriodPrioritySlots) => changePeriodPriorities(scope, date, fn)
  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from > 2 || to > 2) return
    change((current) => {
      const next = [...current] as PeriodPrioritySlots
      const first = next[from]!
      next[from] = next[to]!
      next[to] = first
      return next
    })
    haptic()
  }
  const begin = (index: number, item: PeriodPriority | null) => {
    setDraft({ index, text: item?.text ?? '', goalId: item?.goalId ?? '', placeId: item?.placeId ?? '', placeIds: ownPlaces(item) })
  }
  const save = () => {
    if (!draft) return
    const currentDraft = draft
    change((current) => {
      const next = [...current] as PeriodPrioritySlots
      const previous = current[currentDraft.index]
      const text = currentDraft.text.trim()
      next[currentDraft.index] = text ? {
        id: previous?.id ?? uid(),
        text,
        done: previous?.done ?? false,
        ...(currentDraft.goalId ? { goalId: currentDraft.goalId } : {}),
        ...placeFields(currentDraft.placeIds.filter((id) => resolver(data).valid(id))),
      } : null
      return next
    })
    setDraft(null)
  }
  const targetSlot = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-period-priority="' + scope + '"] [data-period-slot]')
    return el ? Number(el.dataset.periodSlot) : null
  }

  return (
    <section className="panel period-priorities" aria-labelledby={heading} data-period-priority={scope}>
      <div className="panel-head">
        <p className="eyebrow">01</p>
        <h2 id={heading}>Top priorities</h2>
      </div>
      <p className="panel-lead">
        Choose the three things that would make this {scope} feel finished.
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
            <li key={index} className={'priority-slot' + (dropSlot === index ? ' drop-target' : '') + (priority?.done ? ' done' : '')} data-period-slot={index}>
              <span className="priority-num">{index + 1}</span>
              {priority ? (
                <>
                  <button type="button" className="check" aria-pressed={priority.done}
                    aria-label={(priority.done ? 'Mark ' : 'Mark ') + scope + ' priority ' + (index + 1) + (priority.done ? ' not done' : ' done')}
                    onClick={() => {
                      change((current) => current.map((p, i) => i === index && p ? { ...p, done: !p.done } : p) as PeriodPrioritySlots)
                      haptic()
                    }}>{priority.done ? '✓' : ''}</button>
                  {editing ? <span /> : <button type="button" className="item-text" onClick={() => begin(index, priority)}>{priority.text}</button>}
                  {editor}
                  {!editing && (linked || place) ? (
                    <div className="period-priority-meta">
                      {linked ? <span className="period-priority-goal" title={'Linked goal: ' + linked.text}>↳ <GoalNumber id={linked.id} />{linked.text}</span> : null}
                      <PlaceChips data={data} placeIds={priority ? periodPriorityPlaces(data, priority) : []} />
                    </div>
                  ) : null}
                  {!editing ? (
                    <div className="item-actions compact">
                      <button type="button" className="icon-btn grip" aria-label={'Drag ' + scope + ' priority ' + (index + 1) + ' to reorder'}
                        title="Drag to reorder, or use the arrow keys"
                        onPointerDown={(e) => {
                          if (e.button !== 0) return
                          e.preventDefault()
                          e.currentTarget.setPointerCapture(e.pointerId)
                          dragging.current = index
                        }}
                        onPointerMove={(e) => { if (dragging.current !== null) setDropSlot(targetSlot(e.clientX, e.clientY)) }}
                        onPointerUp={(e) => {
                          const from = dragging.current
                          const to = targetSlot(e.clientX, e.clientY)
                          if (from !== null && to !== null) move(from, to)
                          dragging.current = null
                          setDropSlot(null)
                        }}
                        onPointerCancel={() => { dragging.current = null; setDropSlot(null) }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                            e.preventDefault()
                            move(index, index + (e.key === 'ArrowUp' ? -1 : 1))
                          }
                        }}>
                        <GripIcon />
                      </button>
                      <button type="button" className="icon-btn" disabled={index === 0} aria-label={'Move ' + scope + ' priority ' + (index + 1) + ' up'} onClick={() => move(index, index - 1)}>↑</button>
                      <button type="button" className="icon-btn" disabled={index === 2} aria-label={'Move ' + scope + ' priority ' + (index + 1) + ' down'} onClick={() => move(index, index + 1)}>↓</button>
                      <button type="button" className="icon-btn" aria-label={'Clear ' + scope + ' priority ' + (index + 1)}
                        onClick={() => {
                          change((current) => current.map((p, i) => i === index ? null : p) as PeriodPrioritySlots)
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
          const items = getPeriodPriorities(data, scope, date).filter((p): p is PeriodPriority => p !== null)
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
