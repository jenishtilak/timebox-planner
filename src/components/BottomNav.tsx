import type { ReactNode } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import type { PlannerView } from '../types'
import { NavIcon } from './Icons'

const ALL_TABS: Array<{ id: PlannerView; label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
  { id: 'timebox', label: 'Timebox' },
  { id: 'habits', label: 'Habits' },
  { id: 'stats', label: 'Stats' },
  { id: 'travel', label: 'Travel' },
]

export function BottomNav({ addButton: _addButton }: { addButton: ReactNode; onOpenSettings: () => void }) {
  const { view, setView } = usePlanner()
  return (
    <nav className="bottom-nav bottom-nav-scroll" aria-label="Planner sections">
      <div className="bottom-nav-strip" role="tablist" aria-label="Mobile planner view">
        {ALL_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={view === tab.id}
            className={'bottom-nav-tab' + (view === tab.id ? ' active' : '')}
            aria-current={view === tab.id ? 'page' : undefined}
            onClick={() => {
              setView(tab.id)
              haptic()
            }}
          >
            <NavIcon name={tab.id} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
    </nav>
  )
}
