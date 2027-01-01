import { syncStatusLabel, useSync } from '../SyncContext'

type Props = {
  onOpenSettings: () => void
}

function SyncSvg({ status }: { status: string }) {
  if (status === 'syncing') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sync-spin" aria-hidden="true">
        <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
        <path d="M3 3v5h5" />
        <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
        <path d="M16 16h5v5" />
      </svg>
    )
  }
  if (status === 'offline') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 2l20 20" />
        <path d="M5.5 5.5A7 7 0 0 0 4 10a5 5 0 0 0 1 9.9h11" />
        <path d="M18 16a4 4 0 0 0-.5-7.9A7 7 0 0 0 9.6 4.2" />
      </svg>
    )
  }
  if (status === 'error') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4" />
        <path d="M12 16h.01" />
      </svg>
    )
  }
  if (status === 'synced') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
        <path d="m9.5 13 1.7 1.7 3.3-3.4" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </svg>
  )
}

export function SyncChip({ onOpenSettings }: Props) {
  const { status, user } = useSync()
  const label = syncStatusLabel(status)
  const tooltip = user ? `${label} (${user.email})` : `${label} — open sync & account settings`
  return (
    <button
      type="button"
      className={`icon-btn sync-icon-btn status-${status}`}
      title={tooltip}
      aria-label={tooltip}
      data-sync-status={status}
      onClick={onOpenSettings}
    >
      <SyncSvg status={status} />
      <span className={`sync-dot-badge status-${status}`} aria-hidden="true" />
    </button>
  )
}
