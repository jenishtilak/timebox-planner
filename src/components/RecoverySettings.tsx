import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../PlannerContext'
import { listSnapshots, snapshotFailure, subscribeSnapshots, takeSnapshot, type Snapshot } from '../snapshots'
import { isClientBlocked, subscribeClient } from '../clientGuard'
import { canonical, itemTitle, restoreDiff, restorePreviewData, trashItems, TRASH_MS } from '../recovery'
import { sanitizePlanner } from '../storage'
import type { PlannerData } from '../types'
import '../v26.css'

const LABELS: Record<string, string> = {
  goal: 'Goal', dump: 'Brain dump', priority: 'Priority', block: 'Time box',
  habit: 'Habit', category: 'Category', recurring: 'Repeating box', place: 'Place', trip: 'Trip',
}

function when(at: number) {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function where(container: string) {
  const i = container.indexOf(':')
  if (i < 0) return LABELS[container] ?? ''
  const kind = container.slice(0, i)
  return kind.charAt(0).toUpperCase() + kind.slice(1) + ' ' + container.slice(i + 1)
}

export function RecoverySettings() {
  const { data, restoreMissing } = usePlanner()
  const [open, setOpen] = useState(false)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const failure = useSyncExternalStore(subscribeSnapshots, snapshotFailure, snapshotFailure)
  const trash = trashItems(data)

  useEffect(() => {
    if (!open) return
    let active = true
    const load = () => { void listSnapshots().then((list) => { if (active) setSnapshots(list) }) }
    load()
    const off = subscribeSnapshots(load)
    return () => { active = false; off() }
  }, [open])

  const snapshot = snapshots.find((s) => s.id === selectedId)
  const previous = useMemo<PlannerData | null>(() => snapshot ? sanitizePlanner(snapshot.data, false) : null, [snapshot])
  const diff = useMemo(() => previous ? restoreDiff(data, previous) : null, [data, previous])

  function choose(s: Snapshot) {
    setSelectedId(s.id)
    setMessage('')
    const parsed = sanitizePlanner(s.data, false)
    setSelected(new Set(parsed ? restoreDiff(data, parsed).missing.map((e) => e.key) : []))
  }

  async function restore() {
    if (!diff) return
    const entries = diff.missing.filter((e) => selected.has(e.key))
    if (!entries.length) return
    setBusy(true)
    try {
      await restoreMissing(entries)
      setMessage('Restored ' + entries.length + ' item' + (entries.length === 1 ? '' : 's') + '. Existing items were kept unchanged.')
      setSelected(new Set())
    } finally {
      setBusy(false)
    }
  }

  const settingsDiffer = previous && canonical({ ...previous.settings, nvidiaProxyUrl: '' }) !== canonical({ ...data.settings, nvidiaProxyUrl: '' })
  const enabled = previous ? restorePreviewData(data, previous, selected) !== data : false

  return (
    <>
      <section className="recovery-section" aria-label="Restore previous version">
        <button type="button" className="ghost-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          Restore previous version
        </button>
        {failure ? <p className="error-text" role="alert">Recovery snapshot warning: {failure}</p> : null}
        {open ? (
          <>
            <p className="fine-print">This device keeps the latest 30 snapshots and a daily snapshot for 14 days. Restoring adds missing items and never overwrites or removes current ones.</p>
            {snapshots.length === 0 ? <p className="fine-print">No previous versions yet.</p> : (
              <ul className="recovery-list" aria-label="Previous versions">
                {snapshots.map((s) => (
                  <li key={s.id}>
                    <button type="button" className="recovery-select" aria-pressed={selectedId === s.id} onClick={() => choose(s)}>
                      <strong>{when(s.at)}</strong><br />
                      <span>{s.reason}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {diff ? (
              <div className="recovery-diff" aria-label="Restore preview">
                <h3>Changes from this version</h3>
                <p>{diff.missing.length} missing · {diff.changed.length} changed since this version{settingsDiffer ? ' · settings differ' : ''}</p>
                {diff.missing.map((entry) => (
                  <label className="recovery-diff-row" key={entry.key}>
                    <input type="checkbox" checked={selected.has(entry.key)} onChange={() => setSelected((old) => {
                      const next = new Set(old)
                      if (next.has(entry.key)) next.delete(entry.key); else next.add(entry.key)
                      return next
                    })} />
                    <span>Restore: {LABELS[entry.group]} — {itemTitle(entry)} <small>({where(entry.container)})</small></span>
                  </label>
                ))}
                {diff.changed.slice(0, 50).map(({ current, previous: old }) => (
                  <div className="recovery-diff-row" key={current.key}>
                    <span>Keep current: {itemTitle(current)} <small>({where(current.container)})</small>
                      {itemTitle(current) !== itemTitle(old) || current.container !== old.container
                        ? <><br /><small>Previously: {itemTitle(old)} ({where(old.container)})</small></>
                        : <><br /><small>Other details in this item have changed.</small></>}
                    </span>
                  </div>
                ))}
                {diff.changed.length > 50 ? <p className="fine-print">{diff.changed.length - 50} more changed items will also be kept as they are now.</p> : null}
                <button type="button" className="primary-btn" disabled={busy || !enabled} onClick={() => void restore()}>
                  Merge and restore {diff.missing.filter((e) => selected.has(e.key)).length} missing item{diff.missing.filter((e) => selected.has(e.key)).length === 1 ? '' : 's'}
                </button>
              </div>
            ) : null}
            {message ? <p role="status">{message}</p> : null}
          </>
        ) : null}
      </section>

      <section className="recovery-section" aria-label="Trash">
        <details>
          <summary>Trash ({trash.length})</summary>
          <p className="fine-print">Deleted items can be restored for 30 days.</p>
          {trash.length === 0 ? <p className="fine-print">Trash is empty.</p> : (
            <ul className="recovery-list">
              {trash.map((marker) => marker.entry ? (
                <li key={marker.key}>
                  <span><strong>{itemTitle(marker.entry)}</strong><br />
                    <small>{LABELS[marker.entry.group]} · {where(marker.entry.container)} · {Math.min(30, Math.max(1, Math.ceil((marker.at + TRASH_MS - Date.now()) / 86400000)))} days left</small>
                  </span>
                  <button type="button" className="ghost-btn" aria-label={'Restore ' + itemTitle(marker.entry) + ' from trash'}
                    onClick={() => void restoreMissing([marker.entry!])}>Restore</button>
                </li>
              ) : null)}
            </ul>
          )}
        </details>
      </section>
    </>
  )
}

export function StaleClientGuard() {
  const blocked = useSyncExternalStore(subscribeClient, isClientBlocked, isClientBlocked)
  const { data } = usePlanner()
  if (!blocked) return null
  return createPortal(
    <div className="stale-client" role="alertdialog" aria-modal="true" aria-labelledby="stale-client-title">
      <div>
        <h2 id="stale-client-title">Reload to continue</h2>
        <p>A newer version of Timebox Planner is open. This tab has stopped saving changes to protect your plans.</p>
        <button type="button" className="primary-btn" onClick={() => {
          void takeSnapshot(data, 'Before reloading an outdated tab').finally(async () => {
            try {
              const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : []
              for (const r of regs) r.waiting?.postMessage({ type: 'SKIP_WAITING' })
              await new Promise((res) => window.setTimeout(res, 250))
            } catch { /* ignore */ }
            window.location.reload()
          })
        }}>Reload</button>
      </div>
    </div>,
    document.body,
  )
}
