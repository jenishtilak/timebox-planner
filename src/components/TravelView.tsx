import { durationLabel, endOfJourney, lastJourneyDay, MAX_JOURNEY_MINUTES } from '../journeys'
import { defaultTripPlace, journeyDuration, locationAt, returnPlace, tripRouteLabel } from '../tripLocation'
import { AiTweakChat } from './AiTweakChat'
import { groupItems, ungroup } from '../aiTweak'
import { TripSkipWarning } from './SkipDays'
import { PlaceChip, TravelPlaceField } from './Places'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { planTrip } from '../aiTripPlan'
import { allGoals } from '../capacity'
import { usePlanner } from '../PlannerContext'
import { addDays, formatDayLabel, formatMinutes, todayKey, uid } from '../time'
import { validDate, applyTripPlan, deleteTrip, saveTripWithJourneys, setTripStatus, goalPortable, habitPortable, nearestSlot, tripDates, tripOn, upsertTrip } from '../trips'
import type { Trip, TripItem, TripPlan, TripStatus } from '../types'
import './travel.css'

const STATUS: Record<TripStatus, string> = { planned: 'Planned', booked: 'Booked', completed: 'Completed', cancelled: 'Cancelled' }
const KIND: Record<TripItem['kind'], string> = { travel: 'Travel', meeting: 'Meeting', visit: 'Visit', free: 'Free time', meal: 'Meal', habit: 'Habit' }
const parseInputTime = (value: string): number | undefined => {
  if (!value) return undefined
  const [h, m] = value.split(':').map(Number)
  return h! * 60 + m!
}
const itineraryEnd = (i: TripItem) => {
  if (i.startMinutes + i.durationMinutes <= 1440) return formatMinutes(i.startMinutes + i.durationMinutes)
  const end = endOfJourney(i.date, i.startMinutes, i.durationMinutes)
  return formatDayLabel(end.date) + ', ' + formatMinutes(end.startMinutes) + ' (' + durationLabel(i.durationMinutes) + ' total)'
}
function ArrivalNote({ date, start, duration, kind }: { date: string; start?: number; duration: number; kind: 'outbound' | 'return' }) {
  if (!validDate(date) || start === undefined || !Number.isInteger(start) || !Number.isInteger(duration) || duration <= 0 || duration > MAX_JOURNEY_MINUTES || start + duration <= 1440) return null
  const end = endOfJourney(date, start, duration)
  return <p className="fine-print trip-arrival" data-journey-arrival={kind}>{kind === 'return' ? 'Return arrives ' : 'Arrives '}{formatDayLabel(end.date)} at {formatMinutes(end.startMinutes)}. Linked travel boxes will span each day.</p>
}

const time = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')

export function TravelView() {
  const { data, date, nvidiaKey, updateTravelData, openDay } = usePlanner()
  const [editing, setEditing] = useState<Trip | null>(null)
  const [preview, setPreview] = useState<{ tripId: string; plan: TripPlan } | null>(null)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState<'upcoming' | 'all'>('upcoming')
  const [deleting, setDeleting] = useState('')
  const goals = allGoals(data)
  const today = todayKey()

  const newTrip = () => {
    const start = date > today ? date : addDays(today, 3)
    setError('')
    const carriedId = locationAt(data, start)
    const carried = carriedId ? data.places?.items.find((p) => p.id === carriedId)?.name : undefined
    setEditing({
      id: uid(), title: '', journeys: true, departureMinutes: Math.min(Math.max(data.settings.dayStartMinutes, 8 * 60), 23 * 60),
      from: carried || defaultTripPlace(data),
      to: '', startDate: start, endDate: addDays(start, 1), purpose: '', goalIds: [], notes: '', status: 'planned', updatedAt: Date.now(),
    })
  }
  const newTripRef = useRef(newTrip)
  newTripRef.current = newTrip
  useEffect(() => {
    const handler = () => newTripRef.current()
    window.addEventListener('timebox-add-trip', handler)
    return () => window.removeEventListener('timebox-add-trip', handler)
  }, [])

  const trips = [...(data.trips?.items ?? [])]
    .filter((t) => filter === 'all' || (t.endDate >= today && t.status !== 'cancelled' && t.status !== 'completed'))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))

  async function generate(trip: Trip) {
    if (busy) return
    setBusy(trip.id)
    setError('')
    setMessage('')
    try {
      const plan = await planTrip(data, trip, nvidiaKey)
      setExcluded(new Set())
      setPreview({ tripId: trip.id, plan })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not plan this trip. Try again.')
    } finally {
      setBusy('')
    }
  }

  const generateRef = useRef(generate)
  generateRef.current = generate
  useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      const trip = data.trips?.items.find((t) => t.id === id)
      if (trip) void generateRef.current(trip)
    }
    window.addEventListener('timebox-plan-trip', handler)
    return () => window.removeEventListener('timebox-plan-trip', handler)
  }, [data.trips])

  function editTrip(trip: Trip) {
    setError('')
    const legacy = trip.journeys ? [] : (trip.plan?.itinerary ?? [])
    const legacyOut = legacy.find((i) => i.kind === 'travel' && i.date === trip.startDate &&
      i.from?.toLowerCase() === trip.from.toLowerCase() && i.to?.toLowerCase() === trip.to.toLowerCase())
    const legacyReturn = legacy.find((i) => i.kind === 'travel' &&
      i.from?.toLowerCase() === trip.to.toLowerCase() && i.to?.toLowerCase() === trip.from.toLowerCase())
    setEditing({
      ...trip, goalIds: [...trip.goalIds],
      departureMinutes: trip.departureMinutes ?? legacyOut?.startMinutes ?? Math.max(data.settings.dayStartMinutes, 8 * 60),
      ...(legacyOut ? { journeyMinutes: legacyOut.durationMinutes } : {}),
      ...(legacyReturn ? { returnTrip: {
        date: legacyReturn.date > trip.startDate || legacyReturn.date === trip.endDate ? legacyReturn.date : trip.endDate,
        startMinutes: legacyReturn.startMinutes, minutes: legacyReturn.durationMinutes,
      } } : {}),
    })
  }

  function saveTrip(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    const trip = { ...editing, title: editing.title.trim(), from: editing.from.trim(), to: editing.to.trim(), purpose: editing.purpose.trim(), notes: editing.notes.trim() }
    if (!trip.title || !trip.from || !trip.to) { setError('Enter a title, starting place and destination.'); return }
    if (trip.from.toLowerCase() === trip.to.toLowerCase()) { setError('The starting place and destination must be different.'); return }
    const validDuration = (n: number) => Number.isInteger(n) && n > 0 && n <= MAX_JOURNEY_MINUTES
    if (validDate(trip.startDate) && Number.isInteger(trip.departureMinutes)) {
      const outDuration = trip.journeyMinutes ?? journeyDuration(data, trip.from, trip.to)
      if (validDuration(outDuration)) {
        const last = lastJourneyDay(trip.startDate, trip.departureMinutes!, outDuration)
        if (!trip.returnTrip && last > trip.endDate) trip.endDate = last
      }
    }
    if (trip.returnTrip && validDate(trip.returnTrip.date)) {
      const b = trip.returnTrip
      const backDuration = b.minutes ?? journeyDuration(data, trip.to, returnPlace(trip))
      if (validDuration(backDuration) && Number.isInteger(b.startMinutes) && b.startMinutes + backDuration > 1440) {
        trip.endDate = lastJourneyDay(b.date, b.startMinutes, backDuration)
      }
    }
    if (!trip.startDate || !trip.endDate || trip.endDate < trip.startDate) { setError('The end date must be on or after the start date.'); return }
    if (tripDates(trip).length === 0 || addDays(trip.startDate, tripDates(trip).length - 1) < trip.endDate) { setError('Choose a trip of up to 60 days.'); return }
    if (trip.departureMinutes === undefined || !Number.isInteger(trip.departureMinutes)) { setError('Enter a departure time.'); return }
    const result = saveTripWithJourneys(data, trip)
    if (result.error !== undefined || !result.data) { setError(result.error ?? 'Could not save this trip.'); return }
    updateTravelData((current) => {
      const saved = saveTripWithJourneys(current, trip)
      return saved.data ?? current
    }, 'Trip saved')
    setEditing(null)
    setError('')
  }

  function setPortable(kind: 'goal' | 'habit', id: string, value: boolean) {
    updateTravelData((current) => {
      if (kind === 'habit') return { ...current, habits: current.habits.map((h) => h.id === id ? { ...h, portable: value, updatedAt: Date.now() } : h) }
      const mapPages = <P extends { goals: import('../types').GoalItem[] }>(pages: Record<string, P>): Record<string, P> =>
        Object.fromEntries(Object.entries(pages).map(([k, p]) => [k, p.goals.some((g) => g.id === id) ? { ...p, goals: p.goals.map((g) => g.id === id ? { ...g, portable: value } : g) } : p]))
      return { ...current, years: mapPages(current.years), months: mapPages(current.months), weeks: mapPages(current.weeks) }
    })
  }

  const toggle = (id: string) => setExcluded((old) => {
    const next = new Set(old)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  function applyPreview() {
    if (!preview) return
    const plan: TripPlan = {
      itinerary: preview.plan.itinerary.filter((i) => !excluded.has(i.id)),
      prep: preview.plan.prep.filter((i) => !excluded.has(i.id)),
      packing: preview.plan.packing.filter((i) => !excluded.has(i.id)),
    }
    try {
      const result = applyTripPlan(data, preview.tripId, plan)
      updateTravelData((current) => applyTripPlan(current, preview.tripId, plan).data, 'Trip plan applied')
      setMessage('Trip added to your planner: ' + result.boxes + ' time box' + (result.boxes === 1 ? '' : 'es') +
        (result.dumps ? ', ' + result.dumps + ' brain dump item' + (result.dumps === 1 ? '' : 's') : '') +
        (result.moved ? '. ' + result.moved + ' item' + (result.moved === 1 ? ' was' : 's were') + ' moved around existing time boxes.' : '.'))
      setPreview(null)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply this trip plan.')
    }
  }

  const portableTrip: Trip = trips[0] ?? tripOn(data, date) ?? {
    id: '', title: '', from: '', to: '', startDate: today, endDate: today, purpose: '', goalIds: [], notes: '', status: 'planned', updatedAt: 0,
  }

  return (
    <div className="horizon-stack travel-layout">
      <section className="panel">
        <div className="panel-head travel-head">
          <h2>Trips</h2>
          <button type="button" className="primary-btn" onClick={newTrip}>Add trip</button>
        </div>
        <p className="panel-lead">Plan your journeys, packing and preparations. Trip days count as skip days, so AI timeboxing and rescheduling leave them free.</p>
        <div className="travel-actions" role="group" aria-label="Show trips">
          <button type="button" className={filter === 'upcoming' ? 'ghost-btn selected' : 'text-btn'} aria-pressed={filter === 'upcoming'} onClick={() => setFilter('upcoming')}>Upcoming</button>
          <button type="button" className={filter === 'all' ? 'ghost-btn selected' : 'text-btn'} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All trips</button>
        </div>
        {message ? <p className="fine-print" role="status">{message}</p> : null}
        {error && !editing && !preview ? <p className="form-error" role="alert">{error}</p> : null}
      </section>

      {trips.length === 0 ? (
        <section className="panel">
          <div className="empty-state">
            <strong>{filter === 'upcoming' ? 'No upcoming trips' : 'No trips yet'}</strong>
            <span>Add a trip, then let Nemotron draft your itinerary, packing list and preparation tasks.</span>
          </div>
        </section>
      ) : null}

      {trips.map((trip) => (
        <article className="panel trip-card" key={trip.id} aria-label={trip.title}>
          <div className="travel-head">
            <h3>{trip.title}</h3>
            <select aria-label={'Status of ' + trip.title} className={'trip-status status-' + trip.status} value={trip.status}
              onChange={(e) => {
                const status = e.target.value as TripStatus
                const result = setTripStatus(data, trip.id, status)
                if (result.error !== undefined) { setError(result.error); return }
                updateTravelData((current) => setTripStatus(current, trip.id, status).data ?? current)
              }}>
              {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="trip-route trip-places card-place-tags" data-trip-route aria-label={tripRouteLabel(trip)}>
            <PlaceChip data={data} name={trip.from} /><span aria-hidden="true">→</span><PlaceChip data={data} name={trip.to} />
            {trip.returnTrip ? <><span aria-hidden="true">→</span><PlaceChip data={data} name={returnPlace(trip)} /></> : null}
            
          </div>
          {trip.journeys ? <p className="fine-print">
            Depart {formatDayLabel(trip.startDate)}, {time(trip.departureMinutes ?? 0)}
            {trip.returnTrip
              ? ' · Return ' + formatDayLabel(trip.returnTrip.date) + ', ' + time(trip.returnTrip.startMinutes)
              : ' · One way; you remain at ' + trip.to}
          </p> : null}
          <p className="fine-print">
            {formatDayLabel(trip.startDate)}{trip.endDate !== trip.startDate ? ' – ' + formatDayLabel(trip.endDate) : ''}
            {' · '}{tripDates(trip).length} day{tripDates(trip).length === 1 ? '' : 's'}
          </p>
          <TripSkipWarning data={data} trip={trip} />
          {trip.purpose ? <p>{trip.purpose}</p> : null}
          {trip.goalIds.length ? (
            <div className="travel-actions">
              {trip.goalIds.map((id) => goals.get(id) ? <span className="place-chip" key={id}>{goals.get(id)!.text}</span> : null)}
            </div>
          ) : null}
          {trip.notes ? <p className="trip-notes">{trip.notes}</p> : null}
          <div className="travel-actions">
            {busy === trip.id ? <span className="fine-print" role="status">Planning trip…</span> : null}
            {!trip.journeys && trip.startDate > today && trip.status !== 'cancelled' && trip.status !== 'completed' &&
              !Object.values(data.days).some((day) => day.blocks.some((b) => b.tripId === trip.id && b.travel)) ? (
              <button type="button" className="ghost-btn" disabled={!!busy} aria-label={'Add travel boxes for ' + trip.title}
                onClick={() => editTrip(trip)}>Add travel boxes</button>
            ) : null}
            <button type="button" className="ghost-btn" disabled={!!busy} onClick={() => editTrip(trip)}>Edit</button>
            <button type="button" className="text-btn" disabled={!!busy} onClick={() => setDeleting(deleting === trip.id ? '' : trip.id)}>Delete</button>
          </div>
          {deleting === trip.id ? (
            <div className="trip-delete" role="group" aria-label="Delete trip">
              <p>Delete this trip? Completed items will stay in your planner.</p>
              <div className="travel-actions">
                <button type="button" className="danger-btn" onClick={() => { updateTravelData((d) => deleteTrip(d, trip.id, true), 'Trip deleted'); setDeleting('') }}>Delete trip and its plans</button>
                <button type="button" className="ghost-btn" onClick={() => { updateTravelData((d) => deleteTrip(d, trip.id, false), 'Trip deleted'); setDeleting('') }}>Delete trip, keep plans</button>
                <button type="button" className="text-btn" onClick={() => setDeleting('')}>Cancel</button>
              </div>
            </div>
          ) : null}
          {trip.plan ? (
            <div className="trip-saved">
              <details>
                <summary>Packing checklist ({trip.plan.packing.filter((p) => p.done).length}/{trip.plan.packing.length})</summary>
                <ul className="trip-list">
                  {trip.plan.packing.map((p) => (
                    <li key={p.id}>
                      <label className="trip-check">
                        <input type="checkbox" checked={p.done} onChange={(e) => {
                          const done = e.target.checked
                          updateTravelData((current) => {
                            const t = current.trips?.items.find((x) => x.id === trip.id)
                            if (!t?.plan) return current
                            return upsertTrip(current, { ...t, plan: { ...t.plan, packing: t.plan.packing.map((x) => x.id === p.id ? { ...x, done } : x) } })
                          })
                        }} />
                        <span className={p.done ? 'trip-packed' : undefined}>{p.text}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </details>
              <details>
                <summary>Itinerary and preparations</summary>
                {tripDates(trip).map((d) => {
                  const items = trip.plan!.itinerary.filter((i) => i.date === d)
                  if (!items.length) return null
                  return (
                    <div key={d} className="trip-day">
                      <button type="button" className="text-btn trip-day-open" onClick={() => openDay(d)}>{formatDayLabel(d)}</button>
                      <ul className="trip-list">
                        {items.map((i) => (
                          <li key={i.id} className={'trip-item kind-' + i.kind}>
                            <div><strong>{i.title}</strong><small>{formatMinutes(i.startMinutes)} – {itineraryEnd(i)} · {KIND[i.kind]}</small><span className="card-place-tags"><PlaceChip data={data} name={i.kind === 'travel' ? (i.from || trip.from) + ' → ' + (i.to || trip.to) : i.place || trip.to} /></span></div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                })}
                {trip.plan.prep.length ? (
                  <div className="trip-day">
                    <h4>Before the trip</h4>
                    <ul className="trip-list">
                      {trip.plan.prep.map((p) => <li key={p.id}><button type="button" className="text-btn" onClick={() => openDay(p.date)}>{formatDayLabel(p.date)}</button> {p.title}</li>)}
                    </ul>
                  </div>
                ) : null}
              </details>
            </div>
          ) : null}
        </article>
      ))}

      <section className="panel">
        <details>
          <summary>Portable habits and goals</summary>
          <p className="fine-print">Only ticked items are scheduled automatically on trip days. Goals linked to a trip, and items at its destination, are also included for that trip.</p>
          <div className="trip-portable">
            {data.habits.map((h) => (
              <label className="trip-check" key={'h-' + h.id}>
                <input type="checkbox" checked={h.portable ?? habitPortable(data, h.id, portableTrip)} onChange={(e) => setPortable('habit', h.id, e.target.checked)} />
                <span>{h.name} <small>· Habit</small></span>
              </label>
            ))}
            {[...goals.values()].filter((g) => !g.done).map((g) => (
              <label className="trip-check" key={'g-' + g.id}>
                <input type="checkbox" checked={g.portable ?? goalPortable(data, g.id, portableTrip)} onChange={(e) => setPortable('goal', g.id, e.target.checked)} />
                <span>{g.text} <small>· Goal</small></span>
              </label>
            ))}
            {data.habits.length === 0 && goals.size === 0 ? <p className="fine-print">Add habits or goals to choose which ones can travel with you.</p> : null}
          </div>
        </details>
      </section>


      {editing ? (
        <div className="sheet-backdrop" onClick={() => { setEditing(null); setError('') }}>
          <div className="sheet travel-sheet" role="dialog" aria-modal="true" aria-labelledby="trip-edit-title" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2 id="trip-edit-title">{data.trips?.items.some((t) => t.id === editing.id) ? 'Edit trip' : 'Add trip'}</h2>
              <button type="button" className="icon-btn" aria-label="Close trip" onClick={() => { setEditing(null); setError('') }}>×</button>
            </div>
            <form className="trip-form" onSubmit={saveTrip}>
              {!editing.journeys && data.trips?.items.some((t) => t.id === editing.id) ? (
                <p className="fine-print">Travel boxes will be created only when you save. Check the departure time and choose whether to add a return trip.</p>
              ) : null}
              <label className="field"><span>Title</span><input autoFocus required maxLength={140} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></label>
              <div className="trip-form-grid">
                <TravelPlaceField label="Trip from" field="From" value={editing.from} onChange={(name) => setEditing((current) => current ? { ...current, from: name } : current)} />
                <TravelPlaceField label="Trip to" field="To" value={editing.to} onChange={(name) => setEditing((current) => current ? { ...current, to: name } : current)} />
                <label className="field"><span>Departure date</span><input required type="date" aria-label="Departure date" value={editing.startDate} onChange={(e) => {
                  const startDate = e.target.value
                  setEditing({
                    ...editing, startDate,
                    endDate: startDate && editing.endDate < startDate ? startDate : editing.endDate,
                    ...(editing.returnTrip && startDate && editing.returnTrip.date < startDate ? { returnTrip: { ...editing.returnTrip, date: startDate } } : {}),
                  })
                }} /></label>
                <label className="field"><span>Departure time</span><input required type="time" aria-label="Departure time"
                  value={editing.departureMinutes === undefined ? '' : time(editing.departureMinutes)}
                  onChange={(e) => setEditing({ ...editing, departureMinutes: parseInputTime(e.target.value) })} /></label>
                <label className="field"><span>Outbound duration (minutes)</span><input required type="number" min={1} max={MAX_JOURNEY_MINUTES} aria-label="Outbound duration (minutes)"
                  value={Number.isNaN(editing.journeyMinutes) ? '' : editing.journeyMinutes ?? journeyDuration(data, editing.from, editing.to)}
                  onChange={(e) => setEditing({ ...editing, journeyMinutes: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
                <ArrivalNote date={editing.startDate} start={editing.departureMinutes} duration={editing.journeyMinutes ?? journeyDuration(data, editing.from, editing.to)} kind="outbound" />
                {!editing.returnTrip ? <label className="field"><span>End date</span><input required type="date" min={editing.startDate} value={editing.endDate} onChange={(e) => setEditing({ ...editing, endDate: e.target.value })} /></label> : null}
                <label className="trip-check trip-return-toggle">
                  <input type="checkbox" role="switch" aria-label="Return trip" checked={!!editing.returnTrip} onChange={(e) => {
                    if (e.target.checked) {
                      const date = editing.endDate >= editing.startDate ? editing.endDate : editing.startDate
                      setEditing({ ...editing, returnTrip: { date, startMinutes: 16 * 60 } })
                    } else {
                      const next = { ...editing }
                      delete next.returnTrip
                      setEditing(next)
                    }
                  }} />
                  <span>Return trip (optional)</span>
                </label>
                {editing.returnTrip ? (
                  <>
                    <label className="field"><span>Return date</span><input required type="date" aria-label="Return date" min={editing.startDate}
                      value={editing.returnTrip.date}
                      onChange={(e) => setEditing({ ...editing, endDate: e.target.value, returnTrip: { ...editing.returnTrip!, date: e.target.value } })} /></label>
                    <label className="field"><span>Return time</span><input required type="time" aria-label="Return time"
                      value={Number.isNaN(editing.returnTrip.startMinutes) ? '' : time(editing.returnTrip.startMinutes)}
                      onChange={(e) => setEditing({ ...editing, returnTrip: { ...editing.returnTrip!, startMinutes: parseInputTime(e.target.value) ?? NaN } })} /></label>
                    <label className="field"><span>Return duration (minutes)</span><input required type="number" min={1} max={MAX_JOURNEY_MINUTES} aria-label="Return duration (minutes)"
                      value={Number.isNaN(editing.returnTrip.minutes) ? '' : editing.returnTrip.minutes ?? journeyDuration(data, editing.to, returnPlace(editing))}
                      onChange={(e) => setEditing({ ...editing, returnTrip: { ...editing.returnTrip!, minutes: e.target.value === '' ? NaN : Number(e.target.value) } })} /></label>
                    <ArrivalNote date={editing.returnTrip.date} start={editing.returnTrip.startMinutes} duration={editing.returnTrip.minutes ?? journeyDuration(data, editing.to, returnPlace(editing))} kind="return" />
                    <TravelPlaceField label="Return to" field="Return to (optional)" value={returnPlace(editing)}
                      onChange={(name) => setEditing((current) => current?.returnTrip ? { ...current, returnTrip: { ...current.returnTrip, to: name } } : current)} />
                  </>
                ) : <p className="fine-print">One-way trip: after this trip you remain at the destination for later travel.</p>}
              </div>
              <label className="field"><span>Purpose</span><input maxLength={500} value={editing.purpose} onChange={(e) => setEditing({ ...editing, purpose: e.target.value })} /></label>
              <label className="field"><span>Status</span>
                <select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as TripStatus })}>
                  {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <fieldset className="trip-fieldset">
                <legend>Linked goals</legend>
                {[...goals.values()].filter((g) => !g.done || editing.goalIds.includes(g.id)).map((g) => (
                  <label className="trip-check" key={g.id}>
                    <input type="checkbox" checked={editing.goalIds.includes(g.id)} onChange={(e) => setEditing({
                      ...editing, goalIds: e.target.checked ? [...editing.goalIds, g.id] : editing.goalIds.filter((id) => id !== g.id),
                    })} />
                    <span>{g.text}</span>
                  </label>
                ))}
                {goals.size === 0 ? <p className="fine-print">No goals yet.</p> : null}
              </fieldset>
              <label className="field"><span>Notes</span><textarea rows={3} maxLength={2000} placeholder="Transport, dietary needs, one-way trip, priorities…" value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></label>
              <TripSkipWarning data={data} trip={editing.status === 'cancelled' ? undefined : editing} />
              {editing.plan ? <p className="fine-print">Saving updates the outbound and return journeys. If you change dates or places, plan the trip again with AI to update other scheduled items.</p> : null}
              {error ? <p className="form-error" role="alert">{error}</p> : null}
              <div className="sheet-actions">
                <button type="button" className="ghost-btn" onClick={() => { setEditing(null); setError('') }}>Cancel</button>
                <button type="submit" className="primary-btn">Save trip</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {preview ? (() => {
        const trip = data.trips?.items.find((t) => t.id === preview.tripId)
        if (!trip) return null
        const plan = preview.plan
        return (
          <div className="sheet-backdrop" onClick={() => setPreview(null)}>
            <div className="sheet travel-sheet trip-preview" role="dialog" aria-modal="true" aria-labelledby="trip-preview-title" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-head">
                <h2 id="trip-preview-title">Trip plan preview</h2>
                <button type="button" className="icon-btn" aria-label="Close trip preview" onClick={() => setPreview(null)}>×</button>
              </div>
              <TripSkipWarning data={data} trip={trip} />
              <p className="panel-lead">{trip.title} · {trip.from} → {trip.to}. Untick anything you don't want.{trip.plan ? ' Applying replaces the unfinished items from the previous plan for this trip.' : ' Existing time boxes stay as they are.'}</p>
              {tripDates(trip).map((d) => {
                const items = plan.itinerary.filter((i) => i.date === d)
                if (!items.length) return null
                return (
                  <section className="trip-day" key={d}>
                    <h3>{formatDayLabel(d)}</h3>
                    <ul className="trip-list">
                      {items.map((i) => (
                        <li key={i.id} data-tweak-ref={'itinerary:' + i.id} className={'trip-item kind-' + i.kind}>
                          <label className="trip-check">
                            <input type="checkbox" aria-label={'Include ' + i.title + ' on ' + d} checked={!excluded.has(i.id)} onChange={() => toggle(i.id)} />
                            <span className="trip-item-body">
                              <strong>{i.title}</strong>
                              <small>{formatMinutes(i.startMinutes)} – {itineraryEnd(i)} · {KIND[i.kind]}</small><span className="card-place-tags"><PlaceChip data={data} name={i.kind === 'travel' ? (i.from || trip.from) + ' → ' + (i.to || trip.to) : i.place || trip.to} /></span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })}
              <section className="trip-day">
                <h3>Before the trip</h3>
                {plan.prep.length === 0 ? <p className="fine-print">No preparation tasks.</p> : null}
                <ul className="trip-list">
                  {plan.prep.map((p) => (
                    <li key={p.id} data-tweak-ref={'prep:' + p.id} className="trip-prep">
                      <label className="trip-check">
                        <input type="checkbox" checked={!excluded.has(p.id)} onChange={() => toggle(p.id)} />
                        <span className="trip-item-body"><strong>{p.title}</strong><small>{formatDayLabel(p.date)}</small></span>
                      </label>
                      <select aria-label={'Where to add ' + p.title} value={p.destination} onChange={(e) => {
                        const destination = e.target.value === 'box' ? 'box' : 'dump'
                        setPreview({ ...preview, plan: { ...plan, prep: plan.prep.map((x) => x.id === p.id ? { ...x, destination } : x) } })
                      }}>
                        <option value="dump">Brain dump</option>
                        <option value="box">Time box</option>
                      </select>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="trip-day">
                <h3>Packing checklist</h3>
                <ul className="trip-list trip-packing">
                  {plan.packing.map((p) => (
                    <li key={p.id} data-tweak-ref={'packing:' + p.id}><label className="trip-check"><input type="checkbox" checked={!excluded.has(p.id)} onChange={() => toggle(p.id)} /><span>{p.text}</span></label></li>
                  ))}
                </ul>
              </section>
              {error ? <p className="form-error" role="alert">{error}</p> : null}
              <AiTweakChat
key={preview.tripId}
value={{ plan, excluded: [...excluded] }}
groups={['itinerary', 'prep', 'packing']}
encode={(v) => [
  ...groupItems('itinerary', v.plan.itinerary, 'id'),
  ...groupItems('prep', v.plan.prep, 'id'),
  ...groupItems('packing', v.plan.packing, 'id'),
].map((i) => ({ ...i, value: { ...i.value, include: !v.excluded.includes(String(i.value.id)) } }))}
decode={(list) => {
  const excludedIds = list.filter((i) => i.value.include === false).map((i) => String(i.value.id))
  const clean = list.map((i) => {
    const value = { ...i.value }
    delete value.include
    return { ...i, value }
  })
  return {
    plan: {
      itinerary: ungroup<TripPlan['itinerary'][number]>('itinerary', clean),
      prep: ungroup<TripPlan['prep'][number]>('prep', clean),
      packing: ungroup<TripPlan['packing'][number]>('packing', clean),
    },
    excluded: excludedIds,
  }
}}
context={() => {
  const prep: string[] = []
  for (let d = todayKey(); d <= trip.startDate && prep.length < 31; d = addDays(d, 1)) {
    if (!data.settings.skipDays?.[d]) prep.push(d)
  }
  return {
    kind: 'travel', data, trip,
    allowed: { itinerary: tripDates(trip).filter((d) => d >= todayKey() && !data.settings.skipDays?.[d]), prep },
  }
}}
onChange={(v) => {
  setPreview({ ...preview, plan: v.plan })
  setExcluded(new Set(v.excluded))
}}
onApply={applyPreview}
onDiscard={() => setPreview(null)}
applyLabel="Apply trip plan"
/>
            </div>
          </div>
        )
      })() : null}
    </div>
  )
}

export function QuickTravel({ blockId, onClose }: { blockId: string; onClose: () => void }) {
  const { data, date, day, updateTravelData } = usePlanner()
  const block = day.blocks.find((b) => b.id === blockId)
  const trip = tripOn(data, date)
  const blockPlace = block?.travel
    ? data.places?.items.find((p) => p.id === block.travel?.to)?.name
    : data.places?.items.find((p) => p.id === block?.placeId)?.name
  const resolvedPlace = block && !block.travel ? blockPlaceOnDay(data, block, date) : undefined
  const resolvedName = data.places?.items.find((p) => p.id === resolvedPlace)?.name
  const goalPlace = resolvedName || (block?.goalId ? goalsPlace(data, block.goalId) : undefined)
  const habitPlace = !block?.placeId && block?.habitId ? resolvedName : undefined
  const initialFrom = blockPlace || habitPlace || goalPlace || trip?.to || data.places?.items[0]?.name || ''
  const initialTo = trip ? (initialFrom === trip.to && date === trip.endDate ? trip.from : trip.to) : ''
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(initialTo === initialFrom ? '' : initialTo)
  const [duration, setDuration] = useState(() => {
    const a = data.places?.items.find((p) => p.name === initialFrom)
    const b = data.places?.items.find((p) => p.name === initialTo)
    const route = a && b ? data.places?.routes.find((r) => (r.from === a.id && r.to === b.id) || (r.from === b.id && r.to === a.id)) : undefined
    return route?.minutes || data.places?.defaultMinutes || 30
  })
  const [start, setStart] = useState(() => {
    const after = block ? block.startMinutes + block.durationMinutes : data.settings.dayStartMinutes
    return nearestSlot(day.blocks.filter((b) => !b.travel?.auto), after, duration, data.settings.dayStartMinutes, data.settings.dayEndMinutes) ?? Math.min(after, data.settings.dayEndMinutes)
  })
  const [error, setError] = useState('')

  function changeDestination(value: string) {
    setTo(value)
    const a = data.places?.items.find((p) => p.name.toLowerCase() === from.trim().toLowerCase())
    const b = data.places?.items.find((p) => p.name.toLowerCase() === value.trim().toLowerCase())
    if (a && b && a.id !== b.id) setDuration(travelMinutes(data, a.id, b.id))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const input = { from, to, startMinutes: start, durationMinutes: duration }
    const result = addQuickTravel(data, date, input)
    if ('error' in result) { setError(result.error); return }
    updateTravelData((current) => {
      const latest = addQuickTravel(current, date, input)
      return 'error' in latest ? current : latest.data
    }, 'Travel added')
    onClose()
  }

  return (
    <form className="trip-form quick-travel" onSubmit={submit}>
      <h3>Add travel</h3>
      <div className="trip-form-grid">
        <TravelPlaceField label="Travel from" field="From" value={from} onChange={setFrom} />
        <TravelPlaceField label="Travel to" field="To" value={to} onChange={changeDestination} />
        <label className="field"><span>Travel starts</span><input required type="time" value={time(Math.min(1439, Math.max(0, start)))} onChange={(e) => {
          const [h, m] = e.target.value.split(':').map(Number)
          if (Number.isFinite(h) && Number.isFinite(m)) setStart(h * 60 + m)
        }} /></label>
        <label className="field"><span>Travel minutes</span><input required type="number" min={1} max={MAX_JOURNEY_MINUTES} step={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} /></label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="travel-actions">
        <button type="button" className="ghost-btn" onClick={onClose}>Cancel travel</button>
        <button type="submit" className="primary-btn">Save travel</button>
      </div>
    </form>
  )
}

function goalsPlace(data: import('../types').PlannerData, id: string): string | undefined {
  const place = resolver(data).goalPlace(id)
  return data.places?.items.find((p) => p.id === place)?.name
}

import { resolver, travelMinutes } from '../places'
import { blockPlaceOnDay } from './Places'
import { addQuickTravel } from '../trips'
