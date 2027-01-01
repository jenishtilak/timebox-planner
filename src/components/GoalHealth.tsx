import { weeksOfMonth } from '../aiBreakdown'
import { addDays, weekStartKey } from '../time'

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../PlannerContext'
import { buildCatchUpProposal, dailyPriorityPlanned, goalHealth, goalPlacements, planningIndex, planningKey, goalsNeedingAttention, unplannedItems, type Horizon } from '../goalHealth'
import { suggestGoalBreakdown, type BreakdownDraft } from '../aiBreakdown'
import { suggestChildPriorities, type ChildProposal } from '../aiChildPriorities'
import { findPriority, type HierarchyNode } from '../priorityHierarchy'
import { defaultTimeboxOptions, type TimeboxProposal } from '../aiTimebox'
import { priorityKey, type PriorityScopeAll } from '../completedPriorities'
import { todayKey, formatMonthLabel } from '../time'
import { TimeboxPreviewSheet } from './TimeboxPreviewSheet'
import { BreakdownPreview } from './BreakdownPreview'
import { ChildSuggestions } from './PriorityHierarchy'
import { GoalNumber } from './GoalNumber'
import { usePlannerClock } from './PlannerMenu'
import '../goal-health.css'

let filter = false
const listeners = new Set<() => void>()
export function setUnplannedFilter(value: boolean) {
  filter = value
  listeners.forEach((l) => l())
}
export function useUnplannedFilter() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l) } },
    () => filter,
    () => false,
  )
}

type Actions = {
  fix: (goalId: string) => void
  planGoal: (goalId: string) => void
  planPriority: (node: HierarchyNode) => void
  busy: boolean
}
const Context = createContext<Actions | null>(null)

type Preview =
  | { kind: 'catchup'; proposal: TimeboxProposal }
  | { kind: 'breakdown'; draft: BreakdownDraft }
  | { kind: 'children'; parent: HierarchyNode; items: ChildProposal[] }

export function GoalHealthProvider({ children }: { children: ReactNode }) {
  const { data, date, view, nvidiaKey, applyAiTimebox, applyGoalBreakdown } = usePlanner()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const running = useRef(false)
  const request = useRef(0)
  const previousView = useRef(view)

  useEffect(() => {
    if (previousView.current !== view) {
      previousView.current = view
      setUnplannedFilter(false)
    }
  }, [view])
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(t)
  }, [notice])

  async function run(task: () => Promise<Preview>) {
    if (running.current) return
    running.current = true
    const id = ++request.current
    setBusy(true); setError(''); setNotice('')
    try {
      const next = await task()
      if (id === request.current) setPreview(next)
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Could not create an AI plan.')
    } finally {
      if (id === request.current) { running.current = false; setBusy(false) }
    }
  }

  const actions: Actions = {
    busy,
    fix: (goalId) => { void run(async () => ({ kind: 'catchup', proposal: await buildCatchUpProposal(data, goalId, nvidiaKey) })) },
    planGoal: (goalId) => {
      const p = goalPlacements(data).get(goalId)
      if (!p || p.scope === 'day') return
      const goal = (p.scope === 'year' ? data.years[p.key] : p.scope === 'month' ? data.months[p.key] : data.weeks[p.key])?.goals.find((g) => g.id === goalId)
      if (!goal) return
      const scope = p.scope
      const today = todayKey()
      let anchor = p.scope === 'year' ? p.key + '-01-01' : p.scope === 'month' ? p.key + '-01' : date
      const same = p.scope === 'year' ? date.slice(0, 4) === p.key : p.scope === 'month' ? date.slice(0, 7) === p.key : true
      if (same) anchor = date
      if (p.scope === 'month' && today.slice(0, 7) === p.key) anchor = today
      void run(async () => {
        const draft = await suggestGoalBreakdown(data, scope, goal, anchor, nvidiaKey)
        if (scope === 'year' || scope === 'month') {
          const future = scope === 'month'
            ? weeksOfMonth(p.key).filter((w) => addDays(w, 6) >= today)
            : Array.from({ length: 12 }, (_, i) => p.key + '-' + String(i + 1).padStart(2, '0'))
                .filter((m) => m >= today.slice(0, 7) && (!goal.targetMonth || m <= goal.targetMonth))
          if (future.length) {
            draft.items = draft.items.map((item, i) => {
              const past = scope === 'month'
                ? !!item.target && addDays(weekStartKey(item.target), 6) < today
                : !!item.target && item.target < today.slice(0, 7)
              return past ? { ...item, target: future[Math.min(i, future.length - 1)]! } : item
            })
          }
        }
        return { kind: 'breakdown', draft }
      })
    },
    planPriority: (node) => {
      void run(async () => ({ kind: 'children', parent: node, items: await suggestChildPriorities(data, node, nvidiaKey) }))
    },
  }

  const options = defaultTimeboxOptions(data)
  return (
    <Context.Provider value={actions}>
      {children}
      {preview?.kind === 'catchup' && createPortal(
        <TimeboxPreviewSheet
          proposal={preview.proposal} data={data} options={options}
          onChange={(proposal) => setPreview({ kind: 'catchup', proposal })}
          onBack={() => setPreview(null)} onCancel={() => setPreview(null)}
          onApply={() => {
            applyAiTimebox(preview.proposal)
            setPreview(null)
          }} />, document.body)}
      {preview?.kind === 'breakdown' && createPortal(
        <BreakdownPreview draft={preview.draft} onCancel={() => setPreview(null)} onApply={(draft) => {
          applyGoalBreakdown(draft)
          setPreview(null)
        }} />, document.body)}
      {preview?.kind === 'children' && <ChildSuggestions parent={preview.parent} initial={preview.items} onClose={() => setPreview(null)} />}
      {(busy || error || notice) && createPortal(
        <div className="health-feedback" role={error ? 'alert' : 'status'}>
          <span>{busy ? 'Asking AI for a plan…' : error || notice}</span>
          {!busy && <button type="button" className="icon-btn" aria-label="Dismiss planning message" onClick={() => { setError(''); setNotice('') }}>×</button>}
        </div>, document.body)}
    </Context.Provider>
  )
}

export function useGoalHealthActions() { return useContext(Context) }

export function GoalHealthBadge({ goalId, action = true }: { goalId: string; action?: boolean }) {
  const { data } = usePlanner()
  const now = usePlannerClock()
  const actions = useContext(Context)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const health = goalHealth(data, goalId, now)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (!health) return null
  const details = [
    'Target: ' + formatMonthLabel(health.targetMonth),
    health.subgoals ? health.subgoalsDone + '/' + health.subgoals + ' sub-goals done' : '',
    health.priorities ? health.prioritiesDone + '/' + health.priorities + ' priorities done' : '',
    Math.round(health.capacityMinutes / 60 * 10) / 10 + ' h remaining capacity',
  ].filter(Boolean).join(' · ')
  return (
    <span className={'health-dot-wrap health-' + health.status} data-health={health.status} ref={ref}>
      <button
        type="button"
        className="health-dot-btn"
        title={health.reason + ' — ' + details}
        aria-label={'Goal health for ' + health.goal.text + ': ' + health.reason}
        aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }}
      >
        <span className={'health-dot-circle status-' + health.status} aria-hidden="true" />
      </button>
      {open ? (
        <div className="health-dot-popover" role="region" aria-label={'Health details for ' + health.goal.text}>
          <strong>{health.reason}</strong>
          <span className="fine-print">{details}</span>
          <div className="health-dot-popover-actions">
            {action && !!health.parentShortfallMinutes && health.parentGoalId && (
              <button type="button" className="text-btn health-fix" disabled={actions?.busy}
                onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('timebox-open-workspace', { detail: { selected: [health.parentGoalId] } })) }}>
                Add parent time with AI
              </button>
            )}
            {action && health.status !== 'on-track' && actions && (
              <button type="button" className="primary-btn health-fix" disabled={actions.busy} aria-label={'Fix ' + health.goal.text + ' with AI'}
                onClick={() => { setOpen(false); actions.fix(goalId) }}>Fix with AI</button>
            )}
          </div>
        </div>
      ) : null}
    </span>
  )
}

export function UnplannedGoal({ goalId }: { goalId: string }) {
  const { data } = usePlanner()
  const actions = useContext(Context)
  if (!planningIndex(data).get(planningKey.goal(goalId))) return null
  return (
    <div className="unplanned-meta">
      <span className="needs-plan-chip">Needs plan</span>
      <button type="button" className="text-btn" disabled={actions?.busy} aria-label={'Plan ' + (goalId && findGoalText(data, goalId)) + ' with AI'}
        onClick={() => actions?.planGoal(goalId)}>Plan with AI</button>
    </div>
  )
}
function findGoalText(data: import('../types').PlannerData, id: string) {
  for (const pages of [data.years, data.months, data.weeks] as Array<Record<string, { goals: import('../types').GoalItem[] }>>) for (const p of Object.values(pages)) {
    const g = p.goals.find((x) => x.id === id)
    if (g) return g.text
  }
  return 'goal'
}

export function UnplannedPriority({ scope, date, id }: { scope: PriorityScopeAll; date: string; id: string }) {
  const { data } = usePlanner()
  const actions = useContext(Context)
  const key = priorityKey(scope, date)
  if (scope === 'day') {
    return dailyPriorityPlanned(data, key, id) ? <span className="daily-planned">Planned · time box</span> : null
  }
  if (!planningIndex(data).get(planningKey.priority(scope, key, id))) return null
  const n = findPriority(data, scope, key, id)
  if (!n) return null
  return (
    <div className="unplanned-meta">
      <span className="needs-plan-chip">Needs plan</span>
      <button type="button" className="text-btn" disabled={actions?.busy} aria-label={'Plan ' + n.item.text + ' with AI'}
        onClick={() => actions?.planPriority(n)}>Plan with AI</button>
    </div>
  )
}

export function UnplannedControls() {
  const { data, date, view } = usePlanner()
  const only = useUnplannedFilter()
  if (view !== 'year' && view !== 'month' && view !== 'week') return null
  const count = unplannedItems(data, view as Horizon, date).length
  return (
    <div className="unplanned-controls" aria-label="Unplanned items filter">
      <span className={'unplanned-count' + (count ? ' has-items' : '')}>Unplanned: {count}</span>
      <label><input type="checkbox" checked={only} onChange={(e) => setUnplannedFilter(e.target.checked)} />Show unplanned only</label>
    </div>
  )
}

export function GoalHealthStats() {
  const { data } = usePlanner()
  const now = usePlannerClock()
  const attention = goalsNeedingAttention(data, now)
  const unplanned = unplannedItems(data)
  const [only, setOnly] = useState(false)
  const { setDate, setView } = usePlanner()
  const open = (scope: string, period: string) => {
    setDate(scope === 'year' ? period + '-01-01' : scope === 'month' ? period + '-01' : period)
    if (scope === 'year' || scope === 'month' || scope === 'week' || scope === 'day') setView(scope)
  }
  return (
    <>
      <section className="panel goal-health-stats" id="stats-goal-health" aria-labelledby="goal-health-stats-heading">
        <div className="panel-head"><h2 id="goal-health-stats-heading">Goals needing attention</h2></div>
        {attention.length === 0 ? <p className="fine-print">All active goals are on track.</p> : (
          <ul className="health-list">
            {attention.map((h) => (
              <li key={h.goal.id}>
                <button type="button" className="health-open" onClick={() => {
                  const p = goalPlacements(data).get(h.goal.id)
                  if (p) open(p.scope, p.key)
                }}><GoalNumber id={h.goal.id} />{h.goal.text}</button>
                <GoalHealthBadge goalId={h.goal.id} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel unplanned-stats" aria-labelledby="unplanned-stats-heading">
        <div className="panel-head">
          <h2 id="unplanned-stats-heading">Planning gaps</h2>
          <span className={'unplanned-count' + (unplanned.length ? ' has-items' : '')}>Unplanned: {unplanned.length}</span>
        </div>
        <details open={only} onToggle={(e) => setOnly(e.currentTarget.open)}>
          <summary>{unplanned.length ? 'Show unplanned goals and priorities' : 'Everything has a plan'}</summary>
          <ul className="health-list">
            {unplanned.map((item) => (
              <li key={item.key} className="unplanned-card">
                <button type="button" className="health-open" onClick={() => open(item.scope, item.period)}>{item.text} <small>{item.scope[0]!.toUpperCase() + item.scope.slice(1)}</small></button>
                {item.kind === 'goal' ? <UnplannedGoal goalId={item.id} /> : item.scope !== 'year' ? <UnplannedPriority scope={item.scope} date={item.period} id={item.id} /> : null}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </>
  )
}
