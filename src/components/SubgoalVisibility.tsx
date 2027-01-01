import { BookedTimes } from './BookedPeriods'
import { GoalHealthBadge } from './GoalHealth'
import { TermChip } from './GoalTerms'
import { PlaceChips } from './Places'
import { resolver } from '../places'
import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../PlannerContext'
import { monthKey, todayKey, weekStartKey } from '../time'
import {
  nearDuplicate, countSubgoalTree, destinationDate, duplicateWarnings, getApplyResult, laterWeekSubgoals,
  locatedGoals, periodLabel, publishApplyResult, subgoalTree, subscribeApplyResult,
  type Destination, type LocatedGoal, type SubgoalTreeNode,
} from '../subgoalVisibility'
import { GoalNumber } from './GoalNumber'
import { setUnplannedFilter } from './GoalHealth'
import '../v26.css'

function navigate(d: Destination, setDate: (s: string) => void, setView: (v: 'year' | 'month' | 'week' | 'day') => void, id?: string) {
  setUnplannedFilter(false)
  setDate(destinationDate(d))
  setView(d.scope)
  window.scrollTo({ top: 0 })
  if (!id) return
  window.setTimeout(() => {
    const selectors = ['[data-goal-id="' + CSS.escape(id) + '"]']
    const el = document.querySelector<HTMLElement>(selectors.join(','))
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.add('subgoal-target')
      window.setTimeout(() => el.classList.remove('subgoal-target'), 1800)
    }
  }, 120)
}

export function PeriodLink({ destination, goalId, onNavigate }: { destination: Destination; goalId?: string; onNavigate?: () => void }) {
  const { setDate, setView } = usePlanner()
  return (
    <button type="button" className="subgoal-period" aria-label={'Open ' + periodLabel(destination)}
      onClick={() => { onNavigate?.(); navigate(destination, setDate, setView, goalId) }}>
      {periodLabel(destination)}
    </button>
  )
}

function ChildRow({ item, nested = [], onNavigate, showParent = false }: {
  item: LocatedGoal; nested?: SubgoalTreeNode[]; onNavigate?: () => void; showParent?: boolean
}) {
  const { data, setDate, setView } = usePlanner()
  const parent = showParent && item.goal.parentId ? locatedGoals(data).find((g) => g.goal.id === item.goal.parentId)?.goal : undefined
  const placeIds = resolver(data).goalPlaces(item.goal.id)
  const showTerm = !!(item.goal.targetMonth || item.goal.term)
  const go = () => { onNavigate?.(); navigate(item, setDate, setView, item.goal.id) }
  return (
    <li className={'subgoal-row' + (item.goal.done ? ' done' : '')} data-child-id={item.goal.id}>
      <button type="button" className="subgoal-link" onClick={go}>
        <GoalNumber id={item.goal.id} />
        <span>{item.goal.done ? '✓ ' : ''}{item.goal.text}</span>
      </button>
      {parent ? <small className="subgoal-parent">{parent.text}</small> : null}
      <PeriodLink destination={item} goalId={item.goal.id} onNavigate={onNavigate} />
      {placeIds.length ? <PlaceChips data={data} placeIds={placeIds} /> : null}
      {showTerm ? <TermChip goal={item.goal} /> : null}
      <GoalHealthBadge goalId={item.goal.id} />
      <BookedTimes goalId={item.goal.id} />
      {nested.length ? (
        <ul className="subgoal-nested">
          {nested.map((child) => (
            <ChildRow key={child.item.scope + child.item.key + child.item.goal.id} item={child.item} nested={child.children} onNavigate={onNavigate} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function ChildSubgoals({ parentId, onNavigate }: { parentId: string; onNavigate?: () => void }) {
  const { data } = usePlanner()
  const tree = subgoalTree(data, parentId)
  if (!tree.length) return null
  const { done, total } = countSubgoalTree(tree)
  return (
    <details className="child-subgoals" open aria-label="Sub-goals">
      <summary className="child-subgoals-title">Sub-goals ({done}/{total} done)</summary>
      <ul>{tree.map((node) => <ChildRow key={node.item.scope + node.item.key + node.item.goal.id} item={node.item} nested={node.children} onNavigate={onNavigate} />)}</ul>
    </details>
  )
}

export function LaterWeeks() {
  const { data, date } = usePlanner()
  const items = laterWeekSubgoals(data, monthKey(date), todayKey())
  if (!items.length) return null
  return (
    <details className="panel later-weeks" open>
      <summary>In later weeks ({items.length})</summary>
      <ul>{items.map((c) => <ChildRow key={c.key + c.goal.id} item={c} showParent />)}</ul>
    </details>
  )
}

export function DuplicateNotice({ parentId, text, preview = [], unparentedWeek }: {
  parentId?: string; text: string; preview?: string[]; unparentedWeek?: string
}) {
  const { data } = usePlanner()
  const warnings = unparentedWeek && !parentId
    ? (data.weeks[unparentedWeek]?.goals ?? []).flatMap((g) => duplicateWarningsFor(g.text, text))
    : duplicateWarnings(data, parentId, text, preview)
  return <WarningList warnings={warnings} />
}

function duplicateWarningsFor(existing: string, text: string) {
  // Compare through a minimal planner-independent check below.
  return text.trim() && nearDuplicate(existing, text) ? [{ text: existing }] : []
}

function WarningList({ warnings }: { warnings: { text: string; period?: string; inPreview?: boolean }[] }) {
  if (!warnings.length) return null
  return (
    <div className="duplicate-warning" role="alert">
      <strong>Possible duplicate:</strong>{' '}
      {warnings.slice(0, 3).map((w, i) => (
        <span key={i}>{i ? '; ' : ''}“{w.text}”{w.period ? ' (' + w.period + ')' : w.inPreview ? ' (in this preview)' : ''}</span>
      ))}
      {warnings.length > 3 ? ' and ' + (warnings.length - 3) + ' more' : ''}. Check before adding.
    </div>
  )
}

export function ApplyResultPanel() {
  const result = useSyncExternalStore(subscribeApplyResult, getApplyResult, getApplyResult)
  const { setDate, setView } = usePlanner()
  if (!result) return null
  const first = result.destinations[0]
  return createPortal(
    <aside className="apply-result" role="status" aria-label="Planning result">
      <button type="button" className="icon-btn apply-result-close" aria-label="Dismiss result" onClick={() => publishApplyResult(null)}>×</button>
      <strong>
        {result.added
          ? result.added + ' added: ' + result.destinations.map(periodLabel).join(', ')
          : 'Nothing new was added.'}
      </strong>
      {first ? (
        <div className="apply-result-links">
          <button type="button" className="primary-btn" onClick={() => { navigate(first, setDate, setView); if (result.destinations.length === 1 && !result.skipped.length) publishApplyResult(null) }}>
            Go to {periodLabel(first)}
          </button>
          {result.destinations.slice(1).map((d) => (
            <button type="button" key={d.scope + d.key + !!d.dump} className="subgoal-period" onClick={() => navigate(d, setDate, setView)}>
              Go to {periodLabel(d)}
            </button>
          ))}
        </div>
      ) : null}
      {result.skipped.length ? (
        <div className="apply-skipped">
          <strong>Skipped ({result.skipped.length})</strong>
          <ul>{result.skipped.map((s, i) => <li key={i}>{s.text}: {s.reason}</li>)}</ul>
        </div>
      ) : null}
    </aside>,
    document.body,
  )
}

export function currentPeriods() {
  const today = todayKey()
  return { week: weekStartKey(today), month: monthKey(today) }
}
