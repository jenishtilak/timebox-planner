import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { durationLabel, editJourney, endOfJourney, linkedJourney, MAX_JOURNEY_MINUTES } from '../journeys'
import { formatDayLabel, formatMinutes } from '../time'
import { placeName } from '../places'
import type { TimeBlock } from '../types'

const time = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')

export function JourneySheet({ block, onClose }: { block: TimeBlock; onClose: () => void }) {
  const { data, updateTravelData, deleteBlock, toggleBlock } = usePlanner()
  const j = block.journey!
  const [title, setTitle] = useState(block.title)
  const [date, setDate] = useState(j.date)
  const [start, setStart] = useState(time(j.startMinutes))
  const [duration, setDuration] = useState(String(j.durationMinutes))
  const [error, setError] = useState('')
  const parts = linkedJourney(data, block)
  const end = endOfJourney(j.date, j.startMinutes, j.durationMinutes)

  function save() {
    const [h, m] = start.split(':').map(Number)
    const input = { title, date, startMinutes: h! * 60 + m!, durationMinutes: Number(duration) }
    const result = editJourney(data, block.id, input)
    if (result.error !== undefined || !result.data) {
      setError(result.error ?? 'Could not save this journey.')
      return
    }
    updateTravelData((current) => editJourney(current, block.id, input).data ?? current, 'Journey updated')
    onClose()
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="journey-sheet-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="journey-sheet-title">Linked journey</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        {block.travel ? <p><strong>{placeName(data, block.travel.from) || block.travel.from} → {placeName(data, block.travel.to) || block.travel.to}</strong></p> : null}
        <p>{formatDayLabel(j.date)}, {formatMinutes(j.startMinutes)} – {formatDayLabel(end.date)}, {formatMinutes(end.startMinutes)} · {durationLabel(j.durationMinutes)} total</p>
        <ul className="journey-parts">
          {parts.map((p) => <li key={p.block.id}>{formatDayLabel(p.date)}: {formatMinutes(p.block.startMinutes)} – {p.block.startMinutes + p.block.durationMinutes === 1440 ? 'midnight' : formatMinutes(p.block.startMinutes + p.block.durationMinutes)} · {durationLabel(p.block.durationMinutes)}</li>)}
        </ul>
        <p className="fine-print">These daily boxes are one journey. Saving or deleting changes all of them.</p>
        <label className="field"><span>Title</span><input aria-label="Journey title" maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <div className="field-row">
          <label className="field"><span>Departure date</span><input type="date" aria-label="Journey departure date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="field"><span>Departure time</span><input type="time" aria-label="Journey departure time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        </div>
        <label className="field"><span>Total duration (minutes)</span><input type="number" min={1} max={MAX_JOURNEY_MINUTES} aria-label="Journey duration (minutes)" value={duration} onChange={(e) => setDuration(e.target.value)} /></label>
        <label className="toggle-row">
          <input type="checkbox" checked={block.done} onChange={() => toggleBlock(block.id)} />
          <span>Mark entire journey done</span>
        </label>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="danger-btn" onClick={() => { deleteBlock(block.id); onClose() }}>Delete entire journey</button>
          <button type="button" className="primary-btn" onClick={save}>Save entire journey</button>
        </div>
      </div>
    </div>
  )
}
