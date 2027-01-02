import { resolveCategoryColor } from '../categoryColors'
import { JourneyBadge } from './JourneyBadge'
import { transitAt } from '../tripLocation'
import { tripRouteLabel } from '../tripLocation'
import { ParentAllocations } from './ParentAllocations'
import { BlockGoalNumber } from './GoalNumber'
import { BlockedHoursSummary } from './BlockedHoursSummary'
import { tripOn } from '../trips'
import { BlockPlaceChip, PlaceChip } from './Places'
import { dailyTravelMinutes, formatTravel, plainBlocks, travelTransitions, travelWarning } from '../places'
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useMinuteClock } from '../sharedClock'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'
import {
  SLOT_MINUTES,
  canPlace,
  clamp,
  formatMinutes,
  isSameDay,
  minutesToSlot,
  nowMinutes,
  slotCount,
  slotToMinutes,
  todayKey,
} from '../time'
import type { TimeBlock } from '../types'

const SLOT_HEIGHT = 62
const LONG_PRESS_MS = 360

type Props = {
  aiActionRef?: (element: HTMLDivElement | null) => void
  aiPanelRef?: (element: HTMLDivElement | null) => void
  dropMinutes: number | null
  onOpenBlock: (id: string) => void
  onCreated: (id: string) => void
}

type Gesture =
  | { kind: 'idle' }
  | { kind: 'slot-pending'; slot: number; x: number; y: number; pointerId: number }
  | { kind: 'selecting'; startSlot: number; endSlot: number; pointerId: number }
  | { kind: 'block-pending'; id: string; x: number; y: number; pointerId: number; grabOffset: number }
  | { kind: 'moving'; id: string; pointerId: number; grabOffset: number; duration: number }
  | { kind: 'resizing'; id: string; edge: 'start' | 'end'; pointerId: number }

const TimelineNowLine = memo(function TimelineNowLine({
  date,
  dayStartMinutes,
  dayEndMinutes,
  scrollRef,
  lastScrolledDateRef,
}: {
  date: string
  dayStartMinutes: number
  dayEndMinutes: number
  scrollRef: { current: HTMLDivElement | null }
  lastScrolledDateRef: { current: string }
}) {
  const now = useMinuteClock()
  const mins = nowMinutes(now)
  const nowTop =
    isSameDay(date, now) && mins >= dayStartMinutes && mins <= dayEndMinutes
      ? ((mins - dayStartMinutes) / SLOT_MINUTES) * SLOT_HEIGHT
      : null

  useEffect(() => {
    if (nowTop === null) return
    if (lastScrolledDateRef.current === date) return
    const scroller = scrollRef.current
    if (!scroller) return
    lastScrolledDateRef.current = date
    const oneHourPx = (60 / SLOT_MINUTES) * SLOT_HEIGHT
    scroller.scrollTop = Math.max(0, nowTop - oneHourPx)
  }, [date, nowTop, scrollRef, lastScrolledDateRef])

  if (nowTop === null) return null
  return (
    <div className="now-line now-line-red" style={{ top: nowTop }} aria-label={'Current time ' + formatMinutes(mins)}>
      <span className="now-dot" aria-hidden="true" />
      <span className="now-time-label">{formatMinutes(mins)}</span>
    </div>
  )
})

export function Timeline({ dropMinutes, onOpenBlock, onCreated, aiActionRef, aiPanelRef }: Props) {
  const { data, date, day, addBlock, updateBlock, toggleBlock } = usePlanner()
  const isMissed = (block: TimeBlock) => {
    if (block.done || block.travel) return false
    const today = todayKey()
    if (date < today) return true
    if (date > today) return false
    const now = new Date()
    return block.startMinutes + block.durationMinutes <= now.getHours() * 60 + now.getMinutes()
  }
  const settings = data.settings
  const slots = slotCount(settings)
  const timelineRef = useRef<HTMLDivElement>(null)
  const timelineScrollRef = useRef<HTMLDivElement>(null)
  const lastScrolledDateRef = useRef<string>('')
  const gestureRef = useRef<Gesture>({ kind: 'idle' })
  const previewRef = useRef<TimeBlock | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const [draft, setDraft] = useState<{ startSlot: number; endSlot: number } | null>(null)
  const [preview, setPreview] = useState<TimeBlock | null>(null)

  function setPreviewBlock(next: TimeBlock | null) {
    previewRef.current = next
    setPreview(next)
  }
  const [active, setActive] = useState(false)

  const doneEarlyZeroBlocks = useMemo(
    () => day.blocks.filter((block) => block.done && block.doneUsedMinutes === 0),
    [day.blocks],
  )
  const visibleBlocks = useMemo(
    () =>
      day.blocks
        .filter(
          (block) =>
            !(block.done && block.doneUsedMinutes === 0) &&
            block.startMinutes + block.durationMinutes > settings.dayStartMinutes &&
            block.startMinutes < settings.dayEndMinutes,
        )
        .slice()
        .sort((a, b) => a.startMinutes - b.startMinutes || a.id.localeCompare(b.id)),
    [day.blocks, settings.dayEndMinutes, settings.dayStartMinutes],
  )

  function clearLongPress() {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }

  function slotFromClientY(clientY: number): number {
    const rect = timelineRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return clamp(Math.floor((clientY - rect.top) / SLOT_HEIGHT), 0, slots - 1)
  }

  function autoScroll(clientY: number) {
    const margin = 72
    if (clientY > window.innerHeight - margin) window.scrollBy(0, 16)
    if (clientY < margin) window.scrollBy(0, -16)
    const panel = timelineRef.current?.closest('.timeline-scroll')
    if (panel instanceof HTMLElement) {
      const rect = panel.getBoundingClientRect()
      if (clientY > rect.bottom - 48) panel.scrollTop += 16
      if (clientY < rect.top + 48) panel.scrollTop -= 16
    }
  }

  function blockAtSlot(slot: number): TimeBlock | undefined {
    const minutes = slotToMinutes(settings, slot)
    return day.blocks.find(
      (block) => minutes >= block.startMinutes && minutes < block.startMinutes + block.durationMinutes,
    )
  }

  function createRange(startSlot: number, endSlot: number) {
    const from = Math.min(startSlot, endSlot)
    const to = Math.max(startSlot, endSlot)
    const startMinutes = slotToMinutes(settings, from)
    const durationMinutes = (to - from + 1) * SLOT_MINUTES
    if (!canPlace(plainBlocks(day.blocks), { startMinutes, durationMinutes })) return
    const created = addBlock({
      title: 'Time box',
      startMinutes,
      durationMinutes,
    })
    if (created) {
      haptic()
      onCreated(created.id)
    }
  }

  function onSlotPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const slot = slotFromClientY(event.clientY)
    if (blockAtSlot(slot)) return
    gestureRef.current = {
      kind: 'slot-pending',
      slot,
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    }
    if (event.pointerType === 'mouse') {
      gestureRef.current = { kind: 'selecting', startSlot: slot, endSlot: slot, pointerId: event.pointerId }
      setDraft({ startSlot: slot, endSlot: slot })
      setActive(true)
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    longPressTimer.current = window.setTimeout(() => {
      const gesture = gestureRef.current
      if (gesture.kind !== 'slot-pending') return
      gestureRef.current = {
        kind: 'selecting',
        startSlot: gesture.slot,
        endSlot: gesture.slot,
        pointerId: gesture.pointerId,
      }
      setDraft({ startSlot: gesture.slot, endSlot: gesture.slot })
      setActive(true)
      haptic()
    }, LONG_PRESS_MS)
  }

  function onBlockPointerDown(event: ReactPointerEvent<HTMLDivElement>, block: TimeBlock) {
    if (event.button !== 0) return
    event.stopPropagation()
    const slot = slotFromClientY(event.clientY)
    const grabOffset = slot - minutesToSlot(settings, block.startMinutes)
    gestureRef.current = {
      kind: 'block-pending',
      id: block.id,
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
      grabOffset,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onResizePointerDown(event: ReactPointerEvent<HTMLButtonElement>, block: TimeBlock, edge: 'start' | 'end') {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    gestureRef.current = { kind: 'resizing', id: block.id, edge, pointerId: event.pointerId }
    setActive(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current
    if (gesture.kind === 'idle') return
    if (gesture.kind === 'slot-pending') {
      const moved = Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y)
      if (moved > 10) {
        clearLongPress()
        gestureRef.current = { kind: 'idle' }
      }
      return
    }

    event.preventDefault()
    autoScroll(event.clientY)
    const slot = slotFromClientY(event.clientY)

    if (gesture.kind === 'selecting') {
      gestureRef.current = { ...gesture, endSlot: slot }
      setDraft({ startSlot: gesture.startSlot, endSlot: slot })
      return
    }

    if (gesture.kind === 'block-pending') {
      const moved = Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y)
      if (moved <= 8) return
      const block = day.blocks.find((item) => item.id === gesture.id)
      if (!block || block.journey) return
      gestureRef.current = {
        kind: 'moving',
        id: block.id,
        pointerId: gesture.pointerId,
        grabOffset: gesture.grabOffset,
        duration: block.durationMinutes,
      }
      setActive(true)
      setPreviewBlock(block)
      return
    }

    if (gesture.kind === 'moving') {
      const block = day.blocks.find((item) => item.id === gesture.id)
      if (!block) return
      const durationSlots = gesture.duration / SLOT_MINUTES
      const startSlot = clamp(slot - gesture.grabOffset, 0, slots - durationSlots)
      const next = {
        ...block,
        startMinutes: slotToMinutes(settings, startSlot),
      }
      if (canPlace(block.travel ? day.blocks : plainBlocks(day.blocks), next, block.id)) setPreviewBlock(next)
      return
    }

    if (gesture.kind === 'resizing') {
      const block = day.blocks.find((item) => item.id === gesture.id)
      if (!block) return
      const startSlot = minutesToSlot(settings, block.startMinutes)
      const endSlot = startSlot + block.durationMinutes / SLOT_MINUTES - 1
      let next = block
      if (gesture.edge === 'start') {
        const nextStart = clamp(slot, 0, endSlot)
        next = {
          ...block,
          startMinutes: slotToMinutes(settings, nextStart),
          durationMinutes: (endSlot - nextStart + 1) * SLOT_MINUTES,
        }
      } else {
        const nextEnd = clamp(slot, startSlot, slots - 1)
        next = {
          ...block,
          durationMinutes: (nextEnd - startSlot + 1) * SLOT_MINUTES,
        }
      }
      if (canPlace(block.travel ? day.blocks : plainBlocks(day.blocks), next, block.id)) setPreviewBlock(next)
    }
  }

  function finishGesture() {
    clearLongPress()
    const gesture = gestureRef.current
    const moved = previewRef.current
    gestureRef.current = { kind: 'idle' }
    setActive(false)

    if (gesture.kind === 'slot-pending') {
      createRange(gesture.slot, gesture.slot)
    } else if (gesture.kind === 'selecting') {
      createRange(gesture.startSlot, gesture.endSlot)
    } else if (gesture.kind === 'block-pending') {
      onOpenBlock(gesture.id)
    } else if ((gesture.kind === 'moving' || gesture.kind === 'resizing') && moved) {
      updateBlock(moved.id, {
        startMinutes: moved.startMinutes,
        durationMinutes: moved.durationMinutes,
      })
      haptic()
    }

    setDraft(null)
    setPreviewBlock(null)
  }



  const dropTop =
    dropMinutes !== null && dropMinutes >= settings.dayStartMinutes && dropMinutes < settings.dayEndMinutes
      ? minutesToSlot(settings, dropMinutes) * SLOT_HEIGHT
      : null

  return (
    <section className="panel timeline-panel" id="timeline-panel" aria-labelledby="timeline-heading">
      <div className="timeline-header-row">
        <div className="timeline-header-main">
          <div className="panel-head">
            <p className="eyebrow">03</p>
            <h2 id="timeline-heading">Daily schedule</h2>
          </div>
          <BlockedHoursSummary dates={[date]} period="day" />
        </div>
        {aiActionRef ? <div className="day-schedule-ai-action" ref={aiActionRef} /> : null}
      </div>
      {aiPanelRef ? <div className="day-schedule-ai-content" ref={aiPanelRef} /> : null}
      <p className="panel-lead timeline-instructions">
        Tap a slot for 30 minutes, or press and drag to box a longer stretch. Drag a block to move it, and use the
        handles to resize.
      </p>
      {day.blocks.some((b) => b.startMinutes < settings.dayStartMinutes || b.startMinutes + b.durationMinutes > settings.dayEndMinutes) ? (
        <div className="outside-hours-strip" role="region" aria-label="Boxes outside day hours">
          <span className="fine-print">Outside day hours:</span>
          {day.blocks
            .filter((b) => b.startMinutes < settings.dayStartMinutes || b.startMinutes + b.durationMinutes > settings.dayEndMinutes)
            .sort((a, b) => a.startMinutes - b.startMinutes)
            .map((b) => (
              <button key={b.id} type="button" className="ghost-btn outside-box-pill" onClick={() => onOpenBlock(b.id)}>
                {formatMinutes(b.startMinutes)} {b.title}
              </button>
            ))}
        </div>
      ) : null}
      {data.places?.items.length ? (
        <div className="day-travel-summary">
          <span className="travel-total">Travel today: {formatTravel(dailyTravelMinutes(data, date))}</span>
          {travelTransitions(data, day.blocks).filter((t) => t.start === null).map((t) => (
            <p key={t.key} className="travel-warning" role="alert">{travelWarning(data, t)}</p>
          ))}
        </div>
      ) : null}
      {tripOn(data, date) ? (
        <div className="day-trip-banner">
          <strong>{tripOn(data, date)!.title}</strong>
          <span>Trip day · Away at {tripOn(data, date)!.to} · Skip day for AI timeboxing and rescheduling. · {tripRouteLabel(tripOn(data, date)!)}</span>
          {day.blocks.filter((b) => b.journey && b.tripId === tripOn(data, date)!.id).map((b) => {
            const t = transitAt(data, date, b.startMinutes)
            return <span key={b.id}>In transit from {formatMinutes(b.startMinutes)} to {b.startMinutes + b.durationMinutes === 1440 ? 'midnight' : formatMinutes(b.startMinutes + b.durationMinutes)}{t ? ' · ' + t.from + ' → ' + t.to : ''}</span>
          })}
          <span className="card-place-tags"><PlaceChip data={data} name={tripOn(data, date)!.from} /><span aria-hidden="true">→</span><PlaceChip data={data} name={tripOn(data, date)!.to} /></span>
        </div>
      ) : null}
      {doneEarlyZeroBlocks.length > 0 ? (
        <div className="done-early-strip" role="region" aria-label="Completed early">
          <span className="done-early-label">Done early (slot freed):</span>
          {doneEarlyZeroBlocks.map((b) => (
            <button
              key={b.id}
              type="button"
              className="done-early-pill"
              title="Tap to untick"
              onClick={() => toggleBlock(b.id)}
            >
              ✓ {b.title}
            </button>
          ))}
        </div>
      ) : null}
      {visibleBlocks.length === 0 ? (
        <div className="empty-state timeline-empty">
          <strong>The day is still open</strong>
          <span>Tap a time to place a 30-minute box, or drag a priority onto the schedule.</span>
        </div>
      ) : null}
      <div className="timeline-scroll" ref={timelineScrollRef}>
        <div
          ref={timelineRef}
          className={`timeline${active ? ' gesturing' : ''}`}
          style={{ height: slots * SLOT_HEIGHT }}
          onPointerDown={onSlotPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishGesture}
          onPointerCancel={finishGesture}
          onContextMenu={(event) => event.preventDefault()}
        >
          {Array.from({ length: slots }, (_, slot) => {
            const minutes = slotToMinutes(settings, slot)
            const hour = minutes % 60 === 0
            return (
              <div
                key={minutes}
                className={`slot${hour ? ' hour' : ''}`}
                data-minutes={minutes}
                style={{ height: SLOT_HEIGHT }}
              >
                <span className="slot-time">{hour ? formatMinutes(minutes) : ''}</span>
                <span className="slot-track" />
              </div>
            )
          })}
          <div className="blocks-layer">
            {visibleBlocks.map((block) => {
              const shown = preview?.id === block.id ? preview : block
              const shownStart = shown.journey ? Math.max(shown.startMinutes, settings.dayStartMinutes) : shown.startMinutes
              const shownEnd = shown.journey ? Math.min(shown.startMinutes + shown.durationMinutes, settings.dayEndMinutes) : shown.startMinutes + shown.durationMinutes
              const top = ((shownStart - settings.dayStartMinutes) / SLOT_MINUTES) * SLOT_HEIGHT
              const height = ((shownEnd - shownStart) / SLOT_MINUTES) * SLOT_HEIGHT
              const catColor = resolveCategoryColor(data, {
                categoryId: shown.categoryId,
                goalId: shown.goalId ?? shown.termGoalId,
                habitId: shown.habitId,
                travel: !!shown.travel,
                journey: !!shown.journey,
              })
              return (
                <div
                  key={block.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Edit ${shown.title}, ${formatMinutes(shown.startMinutes)} to ${formatMinutes(shown.startMinutes + shown.durationMinutes)}`}
                  className={`time-block color-${shown.color}${shown.priority ? ' priority' : ''}${shown.done ? ' done' : ''}${isMissed(block) ? ' missed' : ''}${preview?.id === block.id ? ' lifting' : ''}${shown.habitId ? ' habit-box' : ''}${shown.travel ? ' travel-box' : ''}${shown.autoPriorityBox ? ' auto-priority-box' : ''}`}
                  style={{
                    top,
                    height: Math.max(height - 4, 28),
                    ...(catColor ? { borderLeftColor: catColor.spec.accent, backgroundColor: catColor.spec.soft } : {}),
                  }}
                  onPointerDown={(event) => onBlockPointerDown(event, block)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onOpenBlock(block.id)
                    }
                  }}
                >
                  {!block.journey ? (<button
                    type="button"
                    className="resize-handle top"
                    aria-label={`Resize start of ${block.title}`}
                    onPointerDown={(event) => onResizePointerDown(event, block, 'start')}
                  />) : null}
                  <div className="block-body">
                    <strong><BlockGoalNumber block={shown} date={date} />{shown.title}</strong>
                    <BlockPlaceChip data={data} block={shown} date={date} />
                    <ParentAllocations date={date} boxId={shown.id} />
                    {shown.journey ? <JourneyBadge block={shown} /> : shown.travel ? <span>Travel · {shown.durationMinutes} min</span> : null}
                    {shown.durationMinutes > 30 && !shown.travel ? (
                      <span>
                        {formatMinutes(shown.startMinutes)} – {formatMinutes(shown.startMinutes + shown.durationMinutes)}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="block-done"
                    aria-label={block.done ? `Mark ${block.title} not done` : `Mark ${block.title} done`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      toggleBlock(block.id)
                    }}
                  >
                    {block.done ? '✓' : ''}
                  </button>
                  {!block.journey ? (<button
                    type="button"
                    className="resize-handle bottom"
                    aria-label={`Resize end of ${block.title}`}
                    onPointerDown={(event) => onResizePointerDown(event, block, 'end')}
                  />) : null}
                </div>
              )
            })}
            {draft ? (
              <div
                className="time-block draft"
                style={{
                  top: Math.min(draft.startSlot, draft.endSlot) * SLOT_HEIGHT,
                  height: (Math.abs(draft.endSlot - draft.startSlot) + 1) * SLOT_HEIGHT - 4,
                }}
              >
                <div className="block-body">
                  <strong>New time box</strong>
                </div>
              </div>
            ) : null}
          </div>
          {dropTop !== null ? <div className="drop-slot" style={{ top: dropTop, height: SLOT_HEIGHT }} /> : null}
          <TimelineNowLine
            date={date}
            dayStartMinutes={settings.dayStartMinutes}
            dayEndMinutes={settings.dayEndMinutes}
            scrollRef={timelineScrollRef}
            lastScrolledDateRef={lastScrolledDateRef}
          />
        </div>
      </div>
    </section>
  )
}
