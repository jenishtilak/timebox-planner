import { useState } from 'react'
import type { HabitPlanItem } from '../aiHabitPlan'
import { usePlanner } from '../PlannerContext'
import { HabitLinks, HabitScheduleFields, scheduleSummary } from './HabitScheduleFields'

export function HabitPlanSheet({ items: initial, onClose }: { items: HabitPlanItem[]; onClose: () => void }) {
  const { data, applyHabitPlan } = usePlanner()
  const [items, setItems] = useState(initial)
  const included = items.filter((i) => i.include)
  const invalid = included.some((i) => !i.name.trim())
  const update = (key: string, patch: Partial<HabitPlanItem>) => setItems((list) => list.map((i) => i.key === key ? { ...i, ...patch } : i))

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet timebox-sheet habit-plan-sheet" role="dialog" aria-modal="true" aria-labelledby="habit-plan-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="habit-plan-title">Habit plan preview</h2>
          <button type="button" className="icon-btn" aria-label="Close habit plan" onClick={onClose}>×</button>
        </div>
        <p className="panel-lead">Edit any suggestion and untick the ones you don't want. Changes apply to your next AI plan.</p>
        <div className="habit-plan-list">
          {items.map((item, index) => {
            const existing = item.habitId ? data.habits.find((h) => h.id === item.habitId) : undefined
            return (
              <section key={item.key} className={'habit-plan-item' + (item.include ? '' : ' off')}>
                <label className="habit-plan-head">
                  <input type="checkbox" checked={item.include} aria-label={'Include habit ' + (item.name || index + 1)} onChange={() => update(item.key, { include: !item.include })} />
                  <span className="habit-badge">{item.habitId ? 'Change existing habit' : 'New habit'}</span>
                </label>
                {existing ? <p className="fine-print">Now: {existing.name} · {scheduleSummary(existing)}</p> : null}
                <label className="field">
                  <span>Name</span>
                  <input aria-label={'Proposed habit ' + (index + 1) + ' name'} value={item.name} maxLength={80} onChange={(e) => update(item.key, { name: e.target.value })} />
                </label>
                <HabitLinks value={item} label={'Proposed habit ' + (index + 1)} onChange={(patch) => update(item.key, patch)} />
                <HabitScheduleFields value={item} label={'Proposed habit ' + (index + 1)} onChange={(patch) => update(item.key, patch)} />
                {item.reason ? <p className="fine-print">{item.reason}</p> : null}
              </section>
            )
          })}
        </div>
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="primary-btn" disabled={included.length === 0 || invalid} onClick={() => { applyHabitPlan(items); onClose() }}>
            Apply {included.length} habit{included.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  )
}
