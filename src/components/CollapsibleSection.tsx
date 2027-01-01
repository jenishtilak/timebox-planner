import { useState, type ReactNode } from 'react'

const PREFIX = 'timebox-section:'

function readSaved(id: string, defaultOpen: boolean): boolean {
  try {
    const raw = localStorage.getItem(PREFIX + id)
    if (raw === '1') return true
    if (raw === '0') return false
  } catch { /* ignore */ }
  return defaultOpen
}

export function CollapsibleSection({
  id,
  title,
  badge,
  defaultOpen = false,
  className = '',
  children,
}: {
  id: string
  title: string
  badge?: string | number
  defaultOpen?: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(() => readSaved(id, defaultOpen))

  const toggle = () => {
    setOpen((prev) => {
      const next = !prev
      try { localStorage.setItem(PREFIX + id, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  return (
    <section className={'collapsible-section' + (open ? ' is-open' : '') + (className ? ' ' + className : '')} data-collapsible={id}>
      <button
        type="button"
        className="collapsible-trigger"
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="collapsible-chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="collapsible-title">{title}</span>
        {badge !== undefined && badge !== '' ? <span className="collapsible-badge">{badge}</span> : null}
      </button>
      {open ? <div className="collapsible-body">{children}</div> : null}
    </section>
  )
}
