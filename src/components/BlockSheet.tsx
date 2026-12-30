import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { BLOCK_COLORS, SLOT_MINUTES, formatMinutes, slotCount, slotToMinutes } from '../time'
import type { BlockColor } from '../types'

type Props = {
  blockId: string
  onClose: () => void
}

export function BlockSheet({ blockId, onClose }: Props) {
  const { data, day, updateBlock, deleteBlock, toggleBlock } = usePlanner()
  const block = day.blocks.find((item) => item.id === blockId)
  const [title, setTitle] = useState(block?.title ?? '')
  const [color, setColor] = useState<BlockColor>(block?.color ?? 'sage')
  const [startMinutes, setStartMinutes] = useState(block?.startMinutes ?? data.settings.dayStartMinutes)
  const [durationMinutes, setDurationMinutes] = useState(block?.durationMinutes ?? SLOT_MINUTES)
  const [priority, setPriority] = useState(block?.priority ?? false)

  if (!block) return null

  const slots = slotCount(data.settings)
  const startOptions = Array.from({ length: slots }, (_, slot) => slotToMinutes(data.settings, slot))
  const maxDuration = data.settings.dayEndMinutes - startMinutes
  const durationOptions = Array.from({ length: Math.floor(maxDuration / SLOT_MINUTES) }, (_, index) => (index + 1) * SLOT_MINUTES)

  function save() {
    if (!block) return
    updateBlock(block.id, {
      title,
      color,
      startMinutes,
      durationMinutes,
      priority,
    })
    onClose()
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-labelledby="block-sheet-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="block-sheet-title">Time box</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <label className="field">
          <span>Title</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Starts</span>
            <select value={startMinutes} onChange={(event) => setStartMinutes(Number(event.target.value))}>
              {startOptions.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatMinutes(minutes)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Length</span>
            <select value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))}>
              {durationOptions.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes / 60} hr
                </option>
              ))}
            </select>
          </label>
        </div>
        <fieldset className="swatches">
          <legend>Color</legend>
          {BLOCK_COLORS.map((value) => (
            <button
              key={value}
              type="button"
              className={`swatch color-${value}${color === value ? ' selected' : ''}`}
              aria-label={value}
              aria-pressed={color === value}
              onClick={() => setColor(value)}
            />
          ))}
        </fieldset>
        <label className="toggle-row">
          <input type="checkbox" checked={priority} onChange={(event) => setPriority(event.target.checked)} />
          <span>Highlight as a priority block</span>
        </label>
        <label className="toggle-row">
          <input type="checkbox" checked={block.done} onChange={() => toggleBlock(block.id)} />
          <span>Mark done</span>
        </label>
        <div className="sheet-actions">
          <button
            type="button"
            className="danger-btn"
            onClick={() => {
              deleteBlock(block.id)
              onClose()
            }}
          >
            Delete
          </button>
          <button type="button" className="primary-btn" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
