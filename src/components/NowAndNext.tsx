import { useEffect, useState } from 'react'
import {
  focusRemainingMs,
  formatCountdown,
  loadFocusTimer,
  pauseFocusTimer,
  resumeFocusTimer,
  saveFocusTimer,
  startFocusTimer,
  type FocusTimerState,
} from '../focusTimer'
import { usePlanner } from '../PlannerContext'
import { useMinuteClock } from '../sharedClock'
import { formatMinutes, getDay, isSameDay, nowMinutes } from '../time'
import { BlockGoalNumber } from './GoalNumber'

function formatLeft(minutes: number): string {
  if (minutes <= 0) return 'ending'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h && m) return `${h}h ${m}m left`
  if (h) return `${h}h left`
  return `${m}m left`
}

export function NowAndNext({ onOpenBlock }: { onOpenBlock: (id: string) => void }) {
  const { data, date, toggleBlockOnDate } = usePlanner()
  const minuteNow = useMinuteClock()
  const [timer, setTimer] = useState<FocusTimerState | null>(() => loadFocusTimer())
  const [tickNow, setTickNow] = useState<Date | null>(null)
  const timerRunning = !!(timer && timer.pausedRemainingMs === null)

  // Tick every second ONLY while a focus timer is actively counting down;
  // at rest, share the app-wide minute clock to avoid out-of-phase repaints.
  useEffect(() => {
    if (!timerRunning) {
      setTickNow(null)
      return
    }
    setTickNow(new Date())
    const id = window.setInterval(() => setTickNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [timerRunning])

  const now = timerRunning && tickNow ? tickNow : minuteNow

  // Sync timer to localStorage
  useEffect(() => {
    saveFocusTimer(timer)
  }, [timer])

  const day = getDay(data, date)
  const isToday = isSameDay(date, now)
  const mins = nowMinutes(now)
  const sorted = [...day.blocks].sort((a, b) => a.startMinutes - b.startMinutes)

  const current = isToday
    ? sorted.find((b) => !b.done && b.startMinutes <= mins && b.startMinutes + b.durationMinutes > mins)
    : undefined
  const next = sorted.find((b) => !b.done && (isToday ? b.startMinutes > mins : true) && b.id !== current?.id)

  const timerBlock = timer ? getDay(data, timer.date).blocks.find((b) => b.id === timer.blockId) : undefined

  // Clear timer if its block was deleted or already completed
  useEffect(() => {
    if (!timer) return
    if (!timerBlock || timerBlock.done) setTimer(null)
  }, [timer, timerBlock])

  const activeTimerForCurrent =
    timer && timerBlock && current && timer.blockId === current.id && timer.date === date ? timer : null
  const anyActiveTimer = timer && timerBlock ? timer : null
  const shownTimer = activeTimerForCurrent ?? anyActiveTimer
  const remainingMs = shownTimer ? focusRemainingMs(shownTimer, now.getTime()) : 0

  // Auto-complete when countdown reaches 0 (works across midnight or when viewing another day)
  useEffect(() => {
    if (!shownTimer || shownTimer.pausedRemainingMs !== null) return
    if (remainingMs > 0) return
    if (timerBlock && !timerBlock.done) {
      toggleBlockOnDate(shownTimer.date, timerBlock.id)
    }
    setTimer(null)
  }, [remainingMs, shownTimer, timerBlock, toggleBlockOnDate])

  // Update tab title while timer is running or paused
  useEffect(() => {
    if (shownTimer) {
      const prefix = shownTimer.pausedRemainingMs !== null ? '⏸ ' : '⏱ '
      document.title = `${prefix}${formatCountdown(remainingMs)} · ${shownTimer.title}`
      return () => {
        document.title = 'Timebox Planner'
      }
    }
    document.title = 'Timebox Planner'
  }, [shownTimer, remainingMs])

  const handleStart = (block: typeof current) => {
    if (!block) return
    const fresh = startFocusTimer(block, date, Date.now())
    setTickNow(new Date())
    setTimer(fresh)
  }

  const handleDone = (blockId: string, blockDate = date) => {
    const blk = getDay(data, blockDate).blocks.find((b) => b.id === blockId)
    if (blk && !blk.done) toggleBlockOnDate(blockDate, blk.id)
    setTimer(null)
  }

  if (!current && !next && !shownTimer) {
    return (
      <section className="now-next-card is-empty" aria-label="Now and next">
        <span className="now-next-pill">Now &amp; Next</span>
        <span className="now-next-empty">
          {isToday ? 'No upcoming boxes left today.' : 'No boxes scheduled for this day yet.'}
        </span>
      </section>
    )
  }

  return (
    <section className="now-next-card" aria-label="Now and next">
      {shownTimer && !activeTimerForCurrent ? (
        <div className="now-next-item is-now">
          <div className="now-next-main">
            <span className="now-next-pill now">
              {(shownTimer.pausedRemainingMs !== null ? 'Paused · ' : 'Focus · ') + formatCountdown(remainingMs)}
            </span>
            <span className="now-next-title">{shownTimer.title}</span>
            <span className="now-next-time">{shownTimer.date}</span>
          </div>
          <div className="now-focus-controls">
            <button
              type="button"
              className="ghost-btn now-focus-btn"
              onClick={() =>
                setTimer((cur) =>
                  cur
                    ? cur.pausedRemainingMs !== null
                      ? resumeFocusTimer(cur, Date.now())
                      : pauseFocusTimer(cur, Date.now())
                    : null,
                )
              }
            >
              {shownTimer.pausedRemainingMs !== null ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className="primary-btn now-focus-btn"
              onClick={() => handleDone(shownTimer.blockId, shownTimer.date)}
            >
              Done
            </button>
            <button
              type="button"
              className="text-btn now-focus-btn"
              aria-label="Stop focus timer"
              onClick={() => setTimer(null)}
            >
              Stop
            </button>
          </div>
        </div>
      ) : null}
      {current ? (
        <div className="now-next-item is-now">
          <button type="button" className="now-next-main" onClick={() => onOpenBlock(current.id)}>
            <span className="now-next-pill now">
              {activeTimerForCurrent
                ? (activeTimerForCurrent.pausedRemainingMs !== null ? 'Paused · ' : 'Focus · ') + formatCountdown(remainingMs)
                : 'Now · ' + formatLeft(current.startMinutes + current.durationMinutes - mins)}
            </span>
            <span className="now-next-title">
              <BlockGoalNumber block={current} date={date} />
              {current.title}
            </span>
            <span className="now-next-time">
              {formatMinutes(current.startMinutes)}–{formatMinutes(current.startMinutes + current.durationMinutes)}
            </span>
          </button>
          <div className="now-focus-controls">
            {activeTimerForCurrent ? (
              <>
                <button
                  type="button"
                  className="ghost-btn now-focus-btn"
                  onClick={() =>
                    setTimer((cur) =>
                      cur
                        ? cur.pausedRemainingMs !== null
                          ? resumeFocusTimer(cur, Date.now())
                          : pauseFocusTimer(cur, Date.now())
                        : null,
                    )
                  }
                >
                  {activeTimerForCurrent.pausedRemainingMs !== null ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className="primary-btn now-focus-btn"
                  onClick={() => handleDone(current.id)}
                >
                  Done
                </button>
                <button
                  type="button"
                  className="text-btn now-focus-btn"
                  aria-label="Stop focus timer"
                  onClick={() => setTimer(null)}
                >
                  Stop
                </button>
              </>
            ) : (
              <button
                type="button"
                className="primary-btn now-focus-btn"
                aria-label={'Start focus timer for ' + current.title}
                onClick={() => handleStart(current)}
              >
                Start
              </button>
            )}
          </div>
        </div>
      ) : null}
      {next ? (
        <button type="button" className="now-next-item is-next" onClick={() => onOpenBlock(next.id)}>
          <span className="now-next-pill next">
            {isToday ? `Next in ${formatLeft(next.startMinutes - mins).replace(' left', '')}` : 'First up'}
          </span>
          <span className="now-next-title">
            <BlockGoalNumber block={next} date={date} />
            {next.title}
          </span>
          <span className="now-next-time">
            {formatMinutes(next.startMinutes)}–{formatMinutes(next.startMinutes + next.durationMinutes)}
          </span>
        </button>
      ) : null}
    </section>
  )
}
