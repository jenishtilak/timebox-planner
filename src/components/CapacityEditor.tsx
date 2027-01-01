import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import type { MonthCapacity } from '../types'

export function CapacityEditor({ month, initial, onDone }: {
  /** Month key for a month override; omitted for the Settings default. */
  month?: string
  initial?: MonthCapacity
  onDone?: () => void
}) {
  const { data, setMonthCapacity, updateSettings } = usePlanner()
  const [hours, setHours] = useState(initial && !initial.useDefault ? String(initial.hours) : '')
  const [split, setSplit] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initial && !initial.useDefault ? initial.categories ?? {} : {}).map(([k, v]) => [k, String(v)])),
  )
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const id = month ? 'capacity-' + month : 'capacity-default'

  function save() {
    setError('')
    setSaved(false)
    const categories: Record<string, number> = {}
    const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 744
    for (const c of data.categories) {
      const raw = (split[c.id] ?? '').trim()
      if (!raw) continue
      const n = Number(raw)
      if (!valid(n)) {
        setError('Enter category hours between 0 and 744.')
        return
      }
      categories[c.id] = n
    }
    const sum = Object.values(categories).reduce((a, b) => a + b, 0)
    let next: MonthCapacity | null = null
    if (hours.trim() || Object.keys(categories).length) {
      const total = hours.trim() ? Number(hours) : sum
      if (!valid(total)) {
        setError('Enter monthly hours between 0 and 744.')
        return
      }
      if (sum > total + 0.001) {
        setError('The category split adds up to ' + Math.round(sum * 100) / 100 + 'h, more than ' + total + 'h.')
        return
      }
      next = { hours: total, ...(Object.keys(categories).length ? { categories } : {}), updatedAt: Date.now() }
    }
    if (month) setMonthCapacity(month, next)
    else updateSettings({ monthlyCapacity: next ?? { hours: 0, useDefault: true, updatedAt: Date.now() } })
    setSaved(true)
    onDone?.()
  }

  return (
    <form className="capacity-editor" onSubmit={(e) => { e.preventDefault(); save() }}>
      <label className="field" htmlFor={id}>
        <span>{month ? 'Hours I can dedicate this month' : 'Hours I can dedicate per month'}</span>
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          max={744}
          step="any"
          value={hours}
          placeholder={month && data.settings.monthlyCapacity && !data.settings.monthlyCapacity.useDefault ? 'Default: ' + data.settings.monthlyCapacity.hours + ' h' : 'No limit'}
          onChange={(e) => { setHours(e.target.value); setSaved(false) }}
        />
      </label>
      <p className="fine-print">
        {month ? 'Leave empty to use your default from Settings.' : 'Default for every month without its own setting. Leave empty for no limit.'} Habits do not count against these hours.
      </p>
      <details open={Object.keys(initial?.categories ?? {}).length > 0 || undefined}>
        <summary>Split by category (optional)</summary>
        <div className="capacity-split">
          {data.categories.map((c) => (
            <label className="field" key={c.id}>
              <span>{c.name} (hours)</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={744}
                step="any"
                value={split[c.id] ?? ''}
                placeholder="—"
                onChange={(e) => { setSplit({ ...split, [c.id]: e.target.value }); setSaved(false) }}
              />
            </label>
          ))}
        </div>
      </details>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      <div className="capacity-actions">
        <button type="submit" className="primary-btn">Save hours</button>
        {onDone ? <button type="button" className="ghost-btn" onClick={onDone}>Cancel</button> : null}
        {month && data.months[month]?.capacity && !data.months[month]?.capacity?.useDefault ? (
          <button type="button" className="text-btn" onClick={() => { setMonthCapacity(month, null); onDone?.() }}>Use default</button>
        ) : null}
        {saved ? <span className="fine-print" role="status">Saved</span> : null}
      </div>
    </form>
  )
}
