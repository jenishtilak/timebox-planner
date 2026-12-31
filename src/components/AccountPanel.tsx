import { useState } from 'react'
import { syncStatusLabel, useSync } from '../SyncContext'

export function AccountPanel() {
  const { user, status, authError, signIn, signOut, clearDevice } = useSync()
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-panel" aria-labelledby="account-title">
      <div className="panel-head">
        <h2 id="account-title">Account and sync</h2>
      </div>
      <p className="sync-line">
        <span className={`sync-dot status-${status}`} aria-hidden="true" />
        <span>{syncStatusLabel(status)}</span>
      </p>
      {user ? (
        <>
          <p className="panel-lead">Signed in as {user.email}. Planner data syncs across your devices. The NVIDIA key and proxy URL stay on this device.</p>
          <div className="sheet-actions stacked">
            <button type="button" className="ghost-btn" disabled={busy} onClick={() => void run(signOut)}>
              Sign out
            </button>
            {confirmClear ? (
              <button type="button" className="danger-btn" disabled={busy} onClick={() => void run(clearDevice)}>
                Yes, clear this device
              </button>
            ) : (
              <button type="button" className="ghost-btn" onClick={() => setConfirmClear(true)}>
                Clear this device
              </button>
            )}
          </div>
          <p className="fine-print">Sign out keeps the planner on this device. Clear this device signs out and removes the local copy. Cloud data stays until you change it from another signed-in device.</p>
        </>
      ) : (
        <>
          <p className="panel-lead">Sign in with Google to sync this planner. It stays optional, and the app keeps working offline without an account.</p>
          <button type="button" className="primary-btn" disabled={busy} onClick={() => void run(signIn)}>
            Sign in with Google
          </button>
          {confirmClear ? (
            <button type="button" className="danger-btn" disabled={busy} onClick={() => void run(clearDevice)}>
              Yes, clear this device
            </button>
          ) : (
            <button type="button" className="ghost-btn" onClick={() => setConfirmClear(true)}>
              Clear this device
            </button>
          )}
        </>
      )}
      {authError ? <p className="error-text">{authError}</p> : null}
    </section>
  )
}
