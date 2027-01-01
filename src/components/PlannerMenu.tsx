import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const SELECTION_EVENT = 'timebox-collect-ai-selection'

export function useAiSelection(ids: string[]) {
  const ref = useRef(ids)
  ref.current = ids
  useEffect(() => {
    const collect = (event: Event) => {
      ;(event as CustomEvent<string[]>).detail.push(...ref.current)
    }
    window.addEventListener(SELECTION_EVENT, collect)
    return () => window.removeEventListener(SELECTION_EVENT, collect)
  }, [])
}

export function collectAiSelection(): string[] {
  const ids: string[] = []
  window.dispatchEvent(new CustomEvent<string[]>(SELECTION_EVENT, { detail: ids }))
  return [...new Set(ids)]
}

export function Popover({ label, open, setOpen, trigger, className = '', children }: {
  label: string
  open: boolean
  setOpen: (open: boolean) => void
  trigger: ReactNode
  className?: string
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const [position, setPosition] = useState({ top: 0, left: 0, maxHeight: 400 })

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = button.current?.getBoundingClientRect()
      if (!r) return
      const width = Math.min(300, window.innerWidth - 24)
      const left = Math.max(12, Math.min(r.right - width, window.innerWidth - width - 12))
      const below = window.innerHeight - r.bottom - 12
      if (below < 220 && r.top > below) {
        const maxHeight = Math.max(120, r.top - 18)
        setPosition({ top: Math.max(12, r.top - 6 - Math.min(menu.current?.scrollHeight ?? 300, maxHeight)), left, maxHeight })
      } else {
        setPosition({ top: r.bottom + 6, left, maxHeight: Math.max(120, below) })
      }
    }
    place()
    const frame = requestAnimationFrame(place)
    const outside = (e: Event) => {
      const t = e.target as Node
      if (!button.current?.contains(t) && !menu.current?.contains(t)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (menu.current?.contains(document.activeElement) || document.activeElement === button.current)) {
        const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
        if (!items.length) return
        e.preventDefault()
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        const next = e.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1)
        items[next]?.focus()
      }
    }
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open, setOpen])

  return (
    <>
      <button ref={button} type="button" className={'planner-menu-trigger ' + className} aria-label={label}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}>{trigger}</button>
      {open ? createPortal(
        <div ref={menu} id={id} className="planner-menu" role="menu" aria-label={label}
          style={{ top: position.top, left: position.left, maxHeight: position.maxHeight }}>
          {children}
        </div>, document.body) : null}
    </>
  )
}

export type MenuAction = {
  id: string
  label: string
  run?: () => void
  children?: Array<{ id: string; label: string; run: () => void; warning?: boolean }>
  disabled?: boolean
  hint?: string
}

export function PlanWithAiMenu({ actions, busy }: { actions: MenuAction[]; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const [group, setGroup] = useState<string | null>(null)
  const change = (value: boolean) => {
    setOpen(value)
    if (!value) setGroup(null)
  }
  // Keep the callback stable for the popover effect.
  const stable = useRef(change)
  stable.current = change
  const [setMenuOpen] = useState(() => (value: boolean) => stable.current(value))
  const current = actions.find((a) => a.id === group)

  return (
    <Popover label="Plan with AI" open={open} setOpen={setMenuOpen} className="plan-ai-trigger"
      trigger={<>{busy ? 'Asking Nemotron…' : 'Plan with AI'} <span aria-hidden="true">▾</span></>}>
      {current ? (
        <>
          <button type="button" role="menuitem" onClick={() => setGroup(null)}>← Back</button>
          <p className="planner-menu-label">{current.label}</p>
          {current.children?.length ? current.children.map((child) => (
            <button key={child.id} type="button" role="menuitem" onClick={() => { change(false); child.run() }}>
              {child.label}
              {child.warning ? <small>Overlaps a manually skipped day</small> : null}
            </button>
          )) : <p className="planner-menu-note">{current.hint ?? 'Nothing available here yet.'}</p>}
        </>
      ) : actions.map((action) => (
        <button key={action.id} type="button" role="menuitem" disabled={action.disabled}
          aria-haspopup={action.children ? 'menu' : undefined}
          onClick={() => {
            if (action.children) setGroup(action.id)
            else {
              change(false)
              action.run?.()
            }
          }}>
          {action.label}{action.children ? <span aria-hidden="true" className="planner-menu-arrow">›</span> : null}
          {action.hint ? <small>{action.hint}</small> : null}
        </button>
      ))}
    </Popover>
  )
}

export type BannerItem = {
  id: string
  className?: string
  text: string
  action: string
  run: () => void
  dismissLabel: string
}

const BANNER_KEY = 'timebox-planner-dismissed-banners'

type Dismissal = { day: string; ids: string[] }

function readDismissals(day: string): Dismissal {
  try {
    const value = JSON.parse(localStorage.getItem(BANNER_KEY) ?? 'null') as Dismissal | null
    if (value && value.day === day && Array.isArray(value.ids)) return value
  } catch {
    // Storage may be unavailable.
  }
  return { day, ids: [] }
}

export function usePlannerClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const update = () => setNow(new Date())
    const timer = window.setInterval(update, 30000)
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return now
}

export function PriorityBanners({ items, day, dismissed, onDismiss }: {
  items: BannerItem[]
  day: string
  dismissed: Dismissal
  onDismiss: (id: string) => void
}) {
  const visible = items.filter((item) => dismissed.day !== day || !dismissed.ids.includes(item.id))
  const [index, setIndex] = useState(0)
  if (!visible.length) return null
  const active = index < visible.length ? index : 0
  const item = visible[active]!
  return (
    <div className={'app-banner priority-banner' + (item.className ? ' ' + item.className : '')} role="status" data-banner={item.id}>
      <span className="priority-banner-text">{item.text}</span>
      <button type="button" className="primary-btn" onClick={item.run}>{item.action}</button>
      {visible.length > 1 ? (
        <button type="button" className="text-btn priority-banner-more" onClick={() => setIndex((active + 1) % visible.length)}
          aria-label={'Notification ' + (active + 1) + ' of ' + visible.length + ', show next notification'}>
          {active + 1} of {visible.length} · More
        </button>
      ) : null}
      <button type="button" className="icon-btn" aria-label={item.dismissLabel}
        onClick={() => { onDismiss(item.id); setIndex(0) }}>×</button>
    </div>
  )
}

export function useBannerDismissals(day: string) {
  const [state, setState] = useState<Dismissal>(() => readDismissals(day))
  const current = state.day === day ? state : readDismissals(day)
  const dismiss = (id: string) => {
    const base = readDismissals(day)
    const ids = [...new Set([...(current.day === day ? current.ids : []), ...base.ids, id])]
    const next = { day, ids }
    setState(next)
    try { localStorage.setItem(BANNER_KEY, JSON.stringify(next)) } catch { /* Keep in memory. */ }
  }
  return { current, dismiss }
}

export function HeaderNotifications({ items, day, dismissed, onDismiss }: {
  items: BannerItem[]
  day: string
  dismissed: Dismissal
  onDismiss: (id: string) => void
}) {
  const visible = items.filter((item) => dismissed.day !== day || !dismissed.ids.includes(item.id))
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (!visible.length) return null
  return (
    <div className="notif-wrap" ref={ref}>
      <button
        type="button"
        className="notif-chip"
        aria-label={visible.length + (visible.length === 1 ? ' notification' : ' notifications')}
        aria-expanded={open}
        data-notifications-chip
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">🔔</span> {visible.length}
      </button>
      {open ? (
        <div className="notif-popover" role="region" aria-label="Notifications">
          {visible.map((item) => (
            <div key={item.id} className="notif-item" data-banner={item.id}>
              <span className="notif-item-text">{item.text}</span>
              <button type="button" className="primary-btn" onClick={() => { setOpen(false); item.run() }}>{item.action}</button>
              <button type="button" className="icon-btn" aria-label={item.dismissLabel} onClick={() => onDismiss(item.id)}>×</button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
