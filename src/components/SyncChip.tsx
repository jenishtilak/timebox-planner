import { syncStatusLabel, useSync } from '../SyncContext'

type Props = {
  onOpenSettings: () => void
}

export function SyncChip({ onOpenSettings }: Props) {
  const { status, user } = useSync()
  const label = syncStatusLabel(status)
  return (
    <button
      type="button"
      className={`sync-chip status-${status}`}
      aria-label={user ? `${label}. ${user.email}` : `${label}. Open account settings`}
      onClick={onOpenSettings}
    >
      <span className={`sync-dot status-${status}`} aria-hidden="true" />
      {label}
    </button>
  )
}
