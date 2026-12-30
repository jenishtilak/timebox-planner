import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { carryUnfinished, withDay } from './model'
import { loadPlanner, savePlanner, sanitizePlanner } from './storage'
import {
  SLOT_MINUTES,
  canPlace,
  defaultData,
  findFreeStart,
  getDay,
  nextColor,
  nowMinutes,
  todayKey,
  uid,
} from './time'
import type {
  BlockColor,
  DayPage,
  DragPayload,
  PlannerData,
  PriorityItem,
  Settings,
  TimeBlock,
} from './types'

type PlannerContextValue = {
  ready: boolean
  data: PlannerData
  date: string
  day: DayPage
  setDate: (date: string) => void
  addDump: (text: string) => void
  updateDump: (id: string, text: string) => void
  toggleDump: (id: string) => void
  deleteDump: (id: string) => void
  setPriorityText: (index: number, text: string) => void
  togglePriority: (index: number) => void
  clearPriority: (index: number) => void
  promoteDump: (dumpId: string, slot?: number) => 'ok' | 'full' | 'already' | 'missing'
  placeOnTimeline: (payload: DragPayload, startMinutes?: number) => TimeBlock | null
  addBlock: (input: {
    title: string
    startMinutes: number
    durationMinutes: number
    color?: BlockColor
    priority?: boolean
    sourceKind?: 'dump' | 'priority'
    sourceId?: string
  }) => TimeBlock | null
  updateBlock: (id: string, patch: Partial<TimeBlock>) => boolean
  deleteBlock: (id: string) => void
  toggleBlock: (id: string) => void
  updateSettings: (patch: Partial<Settings>) => void
  replaceData: (raw: unknown) => boolean
  carryOver: () => number
}

const PlannerContext = createContext<PlannerContextValue | null>(null)

export function PlannerProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [data, setData] = useState<PlannerData>(defaultData)
  const [date, setDate] = useState(todayKey)
  const dataRef = useRef(data)
  const dateRef = useRef(date)

  useEffect(() => {
    dataRef.current = data
    dateRef.current = date
  }, [data, date])

  const commit = useCallback((next: PlannerData) => {
    dataRef.current = next
    setData(next)
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadPlanner().then((loaded) => {
      if (cancelled) return
      dataRef.current = loaded
      setData(loaded)
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    const timer = window.setTimeout(() => {
      void savePlanner(data)
    }, 180)
    const flush = () => {
      void savePlanner(dataRef.current)
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [data, ready])

  const day = useMemo(() => getDay(data, date), [data, date])

  const addDump = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: [...page.dump, { id: uid(), text: trimmed, done: false }],
      })),
    )
  }, [commit])

  const updateDump = useCallback((id: string, text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: page.dump.map((item) => (item.id === id ? { ...item, text: trimmed } : item)),
        priorities: page.priorities.map((priority) =>
          priority?.dumpId === id ? { ...priority, text: trimmed } : priority,
        ) as DayPage['priorities'],
        blocks: page.blocks.map((block) =>
          block.sourceKind === 'dump' && block.sourceId === id ? { ...block, title: trimmed } : block,
        ),
      })),
    )
  }, [commit])

  const toggleDump = useCallback((id: string) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: page.dump.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
      })),
    )
  }, [commit])

  const deleteDump = useCallback((id: string) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        dump: page.dump.filter((item) => item.id !== id),
        priorities: page.priorities.map((priority) =>
          priority?.dumpId === id ? { ...priority, dumpId: undefined } : priority,
        ) as DayPage['priorities'],
      })),
    )
  }, [commit])

  const setPriorityText = useCallback((index: number, text: string) => {
    const trimmed = text.trim()
    commit(
      withDay(dataRef.current, dateRef.current, (page) => {
        const priorities = [...page.priorities] as DayPage['priorities']
        const existing = priorities[index]
        if (!trimmed) {
          priorities[index] = null
          return { ...page, priorities }
        }
        if (existing) {
          priorities[index] = { ...existing, text: trimmed }
          return {
            ...page,
            priorities,
            blocks: page.blocks.map((block) =>
              block.sourceKind === 'priority' && block.sourceId === existing.id
                ? { ...block, title: trimmed }
                : block,
            ),
          }
        }
        priorities[index] = { id: uid(), text: trimmed, done: false }
        return { ...page, priorities }
      }),
    )
  }, [commit])

  const togglePriority = useCallback((index: number) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => {
        const priorities = [...page.priorities] as DayPage['priorities']
        const existing = priorities[index]
        if (!existing) return page
        const done = !existing.done
        priorities[index] = { ...existing, done }
        return {
          ...page,
          priorities,
          dump: existing.dumpId
            ? page.dump.map((item) => (item.id === existing.dumpId ? { ...item, done } : item))
            : page.dump,
          blocks: page.blocks.map((block) =>
            block.sourceKind === 'priority' && block.sourceId === existing.id ? { ...block, done } : block,
          ),
        }
      }),
    )
  }, [commit])

  const clearPriority = useCallback((index: number) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => {
        const priorities = [...page.priorities] as DayPage['priorities']
        priorities[index] = null
        return { ...page, priorities }
      }),
    )
  }, [commit])

  const promoteDump = useCallback((dumpId: string, slot?: number) => {
    const page = getDay(dataRef.current, dateRef.current)
    const item = page.dump.find((entry) => entry.id === dumpId)
    if (!item) return 'missing'
    if (page.priorities.some((priority) => priority?.dumpId === dumpId)) return 'already'
    const target = slot ?? page.priorities.findIndex((priority) => priority === null)
    if (target < 0 || target > 2 || page.priorities[target]) return 'full'
    commit(
      withDay(dataRef.current, dateRef.current, (current) => {
        const priorities = [...current.priorities] as DayPage['priorities']
        const next: PriorityItem = { id: uid(), text: item.text, done: item.done, dumpId: item.id }
        priorities[target] = next
        return { ...current, priorities }
      }),
    )
    return 'ok'
  }, [commit])

  const addBlock = useCallback((input: {
    title: string
    startMinutes: number
    durationMinutes: number
    color?: BlockColor
    priority?: boolean
    sourceKind?: 'dump' | 'priority'
    sourceId?: string
  }) => {
    const current = dataRef.current
    const page = getDay(current, dateRef.current)
    const durationMinutes = Math.max(SLOT_MINUTES, input.durationMinutes)
    const candidate = { startMinutes: input.startMinutes, durationMinutes }
    if (
      input.startMinutes < current.settings.dayStartMinutes ||
      input.startMinutes + durationMinutes > current.settings.dayEndMinutes ||
      !canPlace(page.blocks, candidate)
    ) {
      return null
    }
    const created: TimeBlock = {
      id: uid(),
      title: input.title.trim() || 'Time box',
      startMinutes: input.startMinutes,
      durationMinutes,
      color: input.color ?? nextColor(page.blocks),
      done: false,
      priority: Boolean(input.priority),
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
    }
    commit(
      withDay(current, dateRef.current, (dayPage) => ({
        ...dayPage,
        blocks: [...dayPage.blocks, created],
      })),
    )
    return created
  }, [commit])

  const placeOnTimeline = useCallback((payload: DragPayload, startMinutes?: number) => {
    const current = dataRef.current
    const page = getDay(current, dateRef.current)
    const preferred =
      startMinutes ??
      (dateRef.current === todayKey()
        ? Math.max(current.settings.dayStartMinutes, Math.ceil(nowMinutes() / SLOT_MINUTES) * SLOT_MINUTES)
        : current.settings.dayStartMinutes)
    const hourStart = findFreeStart(current.settings, page.blocks, 60, preferred)
    const halfStart = hourStart ?? findFreeStart(current.settings, page.blocks, SLOT_MINUTES, preferred)
    if (halfStart === null) return null
    return addBlock({
      title: payload.text,
      startMinutes: halfStart,
      durationMinutes: hourStart === null ? SLOT_MINUTES : 60,
      priority: payload.priority,
      sourceKind: payload.kind,
      sourceId: payload.id,
      color: payload.priority ? 'ochre' : undefined,
    })
  }, [addBlock])

  const updateBlock = useCallback((id: string, patch: Partial<TimeBlock>) => {
    const current = dataRef.current
    const page = getDay(current, dateRef.current)
    const existing = page.blocks.find((block) => block.id === id)
    if (!existing) return false
    const next = { ...existing, ...patch, id: existing.id }
    next.title = next.title.trim() || existing.title
    next.durationMinutes = Math.max(SLOT_MINUTES, next.durationMinutes)
    if (
      next.startMinutes < current.settings.dayStartMinutes ||
      next.startMinutes + next.durationMinutes > current.settings.dayEndMinutes ||
      !canPlace(page.blocks, next, id)
    ) {
      return false
    }
    commit(
      withDay(current, dateRef.current, (dayPage) => ({
        ...dayPage,
        blocks: dayPage.blocks.map((block) => (block.id === id ? next : block)),
      })),
    )
    return true
  }, [commit])

  const deleteBlock = useCallback((id: string) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        blocks: page.blocks.filter((block) => block.id !== id),
      })),
    )
  }, [commit])

  const toggleBlock = useCallback((id: string) => {
    commit(
      withDay(dataRef.current, dateRef.current, (page) => ({
        ...page,
        blocks: page.blocks.map((block) => (block.id === id ? { ...block, done: !block.done } : block)),
      })),
    )
  }, [commit])

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const current = dataRef.current
    const settings = { ...current.settings, ...patch }
    if (settings.dayEndMinutes <= settings.dayStartMinutes) return
    commit({ ...current, settings })
  }, [commit])

  const replaceData = useCallback((raw: unknown) => {
    const parsed = sanitizePlanner(raw)
    if (!parsed) return false
    commit(parsed)
    return true
  }, [commit])

  const carryOver = useCallback(() => {
    const result = carryUnfinished(dataRef.current, dateRef.current)
    commit(result.data)
    return result.copied
  }, [commit])

  const value = useMemo<PlannerContextValue>(
    () => ({
      ready,
      data,
      date,
      day,
      setDate,
      addDump,
      updateDump,
      toggleDump,
      deleteDump,
      setPriorityText,
      togglePriority,
      clearPriority,
      promoteDump,
      placeOnTimeline,
      addBlock,
      updateBlock,
      deleteBlock,
      toggleBlock,
      updateSettings,
      replaceData,
      carryOver,
    }),
    [
      ready,
      data,
      date,
      day,
      addDump,
      updateDump,
      toggleDump,
      deleteDump,
      setPriorityText,
      togglePriority,
      clearPriority,
      promoteDump,
      placeOnTimeline,
      addBlock,
      updateBlock,
      deleteBlock,
      toggleBlock,
      updateSettings,
      replaceData,
      carryOver,
    ],
  )

  return <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>
}

export function usePlanner(): PlannerContextValue {
  const value = useContext(PlannerContext)
  if (!value) throw new Error('usePlanner must be used within PlannerProvider')
  return value
}
