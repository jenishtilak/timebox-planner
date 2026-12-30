import { useRef, useState, type ChangeEvent } from 'react'
import { usePlanner } from '../PlannerContext'
import { requestReminderPermission } from '../reminders'
import { downloadBackup } from '../storage'
import { formatHourChoice, hourOptions } from '../time'
import type { ThemePreference } from '../types'

type Props = {
  onClose: () => void
  onNotice: (message: string) => void
}

export function SettingsSheet({ onClose, onNotice }: Props) {
  const { data, updateSettings, replaceData } = usePlanner()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState('')
  const startChoices = hourOptions(0, 22)
  const endChoices = hourOptions(1, 24)

  async function onReminders(enabled: boolean) {
    if (!enabled) {
      updateSettings({ remindersEnabled: false })
      return
    }
    const permission = await requestReminderPermission()
    if (permission === 'granted') {
      updateSettings({ remindersEnabled: true })
      onNotice('Reminders are on. They fire while Timebox is open or recently active.')
      return
    }
    updateSettings({ remindersEnabled: permission !== 'unsupported' })
    if (permission === 'denied') onNotice('Notifications are blocked. Timebox will still show an in-app reminder.')
    if (permission === 'unsupported') onNotice('This browser cannot show system notifications. In-app reminders still work.')
    if (permission === 'default') updateSettings({ remindersEnabled: false })
  }

  async function onImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const raw = JSON.parse(await file.text()) as unknown
      if (!replaceData(raw)) {
        setImportError('That file is not a Timebox Planner backup.')
        return
      }
      setImportError('')
      onNotice('Backup imported.')
      onClose()
    } catch {
      setImportError('Could not read that JSON file.')
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-labelledby="settings-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="settings-title">Planner settings</h2>
          <button type="button" className="icon-btn" aria-label="Close settings" onClick={onClose}>
            ×
          </button>
        </div>
        <label className="field">
          <span>Theme</span>
          <select
            value={data.settings.theme}
            onChange={(event) => updateSettings({ theme: event.target.value as ThemePreference })}
          >
            <option value="system">Match device</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <div className="field-row">
          <label className="field">
            <span>Day starts</span>
            <select
              value={data.settings.dayStartMinutes}
              onChange={(event) => {
                const dayStartMinutes = Number(event.target.value)
                if (dayStartMinutes < data.settings.dayEndMinutes) updateSettings({ dayStartMinutes })
              }}
            >
              {startChoices.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatHourChoice(minutes)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Day ends</span>
            <select
              value={data.settings.dayEndMinutes}
              onChange={(event) => {
                const dayEndMinutes = Number(event.target.value)
                if (dayEndMinutes > data.settings.dayStartMinutes) updateSettings({ dayEndMinutes })
              }}
            >
              {endChoices.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes === 24 * 60 ? '12:00 AM' : formatHourChoice(minutes)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={data.settings.remindersEnabled}
            onChange={(event) => void onReminders(event.target.checked)}
          />
          <span>Remind me when a time box starts</span>
        </label>
        <p className="fine-print">
          Reminders use your browser’s notification permission. They work best while the planner is open or installed on
          your home screen.
        </p>
        <div className="sheet-actions stacked">
          <button type="button" className="ghost-btn" onClick={() => downloadBackup(data)}>
            Export backup
          </button>
          <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>
            Import backup
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(event) => void onImport(event)} />
        </div>
        {importError ? <p className="error-text">{importError}</p> : null}
        <p className="fine-print">Everything stays on this device. Export a JSON file whenever you want a spare copy.</p>
      </div>
    </div>
  )
}
