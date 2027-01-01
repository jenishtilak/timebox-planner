import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import type { PlannerView } from '../types'
import { GearIcon, NavIcon } from './Icons'

const TABS: Array<{ id: PlannerView; label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'timebox', label: 'Timebox' },
  { id: 'month', label: 'Month' },
]
const MORE: Array<{ id: PlannerView; label: string }> = [
  { id: 'year', label: 'Year' },
  { id: 'habits', label: 'Habits' },
  { id: 'stats', label: 'Stats' },
  { id: 'travel', label: 'Travel' },
]

export function BottomNav({ addButton, onOpenSettings }: { addButton: ReactNode; onOpenSettings: () => void }) {
  const { view, setView } = usePlanner()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLElement>(null)
  useEffect(() => { setOpen(false) }, [view])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const moreActive = MORE.some((t) => t.id === view)
  return (
    <nav ref={root} className="bottom-nav" aria-label="Planner sections">
      {open ? (
        <div id="bottom-nav-more" className="more-menu" aria-label="More sections">
          {MORE.map((t) => (
            <button type="button" key={t.id} className={view === t.id ? 'active' : ''} aria-current={view === t.id ? 'page' : undefined}
              onClick={() => { setView(t.id); setOpen(false); haptic() }}>
              <NavIcon name={t.id} /><span>{t.label}</span>
            </button>
          ))}
          <button type="button" onClick={() => { setOpen(false); onOpenSettings(); haptic() }}>
            <GearIcon /><span>Settings</span>
          </button>
        </div>
      ) : null}
      {TABS.map((tab, index) => (
        <Fragment key={tab.id}>
          {index === 3 ? <div className="bottom-nav-add">{addButton}</div> : null}
          <button
            type="button"
            className={view === tab.id ? 'active' : ''}
            aria-current={view === tab.id ? 'page' : undefined}
            onClick={() => { setOpen(false); setView(tab.id); haptic() }}
          >
            <NavIcon name={tab.id} />
            <span>{tab.label}</span>
          </button>
        </Fragment>
      ))}
      <button type="button" className={moreActive || open ? 'active' : ''} aria-expanded={open} aria-controls="bottom-nav-more"
        onClick={() => { setOpen((v) => !v); haptic() }}>
        <NavIcon name="more" /><span>More</span>
      </button>
    </nav>
  )
}
