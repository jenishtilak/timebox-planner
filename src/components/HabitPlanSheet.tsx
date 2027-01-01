import { AiTweakChat } from './AiTweakChat'
import { groupItems, ungroup } from '../aiTweak'
import { addDays, todayKey } from '../time'
import { useRef, useState } from 'react'
import { suggestHabitPlan, type HabitPlanItem } from '../aiHabitPlan'
import { resolver } from '../places'
import { usePlanner } from '../PlannerContext'
import { HabitLinks, HabitScheduleFields, scheduleSummary } from './HabitScheduleFields'
import { PlaceMultiSelect, PlaceChips } from './Places'

export function HabitPlanSheet({ items: initial, onClose }: { items: HabitPlanItem[]; onClose: () => void }) {
  const { data, date, nvidiaKey, applyHabitPlan } = usePlanner()
  const [items, setItems] = useState(() => initial.filter((i) => !!i.habitId))
  const [suggestNew, setSuggestNew] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const [revision, setRevision] = useState(0)
  const included = items.filter((i) => i.include && (i.habitId || suggestNew))
  const invalid = included.some((i) => !i.name.trim())
  const update = (key: string, patch: Partial<HabitPlanItem>) => setItems((list) => list.map((i) => i.key === key ? { ...i, ...patch } : i))
  const existingItems = items.filter((i) => !!i.habitId)
  const newItems = items.filter((i) => !i.habitId)

  async function toggleNew(on: boolean) {
    const id = ++request.current
    setRevision((r) => r + 1)
    setSuggestNew(on)
    setError('')
    if (!on) {
      setItems((list) => list.filter((i) => !!i.habitId))
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const result = await suggestHabitPlan(data, date, nvidiaKey, { suggestNew: true })
      if (id !== request.current) return
      const fresh = result.filter((i) => !i.habitId).map((i, index) => ({ ...i, key: 'new-' + index }))
      setItems((list) => [...list.filter((i) => !!i.habitId), ...fresh])
      if (!fresh.length) setError('The AI did not suggest any new habits.')
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Could not suggest new habits. Try again.')
    } finally {
      if (id === request.current) setLoading(false)
    }
  }

  const renderItem = (item: HabitPlanItem, index: number) => {
            const existing = item.habitId ? data.habits.find((h) => h.id === item.habitId) : undefined
            return (
                <section key={item.key} data-tweak-ref={'habits:' + item.key} className={'habit-plan-item' + (item.include ? '' : ' off')}>
                <label className="habit-plan-head">
                  <input type="checkbox" checked={item.include} aria-label={'Include habit ' + (item.name || index + 1)} onChange={() => update(item.key, { include: !item.include })} />
                  <span className="habit-badge">{item.habitId ? 'Change existing habit' : 'New habit'}</span>
                </label>
                {existing ? <p className="fine-print">Now: {existing.name} · {scheduleSummary(existing)} <PlaceChips data={data} placeIds={resolver(data).habitPlaces(existing.id)} /></p> : null}
                <PlaceChips data={data} placeIds={resolver(data).validPlaces(item).length ? resolver(data).validPlaces(item) : resolver(data).goalPlaces(item.goalId)} />
                <label className="field">
                  <span>Name</span>
                  <input aria-label={'Proposed habit ' + (index + 1) + ' name'} value={item.name} maxLength={80} onChange={(e) => update(item.key, { name: e.target.value })} />
                </label>
                <PlaceMultiSelect
                  label={'Proposed habit ' + (index + 1) + ' place'}
                  item={item}
                  inherited={resolver(data).goalPlaces(item.goalId)}
                  onChange={(values) => update(item.key, { placeId: values[0], placeIds: values })}
                />
                <HabitLinks value={item} label={'Proposed habit ' + (index + 1)} onChange={(patch) => update(item.key, patch)} />
                <HabitScheduleFields value={item} label={'Proposed habit ' + (index + 1)} onChange={(patch) => update(item.key, patch)} />
                {item.reason ? <p className="fine-print">{item.reason}</p> : null}
              </section>
            )
  }


  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet timebox-sheet habit-plan-sheet" role="dialog" aria-modal="true" aria-labelledby="habit-plan-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="habit-plan-title">Habit plan preview</h2>
          <button type="button" className="icon-btn" aria-label="Close habit plan" onClick={onClose}>×</button>
        </div>
        <p className="panel-lead">Edit any suggestion and untick the ones you don't want. Changes apply to your next AI plan.</p>
        <label className="toggle-row">
          <input type="checkbox" checked={suggestNew} disabled={loading} onChange={(e) => void toggleNew(e.target.checked)} />
          <span>Also suggest new habits</span>
        </label>
        <div className="habit-plan-list">
          <h3>Your existing habits</h3>
          {existingItems.length === 0 ? <p className="fine-print">You have no existing habits to plan. Add a habit, or turn on “Also suggest new habits”.</p> : null}
          {existingItems.map(renderItem)}
          {suggestNew ? (
            <section className="habit-plan-list new-habit-suggestions" aria-labelledby="new-habit-suggestions">
              <h3 id="new-habit-suggestions">New suggestions</h3>
              {loading ? <p role="status">Asking Nemotron for new habits…</p> : null}
              {newItems.map(renderItem)}
            </section>
          ) : null}
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <AiTweakChat
key={revision}
value={items}
groups={['habits']}
encode={(list) => groupItems('habits', list)}
decode={(list) => ungroup<HabitPlanItem>('habits', list)}
context={() => ({
  kind: 'habits', data, allowed: { habitDays: Array.from({ length: 7 }, (_, i) => addDays(todayKey(), i)) },
  extra: { existingHabits: data.habits.map((h) => ({ id: h.id, name: h.name })) },
})}
onChange={(next) => {
  setItems(next)
  if (next.some((i) => !i.habitId)) setSuggestNew(true)
}}
onApply={() => { applyHabitPlan(items.filter((i) => i.habitId || suggestNew)); onClose() }}
onDiscard={onClose}
disabled={loading}
applyDisabled={loading || included.length === 0 || invalid}
applyLabel={'Apply ' + included.length + ' habit' + (included.length === 1 ? '' : 's')}
/>
      </div>
    </div>
  )
}
