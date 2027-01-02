import { OrphanLinks } from './OrphanLinks'
import { RecoverySettings } from './RecoverySettings'
import { takeSnapshot } from '../snapshots'
import { PrioritySlotSettingsPanel } from './PriorityRank'
import { SkipDaysSettings } from './SkipDays'
import { PlacesSettings } from './Places'
import { CapacityEditor } from './CapacityEditor'
import { useRef, useState, type ChangeEvent } from 'react'
import { checkForAppUpdate } from '../appUpdates'
import { CLIENT_VERSION } from '../clientGuard'
import { usePlanner } from '../PlannerContext'
import { requestReminderPermission } from '../reminders'
import { downloadBackup } from '../storage'
import { AccountPanel } from './AccountPanel'
import { DEFAULT_NVIDIA_PROXY_URL } from '../nvidia'
import { DEFAULT_NVIDIA_MODEL, formatHourChoice, formatMinutes, hourOptions } from '../time'
import type { BlockColor, ThemePreference } from '../types'
import { CATEGORY_PALETTE, categoryColorSpec } from '../categoryColors'

type Props = {
  onClose: () => void
  onNotice: (message: string) => void
}

export function SettingsSheet({ onClose, onNotice }: Props) {
  const { data, nvidiaKey, setNvidiaKey, updateSettings, replaceData, addCategory, updateCategoryColor, deleteCategory } = usePlanner()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState('')
  const [keyDraft, setKeyDraft] = useState(nvidiaKey)
  const [categoryName, setCategoryName] = useState('')
  const [categoryColor, setCategoryColor] = useState<BlockColor>('sage')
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

  async function onPlanReminder(enabled: boolean) {
    if (!enabled) {
      updateSettings({ planReminderEnabled: false })
      return
    }
    const permission = await requestReminderPermission()
    updateSettings({ planReminderEnabled: permission === 'granted' || permission === 'unsupported' ? true : permission !== 'denied' })
    if (permission === 'denied') onNotice('Notifications are blocked, so the daily plan reminder cannot appear.')
  }

  async function onImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const raw = JSON.parse(await file.text()) as unknown
      await takeSnapshot(data, 'Before importing a backup')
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
        <AccountPanel />
        <PlacesSettings />
        <SkipDaysSettings />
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
        <PrioritySlotSettingsPanel />
        <div className="settings-capacity">
          <h3>Default monthly capacity</h3>
          <CapacityEditor initial={data.settings.monthlyCapacity} />
        </div>
        <div className="settings-capacity">
          <h3>Default weekly capacity</h3>
          <CapacityEditor period="week" initial={data.settings.weeklyCapacity} />
        </div>
        <label className="field">
          <span>Focus length</span>
          <select
            value={data.settings.focusMinutes}
            onChange={(event) => updateSettings({ focusMinutes: Number(event.target.value) })}
          >
            {[15, 25, 45, 50].map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} minutes
              </option>
            ))}
          </select>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={data.settings.remindersEnabled}
            onChange={(event) => void onReminders(event.target.checked)}
          />
          <span>Remind me when a time box starts</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={data.settings.planReminderEnabled}
            onChange={(event) => void onPlanReminder(event.target.checked)}
          />
          <span>Remind me to plan the day</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={data.settings.autoRescheduleMissed === true}
            onChange={(event) => updateSettings({ autoRescheduleMissed: event.target.checked })}
          />
          <span>Auto-reschedule missed boxes</span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={data.settings.autoAddPriorities !== false}
            onChange={(event) => updateSettings({ autoAddPriorities: event.target.checked })}
          />
          <span>Auto-add priorities from goals</span>
        </label>
        <label className="field">
          <span>Plan reminder time</span>
          <select
            value={data.settings.planReminderMinutes}
            onChange={(event) => updateSettings({ planReminderMinutes: Number(event.target.value) })}
          >
            {hourOptions(5, 21).map((minutes) => (
              <option key={minutes} value={minutes}>
                {formatMinutes(minutes)}
              </option>
            ))}
          </select>
        </label>
        <div className="ai-status" role="status">
          <span className="ai-status-dot" aria-hidden="true" />
          <div>
            <strong>AI is ready</strong>
            <p>The Nemotron helper works out of the box through the planner&rsquo;s own relay. You do not need an API key.</p>
          </div>
        </div>
        <label className="field">
          <span>Nemotron model id</span>
          <input
            value={data.settings.nvidiaModel}
            aria-label="Nemotron model id"
            onChange={(event) => updateSettings({ nvidiaModel: event.target.value })}
          />
        </label>
        <label className="field">
          <span>AI proxy URL</span>
          <input
            value={data.settings.nvidiaProxyUrl}
            placeholder={DEFAULT_NVIDIA_PROXY_URL}
            aria-label="AI proxy URL"
            onChange={(event) => updateSettings({ nvidiaProxyUrl: event.target.value })}
          />
        </label>
        <details className="ai-advanced">
          <summary>Optional: use your own NVIDIA key</summary>
          <label className="field">
            <span>NVIDIA API key (optional)</span>
            <input
              type="password"
              value={keyDraft}
              autoComplete="off"
              placeholder="Not needed"
              aria-label="NVIDIA API key (optional)"
              onChange={(event) => setKeyDraft(event.target.value)}
              onBlur={() => setNvidiaKey(keyDraft)}
            />
          </label>
          <p className="fine-print">
            Leave this empty to use the built-in relay. Type <code>mock</code> to see sample suggestions without calling
            the model.
          </p>
        </details>
        <p className="fine-print">
          Leave the proxy URL empty to use the built-in relay. Default model: {DEFAULT_NVIDIA_MODEL}. Any NVIDIA key stays
          on this device and is not included in backups.
        </p>
        <div className="panel-head">
          <h2>Categories</h2>
        </div>
        <ul className="stat-list">
          {data.categories.map((category) => {
            const spec = categoryColorSpec(category.color, category.name)
            return (
              <li key={category.id} className="settings-category-row">
                <span className="category-dot" style={{ backgroundColor: spec.accent }} />
                <span className="settings-category-name">{category.name}</span>
                <select
                  aria-label={'Colour for ' + category.name}
                  value={spec.key}
                  onChange={(e) => updateCategoryColor(category.id, e.target.value as BlockColor)}
                >
                  {CATEGORY_PALETTE.map((c) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
                <button type="button" className="text-btn" onClick={() => deleteCategory(category.id)}>
                  Remove
                </button>
              </li>
            )
          })}
        </ul>
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault()
            addCategory(categoryName, categoryColor)
            setCategoryName('')
          }}
        >
          <input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="Add a category" aria-label="Add a category" />
          <select value={categoryColor} aria-label="Category color" onChange={(event) => setCategoryColor(event.target.value as BlockColor)}>
            {CATEGORY_PALETTE.map((c) => (
              <option key={c.key} value={c.key}>{c.label}</option>
            ))}
          </select>
          <button type="submit" className="primary-btn">
            Add
          </button>
        </form>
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
        <RecoverySettings />
        <OrphanLinks />
        <div className="sheet-actions" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
          <span className="fine-print">App version: <strong>v{CLIENT_VERSION}</strong></span>
          <button
            type="button"
            className="text-btn"
            onClick={async (e) => {
              const btn = e.currentTarget
              btn.textContent = 'Checking…'
              const res = await checkForAppUpdate()
              btn.textContent = res === 'updated' ? 'Update ready — tap Reload' : res === 'current' ? 'Up to date (v' + CLIENT_VERSION + ')' : 'Check for update'
            }}
          >
            Check for update
          </button>
        </div>
        <p className="fine-print">Planner data stays on this device, and syncs to your account when you are signed in. Export a JSON file whenever you want a spare copy. The NVIDIA key and proxy URL are never uploaded.</p>
      </div>
    </div>
  )
}
