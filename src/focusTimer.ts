export type FocusTimerState = {
  blockId: string
  date: string
  title: string
  endAtMs: number
  pausedRemainingMs: number | null
}

export const FOCUS_TIMER_KEY = 'timebox-focus-timer:v1'

export function boxEndEpochMs(date: string, endMinutes: number): number {
  const [y, m, d] = date.split('-').map(Number)
  const h = Math.floor(endMinutes / 60)
  const min = endMinutes % 60
  return new Date(y, (m || 1) - 1, d || 1, h, min, 0, 0).getTime()
}

export function startFocusTimer(
  block: { id: string; title: string; startMinutes: number; durationMinutes: number },
  date: string,
  nowMs = Date.now(),
): FocusTimerState {
  const boxEnd = boxEndEpochMs(date, block.startMinutes + block.durationMinutes)
  const fallbackEnd = nowMs + Math.max(1, block.durationMinutes) * 60_000
  const endAtMs = boxEnd > nowMs ? boxEnd : fallbackEnd
  return {
    blockId: block.id,
    date,
    title: block.title,
    endAtMs,
    pausedRemainingMs: null,
  }
}

export function focusRemainingMs(state: FocusTimerState, nowMs = Date.now()): number {
  if (state.pausedRemainingMs !== null) return Math.max(0, state.pausedRemainingMs)
  return Math.max(0, state.endAtMs - nowMs)
}

export function pauseFocusTimer(state: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  if (state.pausedRemainingMs !== null) return state
  return {
    ...state,
    pausedRemainingMs: Math.max(0, state.endAtMs - nowMs),
  }
}

export function resumeFocusTimer(state: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  if (state.pausedRemainingMs === null) return state
  return {
    ...state,
    endAtMs: nowMs + state.pausedRemainingMs,
    pausedRemainingMs: null,
  }
}

export function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function loadFocusTimer(): FocusTimerState | null {
  try {
    const raw = localStorage.getItem(FOCUS_TIMER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<FocusTimerState>
    if (
      typeof parsed.blockId !== 'string' ||
      typeof parsed.date !== 'string' ||
      typeof parsed.title !== 'string' ||
      typeof parsed.endAtMs !== 'number'
    ) {
      return null
    }
    return {
      blockId: parsed.blockId,
      date: parsed.date,
      title: parsed.title,
      endAtMs: parsed.endAtMs,
      pausedRemainingMs: typeof parsed.pausedRemainingMs === 'number' ? parsed.pausedRemainingMs : null,
    }
  } catch {
    return null
  }
}

export function saveFocusTimer(state: FocusTimerState | null): void {
  try {
    if (!state) localStorage.removeItem(FOCUS_TIMER_KEY)
    else localStorage.setItem(FOCUS_TIMER_KEY, JSON.stringify(state))
  } catch {
    /* ignore storage errors */
  }
}
