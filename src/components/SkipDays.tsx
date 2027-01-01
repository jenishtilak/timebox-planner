import { Popover } from './PlannerMenu'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../PlannerContext'
import { isDateKey, SKIP_LABELS, skipDayInfo } from '../skipDays'
import { addDays, formatDayLabel, todayKey } from '../time'
import type { PlannerData, SkipReason, Trip } from '../types'

export function SkipDaysPanel() {
  const { data, date, updateSettings } = usePlanner()
  const [from, setFrom] = useState(date)
  const [to, setTo] = useState(date)
  const [reason, setReason] = useState<SkipReason>('sick')
  const [error, setError] = useState('')
  const today = todayKey()

  const mark = () => {
    if (!isDateKey(from) || !isDateKey(to) || to < from) {
      setError('Choose a valid date range.')
      return
    }
    const next = { ...data.settings.skipDays }
    let count = 0
    for (let d = from; d <= to; d = addDays(d, 1)) {
      count++
      if (count > 366) {
        setError('Choose a range of one year or less.')
        return
      }
      next[d] = reason
    }
    setError('')
    updateSettings({ skipDays: next })
  }
  const remove = (day: string) => {
    const next = { ...data.settings.skipDays }
    delete next[day]
    updateSettings({ skipDays: next })
  }
  const manual = Object.entries(data.settings.skipDays ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const trips = (data.trips?.items ?? []).filter((t) => t.status !== 'cancelled' && (t.endDate >= today || (t.startDate <= date && date <= t.endDate)))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))

  return (
    <div className="skip-days">
      <p className="panel-lead">Skip days are left out of AI planning, rescheduling and missed counts. Trip days are skipped automatically.</p>
      <div className="skip-days-fields">
        <label className="field"><span>From</span>
          <input type="date" aria-label="Skip from" value={from} onChange={(e) => {
            const value = e.target.value
            setFrom(value)
            if (!to || to < value || to === from) setTo(value)
          }} />
        </label>
        <label className="field"><span>To</span>
          <input type="date" aria-label="Skip to" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="field"><span>Reason</span>
          <select aria-label="Skip reason" value={reason} onChange={(e) => setReason(e.target.value as SkipReason)}>
            {(Object.keys(SKIP_LABELS) as SkipReason[]).map((r) => <option key={r} value={r}>{SKIP_LABELS[r]}</option>)}
          </select>
        </label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button type="button" className="primary-btn" onClick={mark}>Mark as skip day</button>
      {manual.length || trips.length ? (
        <ul className="skip-days-list">
          {manual.map(([day, r]) => (
            <li key={day} data-skip-date={day}>
              <span><strong>{formatDayLabel(day)} {day.slice(0, 4)}</strong> · {SKIP_LABELS[r]}</span>
              <button type="button" className="text-btn" aria-label={'Remove skip day ' + day} onClick={() => remove(day)}>Remove</button>
            </li>
          ))}
          {trips.map((t) => (
            <li key={t.id}>
              <span><strong>{formatDayLabel(t.startDate)}{t.endDate !== t.startDate ? ' – ' + formatDayLabel(t.endDate) : ''}</strong> · Travel: {t.title} (automatic)</span>
            </li>
          ))}
        </ul>
      ) : <p className="fine-print">No skip days marked.</p>}
    </div>
  )
}

export function SkipDaysSettings() {
  return (
    <section className="skip-days-settings" aria-labelledby="settings-skip-days">
      <h3 id="settings-skip-days">Skip days</h3>
      <SkipDaysPanel />
    </section>
  )
}

export function DaySkipMenu() {
  const { data, date, updateSettings } = usePlanner()
  const [open, setOpen] = useState(false)
  const [manage, setManage] = useState(false)
  const info = skipDayInfo(data, date)
  const manual = data.settings.skipDays?.[date]
  const set = (reason: SkipReason | null) => {
    const next = { ...data.settings.skipDays }
    if (reason) next[date] = reason
    else delete next[date]
    updateSettings({ skipDays: next })
    setOpen(false)
  }
  return (
    <>
      {info ? <span className="day-skip-status" title={info.label}>Skip day · {info.label}</span> : null}
      <Popover label="Day menu" open={open} setOpen={setOpen} trigger={<><span aria-hidden="true">⋯</span></>} className="day-menu-trigger">
        <p className="planner-menu-label">Skip days · {formatDayLabel(date)}</p>
        {(Object.keys(SKIP_LABELS) as SkipReason[]).map((r) => (
          <button key={r} type="button" role="menuitemradio" aria-checked={manual === r} onClick={() => set(r)}>
            Skip this day: {SKIP_LABELS[r]}{manual === r ? ' ✓' : ''}
          </button>
        ))}
        {manual ? <button type="button" role="menuitem" onClick={() => set(null)}>Remove skip day</button> : null}
        {info?.trip ? <p className="planner-menu-note">{info.label}. Change or cancel the trip in Travel to restore this day.</p> : null}
        <button type="button" role="menuitem" onClick={() => { setOpen(false); setManage(true) }}>Manage skip days…</button>
      </Popover>
      {manage ? createPortal(
        <div className="sheet-backdrop" onClick={() => setManage(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="day-skip-title" onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Escape') setManage(false) }}>
            <div className="sheet-head">
              <h2 id="day-skip-title">Skip days</h2>
              <button type="button" className="icon-btn" aria-label="Close skip days" onClick={() => setManage(false)}>×</button>
            </div>
            <SkipDaysPanel />
          </div>
        </div>, document.body) : null}
    </>
  )
}

export function TripSkipWarning({ data, trip }: { data: PlannerData; trip: Pick<Trip, 'startDate' | 'endDate'> | undefined }) {
  if (!trip) return null
  const days = Object.entries(data.settings.skipDays ?? {})
    .filter(([d]) => d >= trip.startDate && d <= trip.endDate)
    .sort(([a], [b]) => a.localeCompare(b))
  if (!days.length) return null
  return (
    <p className="trip-skip-warning" role="status">
      <strong>This trip overlaps {days.length === 1 ? 'a skip day' : days.length + ' skip days'}: </strong>
      {days.map(([d, r]) => formatDayLabel(d) + ' (' + SKIP_LABELS[r] + ')').join(', ')}.
      {' '}You can still plan and save this trip.
    </p>
  )
}
