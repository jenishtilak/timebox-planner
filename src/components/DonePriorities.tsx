import { PriorityHierarchyInfo } from './PriorityHierarchy'
import { priorityPage, type PriorityScopeAll } from '../completedPriorities'
import { usePlanner } from '../PlannerContext'
import { haptic } from '../haptic'

function doneTime(at?: number): string {
  if (!at) return 'Completed earlier'
  return 'Done ' + new Date(at).toLocaleString([], {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })
}

export function DonePriorities({ scope, date }: { scope: PriorityScopeAll; date: string }) {
  const { data, reopenPriority } = usePlanner()
  const page = priorityPage(data, scope, date)
  const done = [...(page.donePriorities ?? [])].sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
  return (
    <>
      {done.length ? (
        <details className="done-priorities">
          <summary>Done ({done.length})</summary>
          <ul>
            {done.map((p) => (
              <li key={p.id} className="done-priority">
                <button type="button" className="check" aria-pressed="true"
                  aria-label={'Mark ' + p.text + ' not done'}
                  onClick={() => { reopenPriority(scope, date, p.id); haptic() }}>✓</button>
                <div className="done-priority-text"><span>{p.text}</span>
                  <PriorityHierarchyInfo scope={scope} date={date} item={p} compact />
                  <small>{p.doneAt ? <time dateTime={new Date(p.doneAt).toISOString()}>{doneTime(p.doneAt)}</time> : doneTime()}</small>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  )
}
