import { InfoTip } from './InfoTip'
import { TermQueue } from './TermPlanning'
import { TermPlanning } from './TermPlanning'
import { CapacityLedger } from '../capacity'
import { WeekCapacityLedger } from '../weekCapacity'
import { AllocationList } from './ParentAllocations'
import { parentAllocations } from '../parentAllocation'
import { bookedTimeLabel } from '../bookedPeriods'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePlanner } from '../PlannerContext'
import { goalHealth } from '../goalHealth'
import { goalNumber, nextChildNumbers } from '../goalNumbers'
import { goalCatalog } from '../priorityHierarchy'
import { termMonthsList } from '../termCoverage'
import { priorityPage, rankedPriorities } from '../completedPriorities'
import { fmtHours } from '../capacity'
import { skipDayInfo, isDateKey } from '../skipDays'
import { habitDue, preferredLabel } from '../habitSchedule'
import { addDays, formatDayLabel, formatMinutes, formatMonthLabel, formatWeekLabelShort, getYear, monthKey, todayKey, uid, weekStartKey } from '../time'
import {
  activeScopeDates, buildWorkspacePlan, generateWorkspacePlan, scopeDates, spreadWorkspacePlanToTarget, workspaceCandidates,
  defaultWorkspaceSelection, workspaceCapacity, workspaceDailyCap, revalidateWorkspacePlan, workspacePreviewData, type WorkspaceConflict, workspaceEnvironment, workspaceHasChanges, workspaceTreeHours,
  type CascadeNode, type WorkspaceBox, type WorkspacePlan, type WorkspaceScope,
} from '../timeboxWorkspace'
import { encodeWorkspace, reviseWorkspacePlan } from '../timeboxWorkspaceTweak'
import { AiTweakChat } from './AiTweakChat'
import { AutoTag } from './AutoPriorityControls'
import { usePlannerClock } from './PlannerMenu'
import type { GoalItem } from '../types'
import '../v29.css'

export type WorkspaceRequest = { version: number; scope?: WorkspaceScope; selected?: string[] }
export type WorkspaceAction = {
  id: string
  label: string
  description: string
  run?: () => void
  disabled?: boolean
}

type Props = {
  request: WorkspaceRequest | null
  actions: WorkspaceAction[]
  breakdownGoals: Array<{ scope: 'year' | 'month' | 'week'; goal: GoalItem }>
  onBreakDown: (scope: 'year' | 'month' | 'week', goal: GoalItem) => void
  onNextWeek: () => void
}

const h = (n: number) => Number.isFinite(n) ? fmtHours(n) + 'h' : 'No limit'
const toTime = (n: number) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')

function periodLabel(level: string, period: string): string {
  if (level === 'month') return formatMonthLabel(period)
  if (level === 'week') return 'Week of ' + formatWeekLabelShort(period)
  if (level === 'day') return formatDayLabel(period)
  if (level === 'year') return period
  return 'Priority'
}

export function TimeboxWorkspace(props: Props) {
  const [entire, setEntire] = useState(false)
  useEffect(() => { if (props.request) setEntire(false) }, [props.request])
  return (
    <>
      <div className="term-row term-mode" role="group" aria-label="Timebox planning mode">
        <button type="button" className={!entire ? 'primary-btn' : 'ghost-btn'} aria-pressed={!entire} onClick={() => setEntire(false)}>Plan a period</button>
        <button type="button" className={entire ? 'primary-btn' : 'ghost-btn'} aria-pressed={entire} onClick={() => setEntire(true)}>Plan entire term</button>
      </div>
      <div hidden={entire}><PeriodTimeboxWorkspace {...props} /></div>
      {entire ? <TermPlanning /> : <div className="term-mode"><TermQueue compact /></div>}
    </>
  )
}

function PeriodTimeboxWorkspace({ request, actions, breakdownGoals, onBreakDown, onNextWeek }: Props) {
  const planner = usePlanner()
  const { data, nvidiaKey } = planner
  const now = usePlannerClock()
  const today = todayKey(now)
  const [scope, setScope] = useState<WorkspaceScope>({ kind: 'today' })
  const [selection, setSelection] = useState<string[] | null>(null)
  const [notes, setNotes] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [search, setSearch] = useState('')
  const [plan, setPlan] = useState<WorkspacePlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [tweakBusy, setTweakBusy] = useState(false)
  const [error, setError] = useState('')
  const [aiFailed, setAiFailed] = useState(false)
  const [applied, setApplied] = useState('')
  const [newGoal, setNewGoal] = useState('')
  const [newGoalLevel, setNewGoalLevel] = useState<'year' | 'week'>('year')
  const [breakId, setBreakId] = useState('')
  const previewRef = useRef<HTMLElement>(null)
  const [partialYears, setPartialYears] = useState<string[]>([])
  const [removed, setRemoved] = useState<WorkspaceConflict[]>([])
  const [limitError, setLimitError] = useState('')
  const generation = useRef(0)

  useEffect(() => {
    if (!request) return
    generation.current++
    setBusy(false)
    setTweakBusy(false)
    if (request.scope) setScope(request.scope)
    if (request.selected) setSelection(request.selected)
    setPlan(null)
    setRemoved([])
    setError('')
    setAiFailed(false)
  }, [request])

  const minute = Math.floor(now.getTime() / 60000)
  const clock = useMemo(() => new Date(minute * 60000), [minute])
  const candidates = useMemo(() => workspaceCandidates(data, scope, clock), [data, scope, clock])
  const defaults = useMemo(() => defaultWorkspaceSelection(data, candidates), [data, candidates])
  const selected = useMemo(() => (selection ?? defaults).filter((id) => candidates.some((c) => c.id === id)), [selection, defaults, candidates])
  const capacity = useMemo(() => workspaceCapacity(data, scope, clock), [data, scope, clock])
  const dates = scopeDates(scope, clock)
  const env = workspaceEnvironment(data, clock)
  const auto = rankedPriorities(priorityPage(data, 'day', today)).filter((p) => p.autoGoalId && !p.done)
  const skips = dates.flatMap((d) => {
    const info = skipDayInfo(data, d)
    return info && !info.trip ? [{ date: d, label: info.label }] : []
  })
  const trips = (data.trips?.items ?? []).filter((t) => t.status !== 'cancelled' && dates.some((d) => d >= t.startDate && d <= t.endDate))
  const travelMinutes = dates.reduce((sum, d) => sum + env.day(d).blocks.filter((b) => b.travel).reduce((s, b) => s + b.durationMinutes, 0), 0)
  const habits = data.habits.flatMap((habit) => {
    const count = dates.filter((d) => d >= today && habitDue(habit, d)).length
    return count ? [{ habit, count }] : []
  })

  const visible = candidates.filter((c) => {
    const q = search.trim().toLowerCase()
    if (q) return (c.title + ' ' + (goalNumber(data, c.id) ?? '')).toLowerCase().includes(q)
    return showAll || c.relevant || selected.includes(c.id)
  })

  function changeScope(next: WorkspaceScope) {
    if (busy) return
    setScope(next)
    setSelection(null)
    setPlan(null)
    setError('')
    setAiFailed(false)
    setApplied('')
  }

  async function generate(local = false) {
    if (!selected.length || busy) return
    const version = ++generation.current
    setBusy(true)
    setError('')
    setApplied('')
    setAiFailed(false)
    const wholeGoals = selected.filter((id) => candidates.some((c) => c.id === id && c.level === 'year') && !partialYears.includes(id))
    try {
      const result = local
        ? buildWorkspacePlan(data, scope, selected, { wholeGoals }, new Date(), 'local')
        : await generateWorkspacePlan({ data, scope, selected, apiKey: nvidiaKey, notes, wholeGoals })
      if (version !== generation.current) return
      setPlan(result)
      setRemoved([])
      window.setTimeout(() => previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
    } catch (e) {
      if (version !== generation.current) return
      setError(e instanceof Error ? e.message : 'Could not generate a plan.')
      setAiFailed(!local)
    } finally {
      if (version === generation.current) setBusy(false)
    }
  }

  const checked = useMemo(() => {
    if (!plan) return null
    try {
      return { ...revalidateWorkspacePlan(data, plan, clock), error: '' }
    } catch (e) {
      return { plan, conflicts: [] as WorkspaceConflict[], error: e instanceof Error ? e.message : 'Could not check the plan.' }
    }
  }, [data, plan, clock])
  const conflicts = checked?.conflicts ?? []
  const previewData = useMemo(() => {
    if (!plan) return data
    return workspacePreviewData(data, checked?.plan ?? plan, clock)
  }, [data, plan, checked, clock])

  function apply() {
    if (!plan || tweakBusy || busy) return
    try {
      const current = revalidateWorkspacePlan(data, plan, new Date())
      if (!workspaceHasChanges(current.plan)) {
        setPlan(current.plan)
        setRemoved((old) => [...old, ...current.conflicts])
        throw new Error('All included items conflict with your current planner. Regenerate the plan.')
      }
      const result = planner.applyWorkspace(current.plan)
      if (!result.ok) {
        if (result.plan) {
          setPlan(result.plan)
          setRemoved((old) => [...old, ...(result.conflicts ?? [])])
        }
        throw new Error(result.error)
      }
      const skipped = removed.length + current.conflicts.length
      setApplied('Applied ' + result.goals + ' new sub-goal' + (result.goals === 1 ? '' : 's') + ' and ' + result.boxes + ' time box' + (result.boxes === 1 ? '' : 'es') + '.' +
        (skipped ? ' ' + skipped + ' conflicting item' + (skipped === 1 ? ' was' : 's were') + ' not applied.' : ''))
      setPlan(null)
      setRemoved([])
      setError('')
      setSelection(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply the plan.')
    }
  }

  const previewNumbers = useMemo(() => {
    const out: Record<string, string> = {}
    if (!plan) return out
    // Traverse parents before children so nested new goals receive preview numbers.
    const visit = (parent: string, parentCode?: string) => {
      const children = plan.nodes.filter((n) => n.parent === parent && n.fresh && n.include)
      if (parentCode && parentCode !== goalNumber(data, parent)) {
        children.forEach((c, i) => { out[c.id] = parentCode + '.' + (i + 1) })
      } else Object.assign(out, nextChildNumbers(data, parent, children.map((c) => c.id)))
      for (const c of plan.nodes.filter((n) => n.parent === parent)) visit(c.id, out[c.id])
    }
    for (const n of plan.nodes) if (!n.parent) visit(n.id)
    return out
  }, [plan, data])

  const number = (id: string) => {
    const code = goalNumber(data, id) ?? previewNumbers[id]
    return code ? <span className="goal-number">{code}</span> : null
  }

  function toggleNode(id: string) {
    setPlan((p) => p ? { ...p, nodes: p.nodes.map((n) => n.id === id ? { ...n, include: !n.include } : n) } : p)
  }
  function updateBox(id: string, patch: Partial<WorkspaceBox>) {
    setPlan((p) => p ? { ...p, boxes: p.boxes.map((b) => b.id === id ? { ...b, ...patch } : b) } : p)
  }

  function previewPeriod(n: CascadeNode): string {
    if (n.level === 'year' || n.level === 'priority' || n.done) return n.period
    const allocated = parentAllocations(previewData, clock).byGoal
    const segments: Array<{ date: string; start: number }> = []
    const collect = (id: string, seen: Set<string>) => {
      if (seen.has(id)) return
      seen.add(id)
      for (const s of allocated.get(id) ?? []) segments.push({ date: s.date, start: s.startMinutes })
      for (const c of plan?.nodes.filter((x) => x.parent === id) ?? []) collect(c.id, seen)
    }
    collect(n.id, new Set())
    for (const b of plan?.boxes ?? []) {
      if (b.include && b.node === n.id) segments.push({ date: b.date, start: b.startMinutes })
    }
    segments.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
    const first = segments[0]?.date
    if (!first || !includedForPreview(n.id)) return n.period
    return n.level === 'month' ? first.slice(0, 7) : n.level === 'week' ? weekStartKey(first) : first
  }

  function includedForPreview(id: string): boolean {
    let n = plan?.nodes.find((x) => x.id === id)
    const seen = new Set<string>()
    while (n && !seen.has(n.id)) {
      seen.add(n.id)
      if (!n.include || n.done) return false
      const parent = n.parent
      n = plan?.nodes.find((x) => x.id === parent)
    }
    return true
  }

  function tree(n: CascadeNode, parentOff = false, depth = 0): ReactNode {
    if (!plan || depth > 20) return null
    const baseHours = workspaceTreeHours(plan, n.id)
    let sharedMinutes = 0
    const ownBoxes = new Set<string>()
    const collectShared = (id: string, seen: Set<string>, top: boolean) => {
      if (seen.has(id)) return
      seen.add(id)
      for (const b of plan.boxes) if (b.node === id && b.include && includedForPreview(id)) ownBoxes.add(b.date + '|' + b.id)
      if (!top || id === n.id) {
        for (const s of parentAllocations(previewData, clock).byGoal.get(id) ?? []) {
          if (s.parentId !== id) shared.push(s)
        }
      }
      for (const c of plan.nodes) if (c.parent === id && c.include) collectShared(c.id, seen, false)
    }
    const shared: import('../parentAllocation').AllocationSegment[] = []
    if (!n.done && includedForPreview(n.id)) collectShared(n.id, new Set(), true)
    for (const s of shared) if (!ownBoxes.has(s.date + '|' + s.parentId + '|' + s.boxId) && !ownBoxes.has(s.date + '|' + s.boxId)) sharedMinutes += s.durationMinutes
    const hours = { allocated: baseHours.allocated, boxed: baseHours.boxed + sharedMinutes }
    const off = parentOff || !n.include
    const children = plan.nodes.filter((c) => c.parent === n.id)
    const boxes = plan.boxes.filter((b) => b.node === n.id)
    const body = (
      <>
        <div className={'tw-tree-label' + (off ? ' off' : '')} data-tweak-ref={'goal:' + n.id}>
          {!n.done && <input type="checkbox" checked={n.include} disabled={parentOff || tweakBusy}
            aria-label={'Include ' + n.title} onClick={(e) => e.stopPropagation()} onChange={() => toggleNode(n.id)} />}
          <span className="tw-level">{n.level === 'priority' ? 'Priority' : n.level}</span>
          <span className="tw-tree-name">{number(n.id)} <strong>{n.title}</strong>
            <small>{n.level === 'priority' ? priorityPeriod(n.period) : periodLabel(n.level, previewPeriod(n))} · {n.done ? 'Completed' : n.fresh ? 'New' : 'Existing'}</small>
          </span>
          <span className="tw-hours">{h(hours.allocated)}<small>{h(hours.boxed)} in boxes</small></span>
        </div>
        {!off && (parentAllocations(previewData, clock).byGoal.get(n.id) ?? []).length > 0 && (
          <div className="tw-allocated-list">
            {(parentAllocations(previewData, clock).byGoal.get(n.id) ?? []).map((s) => (
              <span key={s.date + ':' + s.boxId + ':' + s.startMinutes}>
                {s.queued ? '#' + s.rank + ' ' : ''}{bookedTimeLabel(s.date, s.startMinutes, s.durationMinutes)} · {h(s.durationMinutes)} in parent box
              </span>
            ))}
          </div>
        )}
        {(children.length > 0 || boxes.length > 0) && (
          <ul>
            {children.map((c) => <li key={c.id}>{tree(c, off, depth + 1)}</li>)}
            {boxes.map((b) => (
              <li key={b.id} className={'tw-tree-box' + (!b.include || off || (b.origin && !includedForPreview(b.origin)) ? ' off' : '')} data-tweak-ref={'box:' + b.id}>
                <input type="checkbox" checked={b.include} disabled={!b.fresh || off || tweakBusy || (!!b.origin && !includedForPreview(b.origin))}
                  aria-label={'Include box ' + b.title + ' ' + formatDayLabel(b.date) + ' ' + formatMinutes(b.startMinutes)}
                  onChange={() => updateBox(b.id, { include: !b.include })} />
                <span><span className="tw-level">box</span> {formatDayLabel(b.date)} · {formatMinutes(b.startMinutes)}–{formatMinutes(b.startMinutes + b.durationMinutes)}
                  {!b.fresh ? <small> Existing box</small> : null}
                  {(b.include && (!b.origin || includedForPreview(b.origin))) && !off ?
                    <AllocationList data={previewData} date={b.date} boxId={b.id} now={clock} numbers={previewNumbers} /> : null}
                </span>
                <strong>{h(b.durationMinutes)}</strong>
              </li>
            ))}
          </ul>
        )}
      </>
    )
    return <div className="tw-node">{body}</div>
  }

  const included = (id: string) => {
    if (!plan) return false
    let n = plan.nodes.find((x) => x.id === id)
    const seen = new Set<string>()
    while (n && !seen.has(n.id)) {
      seen.add(n.id)
      if (!n.include || n.done) return false
      n = plan.nodes.find((x) => x.id === n!.parent)
    }
    return true
  }
  const timelineDates = plan ? [...new Set([
    ...activeScopeDates(plan.scope, now).filter((d) => activeScopeDates(plan.scope, now).length === 1 || !!skipDayInfo(data, d)),
    ...plan.boxes.filter((b) => activeScopeDates(plan.scope, now).includes(b.date)).map((b) => b.date),
  ])].sort() : []

  return (
    <div className="tw-workspace" id="timebox-workspace">
      <section className="tw-intro">
        <div>
          <p className="eyebrow">AI planning workspace</p>
          <h2>
            Plan your time
            <InfoTip
              label="About Timebox workspace"
              text="Choose what to work on, preview a plan, and apply it when it looks right. Year goals are broken down into months, weeks and days."
            />
          </h2>
        </div>
        <div className="tw-capacity" aria-label="Remaining capacity">
          <strong>{h(capacity.remaining)}</strong>
          <span>Remaining capacity</span>
        </div>
      </section>

      <section className="panel tw-section" aria-labelledby="tw-scope">
        <h2 id="tw-scope"><span className="tw-step">1</span> Choose a scope</h2>
        <div className="tw-scopes" role="group" aria-label="Planning scope">
          {([
            ['today', 'Today'], ['day', 'A day'], ['week', 'This week'], ['month', 'This month'],
          ] as const).map(([kind, label]) => (
            <button type="button" key={kind} aria-pressed={scope.kind === kind && !(kind === 'week' && scope.day)}
              className={scope.kind === kind && !(kind === 'week' && scope.day) ? 'active' : ''}
              disabled={busy || tweakBusy}
              onClick={() => changeScope(kind === 'day' ? { kind, day: scope.kind === 'day' && scope.day ? scope.day : addDays(today, 1) } : { kind })}>
              {label}
            </button>
          ))}
          {scope.kind === 'week' && scope.day && <button type="button" className="active" aria-pressed="true">Next week</button>}
        </div>
        {scope.kind === 'day' && (
          <label className="tw-field tw-day">Day to plan
            <input type="date" min={today} value={scope.day ?? today} disabled={busy || tweakBusy}
              onChange={(e) => { if (isDateKey(e.target.value)) changeScope({ kind: 'day', day: e.target.value }) }} />
          </label>
        )}
        <div className="tw-daily-limit">
          <label htmlFor="tw-daily-hours">Daily limit for new work (hours)</label>
          <div className="tw-row">
            <input id="tw-daily-hours" key={String(data.settings.timeboxDailyHours ?? 'auto')} type="number" min={0} max={24} step={0.5}
              disabled={busy || !!plan}
              defaultValue={data.settings.timeboxDailyHours ?? (automaticLimit(data, dates, clock))}
              onBlur={(e) => {
                const value = Number(e.target.value)
                const previous = data.settings.timeboxDailyHours ?? automaticLimit(data, dates, clock)
                if (e.target.value === '') { setLimitError('Enter a daily limit between 0 and 24 hours.'); return }
                if (!Number.isFinite(value) || value < 0 || value > 24) { setLimitError('Enter a daily limit between 0 and 24 hours.'); return }
                setLimitError('')
                if (value !== previous) planner.updateSettings({ timeboxDailyHours: value })
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
            {data.settings.timeboxDailyHours !== undefined && (
              <button type="button" className="text-btn" disabled={busy || !!plan} onClick={() => {
                planner.updateTravelData((current) => {
                  const settings = { ...current.settings }
                  delete settings.timeboxDailyHours
                  return { ...current, settings }
                })
                setLimitError('')
              }}>Use automatic limit</button>
            )}
          </div>
          <p className="fine-print">
            {data.settings.timeboxDailyHours !== undefined ? 'Your saved daily limit includes habit time, reduced when less time or capacity remains.' :
              'Uses your remaining capacity when set (capped by time left after habits); otherwise 6 hours per day including habit time. Edit this to save your own limit.'}
            {' '}Available to plan: {h(dates.filter((d) => d >= today).reduce((sum, d) => sum + workspaceDailyCap(data, d, clock), 0))} across this scope, capped again by shared weekly and monthly capacity.
          </p>
          {limitError && <p className="form-error" role="alert">{limitError}</p>}
        </div>
        <p className="tw-period">{dates.length === 1 ? formatDayLabel(dates[0]!) : formatDayLabel(dates[0]!) + ' – ' + formatDayLabel(dates.at(-1)!)}</p>
        {scope.kind === 'day' && scope.day && scope.day < today && <p className="form-error">This day has passed. Choose today or a future day.</p>}
        <div className="tw-context">
          <div><h3>Capacity</h3>
            <p><strong>{h(capacity.remaining)}</strong> remaining</p>
            <p className="fine-print">{h(capacity.free)} free on the calendar</p>
            {Number.isFinite(capacity.monthLimit) && <p className="fine-print">Monthly limit: {h(capacity.monthLimit)} left</p>}
            {scope.kind !== 'month' && Number.isFinite(capacity.weekLimit) && <p className="fine-print">Weekly limit: {h(capacity.weekLimit)} left</p>}
          </div>
          <div><h3>Skip days</h3>
            {skips.length ? <ul>{skips.map((s) => <li key={s.date}>{formatDayLabel(s.date)} · {s.label}</li>)}</ul> : <p>None</p>}
          </div>
          <div><h3>Habits</h3>
            {habits.length ? <ul>{habits.map(({ habit, count }) => <li key={habit.id}>{habit.name}<small>{h(habit.durationMinutes ?? 30)} · {preferredLabel(habit)}{dates.length > 1 ? ' · ' + count + ' day' + (count === 1 ? '' : 's') : ''}</small></li>)}</ul> : <p>None</p>}
          </div>
          <div><h3>Travel</h3>
            {trips.length > 0 && <ul>{trips.map((t) => <li key={t.id}>{t.title}<small>{formatDayLabel(t.startDate)} – {formatDayLabel(t.endDate)}</small></li>)}</ul>}
            {travelMinutes > 0 ? <p>{h(travelMinutes)} between places</p> : !trips.length ? <p>No travel</p> : null}
          </div>
          <div><h3>Today’s auto priorities</h3>
            {auto.length ? <ul>{auto.map((p) => <li key={p.id}>{number(p.autoGoalId!)} {p.text} <AutoTag /></li>)}</ul> : <p>None</p>}
          </div>
        </div>
      </section>

      <section className="panel tw-section" aria-labelledby="tw-candidates">
        <div className="tw-heading">
          <h2 id="tw-candidates"><span className="tw-step">2</span> Choose goals and priorities</h2>
          <span className="tw-count">{selected.length} selected</span>
        </div>
        <p className="panel-lead">Auto priorities and unplanned items are preselected. Select a year goal to cascade it into a full plan.</p>
        <div className="tw-filters">
          <input type="search" aria-label="Search goals and priorities" placeholder="Search by name or G-number" value={search} onChange={(e) => setSearch(e.target.value)} />
          <label><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show all unfinished</label>
          <button type="button" className="text-btn" disabled={busy || !!plan || !selected.length} onClick={() => setSelection([])}>Clear</button>
          <button type="button" className="text-btn" disabled={busy || !!plan} onClick={() => setSelection(null)}>Reset selection</button>
        </div>
        {visible.length ? (
          <ul className="tw-candidates">
            {visible.map((c) => {
              const health = c.level === 'priority' ? null : goalHealth(data, c.id, clock)
              const checked = selected.includes(c.id)
              return (
                <li key={c.id}>
                  <label className={'tw-candidate' + (checked ? ' selected' : '')}>
                    <input type="checkbox" checked={checked} disabled={busy || !!plan}
                      onChange={() => setSelection(checked ? selected.filter((id) => id !== c.id) : [...selected, c.id])} />
                    {health ? <span className={'tw-health health-' + health.status} role="img" aria-label={'Goal health: ' + health.status.replace('-', ' ')} title={health.reason}><span className="goal-health-dot" /></span>
                      : <span className="tw-health tw-no-health" role="img" aria-label="No goal health" />}
                    <span className="tw-candidate-text"><span>{number(c.id)} <strong>{c.title}</strong></span>
                      <small>{c.level === 'priority' ? 'Priority · ' + priorityPeriod(c.period) : c.level[0]!.toUpperCase() + c.level.slice(1) + ' · ' + periodLabel(c.level, c.period)}</small>
                    </span>
                    <span className="tw-tags">{c.auto && <AutoTag />}{c.unplanned && <span className="tw-unplanned">unplanned</span>}</span>
                  </label>
                  {c.level === 'year' && !!c.unplannedMonths?.length && (
                    <label className="tw-whole-goal">
                      <input type="checkbox" checked={checked && !partialYears.includes(c.id)} disabled={busy || !!plan}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setPartialYears((old) => old.filter((id) => id !== c.id))
                            if (!checked) setSelection([...selected, c.id])
                          } else setPartialYears((old) => [...new Set([...old, c.id])])
                        }} />
                      <span><strong>Plan whole goal</strong> · {c.unplannedMonths.length} unplanned month{c.unplannedMonths.length === 1 ? '' : 's'} ({c.unplannedMonths.map(formatMonthLabel).join(', ')})</span>
                    </label>
                  )}
                </li>
              )
            })}
          </ul>
        ) : <p className="empty">No matching goals or priorities.</p>}
        <form className="tw-new-goal" onSubmit={(e) => {
          e.preventDefault()
          const text = newGoal.trim()
          if (!text) return
          const id = uid()
          planner.updateTravelData((current) => {
            if (newGoalLevel === 'year') {
              const year = today.slice(0, 4)
              const page = getYear(current, year)
              return { ...current, years: { ...current.years, [year]: { ...page, goals: [...page.goals, { id, text, done: false }] } } }
            }
            const week = weekStartKey(dates.find((d) => d >= today) ?? today)
            const page = current.weeks[week] ?? { weekStart: week, goals: [], reviewWell: '', reviewImprove: '' }
            return { ...current, weeks: { ...current.weeks, [week]: { ...page, goals: [...page.goals, { id, text, done: false }] } } }
          })
          setSelection([...selected, id])
          setNewGoal('')
        }}>
          <label className="tw-field">Add a goal
            <input id="timebox-new-goal" aria-label="Add a goal" value={newGoal} disabled={busy || !!plan} onChange={(e) => setNewGoal(e.target.value)} placeholder="New goal" maxLength={140} />
          </label>
          <select aria-label="New goal period" value={newGoalLevel} disabled={busy || !!plan} onChange={(e) => setNewGoalLevel(e.target.value as 'year' | 'week')}>
            <option value="year">This year</option><option value="week">Selected week</option>
          </select>
          <button type="submit" className="ghost-btn" disabled={busy || !!plan || !newGoal.trim()}>Add</button>
        </form>
        <label className="tw-field tw-notes">Notes for this plan
          <textarea value={notes} disabled={busy || !!plan} onChange={(e) => setNotes(e.target.value)} maxLength={1500} placeholder="For example, keep Friday afternoon free or focus on reading in the morning" rows={2} />
        </label>
        {!plan && <button type="button" className="primary-btn tw-generate" disabled={busy || !selected.length || !activeScopeDates(scope, clock).length} onClick={() => void generate()}>
          {busy ? 'Generating plan…' : 'Generate plan'}
        </button>}
        {plan && <p className="fine-print">Go back to editing to change your selection. <button type="button" className="text-btn" disabled={tweakBusy} onClick={() => { setPlan(null); setError('') }}>Edit selection</button></p>}
        {applied && <p className="tw-success" role="status">{applied}</p>}
        {error && !plan && <div className="tw-error" role="alert"><p>{error}</p>
          {aiFailed && <button type="button" className="ghost-btn" onClick={() => void generate(true)}>Create a plan without AI</button>}
        </div>}
      </section>

      {plan && (
        <section className="panel tw-section tw-preview" ref={previewRef} aria-labelledby="tw-preview">
          <h2 id="tw-preview"><span className="tw-step">3</span> Review and tweak</h2>
          <p className="panel-lead">{plan.mode === 'local' ? 'Local plan, created without AI. ' : ''}
            {plan.nodes.filter((n) => n.fresh && included(n.id)).length} new sub-goals · {plan.boxes.filter((b) => b.fresh && b.include && included(b.node)).length} new time boxes. Nothing is saved until you apply.</p>
          {(conflicts.length > 0 || removed.length > 0 || checked?.error) && (
            <div className="tw-warning" role="status">
              <p><strong>{checked?.error || 'Your planner changed after this preview.'}</strong></p>
              {!checked?.error && <p>Conflicting items will not be applied. The remaining items are ready to apply, or you can regenerate the whole plan.</p>}
              {!!(conflicts.length + removed.length) && <ul>
                {[...removed, ...conflicts].map((c, i) => <li key={c.kind + c.id + i}><strong>{c.title}</strong>: {c.reason}</li>)}
              </ul>}
              <button type="button" className="ghost-btn" disabled={busy || tweakBusy || !selected.length}
                onClick={() => void generate(plan.mode === 'local')}>Regenerate</button>
            </div>
          )}
          {plan.notes.length > 0 && <ul className="tw-plan-notes">{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          {plan.roots.some((id) => {
            const g = goalCatalog(data).get(id)
            return g?.targetMonth && termMonthsList(monthKey(today), g.targetMonth).length >= 2 && plan.nodes.some((n) => n.parent === id && n.level === 'month')
          }) && (
            <div className="destination-actions">
              <button type="button" className="ghost-btn" disabled={busy || tweakBusy} onClick={() => setPlan((current) => current ? spreadWorkspacePlanToTarget(data, current, now) : current)}>
                Spread to target
              </button>
            </div>
          )}
          <h3>Goal tree</h3>
          <ul className="tw-tree">{plan.nodes.filter((n) => !n.parent).map((n) => <li key={n.id}>{tree(n)}</li>)}</ul>
          {plan.boxes.filter((b) => !b.fresh && !activeScopeDates(plan.scope, now).includes(b.date)).length > 0 &&
            <p className="fine-print">Existing boxes outside this scope appear in the goal tree.</p>}
          <h3 className="tw-timeline-heading">Timeline</h3>
          <div className="tw-timeline">
            {timelineDates.length === 0 && <p className="empty">No day boxes were scheduled in this scope.</p>}
            {timelineDates.map((date) => {
              const day = env.day(date)
              const proposed = plan.boxes.filter((b) => b.fresh && b.date === date)
              const items = [
                ...day.blocks.map((b) => ({ start: b.startMinutes, existing: b, proposed: undefined as WorkspaceBox | undefined })),
                ...proposed.map((b) => ({ start: b.startMinutes, existing: undefined, proposed: b })),
              ].sort((a, b) => a.start - b.start)
              const skip = skipDayInfo(data, date)
              return (
                <section className="tw-timeline-day" key={date}>
                  <h4>{formatDayLabel(date)}</h4>
                  {skip && <p className="fine-print">{skip.label}</p>}
                  <ol>
                    {items.map((item) => item.existing ? (
                      <li key={'e-' + item.existing.id} className="tw-existing">
                        <time>{formatMinutes(item.start)}</time>
                        <span>{item.existing.title}<small>{h(item.existing.durationMinutes)} · {day.reservedHabits.some((b) => b.id === item.existing!.id) ? 'Reserved habit' : 'Existing'}</small></span>
                      </li>
                    ) : (
                      <li key={'p-' + item.proposed!.id} className={'tw-proposed' + (!item.proposed!.include || !included(item.proposed!.node) ? ' off' : '')} data-tweak-ref={'box:' + item.proposed!.id}>
                        <time>{formatMinutes(item.start)}</time>
                        <div><strong>{number(item.proposed!.node)} {item.proposed!.title}</strong><small>{h(item.proposed!.durationMinutes)} · Proposed</small>
                          {item.proposed!.include && included(item.proposed!.node) && (!item.proposed!.origin || included(item.proposed!.origin)) &&
                            <AllocationList data={previewData} date={item.proposed!.date} boxId={item.proposed!.id} now={clock} numbers={previewNumbers} />}
                          <div className="tw-box-edit">
                            {activeScopeDates(plan.scope, now).length > 1 && <select aria-label={'Date for ' + item.proposed!.title} value={item.proposed!.date} disabled={tweakBusy}
                              onChange={(e) => updateBox(item.proposed!.id, { date: e.target.value })}>
                              {activeScopeDates(plan.scope, now).map((d) => <option key={d} value={d}>{formatDayLabel(d)}</option>)}
                            </select>}
                            <input type="time" step={1800} aria-label={'Start time for ' + item.proposed!.title} value={toTime(item.proposed!.startMinutes)} disabled={tweakBusy}
                              onChange={(e) => {
                                if (!e.target.value) return
                                const [hour, min] = e.target.value.split(':').map(Number)
                                updateBox(item.proposed!.id, { startMinutes: hour! * 60 + min! })
                              }} />
                            <input type="checkbox" aria-label={'Apply box ' + item.proposed!.title + ' ' + formatMinutes(item.start)} checked={item.proposed!.include}
                              disabled={tweakBusy || !included(item.proposed!.node)} onChange={(e) => updateBox(item.proposed!.id, { include: e.target.checked })} />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )
            })}
          </div>
          {error && <div className="tw-error" role="alert"><p>{error}</p>
            <button type="button" className="ghost-btn" disabled={busy || tweakBusy} onClick={() => void generate(plan.mode === 'local')}>Regenerate</button>
          </div>}
          <AiTweakChat<WorkspacePlan>
            key={plan.id}
            value={plan}
            groups={['goal', 'box']}
            encode={encodeWorkspace}
            decode={(_items, p) => p}
            context={() => ({ kind: 'timebox', data })}
            revise={async (p, text, history) => reviseWorkspacePlan(p, text, history, data, nvidiaKey)}
            onChange={setPlan}
            onApply={apply}
            onDiscard={() => { setPlan(null); setError('') }}
            onBack={() => { setPlan(null); setError('') }}
            onBusyChange={setTweakBusy}
            disabled={busy}
            applyDisabled={!workspaceHasChanges(checked?.plan ?? plan) || !!checked?.error}
            applyLabel={conflicts.length ? "Apply remaining items" : "Apply plan"}
          />
        </section>
      )}

      <section className="panel tw-section" aria-labelledby="tw-other">
        <h2 id="tw-other">Other AI actions</h2>
        <div className="tw-actions">
          {actions.map((a) => (
            <button type="button" key={a.id} className="tw-action" disabled={a.disabled || busy} onClick={a.run}>
              <strong>{a.label}</strong><span>{a.description}</span>
            </button>
          ))}
          <div className="tw-action tw-breakdown">
            <label htmlFor="tw-breakdown"><strong>Break down</strong></label>
            <select id="tw-breakdown" value={breakdownGoals.some((g) => g.goal.id === breakId) ? breakId : ''} onChange={(e) => setBreakId(e.target.value)}>
              <option value="">Choose a goal</option>
              {breakdownGoals.map((g) => <option key={g.goal.id} value={g.goal.id}>{goalNumber(data, g.goal.id) ? goalNumber(data, g.goal.id) + ' · ' : ''}{g.goal.text}</option>)}
            </select>
            <button type="button" className="ghost-btn" disabled={busy || !breakId || !breakdownGoals.some((g) => g.goal.id === breakId)}
              onClick={() => { const g = breakdownGoals.find((x) => x.goal.id === breakId); if (g) onBreakDown(g.scope, g.goal) }}>Break down goal</button>
          </div>
          <button type="button" className="tw-action" disabled={busy || tweakBusy} onClick={() => { changeScope({ kind: 'week', day: addDays(weekStartKey(today), 7) }); onNextWeek() }}>
            <strong>Timebox next week</strong><span>Prepare next week’s goals in this workspace</span>
          </button>
        </div>
      </section>
    </div>
  )
}

function automaticLimit(data: import('../types').PlannerData, dates: string[], now: Date): number {
  const hasCapacity = dates.some((d) => new CapacityLedger(data, now).limited(d.slice(0, 7)) || new WeekCapacityLedger(data, now).limited(d))
  if (!hasCapacity) return 6
  const values = dates.map((d) => workspaceDailyCap(data, d, now))
  return values.length ? Math.max(...values) / 60 : 6
}

function priorityPeriod(period: string): string {
  if (/^\d{4}-\d{2}$/.test(period)) return formatMonthLabel(period)
  if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return formatDayLabel(period)
  return period
}
