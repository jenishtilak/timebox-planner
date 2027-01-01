type IconProps = { title?: string }

export function StarIcon({ title }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden={title ? undefined : true}>
      {title ? <title>{title}</title> : null}
      <path
        fill="currentColor"
        d="M12 3.4 14.6 9l6.1.5-4.7 4 1.5 5.9L12 16.7 6.5 19.4 8 13.5 3.3 9.5 9.4 9z"
      />
    </svg>
  )
}

export function BoxIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="4" y="5" width="16" height="14" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4 10h16M9 5v14" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}

export function GripIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <circle cx="9" cy="7" r="1.5" fill="currentColor" />
      <circle cx="15" cy="7" r="1.5" fill="currentColor" />
      <circle cx="9" cy="12" r="1.5" fill="currentColor" />
      <circle cx="15" cy="12" r="1.5" fill="currentColor" />
      <circle cx="9" cy="17" r="1.5" fill="currentColor" />
      <circle cx="15" cy="17" r="1.5" fill="currentColor" />
    </svg>
  )
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M7 7l10 10M17 7 7 17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        fill="currentColor"
        d="M10.2 3.2h3.6l.4 2.1a6.8 6.8 0 0 1 1.6.9l2-.9 1.8 1.8-.9 2c.4.5.7 1 .9 1.6l2.1.4v3.6l-2.1.4a6.8 6.8 0 0 1-.9 1.6l.9 2-1.8 1.8-2-.9a6.8 6.8 0 0 1-1.6.9l-.4 2.1h-3.6l-.4-2.1a6.8 6.8 0 0 1-1.6-.9l-2 .9-1.8-1.8.9-2a6.8 6.8 0 0 1-.9-1.6l-2.1-.4V10.2l2.1-.4c.2-.6.5-1.1.9-1.6l-.9-2 1.8-1.8 2 .9c.5-.4 1-.7 1.6-.9zM12 9.2A2.8 2.8 0 1 0 12 14.8 2.8 2.8 0 0 0 12 9.2z"
      />
    </svg>
  )
}

export function NavIcon({ name }: { name: 'year' | 'month' | 'week' | 'day' | 'timebox' | 'more' | 'habits' | 'stats' | 'travel' }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      {name === 'year' ? (
        <>
          <rect x="4" y="5" width="16" height="15" rx="2.5" {...common} />
          <path d="M8 3.5v3M16 3.5v3M4 10h16" {...common} />
        </>
      ) : null}
      {name === 'month' ? (
        <>
          <rect x="4" y="5" width="16" height="15" rx="2.5" {...common} />
          <path d="M8 3.5v3M16 3.5v3M4 10h16M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" {...common} />
        </>
      ) : null}
      {name === 'week' ? (
        <>
          <rect x="3.5" y="6" width="17" height="13" rx="2.5" {...common} />
          <path d="M8 6v13M12 6v13M16 6v13" {...common} />
        </>
      ) : null}
      {name === 'day' ? (
        <>
          <circle cx="12" cy="12" r="7.5" {...common} />
          <path d="M12 8v4.2l2.6 1.6" {...common} />
        </>
      ) : null}
      {name === 'timebox' ? (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" {...common} />
          <path d="M7 8h6M7 12h10M7 16h4M17 5v5" {...common} />
        </>
      ) : null}
      {name === 'more' ? (
        <>
          <circle cx="5" cy="12" r="1.5" fill="currentColor" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" />
          <circle cx="19" cy="12" r="1.5" fill="currentColor" />
        </>
      ) : null}
      {name === 'habits' ? (
        <>
          <path d="M12 20s-6.5-4.1-6.5-8.4A3.6 3.6 0 0 1 12 8.2a3.6 3.6 0 0 1 6.5 3.4C18.5 15.9 12 20 12 20z" {...common} />
        </>
      ) : null}
      {name === 'travel' ? (
        <>
          <rect x="5" y="7" width="14" height="13" rx="2.5" {...common} />
          <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M9 11v5M15 11v5M8 20v1M16 20v1" {...common} />
        </>
      ) : null}
      {name === 'stats' ? (
        <>
          <path d="M5 19V11M12 19V6M19 19v-5" {...common} />
        </>
      ) : null}
    </svg>
  )
}

export function ChevronIcon({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        d={dir === 'left' ? 'M14.5 6 9 12l5.5 6' : 'M9.5 6 15 12l-5.5 6'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
