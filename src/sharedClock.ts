import { useEffect, useState } from 'react'

type Listener = (now: Date) => void

let currentMinute = Math.floor(Date.now() / 60000)
let currentDate = new Date()
const listeners = new Set<Listener>()
let timer: number | null = null

function tick() {
  const now = new Date()
  const nextMinute = Math.floor(now.getTime() / 60000)
  if (nextMinute === currentMinute) return
  currentMinute = nextMinute
  currentDate = now
  for (const fn of listeners) fn(now)
}

function startIfNeeded() {
  if (timer !== null) return
  timer = window.setInterval(tick, 15000)
  window.addEventListener('focus', tick)
  document.addEventListener('visibilitychange', tick)
}

function stopIfIdle() {
  if (listeners.size > 0 || timer === null) return
  window.clearInterval(timer)
  timer = null
  window.removeEventListener('focus', tick)
  document.removeEventListener('visibilitychange', tick)
}

/** Shared minute-resolution clock: only triggers a re-render when the minute actually changes. */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => {
    const fresh = new Date()
    const m = Math.floor(fresh.getTime() / 60000)
    if (m !== currentMinute) {
      currentMinute = m
      currentDate = fresh
    }
    return currentDate
  })

  useEffect(() => {
    const onTick: Listener = (next) => setNow(next)
    listeners.add(onTick)
    startIfNeeded()
    return () => {
      listeners.delete(onTick)
      stopIfIdle()
    }
  }, [])

  return now
}
