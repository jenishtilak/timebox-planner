import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { emptyPlaces, pairKey, placeName } from '../places'
import type { PlaceBook, PlannerData } from '../types'

export function PlaceChip({ data, placeId }: { data: PlannerData; placeId?: string }) {
  const name = placeName(data, placeId)
  if (!name) return null
  return <span className="place-chip"><svg aria-hidden="true" width="10" height="12" viewBox="0 0 16 20" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ flexShrink: 0, marginRight: 3 }}><path d="M8 18s6-6.5 6-11A6 6 0 0 0 2 7c0 4.5 6 11 6 11Z" /><circle cx="8" cy="7" r="2" /></svg>{name}</span>
}

export function PlaceSelect({ value, onChange, label, inherited, compact = false, hideWhenEmpty = false }: {
  value?: string
  onChange: (value: string) => void
  label: string
  inherited?: string
  compact?: boolean
  hideWhenEmpty?: boolean
}) {
  const { data } = usePlanner()
  const places = data.places?.items ?? []
  if (hideWhenEmpty && places.length === 0) return null
  const inheritedName = placeName(data, inherited)
  const select = (
    <select aria-label={label} value={places.some((p) => p.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{inheritedName ? 'From link: ' + inheritedName : 'No place'}</option>
      {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  )
  if (compact) return <label className="goal-link"><span>Place</span>{select}</label>
  return (
    <label className="field">
      <span>Place (optional)</span>
      {select}
      {places.length === 0 ? <small className="fine-print">Add places and travel times in Settings.</small> : null}
    </label>
  )
}

export function PlacesSettings() {
  const { data, savePlaces } = usePlanner()
  const book = data.places ?? emptyPlaces()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState('')

  const save = (next: Partial<PlaceBook>) => savePlaces({ ...book, ...next })

  function add() {
    const trimmed = name.trim()
    if (!trimmed) return
    if (book.items.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
      setError('A place with this name already exists.')
      return
    }
    save({ items: [...book.items, { id: crypto.randomUUID(), name: trimmed }] })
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
    if (trimmed !== current.name) save({ items: book.items.map((p) => p.id === id ? { ...p, name: trimmed } : p) })
  }

  const pairs = book.items.flatMap((a, i) => book.items.slice(i + 1).map((b) => ({ a, b })))

  return (
    <section className="places-settings" aria-labelledby="places-title">
      <h3 id="places-title">Places and travel</h3>
      <p className="fine-print">Save places such as Home, Office, a school or Church. Travel times apply in both directions.</p>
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
                <button type="button" className="danger-btn" onClick={() => { save({ items: book.items.filter((x) => x.id !== p.id) }); setRemoving('') }}>Remove</button>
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
