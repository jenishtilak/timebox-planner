import { AutoTag } from './AutoPriorityControls'
import { AiTweakChat } from './AiTweakChat'
import { groupItems, ungroup } from '../aiTweak'
import { applyQueueAction } from '../completedPriorities'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePlanner } from '../PlannerContext'
import { childScope,
  addChildPriority, childPeriods, goalDescendants, childProgress, childrenOf, completeHierarchyPriority, defaultChildPeriod,
  effectiveGoalId, findPriority, goalCatalog, goalPriorities, hierarchy, linkedGoalProgress,
  parentOf, priorityBreadcrumb, priorityRankLabel, setPriorityLinks, type HierarchyNode,
} from '../priorityHierarchy'
import type { PriorityScopeAll } from '../completedPriorities'
import { todayKey } from '../time'
import type { PriorityItem } from '../types'
import { GoalNumber } from './GoalNumber'
import { destinationDate, flatSubgoalTree, periodLabel as subgoalPeriodLabel, subgoalTree } from '../subgoalVisibility'
import { LinkFields, initialLinks, savedLinks, periodLabel } from './HierarchyPickers'
import { applyChildPriorities, availableChildPeriods, childSuggestionContext, suggestChildPriorities, type ChildProposal } from '../aiChildPriorities'
import '../hierarchy.css'

export function HierarchyDialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return createPortal(
    <div className="sheet-backdrop hierarchy-backdrop" onClick={(e) => { e.stopPropagation(); onClose() }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="sheet timebox-sheet hierarchy-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        {children}
        {footer}
      </div>
    </div>, document.body)
}

export function ChildEditor({ parent, onClose }: { parent: HierarchyNode; onClose: () => void }) {
  const { data, date, updateTravelData } = usePlanner()
  const scope = childScope(parent.scope)
  const [period, setPeriod] = useState(() => defaultChildPeriod(parent, date, todayKey()))
  const [text, setText] = useState('')
  const [links, setLinks] = useState<import('./HierarchyPickers').LinkDraft>(() => ({
    parent: parent.scope + '|' + parent.key + '|' + parent.item.id, goalId: '', mode: 'inherit',
  }))
  return (
    <HierarchyDialog title={'Add to this ' + scope} onClose={onClose}>
      <form className="hierarchy-form" onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        const target = links.parent ? hierarchy(data).map.get(links.parent) : undefined
        updateTravelData((current) => {
          const fields = savedLinks(current, links)
          if (target) {
            let next = addChildPriority(current, target, period, text, fields.goalId)
            const added = hierarchy(next).nodes.find((n) => n.scope === scope && n.key === period && !findPriority(current, scope, period, n.item.id))
            if (added && fields.goalMode === 'none') next = setPriorityLinks(next, scope, period, added.item.id, { parent: added.item.parent, goalId: '', mode: 'none' })
            return next
          }
          let next = addChildPriority(current, parent, period, text)
          const added = hierarchy(next).nodes.find((n) => n.scope === scope && n.key === period && !findPriority(current, scope, period, n.item.id))
          if (added) next = setPriorityLinks(next, scope, period, added.item.id, { goalId: fields.goalId ?? '', mode: fields.goalId ? 'own' : 'none' })
          return next
        }, 'Child priority added')
        onClose()
      }}>
        <label>Priority<input className="inline-edit" autoFocus required maxLength={500} aria-label="Child priority text" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <label>{scope === 'month' ? 'Month' : scope === 'week' ? 'Week' : 'Day'}
          <select aria-label="Child priority date" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {childPeriods(parent).map((p) => <option key={p} value={p}>{periodLabel(scope, p)}</option>)}
          </select>
        </label>
        <LinkFields scope={scope} date={period} value={links} onChange={setLinks} goalLabel="Linked goal for child priority" onGoalText={(t) => { if (!text.trim()) setText(t) }} />
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-btn" disabled={!text.trim()}>Add child priority</button>
        </div>
      </form>
    </HierarchyDialog>
  )
}

export function DailyPriorityEditor({ scope = 'day', date, item, onClose }: { scope?: PriorityScopeAll; date: string; item: PriorityItem; onClose: () => void }) {
  const { data, updateTravelData } = usePlanner()
  const [text, setText] = useState(item.text)
  const [links, setLinks] = useState(() => initialLinks(data, scope, date, item))
  return (
    <HierarchyDialog title="Edit priority links" onClose={onClose}>
      <form className="hierarchy-form" onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        updateTravelData((current) => {
          const n = findPriority(current, scope, date, item.id)
          if (!n) return current
          const f = savedLinks(current, links)
          let next = setPriorityLinks(current, scope, date, item.id, { parent: f.parent, goalId: f.goalId ?? '', mode: f.goalMode })
          if (text.trim() !== n.item.text) {
            const fresh = findPriority(next, scope, date, item.id)!
            next = applyQueueAction(next, fresh.scope, fresh.key, { type: 'save', item: { ...fresh.item, text: text.trim() } })
          }
          return next
        }, 'Priority links updated')
        onClose()
      }}>
        <label>Priority<input className="inline-edit" required maxLength={500} aria-label="Daily priority text" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <LinkFields scope={scope} date={date} value={links} onChange={setLinks} goalLabel="Linked goal for daily priority" />
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-btn" disabled={!text.trim()}>Save links</button>
        </div>
      </form>
    </HierarchyDialog>
  )
}

export function ChildSuggestions({ parent, initial, onClose }: { parent: HierarchyNode; initial: ChildProposal[]; onClose: () => void }) {
  const { data, updateTravelData } = usePlanner()
  const [items, setItems] = useState(initial)
  const [error, setError] = useState('')
  const busy = false
  const scope = childScope(parent.scope)
  const allowed = availableChildPeriods(data, parent)
  const update = (key: string, patch: Partial<ChildProposal>) => setItems((list) => list.map((x) => x.key === key ? { ...x, ...patch } : x))
  const count = items.filter((x) => x.include && x.text.trim()).length
  return (
    <HierarchyDialog title="Suggested child priorities" onClose={onClose}>
      <p className="panel-lead">For <strong>{parent.item.text}</strong>. Review these before adding them.</p>
      <ol className="hierarchy-suggestions">
        {items.map((item, i) => (
          <li key={item.key} data-tweak-ref={'children:' + item.key} className="breakdown-item">
            <div className="breakdown-row">
              <input type="checkbox" checked={item.include} aria-label={'Include suggested child ' + (i + 1)} onChange={(e) => update(item.key, { include: e.target.checked })} />
              <input className="breakdown-text" aria-label={'Suggested child ' + (i + 1)} value={item.text} maxLength={500} onChange={(e) => update(item.key, { text: e.target.value })} />
            </div>
            <div className="breakdown-row">
              <select aria-label={'Date for suggested child ' + (i + 1)} value={item.period} onChange={(e) => update(item.key, { period: e.target.value })}>
                {[...new Set([...allowed, item.period])].map((p) => <option key={p} value={p}>{periodLabel(scope, p)}</option>)}
              </select>
              <GoalNumber id={item.goalId ?? effectiveGoalId(data, parent)} />
            </div>
          </li>
        ))}
      </ol>
      {error && <p className="form-error" role="alert">{error}</p>}
      <AiTweakChat
value={items}
groups={['children']}
encode={(list) => groupItems('children', list)}
decode={(list) => ungroup<ChildProposal>('children', list)}
context={() => {
  const ctx = childSuggestionContext(data, parent)
  const goal = effectiveGoalId(data, parent)
  return {
    kind: 'children', data,
    allowed: { children: availableChildPeriods(data, parent) },
    extra: { ...ctx, ...(goal ? { allowedGoalIds: goalDescendants(data, goal).map((g) => g.id) } : {}) },
  }
}}
onChange={setItems}
onApply={() => apply()}
onDiscard={onClose}
applyDisabled={busy || count === 0}
applyLabel={'Apply ' + count + ' child ' + (count === 1 ? 'priority' : 'priorities')}
/>
    </HierarchyDialog>
  )

  function apply() {
    if (busy) return
    try {
      const currentParent = findPriority(data, parent.scope, parent.key, parent.item.id)
      if (!currentParent) throw new Error('The parent priority no longer exists.')
      applyChildPriorities(data, currentParent, items)
      updateTravelData((current) => applyChildPriorities(current, currentParent, items), 'Child priorities added')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add these priorities.')
    }
  }
}

export function PriorityHierarchyInfo({ scope, date, item, compact = false }: { scope: PriorityScopeAll; date: string; item: PriorityItem; compact?: boolean }) {
  const { data, nvidiaKey, setDate, setView, updateTravelData } = usePlanner()
  const [dialog, setDialog] = useState<'add' | 'links' | null>(null)
  const [proposals, setProposals] = useState<ChildProposal[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const n = findPriority(data, scope, date, item.id)
  if (!n) return null
  const parent = parentOf(data, n)
  const children = childrenOf(data, n)
  const progress = childProgress(data, n)
  const breadcrumb = priorityBreadcrumb(data, n)
  const goalId = effectiveGoalId(data, n)
  const goal = goalId ? goalCatalog(data).get(goalId) : undefined
  const linkedChildGoalIds = new Set(children.map((c) => effectiveGoalId(data, c)).filter((id): id is string => !!id))
  const extraYearSubgoals = scope === 'year' && goalId
    ? flatSubgoalTree(subgoalTree(data, goalId)).filter((sg) => !linkedChildGoalIds.has(sg.goal.id))
    : []
  const totalChildren = progress.total + extraYearSubgoals.length
  const doneChildren = progress.done + extraYearSubgoals.filter((sg) => sg.goal.done).length

  const navigate = (target: HierarchyNode) => {
    setDate(target.scope === 'year' ? target.key + '-01-01' : target.scope === 'month' ? target.key + '-01' : target.key)
    setView(target.scope)
  }
  const suggest = async () => {
    setBusy(true); setError('')
    try {
      const result = await suggestChildPriorities(data, n, nvidiaKey)
      if (alive.current) setProposals(result)
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : 'Could not suggest child priorities.')
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <div className="hierarchy-info">
      {item.autoGoalId && <AutoTag />}
      {(parent || (n.item.parent && !parent)) && (
        <>
          {breadcrumb && <div className="hierarchy-breadcrumb" aria-label="Priority breadcrumb">{breadcrumb}</div>}
          {parent ? (
            <button type="button" className="hierarchy-chip" onClick={() => navigate(parent)} title="Open parent priority">
              {priorityRankLabel(parent)} · {parent.item.text}
            </button>
          ) : <span className="fine-print">Parent priority is unavailable</span>}
          {goal && <div className="hierarchy-inherited"><GoalNumber id={goal.id} />{goal.text}{!item.goalId && item.goalMode !== 'none' ? ' (inherited)' : ''}</div>}
        </>
      )}
      {totalChildren > 0 && (
        <details className="hierarchy-children">
          <summary>
            <span>{doneChildren}/{totalChildren} children done</span>
            <span className="hierarchy-bar" role="progressbar" aria-label={'Child progress for ' + item.text} aria-valuemin={0} aria-valuemax={totalChildren} aria-valuenow={doneChildren}>
              <span style={{ width: (doneChildren / totalChildren * 100) + '%' }} />
            </span>
          </summary>
          <ul>
            {children.map((c) => (
              <li key={c.scope + c.key + c.item.id} className={c.item.done ? 'done' : ''}>
                <button type="button" className="check" aria-pressed={c.item.done} disabled={c.item.done}
                  aria-label={(c.item.done ? 'Completed child: ' : 'Complete child: ') + c.item.text}
                  onClick={() => updateTravelData((current) => completeHierarchyPriority(current, c), 'Moved to Done: ' + c.item.text)}>{c.item.done ? '✓' : ''}</button>
                <button type="button" className="hierarchy-child-link" onClick={() => navigate(c)}>
                  <span>{c.item.text}</span>
                  <small>{priorityRankLabel(c)} · {periodLabel(c.scope, c.key)}</small>
                </button>
                <GoalNumber id={effectiveGoalId(data, c)} />
              </li>
            ))}
            {extraYearSubgoals.map((sg) => (
              <li key={'sg:' + sg.scope + ':' + sg.key + ':' + sg.goal.id} className={sg.goal.done ? 'done' : ''} data-year-priority-child={sg.goal.id}>
                <span className="check" aria-hidden="true">{sg.goal.done ? '✓' : ''}</span>
                <button type="button" className="hierarchy-child-link" onClick={() => { setDate(destinationDate(sg)); setView(sg.scope) }}>
                  <span>{sg.goal.text}</span>
                  <small>{subgoalPeriodLabel(sg)}</small>
                </button>
                <GoalNumber id={sg.goal.id} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {progress.ready && (
        <div className="hierarchy-ready">
          <span>All children are done.</span>
          <button type="button" className="text-btn" onClick={() => updateTravelData((current) => completeHierarchyPriority(current, n), 'Moved to Done: ' + n.item.text)}>Mark parent as done</button>
        </div>
      )}
      {!compact && (
        <div className="hierarchy-actions">
          {scope === 'day' && <button type="button" className="text-btn" onClick={() => setDialog('links')} aria-label={'Edit parent and goal for ' + item.text}>Parent &amp; goal</button>}
          {scope !== 'day' && !item.done && (
            <>
              <button type="button" className="text-btn" onClick={() => setDialog('add')}>+ Add to this {childScope(scope)}</button>
              <button type="button" className="text-btn" disabled={busy} onClick={() => void suggest()}>{busy ? 'Suggesting…' : 'Suggest child priorities'}</button>
            </>
          )}
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {dialog === 'add' && <ChildEditor parent={n} onClose={() => setDialog(null)} />}
      {dialog === 'links' && <DailyPriorityEditor scope={scope} date={date} item={item} onClose={() => setDialog(null)} />}
      {proposals && <ChildSuggestions parent={n} initial={proposals} onClose={() => setProposals(null)} />}
    </div>
  )
}

export function GoalProgressBadge({ goalId }: { goalId: string }) {
  const { data } = usePlanner()
  const p = linkedGoalProgress(data, goalId)
  if (!p) return null
  return (
    <span className="goal-hours subgoal-progress hierarchy-goal-progress" title="Progress from linked priorities and sub-goals">
      <span className="hierarchy-bar" role="progressbar" aria-label="Goal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent}><span style={{ width: p.percent + '%' }} /></span>
      {p.percent}% · {p.done}/{p.total} done
      <small> ({p.priorities} {p.priorities === 1 ? 'priority' : 'priorities'}, {p.subgoals} sub-goal{p.subgoals === 1 ? '' : 's'})</small>
    </span>
  )
}

export function GoalPriorityTree({ goalId }: { goalId: string }) {
  const { data, setDate, setView } = usePlanner()
  const nodes = goalPriorities(data, goalId, true)
  const keys = new Set(nodes.map((n) => n.scope + '|' + n.key + '|' + n.item.id))
  const key = (n: HierarchyNode) => n.scope + '|' + n.key + '|' + n.item.id
  const roots = nodes.filter((n) => {
    const p = parentOf(data, n)
    return !p || !keys.has(key(p))
  })
  const render = (n: HierarchyNode, seen: Set<string>): ReactNode => {
    if (seen.has(key(n))) return null
    const next = new Set(seen); next.add(key(n))
    // Include intermediate children only when they lead to a related priority.
    const kids = childrenOf(data, n).filter((c) => keys.has(key(c)))
    return (
      <li key={key(n)}>
        <div className={'hierarchy-tree-item' + (n.item.done ? ' done' : '')}>
          <span className="hierarchy-level">{priorityRankLabel(n)}</span>
          <button type="button" className="hierarchy-child-link" onClick={() => {
            setDate(n.scope === 'year' ? n.key + '-01-01' : n.scope === 'month' ? n.key + '-01' : n.key)
            setView(n.scope)
          }}>{n.item.done ? '✓ ' : ''}{n.item.text}</button>
          <GoalNumber id={effectiveGoalId(data, n)} />
          <small>{periodLabel(n.scope, n.key)}</small>
        </div>
        {kids.length > 0 && <ul>{kids.map((c) => render(c, next))}</ul>}
      </li>
    )
  }
  return (
    <section className="goal-priority-tree" aria-label="Priorities">
      <div className="hierarchy-tree-head"><h3>Priorities</h3><GoalProgressBadge goalId={goalId} /></div>
      {nodes.length ? <ul>{roots.map((n) => render(n, new Set()))}</ul> : <p className="fine-print">No priorities linked to this goal yet.</p>}
    </section>
  )
}

export function childContextForTweak(data: import('../types').PlannerData, parent: HierarchyNode) {
  return childSuggestionContext(data, parent)
}
