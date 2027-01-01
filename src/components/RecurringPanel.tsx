import { PlaceChip, PlaceSelect } from './Places'
import { useState, type FormEvent } from 'react'
import { usePlanner } from '../PlannerContext'
import { formatMinutes } from '../time'
import type { Recurrence } from '../types'

export function RecurringPanel() {
  const { data, addRecurring, deleteRecurring } = usePlanner()
  const [title, setTitle] = useState('')
  const [recurrence, setRecurrence] = useState<Recurrence>('weekdays')
  const [startMinutes, setStartMinutes] = useState(9 * 60)
  const [categoryId, setCategoryId] = useState('study')
  const [placeId, setPlaceId] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    const category = data.categories.find((item) => item.id === categoryId)
    addRecurring({
      title,
      startMinutes,
      durationMinutes: 60,
      color: category?.color ?? 'sage',
      categoryId: categoryId || undefined,
      ...(placeId ? { placeId } : {}),
      recurrence,
      weekday: 1,
      priority: false,
    })
    setTitle('')
    setPlaceId('')
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Repeating boxes</h2>
      </div>
      <p className="panel-lead">Daily, weekday, or weekly blocks appear on matching days when the time is free.</p>
      <ul className="stat-list">
        {data.recurring.length === 0 ? (
          <li className="empty-state">
            <strong>No repeating boxes yet</strong>
            <span>Add a daily, weekday, or Monday block and it will appear when that time is free.</span>
          </li>
        ) : null}
        {data.recurring.map((box) => (
          <li key={box.id}>
            <span>
              {box.title} · {box.recurrence} · {formatMinutes(box.startMinutes)}{' '}<PlaceChip data={data} placeId={box.placeId} />
            </span>
            <button type="button" className="text-btn" onClick={() => deleteRecurring(box.id)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="composer goal-composer" onSubmit={submit}>
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="CFA study" aria-label="Repeating box title" />
        <select value={recurrence} aria-label="Repeat" onChange={(event) => setRecurrence(event.target.value as Recurrence)}>
          <option value="daily">Daily</option>
          <option value="weekdays">Weekdays</option>
          <option value="weekly">Weekly on Monday</option>
        </select>
        <select value={startMinutes} aria-label="Start time" onChange={(event) => setStartMinutes(Number(event.target.value))}>
          {Array.from({ length: 18 }, (_, index) => (index + 5) * 60).map((minutes) => (
            <option key={minutes} value={minutes}>
              {formatMinutes(minutes)}
            </option>
          ))}
        </select>
        <select value={categoryId} aria-label="Category" onChange={(event) => setCategoryId(event.target.value)}>
          {data.categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
        <PlaceSelect label="Repeating box place" value={placeId} onChange={setPlaceId} hideWhenEmpty />
        <button type="submit" className="primary-btn">
          Add
        </button>
      </form>
    </section>
  )
}
