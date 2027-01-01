import { JourneySheet } from './JourneySheet'
import { priorityGoal } from '../priorityHierarchy'
import '../hierarchy.css'
import { goalCatalog, timeboxGoalOptions } from '../priorityHierarchy'
import { blockGoalId, numberedText } from '../goalNumbers'
import { BlockGoalNumber } from './GoalNumber'
import { QuickTravel } from './TravelView'
import { PlaceSelect, blockPlaceOnDay } from './Places'
import { isAutoTravel, resolver, dumpPlaces } from '../places'
import { useState } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import { BLOCK_COLORS, SLOT_MINUTES, formatMinutes, slotCount, slotToMinutes } from '../time'
import type { BlockColor } from '../types'

function inheritedBlockGoal(data: import('../types').PlannerData, date: string, block: import('../types').TimeBlock): string {
  if (block.sourceKind === 'priority' && block.sourceId) {
    const page = data.days[date]
    const p = page ? [...page.priorities, ...(page.priorityQueue ?? []), ...(page.donePriorities ?? [])].find((x) => x?.id === block.sourceId) : undefined
    if (p) return priorityGoal(data, 'day', date, p) ?? ''
  }
  return blockGoalId(data, block, date) ?? ''
}

type Props = {
  blockId: string
  onClose: () => void
  onFocus: (blockId: string) => void
}

export function BlockSheet(props: Props) {
  const { day } = usePlanner()
  const block = day.blocks.find((item) => item.id === props.blockId)
  if (block?.journey) return <JourneySheet key={block.id} block={block} onClose={props.onClose} />
  return <SingleBlockSheet {...props} />
}

function SingleBlockSheet({ blockId, onClose, onFocus }: Props) {
  const { data, day, view, updateBlock, deleteBlock, toggleBlock, moveBlockToDay } = usePlanner()
  const [moveDate, setMoveDate] = useState(day.date)
  const block = day.blocks.find((item) => item.id === blockId)
  const [title, setTitle] = useState(block?.title ?? '')
  const [color, setColor] = useState<BlockColor>(block?.color ?? 'sage')
  const [startMinutes, setStartMinutes] = useState(block?.startMinutes ?? data.settings.dayStartMinutes)
  const [durationMinutes, setDurationMinutes] = useState(block?.durationMinutes ?? SLOT_MINUTES)
  const [priority, setPriority] = useState(block?.priority ?? false)
  const [categoryId, setCategoryId] = useState(block?.categoryId ?? '')
  const [placeId, setPlaceId] = useState(block?.placeId ?? '')
  const [initialGoal] = useState(() => block ? (block.goalId ?? inheritedBlockGoal(data, day.date, block)) : '')
  const [goalId, setGoalId] = useState(initialGoal)
  const [allBlockGoals, setAllBlockGoals] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [addingTravel, setAddingTravel] = useState(false)
  const quickTravel = (
    <div className="quick-travel-wrap">
      {addingTravel
        ? <QuickTravel blockId={blockId} onClose={() => setAddingTravel(false)} />
        : <button type="button" className="ghost-btn" onClick={() => setAddingTravel(true)}>Add travel</button>}
    </div>
  )

  if (!block) return null

  if (isAutoTravel(block)) {
    return (
      <div className="sheet-backdrop" onClick={onClose}>
        <div className="sheet" role="dialog" aria-labelledby="block-sheet-title" onClick={(event) => event.stopPropagation()}>
          <div className="sheet-head">
            <h2 id="block-sheet-title">Travel</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
          </div>
          <strong><BlockGoalNumber block={block} />{block.title}</strong>
          <p>{formatMinutes(block.startMinutes)} – {formatMinutes(block.startMinutes + block.durationMinutes)} · {block.durationMinutes} min</p>
          <p className="fine-print">This travel box updates automatically when the surrounding time boxes change. Change travel times under Places and travel in Settings.</p>
          <label className="toggle-row">
            <input type="checkbox" checked={block.done} onChange={() => toggleBlock(block.id)} />
            <span>Mark done</span>
          </label>
          {quickTravel}
          {!block.travel && !block.journey ? (
            <label className="field move-day-field">
              <span>Move to day</span>
              <div className="move-day-row">
                <input type="date" aria-label="Move box to day" value={moveDate} onChange={(e) => setMoveDate(e.target.value)} />
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={!moveDate || moveDate === day.date}
                  onClick={() => {
                    if (moveBlockToDay(day.date, block.id, moveDate)) onClose()
                    else setSaveError('No free slot available on ' + moveDate + '.')
                  }}
                >
                  Move
                </button>
              </div>
            </label>
          ) : null}
          <div className="sheet-actions">
            <button type="button" className="primary-btn" onClick={onClose}>Done</button>
          </div>
        </div>
      </div>
    )
  }

  const slots = slotCount(data.settings)
  const startOptions = Array.from({ length: slots }, (_, slot) => slotToMinutes(data.settings, slot))
  if (!startOptions.includes(startMinutes)) startOptions.push(startMinutes)
  startOptions.sort((a, b) => a - b)
  const maxDuration = data.settings.dayEndMinutes - startMinutes
  const durationOptions = Array.from({ length: Math.max(0, Math.floor(maxDuration / SLOT_MINUTES)) }, (_, index) => (index + 1) * SLOT_MINUTES)
  if (!durationOptions.includes(durationMinutes)) durationOptions.push(durationMinutes)
  durationOptions.sort((a, b) => a - b)

  function save() {
    if (!block) return
    const category = data.categories.find((item) => item.id === categoryId)
    const saved = updateBlock(block.id, {
      title,
      color: category?.color ?? color,
      startMinutes,
      durationMinutes,
      priority,
      categoryId: categoryId || undefined,
      ...(goalId !== initialGoal ? { goalId: goalId || undefined } : {}),
      ...(placeId !== (block.placeId ?? '') ? { placeId: placeId || undefined } : {}),
    })
    if (!saved) {
      setSaveError('Could not save this time box. Choose a time within your day hours that does not overlap another box.')
      return
    }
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
        {!block.habitId && (
          <div className="hierarchy-field">
            <label className="field">
              <span>Linked goal</span>
              <select aria-label="Time box goal" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
                <option value="">No linked goal</option>
                {(() => {
                  const options = timeboxGoalOptions(data, day.date, view === 'week' ? 'week' : 'day', allBlockGoals)
                  const current = goalCatalog(data).get(goalId)
                  if (current && !options.some((g) => g.id === current.id)) options.unshift(current)
                  return options.map((g) => <option key={g.id} value={g.id}>{numberedText(data, g.id, g.text)}</option>)
                })()}
                {goalId && !goalCatalog(data).has(goalId) && <option value={goalId}>Linked item</option>}
              </select>
            </label>
            <label className="hierarchy-show-all"><input type="checkbox" checked={allBlockGoals} onChange={(e) => setAllBlockGoals(e.target.checked)} />Show all goals</label>
          </div>
        )}
        <label className="field">
          <span>Category</span>
          <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">No category</option>
            {data.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        {(() => {
          const r = resolver(data)
          const dumpId = block.sourceKind === 'dump' ? block.sourceId : block.sourceKind === 'priority' ? [...day.priorities, ...(day.priorityQueue ?? []), ...(day.donePriorities ?? [])].find((p) => p?.id === block.sourceId)?.dumpId : undefined
          const source = dumpId ? day.dump.find((d) => d.id === dumpId) : undefined
          let linked = block.habitId ? r.habitPlaces(block.habitId) : block.goalId ? r.goalPlaces(block.goalId) : []
          if (!linked.length && source) linked = dumpPlaces(data, source)
          return <PlaceSelect
            label="Time box place"
            value={placeId}
            inherited={blockPlaceOnDay(data, block, day.date) ?? linked[0]}
            linked={linked}
            onChange={setPlaceId}
          />
        })()}
        {quickTravel}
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
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            onFocus(block.id)
            onClose()
          }}
        >
          Start focus timer
        </button>
        {saveError ? <p className="form-error" role="alert">{saveError}</p> : null}
        <div className="sheet-actions">
          <button
            type="button"
            className="danger-btn"
            onClick={() => {
              deleteBlock(block.id)
              haptic()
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
