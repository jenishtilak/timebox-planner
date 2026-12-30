import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { PlannerProvider, usePlanner } from './PlannerContext'
import { BrainDump } from './components/BrainDump'
import { Priorities } from './components/Priorities'
import { Timeline } from './components/Timeline'
import { DaySummary } from './components/DaySummary'
import { Header } from './components/Header'
import { BlockSheet } from './components/BlockSheet'
import { SettingsSheet } from './components/SettingsSheet'
import { YearView } from './components/YearView'
import { MonthView } from './components/MonthView'
import { WeekView } from './components/WeekView'
import { ReferenceStrip } from './components/ReferenceStrip'
import { startReminderLoop } from './reminders'
import { SLOT_MINUTES, formatLongDay } from './time'
import type { DragPayload } from './types'

function resolveTheme(preference: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (preference === 'light' || preference === 'dark') return preference
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function PlannerApp() {
  const planner = usePlanner()
  const { ready, data, date, view, promoteDump, placeOnTimeline } = planner
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [openBlockId, setOpenBlockId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [drag, setDrag] = useState<DragPayload | null>(null)
  const [ghost, setGhost] = useState({ x: 0, y: 0 })
  const [dropMinutes, setDropMinutes] = useState<number | null>(null)
  const [dropSlot, setDropSlot] = useState<number | null>(null)
  const dragRef = useRef<DragPayload | null>(null)
  const dataRef = useRef(data)

  useEffect(() => {
    dataRef.current = data
  }, [data])

  const theme = useMemo(() => resolveTheme(data.settings.theme), [data.settings.theme])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const next = resolveTheme(data.settings.theme)
      document.documentElement.dataset.theme = next
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) meta.setAttribute('content', next === 'dark' ? '#1b1916' : '#f3eee4')
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [data.settings.theme])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!ready) return
    return startReminderLoop(
      () => dataRef.current,
      (block) => setNotice(`${block.title} starts now.`),
    )
  }, [ready])

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!dragRef.current) return
      setGhost({ x: event.clientX, y: event.clientY })
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slotEl = target?.closest('[data-minutes]')
      const priorityEl = target?.closest('[data-priority-slot]')
      if (slotEl instanceof HTMLElement && slotEl.dataset.minutes) {
        setDropMinutes(Number(slotEl.dataset.minutes))
        setDropSlot(null)
      } else if (priorityEl instanceof HTMLElement && priorityEl.dataset.prioritySlot) {
        setDropSlot(Number(priorityEl.dataset.prioritySlot))
        setDropMinutes(null)
      } else {
        setDropMinutes(null)
        setDropSlot(null)
      }
      if (event.clientY > window.innerHeight - 72) window.scrollBy(0, 18)
      if (event.clientY < 72) window.scrollBy(0, -18)
    }
    const onUp = (event: PointerEvent) => {
      const payload = dragRef.current
      if (!payload) return
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slotEl = target?.closest('[data-minutes]')
      const priorityEl = target?.closest('[data-priority-slot]')
      if (slotEl instanceof HTMLElement && slotEl.dataset.minutes) {
        const placed = placeOnTimeline(payload, Number(slotEl.dataset.minutes))
        setNotice(placed ? `Boxed “${payload.text}”.` : 'That stretch is already taken.')
      } else if (payload.kind === 'dump' && priorityEl instanceof HTMLElement && priorityEl.dataset.prioritySlot) {
        const result = promoteDump(payload.id, Number(priorityEl.dataset.prioritySlot))
        if (result === 'ok') setNotice(`Pinned “${payload.text}” as a priority.`)
        if (result === 'full') setNotice('That priority slot is taken.')
        if (result === 'already') setNotice('That item is already a priority.')
      }
      dragRef.current = null
      setDrag(null)
      setDropMinutes(null)
      setDropSlot(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [placeOnTimeline, promoteDump])

  function startDrag(payload: DragPayload, event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = payload
    setDrag(payload)
    setGhost({ x: event.clientX, y: event.clientY })
  }

  if (!ready) {
    return (
      <div className="boot">
        <p>Opening today’s page…</p>
      </div>
    )
  }

  return (
    <div className={`app-shell theme-${theme}`}>
      <Header onOpenSettings={() => setSettingsOpen(true)} />
      {view === 'day' ? (
        <>
          <p className="day-caption">{formatLongDay(date)}</p>
          <ReferenceStrip />
          <main className="planner-grid">
            <div className="area-dump">
              <BrainDump onDragStart={startDrag} onNotice={setNotice} />
            </div>
            <div className="area-priorities">
              <Priorities dropSlot={dropSlot} onDragStart={startDrag} onNotice={setNotice} />
            </div>
            <div className="area-timeline">
              <Timeline
                dropMinutes={dropMinutes === null ? null : Math.round(dropMinutes / SLOT_MINUTES) * SLOT_MINUTES}
                onOpenBlock={setOpenBlockId}
                onCreated={setOpenBlockId}
              />
            </div>
            <div className="area-summary">
              <DaySummary onNotice={setNotice} />
            </div>
          </main>
        </>
      ) : (
        <main className="horizon-main">
          {view === 'year' ? <YearView /> : null}
          {view === 'month' ? <MonthView /> : null}
          {view === 'week' ? <WeekView /> : null}
        </main>
      )}
      {openBlockId ? <BlockSheet key={openBlockId} blockId={openBlockId} onClose={() => setOpenBlockId(null)} /> : null}
      {settingsOpen ? <SettingsSheet onClose={() => setSettingsOpen(false)} onNotice={setNotice} /> : null}
      {notice ? <div className="toast" role="status">{notice}</div> : null}
      {drag ? (
        <div className="drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
          {drag.text}
        </div>
      ) : null}
    </div>
  )
}

export default function App() {
  return (
    <PlannerProvider>
      <PlannerApp />
    </PlannerProvider>
  )
}
