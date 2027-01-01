import { autoPrioritiesEnabled, dismissedGoals, restoreDismissedPriorities } from '../autoPriorities'
import type { PriorityScopeAll } from '../completedPriorities'
import { usePlanner } from '../PlannerContext'
import '../v27.css'

export function AutoTag() {
  return <span className="auto-priority-tag" title="Added automatically from a goal">auto</span>
}

export function RestoreDismissedPriorities({ scope, date }: { scope: PriorityScopeAll; date: string }) {
  const { data, updateTravelData } = usePlanner()
  const ids = dismissedGoals(data, scope, date)
  if (!ids.length || !autoPrioritiesEnabled(data)) return null
  return (
    <button type="button" className="text-btn restore-dismissed"
      onClick={() => updateTravelData((current) => restoreDismissedPriorities(current, scope, date), 'Dismissed priorities restored')}>
      Restore dismissed ({ids.length})
    </button>
  )
}
