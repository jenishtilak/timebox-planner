import { AiTweakChat } from './AiTweakChat'
import { groupItems, ungroup } from '../aiTweak'
import { recentChat } from '../chatContext'
import { nextChildNumbers } from '../goalNumbers'
import { GoalNumber } from './GoalNumber'
import { PlaceMultiSelect, PlaceChips } from './Places'
import { usePlanner } from '../PlannerContext'
import { resolver } from '../places'
import { useState } from 'react'
import { weeksOfMonth, type BreakdownDraft, type SubGoalDraft } from '../aiBreakdown'
import { needsTermSpread, spreadBreakdownItems, termMonthsList } from '../termCoverage'
import { addDays, formatWeekLabel, monthKey } from '../time'
import { DuplicateNotice, currentPeriods } from './SubgoalVisibility'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type Props = {
  draft: BreakdownDraft
  onCancel: () => void
  onApply: (draft: BreakdownDraft) => void
}

export function BreakdownPreview({ draft, onCancel, onApply }: Props) {
  const { data } = usePlanner()
  const [items, setItems] = useState<SubGoalDraft[]>(draft.items)
  const [spreadNote, setSpreadNote] = useState<string>(draft.spreadNote ?? '')
  const [destination, setDestination] = useState<BreakdownDraft['destination']>(draft.destination)
  const year = draft.anchor.slice(0, 4)
  const baseWeeks = weeksOfMonth(monthKey(draft.anchor))
  const current = currentPeriods()
  const weeks = [...new Set([...baseWeeks, current.week, ...items.map((i) => i.target).filter((t) => draft.scope === 'month' && /^\d{4}-\d{2}-\d{2}$/.test(t))])].sort()
  const termMonths = draft.scope === 'year' ? termMonthsList(monthKey(draft.anchor), draft.parent.targetMonth) : []
  const canSpread = draft.scope === 'year' && termMonths.length >= 2
  const endsEarly = canSpread && needsTermSpread(items.filter((i) => i.include).map((i) => ({ targetMonth: i.target })), monthKey(draft.anchor), draft.parent.targetMonth)
  const currentMonths = [current.month, ...termMonths, ...items.map((i) => i.target).filter((t) => draft.scope === 'year' && /^\d{4}-\d{2}$/.test(t))]
    .filter((m, i, all) => !m.startsWith(year + '-') && all.indexOf(m) === i)
    .sort()
  const where =
    draft.scope === 'year'
      ? 'Sub-goals go into the Month pages of their target months, linked to this year goal.'
      : draft.scope === 'month'
        ? 'Sub-goals go into the Week pages of their target weeks, linked to this month goal.'
        : 'Small tasks go into this week, linked to this goal, or into the brain dump of the selected day.'

  function update(key: string, patch: Partial<SubGoalDraft>) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }
  function move(index: number, delta: number) {
    setItems((current) => {
      const next = [...current]
      const target = index + delta
      if (target < 0 || target >= next.length) return current
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item!)
      return next
    })
  }
  const included = items.filter((item) => item.include && item.text.trim())
  const previewNumbers = nextChildNumbers(data, draft.parent.id, included.map((item) => item.key))

  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet timebox-sheet" role="dialog" aria-modal="true" aria-labelledby="breakdown-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="breakdown-title">Break down with AI</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>
            ×
          </button>
        </div>
        <p className="panel-lead">
          <strong><GoalNumber id={draft.parent.id} />{draft.parent.text}</strong>. Edit, remove or reorder the sub-goals before you apply. {where}
        </p>
        {draft.chatMessages ? (
          <p className="fine-print breakdown-chat-note">
            Based on {draft.parent.brief ? 'the goal brief and ' : ''}{draft.chatMessages} recent chat message{draft.chatMessages === 1 ? '' : 's'}.
          </p>
        ) : null}
        {resolver(data).goalPlace(draft.parent.id) ? <p><PlaceChips data={data} placeIds={resolver(data).goalPlaces(draft.parent.id)} /></p> : null}
        {draft.scope === 'year' || draft.scope === 'month' ? (
          <div className="destination-actions">
            <button type="button" className="ghost-btn" onClick={() => setItems((list) => list.map((item) => item.include ? { ...item, target: draft.scope === 'year' ? current.month : current.week } : item))}>
              {draft.scope === 'year' ? 'Put selected in this month' : 'Put selected in this week'}
            </button>
            {canSpread ? (
              <button type="button" className="ghost-btn" onClick={() => {
                const res = spreadBreakdownItems(data, draft.parent, draft.anchor, items, { force: true })
                if (res.spread) {
                  setItems(res.items)
                  setSpreadNote(res.note ?? '')
                }
              }}>
                Spread to target
              </button>
            ) : null}
          </div>
        ) : (
          <div className="destination-actions">
            <button type="button" className="ghost-btn" onClick={() => { setDestination('week'); setItems((list) => list.map((item) => item.include ? { ...item, target: current.week } : item)) }}>
              Put selected in this week
            </button>
          </div>
        )}
        {spreadNote ? <p className="fine-print breakdown-spread-note" role="status">{spreadNote}</p> : null}
        {endsEarly ? <p className="fine-print breakdown-spread-warning">Steps currently end before target {draft.parent.targetMonth}. Use “Spread to target” to cover the full term with a ~10% buffer.</p> : null}
        <ol className="breakdown-list">
          {items.map((item, index) => (
            <li key={item.key} data-tweak-ref={'breakdown:' + item.key} className={item.include ? 'breakdown-item' : 'breakdown-item off'}>
              <div className="breakdown-row">
                <label className="preview-check">
                  <input type="checkbox" checked={item.include} aria-label={'Include ' + item.text} onChange={() => update(item.key, { include: !item.include })} />
                </label>
                {previewNumbers[item.key] ? <GoalNumber code={previewNumbers[item.key]} preview /> : null}
                <input className="breakdown-text" value={item.text} aria-label={'Sub-goal ' + (index + 1)} onChange={(event) => update(item.key, { text: event.target.value })} />
              </div>
              {item.include ? <DuplicateNotice parentId={draft.parent.id} text={item.text} preview={items.filter((other, i) => other.include && i < index).map((other) => other.text)} /> : null}
              <div className="breakdown-row">
                <PlaceChips data={data} placeIds={resolver(data).validPlaces(item).length ? resolver(data).validPlaces(item) : resolver(data).goalPlaces(draft.parent.id)} />
                <PlaceMultiSelect compact label={'Place for sub-goal ' + (index + 1)} item={item} inherited={resolver(data).goalPlaces(draft.parent.id)} onChange={(values) => update(item.key, { placeId: values[0], placeIds: values })} />
              </div>
              <div className="breakdown-row meta">
                <label className="breakdown-hours">
                  <span>Hours</span>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={item.estimatedHours}
                    aria-label={'Estimated hours for sub-goal ' + (index + 1)}
                    onChange={(event) => update(item.key, { estimatedHours: Math.max(0.5, Number(event.target.value) || 0.5) })}
                  />
                </label>
                {draft.scope === 'year' ? (
                  <select value={item.target} aria-label={'Target month for sub-goal ' + (index + 1)} onChange={(event) => update(item.key, { target: event.target.value })}>
                    {MONTHS.map((name, i) => {
                      const value = year + '-' + String(i + 1).padStart(2, '0')
                      return (
                        <option key={value} value={value}>
                          {value === current.month ? 'This month · ' : ''}{name} {year}
                        </option>
                      )
                    })}
                    {currentMonths.map((value) => (
                      <option key={value} value={value}>{value === current.month ? 'This month · ' : ''}{MONTHS[Number(value.slice(5, 7)) - 1]} {value.slice(0, 4)}</option>
                    ))}
                  </select>
                ) : null}
                {draft.scope === 'month' ? (
                  <select value={item.target} aria-label={'Target week for sub-goal ' + (index + 1)} onChange={(event) => update(item.key, { target: event.target.value })}>
                    {weeks.map((week) => (
                      <option key={week} value={week}>
                        {week === current.week ? 'This week · ' : ''}Week of {formatWeekLabel(week)}
                      </option>
                    ))}
                  </select>
                ) : null}
                {draft.scope === 'week' && destination === 'week' ? (
                  <select aria-label={'Target week for sub-goal ' + (index + 1)} value={item.target || ''} onChange={(event) => update(item.key, { target: event.target.value })}>
                    <option value="">This selected week</option>
                    <option value={current.week}>This week · {formatWeekLabel(current.week)}</option>
                    <option value={addDays(current.week, 7)}>Next week · {formatWeekLabel(addDays(current.week, 7))}</option>
                    {item.target && item.target !== current.week && item.target !== addDays(current.week, 7) ? <option value={item.target}>Week of {formatWeekLabel(item.target)}</option> : null}
                  </select>
                ) : null}
                <span className="breakdown-move">
                  <button type="button" aria-label={'Move sub-goal ' + (index + 1) + ' up'} disabled={index === 0} onClick={() => move(index, -1)}>
                    ↑
                  </button>
                  <button type="button" aria-label={'Move sub-goal ' + (index + 1) + ' down'} disabled={index === items.length - 1} onClick={() => move(index, 1)}>
                    ↓
                  </button>
                  <button type="button" aria-label={'Remove sub-goal ' + (index + 1)} onClick={() => setItems(items.filter((entry) => entry.key !== item.key))}>
                    ×
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ol>
        {draft.scope === 'week' ? (
          <div className="segmented" role="tablist" aria-label="Where to add tasks">
            <button type="button" role="tab" aria-selected={destination === 'week'} className={destination === 'week' ? 'active' : ''} onClick={() => setDestination('week')}>
              Week goals
            </button>
            <button type="button" role="tab" aria-selected={destination === 'dump'} className={destination === 'dump' ? 'active' : ''} onClick={() => setDestination('dump')}>
              Brain dump
            </button>
          </div>
        ) : null}
        <p className="fine-print">
          Priority {draft.parent.priority ?? 'medium'} and category are inherited from the parent goal. Estimated hours guide AI timeboxing.
        </p>
        <AiTweakChat
value={items}
groups={['breakdown']}
encode={(list) => groupItems('breakdown', list)}
decode={(list) => ungroup<SubGoalDraft>('breakdown', list)}
context={() => ({
  kind: 'breakdown', data,
  allowed: { breakdown: draft.scope === 'year' ? [...MONTHS.map((_, i) => year + '-' + String(i + 1).padStart(2, '0')), ...currentMonths] : draft.scope === 'month' ? weeks : ['', current.week, addDays(current.week, 7)] },
  extra: {
    parentGoal: { id: draft.parent.id, text: draft.parent.text, brief: draft.parent.brief, estimatedHours: draft.parent.estimatedHours },
    goalChat: recentChat(draft.parent.chat ?? [], { maxMessages: 12, maxWords: 900, maxTokens: 1800 }),
    breakdownScope: draft.scope, destination,
  },
})}
onChange={setItems}
onApply={() => onApply({ ...draft, items, destination })}
onDiscard={onCancel}
applyDisabled={included.length === 0}
applyLabel={'Apply ' + included.length + ' sub-goal' + (included.length === 1 ? '' : 's')}
/>
      </div>
    </div>
  )
}
