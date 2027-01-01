import { transitAt } from '../tripLocation'
import { awayPlace, locationAt } from '../tripLocation'
import { tripOn } from '../trips'
import { useEffect, useRef, useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { choosePlaceAt, dayPlacesMap, emptyPlaces, pairKey, placeName, resolver, type MultiPlaceItem, type PlaceBlock } from '../places'
import type { PlaceBook, PlannerData } from '../types'

export function PlaceChip({ data, placeId, name: label }: { data: PlannerData; placeId?: string; name?: string }) {
  const name = label?.trim() || placeName(data, placeId)
  if (!name) return null
  return <span className="place-chip place-location" data-place-tag="" title={'Place: ' + name}><svg aria-hidden="true" width="10" height="12" viewBox="0 0 16 20" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ flexShrink: 0, marginRight: 3 }}><path d="M8 18s6-6.5 6-11A6 6 0 0 0 2 7c0 4.5 6 11 6 11Z" /><circle cx="8" cy="7" r="2" /></svg>{name}</span>
}

export function BlockPlaceChip({ data, block, date }: { data: PlannerData; block: PlaceBlock & { tripId?: string }; date?: string }) {
  const name = (id: string) => placeName(data, id) || id
  if (block.travel) {
    const from = name(block.travel.from)
    const to = name(block.travel.to)
    return <PlaceChip data={data} name={from && to ? from + ' → ' + to : to || from} />
  }
  const places = resolver(data)
  const explicit = places.valid(block.placeId)
  const transit = date && !explicit ? transitAt(data, date, block.startMinutes) : undefined
  if (transit) return <PlaceChip data={data} name={'In transit: ' + transit.from + ' → ' + transit.to + (block.portable ? ' · portable' : '')} />
  const trip = block.tripId ? data.trips?.items.find((t) => t.id === block.tripId) : date ? tripOn(data, date) : undefined
  const carriedId = date ? locationAt(data, date, block.startMinutes) : undefined
  const carried = carriedId ? data.places?.items.find((p) => p.id === carriedId)?.name : undefined
  const away = date ? awayPlace(data, date) : undefined
  if (block.portable && !explicit) {
    const where = away ? (carried || away) : carried || trip?.to
    return <PlaceChip data={data} name={where ? where + ' · portable' : 'Anywhere · portable'} />
  }
  const id = explicit ?? blockPlaceOnDay(data, block, date)
  if (!id && date && away && !block.travel) {
    const where = carried && data.trips?.items.some((t) => t.journeys && t.status !== 'cancelled' && t.startDate <= date && date <= t.endDate) ? carried : away
    const current = data.trips?.items.find((t) => t.journeys && t.status !== 'cancelled' && t.startDate <= date && date <= t.endDate)
    if (current) {
      const before = date === current.startDate && block.startMinutes < (current.departureMinutes ?? 0)
      return <PlaceChip data={data} name={before ? current.from : where} />
    }
  }
  if (id) return <PlaceChip data={data} placeId={id} />
  if (block.tripId && trip) {
    const item = trip.plan?.itinerary.find((i) => block.id === 'trip-' + trip.id + '-' + i.id)
    return <PlaceChip data={data} name={item?.place || trip.to} />
  }
  return null
}

export function PlaceChips({ data, placeIds }: { data: PlannerData; placeIds: string[] }) {
  const defaultId = data.places?.defaultPlaceId
  const shown = defaultId ? placeIds.filter((id) => id !== defaultId) : placeIds
  if (!shown.length) return null
  return <>{shown.map((id) => <PlaceChip key={id} data={data} placeId={id} />)}</>
}

const dayMaps = new WeakMap<PlannerData, Map<string, Map<PlaceBlock, string | undefined>>>()
export function blockPlaceOnDay(data: PlannerData, block: PlaceBlock, date?: string): string | undefined {
  const r = resolver(data)
  const options = r.blockPlaces(block)
  if (!date || options.length <= 1) return r.blockPlace(block)
  const page = data.days[date]
  if (!page) return options[0]
  let byDate = dayMaps.get(data)
  if (!byDate) { byDate = new Map(); dayMaps.set(data, byDate) }
  let map = byDate.get(date)
  if (!map) { map = dayPlacesMap(data, page.blocks); byDate.set(date, map) }
  if (map.has(block)) return map.get(block)
  const match = block.id ? page.blocks.find((b) => b.id === block.id) : undefined
  if (match && map.has(match) && !match.placeId) {
    const p = map.get(match)
    if (p && options.includes(p)) return p
  }
  return choosePlaceAt(data, options, date, block.startMinutes, block.durationMinutes)
}

const ADD_NEW_PLACE = '__add_new_place__'

function InlineAddPlace({ label, onChange, open, setOpen }: {
  label: string
  onChange: (value: string, createdName?: string) => void
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const { data, savePlaces } = usePlanner()
  const [name, setName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) inputRef.current?.focus() }, [open])
  const add = () => {
    const trimmed = name.trim().slice(0, 80)
    if (!trimmed) return
    const existing = (data.places ?? emptyPlaces()).items.find((p) => p.name.toLowerCase() === trimmed.toLowerCase())
    const id = existing?.id ?? crypto.randomUUID()
    if (!existing) savePlaces((book) => book.items.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())
      ? book
      : { ...book, items: [...book.items, { id, name: trimmed }] })
    onChange(id, existing?.name ?? trimmed)
    setName('')
  }
  if (!open) return <button type="button" className="text-btn add-place-btn" aria-label={'Add ' + label.charAt(0).toLowerCase() + label.slice(1)} onClick={() => setOpen(true)}>+ Add place</button>
  return (
    <span className="inline-add-place">
      <input ref={inputRef} aria-label={'New ' + label.charAt(0).toLowerCase() + label.slice(1)} placeholder="Place name" maxLength={80} value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add() }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false) }
      }} />
      <button type="button" className="text-btn" disabled={!name.trim()} onClick={add}>Save place</button>
      <button type="button" className="text-btn" onClick={() => { setOpen(false); setName('') }}>Done</button>
    </span>
  )
}

export function PlaceSelect({ value, onChange, label, inherited, compact = false, linked = [] }: {
  value?: string
  onChange: (value: string) => void
  label: string
  inherited?: string
  compact?: boolean
  linked?: string[]
}) {
  const { data } = usePlanner()
  const [adding, setAdding] = useState(false)
  const places = data.places?.items ?? []
  const inheritedName = placeName(data, inherited)
  const preferred = linked.flatMap((id) => places.filter((p) => p.id === id))
  const others = places.filter((p) => !preferred.some((x) => x.id === p.id))
  return (
    <div className={(compact ? 'goal-link' : 'field') + ' place-control'}>
      <label className="place-control-inner">
        <span>{compact ? 'Place' : 'Place (optional)'}</span>
        <select aria-label={label} value={places.some((p) => p.id === value) ? value : ''} onChange={(e) => {
          if (e.target.value === ADD_NEW_PLACE) setAdding(true)
          else onChange(e.target.value)
        }}>
          <option value="">{inheritedName ? 'From link: ' + inheritedName : 'No place'}</option>
          {preferred.length ? (
            <>
              <optgroup label="Linked places">{preferred.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
              {others.length ? <optgroup label="Other saved places">{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup> : null}
            </>
          ) : places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value={ADD_NEW_PLACE}>+ Add new place…</option>
        </select>
      </label>
      {!compact && preferred.length > 0 ? (
        <div className="multi-place-chips" role="group" aria-label="Choose a linked place">
          {preferred.map((p) => {
            const active = (resolver(data).valid(value) ?? inherited) === p.id
            return <button type="button" key={p.id} className={'place-option' + (active ? ' selected' : '')} aria-pressed={active} onClick={() => onChange(p.id)}>{p.name}</button>
          })}
        </div>
      ) : null}
      <InlineAddPlace label={label} onChange={onChange} open={adding} setOpen={setAdding} />
    </div>
  )
}

export function PlaceMultiSelect({ item, onChange, label, inherited = [], compact = false, defaultLabel = 'Use inherited places' }: {
  item: MultiPlaceItem
  onChange: (values: string[]) => void
  label: string
  inherited?: string[]
  compact?: boolean
  defaultLabel?: string
}) {
  const { data } = usePlanner()
  const [adding, setAdding] = useState(false)
  const r = resolver(data)
  const places = data.places?.items ?? []
  const own = r.validPlaces(item)
  const defaults = [...new Set(inherited.filter((id) => !!r.valid(id)))]
  const inheriting = own.length === 0 && defaults.length > 0
  const selected = inheriting ? defaults : own
  const add = (id: string) => {
    if (!selected.includes(id)) onChange([...selected, id])
    else if (inheriting) onChange([...selected])
  }
  const available = places.filter((p) => !selected.includes(p.id))
  const chosen = places.filter((p) => selected.includes(p.id))
  return (
    <div className={(compact ? 'goal-link' : 'field') + ' multi-place'} role="group" aria-label={'Places: ' + label}>
      <span className="multi-place-label">{compact ? 'Places' : 'Places (optional)'}{inheriting ? <small> · inherited</small> : null}</span>
      {selected.length ? (
        <div className="multi-place-chips">
          {selected.map((id) => (
            <span key={id} className={'multi-place-chip' + (inheriting ? ' inherited' : '')}>
              {placeName(data, id)}
              <button type="button" aria-label={'Remove ' + placeName(data, id) + ' from ' + label.replace(/^Place for /, '')}
                onClick={() => onChange(selected.filter((p) => p !== id))}>×</button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="multi-place-actions">
        <select className="multi-place-select" aria-label={label} value=""
          onChange={(e) => {
            const value = e.target.value
            if (value === ADD_NEW_PLACE) setAdding(true)
            else if (value) add(value)
          }}>
          <option value="">{available.length || !places.length ? 'Choose or add a place…' : 'Saved places'}</option>
          {available.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {chosen.length ? (
            <optgroup label="Selected places">
              {chosen.map((p) => <option key={p.id} value={p.id}>✓ {p.name}</option>)}
            </optgroup>
          ) : null}
          <option value={ADD_NEW_PLACE}>+ Add new place…</option>
        </select>
        <InlineAddPlace label={label} onChange={add} open={adding} setOpen={setAdding} />
        {own.length > 0 ? (
          <button type="button" className="text-btn multi-place-reset" onClick={() => onChange([])}>
            {defaults.length ? defaultLabel : 'Clear'}
          </button>
        ) : null}
      </div>
    </div>
  )
}

/** Trips store place names; retain typed entry alongside a saved-place dropdown. */
export function TravelPlaceField({ label, field, value, onChange }: {
  label: string
  field: string
  value: string
  onChange: (name: string) => void
}) {
  const { data, savePlaces } = usePlanner()
  const [adding, setAdding] = useState(false)
  const places = data.places?.items ?? []
  const existing = places.find((p) => p.name.toLowerCase() === value.trim().toLowerCase())
  const saveTyped = (raw: string) => {
    const trimmed = raw.trim().slice(0, 80)
    if (!trimmed) return false
    if (existing && existing.name.toLowerCase() === trimmed.toLowerCase()) {
      onChange(existing.name)
      return true
    }
    const match = places.find((p) => p.name.toLowerCase() === trimmed.toLowerCase())
    if (!match) {
      const id = crypto.randomUUID()
      savePlaces((book) => book.items.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())
        ? book
        : { ...book, items: [...book.items, { id, name: trimmed }] })
    }
    onChange(match?.name ?? trimmed)
    return true
  }
  return (
    <div className="field travel-place-field">
      <label className="travel-place-input">
        <span>{field}</span>
        <input required aria-label={label} maxLength={80} value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              saveTyped(value)
            }
          }} />
      </label>
      <select className="multi-place-select" aria-label={label + ' saved places'} value={existing?.id ?? ''}
        onChange={(e) => {
          if (e.target.value === ADD_NEW_PLACE) { setAdding(true); return }
          const place = places.find((p) => p.id === e.target.value)
          if (place) onChange(place.name)
        }}>
        <option value="">{value.trim() && !existing ? 'Typed: ' + value.trim() : 'Choose a saved place…'}</option>
        {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        <option value={ADD_NEW_PLACE}>+ Add new place…</option>
      </select>
      {value.trim() && !existing && !adding ? (
        <button type="button" className="text-btn add-place-btn" onClick={() => saveTyped(value)}>Save “{value.trim()}” as a place</button>
      ) : null}
      {adding ? <InlineAddPlace label={label} open={adding} setOpen={setAdding} onChange={(_id, createdName) => {
        if (createdName) onChange(createdName)
      }} /> : null}
    </div>
  )
}

export function PlacesSettings() {
  const { data, savePlaces } = usePlanner()
  const book = data.places ?? emptyPlaces()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState('')

  const save = (next: Partial<PlaceBook> | ((current: PlaceBook) => Partial<PlaceBook>)) =>
    savePlaces((current) => ({ ...current, ...(typeof next === 'function' ? next(current) : next) }))

  function add() {
    const trimmed = name.trim()
    if (!trimmed) return
    if (book.items.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
      setError('A place with this name already exists.')
      return
    }
    save((current) => current.items.some((p) => p.name.toLowerCase() === trimmed.toLowerCase()) ? {} : { items: [...current.items, { id: crypto.randomUUID(), name: trimmed }] })
    setName('')
    setError('')
  }

  function rename(id: string, value: string, input: HTMLInputElement) {
    const current = book.items.find((p) => p.id === id)
    if (!current) return
    const trimmed = value.trim()
    if (!trimmed || book.items.some((p) => p.id !== id && p.name.toLowerCase() === trimmed.toLowerCase())) {
      input.value = current.name
      setError(trimmed ? 'A place with this name already exists.' : 'Enter a place name.')
      return
    }
    setError('')
    if (trimmed !== current.name) save((current) => ({ items: current.items.map((p) => p.id === id ? { ...p, name: trimmed } : p) }))
  }

  const pairs = book.items.flatMap((a, i) => book.items.slice(i + 1).map((b) => ({ a, b })))

  return (
    <section className="places-settings" aria-labelledby="places-title">
      <h3 id="places-title">Places and travel</h3>
      <p className="fine-print">Save places such as Home, Office, a school or Church. Select several places for a goal, sub-goal or habit; each time box has one physical place. Travel times apply in both directions.</p>
      <label className="field">
        <span>Default starting place</span>
        <select aria-label="Default starting place" value={book.defaultPlaceId ?? ''}
          onChange={(e) => {
            const value = e.target.value
            savePlaces((current) => {
              const next = { ...current }
              if (value) next.defaultPlaceId = value
              else delete next.defaultPlaceId
              return next
            })
          }}>
          <option value="">Home, if saved</option>
          {book.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Default travel time (minutes)</span>
        <input
          key={'default-' + book.defaultMinutes}
          type="number"
          min={0}
          max={720}
          step={5}
          defaultValue={book.defaultMinutes}
          onBlur={(e) => {
            const n = Number(e.target.value)
            if (e.target.value.trim() === '' || !Number.isFinite(n)) {
              e.target.value = String(book.defaultMinutes)
              return
            }
            const minutes = Math.min(720, Math.max(0, Math.round(n)))
            e.target.value = String(minutes)
            if (minutes !== book.defaultMinutes) save({ defaultMinutes: minutes })
          }}
        />
      </label>
      <ul className="places-list">
        {book.items.map((p) => (
          <li key={p.id}>
            <input key={p.name} aria-label={'Rename ' + p.name} defaultValue={p.name} maxLength={80} onBlur={(e) => rename(p.id, e.target.value, e.currentTarget)} />
            {removing === p.id ? (
              <>
                <button type="button" className="danger-btn" onClick={() => { const removedId = p.id; save((current) => ({ items: current.items.filter((x) => x.id !== removedId) })); setRemoving('') }}>Remove</button>
                <button type="button" className="text-btn" onClick={() => setRemoving('')}>Keep</button>
              </>
            ) : (
              <button type="button" className="text-btn" aria-label={'Delete place ' + p.name} onClick={() => setRemoving(p.id)}>Delete</button>
            )}
          </li>
        ))}
      </ul>
      <form className="places-add" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input aria-label="New place name" placeholder="e.g. Office/Regus Guindy" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="ghost-btn" disabled={!name.trim()}>Add place</button>
      </form>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {pairs.length ? (
        <details className="places-routes" open={pairs.length <= 6}>
          <summary>Travel between places</summary>
          <p className="fine-print">Leave a pair empty to use the default of {book.defaultMinutes} minutes.</p>
          <ul>
            {pairs.map(({ a, b }) => {
              const key = pairKey(a.id, b.id)
              const route = book.routes.find((r) => pairKey(r.from, r.to) === key)
              return (
                <li key={key}>
                  <span>{a.name} ↔ {b.name}</span>
                  <label>
                    <input
                      key={String(route?.minutes ?? '')}
                      type="number"
                      min={0}
                      max={720}
                      step={5}
                      aria-label={'Travel minutes between ' + a.name + ' and ' + b.name}
                      placeholder={String(book.defaultMinutes)}
                      defaultValue={route?.minutes ?? ''}
                      onBlur={(e) => {
                        const raw = e.target.value.trim()
                        const n = Number(raw)
                        if (raw && !Number.isFinite(n)) return
                        const routes = book.routes.filter((r) => pairKey(r.from, r.to) !== key)
                        const minutes = Math.min(720, Math.max(0, Math.round(n)))
                        if (raw) routes.push({ from: a.id, to: b.id, minutes })
                        if ((raw ? minutes : undefined) !== route?.minutes) save({ routes })
                      }}
                    />
                    <span>min</span>
                  </label>
                </li>
              )
            })}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
