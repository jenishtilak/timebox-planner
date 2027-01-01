import { useState } from 'react'
import { PlaceChip } from './Places'
import { usePlanner } from '../PlannerContext'
import { resolver } from '../places'
import { formatMinutes } from '../time'
import type { DayPlanDraft } from '../types'
import { AiTweakChat } from './AiTweakChat'
import type { TweakItem } from '../aiTweak'

type Legacy = { items: TweakItem[] }
const toStrings = (items: TweakItem[], group: string) => items.filter((i) => i.group === group && i.value.include !== false).map((i) => String(i.value.text ?? ''))

type PlanProps = {
  title: string
  draft: DayPlanDraft
  onCancel: () => void
  onApply: (draft: DayPlanDraft) => void
}

export function DayPlanPreview({ title, draft, onCancel, onApply }: PlanProps) {
  const { data, date } = usePlanner()
  const [day] = useState(date)
  const [items, setItems] = useState<TweakItem[]>(() => [
    ...draft.priorities.map((text, i) => ({ ref: 'priorities:' + i, group: 'priorities', value: { key: String(i), text, slot: i } })),
    ...draft.blocks.map((block, i) => ({ ref: 'dayBlocks:' + i, group: 'dayBlocks', value: { ...block, key: String(i), date: day, include: true } })),
  ])
  const priorities = items.filter((i) => i.group === 'priorities')
  const blocks = items.filter((i) => i.group === 'dayBlocks' && i.value.include !== false)
  const update = (ref: string, field: string, value: string) => setItems((list) => list.map((i) => i.ref === ref ? { ...i, value: { ...i.value, [field]: value } } : i))

  function apply() {
    const slots: [string, string, string] = ['', '', '']
    for (const p of priorities) slots[Number(p.value.slot)] = String(p.value.text ?? '')
    const result = blocks.map(({ value }) => {
      const { key: _key, date: _date, include: _include, placeIds: _placeIds, ...block } = value
      void _key; void _date; void _include; void _placeIds
      return block as DayPlanDraft['blocks'][number]
    })
    onApply({ priorities: slots, blocks: result })
  }

  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-labelledby="ai-plan-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ai-plan-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>×</button>
        </div>
        <p className="panel-lead">Edit anything before it is applied. Existing priorities and time boxes stay as they are.</p>
        {priorities.map((item) => (
          <label key={item.ref} className="field" data-tweak-ref={item.ref}>
            <span>Priority {Number(item.value.slot) + 1}</span>
            <input value={String(item.value.text ?? '')} onChange={(e) => update(item.ref, 'text', e.target.value)} />
          </label>
        ))}
        <ul className="preview-list">
          {blocks.map((item, index) => {
            const block = item.value as DayPlanDraft['blocks'][number]
            return (
              <li key={item.ref} data-tweak-ref={item.ref} className={block.habitId ? 'habit-preview' : undefined}>
                <input value={block.title} aria-label={'Time box ' + (index + 1)} onChange={(e) => update(item.ref, 'title', e.target.value)} />
                <span>
                  {block.habitId ? <span className="habit-badge">Habit</span> : null}{' '}
                  {formatMinutes(block.startMinutes)} · {block.durationMinutes} min{' '}
                  <PlaceChip data={data} placeId={resolver(data).blockPlace(block)} />
                </span>
                <button type="button" className="text-btn" onClick={() => setItems(items.filter((i) => i.ref !== item.ref))}>Remove</button>
              </li>
            )
          })}
        </ul>
        <AiTweakChat<Legacy>
          value={{ items }} groups={['dayBlocks', 'priorities']} encode={(v) => v.items} decode={(next) => ({ items: next })}
          context={() => ({ kind: 'day-plan', data, level: 'day', allowed: { dayBlocks: [day] } })}
          onChange={(v) => setItems(v.items)} onApply={apply} onDiscard={onCancel} />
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
  const [draft, setDraft] = useState<TweakItem[]>(() => items.map((text, i) => ({ ref: 'list:' + i, group: 'list', value: { key: String(i), text, include: true } })))
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-labelledby="ai-list-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ai-list-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>×</button>
        </div>
        <p className="panel-lead">Edit or remove items before they are added.</p>
        {draft.map((item, index) => (
          <label key={item.ref} className="field" data-tweak-ref={item.ref}>
            <span>Item {index + 1}</span>
            <input value={String(item.value.text ?? '')} onChange={(event) => setDraft(draft.map((v) => v.ref === item.ref ? { ...v, value: { ...v.value, text: event.target.value } } : v))} />
          </label>
        ))}
        <AiTweakChat<Legacy>
          value={{ items: draft }} groups={['list']} encode={(v) => v.items} decode={(next) => ({ items: next })}
          context={() => ({ kind: 'list', extra: { previewTitle: title } })}
          onChange={(v) => setDraft(v.items)} onApply={() => onApply(toStrings(draft, 'list'))} onDiscard={onCancel} />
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
  const [draft, setDraft] = useState<TweakItem[]>(() => [{ ref: 'review:0', group: 'review', value: { key: '0', text } }])
  const value = String(draft[0]?.value.text ?? '')
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-labelledby="ai-review-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="ai-review-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>×</button>
        </div>
        <label className="field" data-tweak-ref="review:0">
          <span>Suggested improvement</span>
          <textarea value={value} rows={4} onChange={(event) => setDraft([{ ref: 'review:0', group: 'review', value: { key: '0', text: event.target.value } }])} />
        </label>
        <AiTweakChat<Legacy>
          value={{ items: draft }} groups={['review']} encode={(v) => v.items} decode={(next) => ({ items: next })}
          context={() => ({ kind: 'list', extra: { previewTitle: title } })}
          onChange={(v) => setDraft(v.items)} onApply={() => onApply(value)} onDiscard={onCancel} applyLabel="Save" />
      </div>
    </div>
  )
}
