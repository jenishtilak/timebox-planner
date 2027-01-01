import { createPortal } from 'react-dom'
import { PlaceChip } from './Places'
import { resolver } from '../places'
import { useEffect, useRef, useState } from 'react'
import { goalsForLevel } from '../aiTimebox'
import { usePlanner } from '../PlannerContext'

export function DayTimeboxPanel({ onTimebox, busy, actionTarget, panelTarget }: {
  onTimebox: (ids: string[]) => void
  busy: boolean
  actionTarget: HTMLDivElement | null
  panelTarget: HTMLDivElement | null
}) {
  const { data, date } = usePlanner()
  const [selected, setSelected] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 959px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 959px)')
    const change = () => setCompact(media.matches)
    change()
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const close = () => {
    setOpen(false)
    toggleRef.current?.focus()
  }
  useEffect(() => {
    if (!compact || !open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggleRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [compact, open])
  const goals = goalsForLevel(data, 'day', date).filter((goal) => !goal.done)
  const chosen = selected.filter((id) => goals.some((goal) => goal.id === id))
  const panel = (
    <section
      id="day-timebox-panel"
      className={'panel day-timebox' + (compact ? ' compact-day-timebox' : '')}
      aria-labelledby="day-timebox-heading"
      hidden={compact && !open}
      onKeyDown={(event) => {
        if (compact && event.key === 'Escape') { event.stopPropagation(); close() }
      }}
    >
      <div className="panel-head">
        <h2 id="day-timebox-heading">Timebox with AI</h2>
        {compact ? <button type="button" className="icon-btn day-timebox-close" aria-label="Close Timebox with AI" onClick={close}>×</button> : null}
      </div>
      <p className="panel-lead">Pick from today&rsquo;s top 3, this week&rsquo;s priorities and this month&rsquo;s goals.</p>
      {goals.length === 0 ? (
        <div className="empty-state">
          <strong>No goals to pick yet</strong>
          <span>Add a top priority, a weekly priority, or a monthly goal first.</span>
        </div>
      ) : (
        <ul className="day-goal-picks">
          {goals.map((goal) => {
            const category = data.categories.find((item) => item.id === goal.categoryId)
            return (
              <li key={goal.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(goal.id)}
                    aria-label={'Select ' + goal.text + ' for AI timeboxing'}
                    onChange={() =>
                      setSelected((current) =>
                        current.includes(goal.id) ? current.filter((id) => id !== goal.id) : [...current, goal.id],
                      )
                    }
                  />
                  <span className="setup-goal-text">{goal.text}</span>
                  <span className={'priority-chip static priority-' + goal.priority}>{goal.priority}</span>
                  <PlaceChip data={data} placeId={resolver(data).goalPlace(goal.id)} />
                  <small>{goal.source === 'priority' ? 'Top 3' : goal.source === 'week' ? 'Week' : goal.source === 'year' ? 'Year' : 'Month'}{category ? ' · ' + category.name : ''}</small>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <div className="timebox-bar">
        <span>{chosen.length > 0 ? chosen.length + ' selected' : ''}</span>
        <button type="button" className="primary-btn" disabled={chosen.length === 0 || busy} onClick={() => { if (compact) setOpen(false); onTimebox(chosen) }}>
          {busy ? 'Asking Nemotron…' : 'Timebox with AI'}
        </button>
      </div>
    </section>
  )
  if (!compact) return panel
  return (
    <>
      {actionTarget ? createPortal(
        <button
          ref={toggleRef}
          type="button"
          className="primary-btn day-timebox-toggle"
          aria-expanded={open}
          aria-controls="day-timebox-panel"
          disabled={busy}
          onClick={() => setOpen((current) => !current)}
        >
          {busy ? 'Asking Nemotron…' : 'Timebox with AI'}
        </button>,
        actionTarget,
      ) : null}
      {panelTarget ? createPortal(panel, panelTarget) : null}
    </>
  )
}
