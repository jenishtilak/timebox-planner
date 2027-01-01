import { Fragment, type ReactNode } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import type { PlannerView } from '../types'
import { NavIcon } from './Icons'

const TABS: Array<{ id: PlannerView; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
  { id: 'day', label: 'Day' },
  { id: 'habits', label: 'Habits' },
  { id: 'stats', label: 'Stats' },
  { id: 'travel', label: 'Travel' },
]

export function BottomNav({ addButton }: { addButton: ReactNode }) {
  const { view, setView } = usePlanner()
  return (
    <nav className="bottom-nav" aria-label="Planner sections">
      {TABS.map((tab, index) => (
        <Fragment key={tab.id}>
          {index === 3 ? <div className="bottom-nav-add">{addButton}</div> : null}
          <button
            type="button"
            className={view === tab.id ? 'active' : ''}
            aria-current={view === tab.id ? 'page' : undefined}
            onClick={() => {
              setView(tab.id)
              haptic()
            }}
          >
            <NavIcon name={tab.id} />
            <span>{tab.label}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  )
}
