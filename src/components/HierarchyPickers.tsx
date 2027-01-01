import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { effectiveGoalId, goalCatalog, hierarchy, parentOptions, parentRef, refKey, priorityRankLabel, scopedGoalOptions, type PriorityRef } from '../priorityHierarchy'
import type { PriorityScopeAll } from '../completedPriorities'
import { formatDayLabel, formatMonthLabel, formatWeekLabelShort } from '../time'
import { numberedText } from '../goalNumbers'
import '../hierarchy.css'

export type LinkDraft = {
  parent: string
  goalId: string
  mode: 'inherit' | 'own' | 'none'
}

export function initialLinks(data: import('../types').PlannerData, scope: PriorityScopeAll, date: string, item?: import('../types').PriorityItem): LinkDraft {
  if (!item) return { parent: '', goalId: '', mode: 'none' }
  if (item.parent && (item.goalMode === 'inherit' || (!item.goalMode && !item.goalId))) {
    return { parent: refKey(item.parent), goalId: '', mode: 'inherit' }
  }
  if (item.goalMode === 'none') return { parent: refKey(item.parent), goalId: '', mode: 'none' }
  const dump = scope === 'day' && item.dumpId ? data.days[date]?.dump.find((d) => d.id === item.dumpId) : undefined
  const goal = item.goalId || (dump?.parentId ? dump.id : '')
  return { parent: refKey(item.parent), goalId: goal, mode: goal ? 'own' : 'none' }
}

export function savedLinks(data: import('../types').PlannerData, links: LinkDraft) {
  const p = hierarchy(data).map.get(links.parent)
  const parent: PriorityRef | undefined = p ? parentRef(p) : links.parent ? parseRef(links.parent) : undefined
  return {
    ...(parent ? { parent } : {}),
    ...(links.mode === 'own' && links.goalId ? { goalId: links.goalId } : {}),
    goalMode: links.mode === 'inherit' && !parent ? 'none' as const : links.mode,
    hierarchyMigrated: true,
  }
}

function parseRef(value: string): PriorityRef | undefined {
  const i = value.indexOf('|')
  const j = value.indexOf('|', i + 1)
  const scope = value.slice(0, i)
  if ((scope !== 'year' && scope !== 'month' && scope !== 'week') || j < 0) return undefined
  return { scope, key: value.slice(i + 1, j), id: value.slice(j + 1) }
}

export function periodLabel(scope: PriorityScopeAll, key: string): string {
  if (scope === 'year') return key
  if (scope === 'month') return formatMonthLabel(key)
  if (scope === 'week') return 'Week of ' + formatWeekLabelShort(key)
  return formatDayLabel(key)
}

export function LinkFields({ scope, date, value, onChange, goalLabel, onGoalText }: {
  scope: PriorityScopeAll
  date: string
  value: LinkDraft
  onChange: (value: LinkDraft) => void
  goalLabel: string
  onGoalText?: (text: string) => void
}) {
  const { data } = usePlanner()
  const [allParents, setAllParents] = useState(false)
  const [allGoals, setAllGoals] = useState(false)
  const parents = parentOptions(data, scope, date, allParents)
  const selectedParent = hierarchy(data).map.get(value.parent)
  if (selectedParent && !parents.some((p) => refKey(parentRef(p)) === value.parent)) parents.unshift(selectedParent)
  const parent = selectedParent ? parentRef(selectedParent) : undefined
  const catalog = goalCatalog(data)
  const goals = scopedGoalOptions(data, scope, date, parent, allGoals)
  const selectedGoal = value.goalId ? catalog.get(value.goalId) : undefined
  if (selectedGoal && !goals.some((g) => g.id === selectedGoal.id)) goals.unshift(selectedGoal)

  return (
    <>
      {scope !== 'year' && (
        <div className="hierarchy-field">
          <label>
            <span>Parent (optional)</span>
            <select aria-label={'Parent for ' + goalLabel} value={value.parent} onChange={(e) => {
              const next = e.target.value
              if (next) onChange({ parent: next, goalId: '', mode: 'inherit' })
              else onChange({ ...value, parent: '', goalId: value.mode === 'own' ? value.goalId : '', mode: value.mode === 'own' ? 'own' : 'none' })
            }}>
              <option value="">No parent</option>
              {value.parent && !selectedParent && <option value={value.parent}>Unavailable parent</option>}
              {parents.map((p) => (
                <option key={refKey(parentRef(p))} value={refKey(parentRef(p))}>
                  {priorityRankLabel(p)} · {p.item.text} ({periodLabel(p.scope, p.key)})
                </option>
              ))}
            </select>
          </label>
          <label className="hierarchy-show-all"><input type="checkbox" checked={allParents} onChange={(e) => setAllParents(e.target.checked)} />Show all parent priorities</label>
        </div>
      )}
      <div className="hierarchy-field">
        <label>
          <span>Goal (optional)</span>
          <select aria-label={goalLabel} value={value.mode === 'inherit' ? '__inherit__' : selectedGoal ? value.goalId : ''}
            onChange={(e) => {
              const id = e.target.value
              if (id === '__inherit__') onChange({ ...value, goalId: '', mode: 'inherit' })
              else if (id) {
                onChange({ ...value, goalId: id, mode: 'own' })
                onGoalText?.(catalog.get(id)?.text ?? '')
              } else onChange({ ...value, goalId: '', mode: 'none' })
            }}>
            {value.parent && <option value="__inherit__">Inherit parent's goal{selectedParent ? (() => { const id = effectiveGoalId(data, selectedParent); const g = id ? catalog.get(id) : undefined; return g ? ' (' + numberedText(data, g.id, g.text) + ')' : '' })() : ''}</option>}
            <option value="">No linked goal</option>
            {goals.map((g) => <option key={g.id} value={g.id}>{numberedText(data, g.id, g.text)}</option>)}
          </select>
        </label>
        <label className="hierarchy-show-all"><input type="checkbox" checked={allGoals} onChange={(e) => setAllGoals(e.target.checked)} />Show all goals</label>
      </div>
    </>
  )
}
