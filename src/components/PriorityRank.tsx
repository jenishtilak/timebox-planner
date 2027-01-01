import { goalNumber } from '../goalNumbers'
import { usePlanner } from '../PlannerContext'
import { GoalNumber } from './GoalNumber'

export function PriorityRank({ index }: { index: number }) {
  return <span className="priority-num" data-priority-number={index + 1} aria-label={'Priority rank ' + (index + 1)} title={'Priority rank ' + (index + 1)}>{index + 1}</span>
}

export function LinkedPriorityNumbers({ index, id }: { index: number; id?: string }) {
  const { data } = usePlanner()
  if (!id || !goalNumber(data, id)) return null
  return (
    <span className="linked-priority-numbers">
      <span className="priority-rank-linked" data-priority-number={index + 1} title={'Priority rank ' + (index + 1)} aria-label={'Priority rank ' + (index + 1)}>#{index + 1}</span>
      <GoalNumber id={id} />
    </span>
  )
}

export function PrioritySlotSettingsPanel() {
  const { data, updateSettings } = usePlanner()
  const current = data.settings.topPriorities ?? { count: 3 as const }
  type Count = 1 | 2 | 3 | 4 | 5
  return (
    <div className="settings-capacity priority-slot-settings">
      <h3>Top priorities</h3>
      <label className="field">
        <span>Number of Top priorities</span>
        <select aria-label="Number of Top priorities" value={current.count}
          onChange={(e) => updateSettings({ topPriorities: { ...current, count: Number(e.target.value) as Count, updatedAt: Date.now() } })}>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <p className="fine-print">Applies to Day, Week and Month unless a view has its own setting. Other priorities stay in the Priorities queue.</p>
      <div className="priority-slot-overrides">
        {(['day', 'week', 'month'] as const).map((scope) => {
          const label = scope.charAt(0).toUpperCase() + scope.slice(1)
          return (
            <label className="field" key={scope}>
              <span>{label}</span>
              <select aria-label={label + ' top priorities'} value={current.overrides?.[scope] ?? ''}
                onChange={(e) => {
                  const overrides = { ...current.overrides }
                  if (e.target.value) overrides[scope] = Number(e.target.value) as Count
                  else delete overrides[scope]
                  updateSettings({ topPriorities: { ...current, overrides, updatedAt: Date.now() } })
                }}>
                <option value="">Default ({current.count})</option>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          )
        })}
      </div>
    </div>
  )
}
