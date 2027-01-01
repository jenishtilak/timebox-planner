import { TermChip } from './GoalTerms'
import { InfoTip } from './InfoTip'
import { resolveCategoryColor } from '../categoryColors'
import { TERMS, TERM_LABEL, TERM_RANGE, termOf } from '../goalTerms'
import type { GoalTerm } from '../types'
import { BookedTimes } from './BookedPeriods'
import { ChildSubgoals, DuplicateNotice } from './SubgoalVisibility'
import { duplicateWarnings } from '../subgoalVisibility'
import { planningIndex, planningKey } from '../goalHealth'
import { GoalHealthBadge, UnplannedGoal, useUnplannedFilter } from './GoalHealth'
import { GoalProgressBadge } from './PriorityHierarchy'
import { numberedText } from '../goalNumbers'
import { GoalNumber } from './GoalNumber'
import { useAiSelection } from './PlannerMenu'
import { PlaceMultiSelect, PlaceChips } from './Places'
import { resolver } from '../places'
import { Fragment, useState, type FormEvent } from 'react'
import { haptic } from '../haptic'
import { goalChipCounts } from '../analytics'
import { usePlanner } from '../PlannerContext'
import { goalHours } from '../goalHours'
import type { GoalItem, GoalPriority } from '../types'
import { CloseIcon } from './Icons'
import { hoursFromMinutes, todayKey } from '../time'

type ParentOption = { id: string; text: string }

type Props = {
  scope: 'year' | 'month' | 'week'
  heading: string
  lead: string
  goals: GoalItem[]
  parents?: ParentOption[]
  parentLabel?: string
  onBreakDown?: (goal: GoalItem) => void
  onChat?: (goal: GoalItem) => void
  /** When set, goals get checkboxes and a "Timebox with AI" button that receives the selected goal ids. */
  onTimebox?: (goalIds: string[]) => void
  timeboxBusy?: boolean
}

const PRIORITIES: GoalPriority[] = ['high', 'medium', 'low']
const PRIORITY_LABEL: Record<GoalPriority, string> = { high: 'High', medium: 'Medium', low: 'Low' }
const PRIORITY_RANK: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 }

export function goalPriority(goal: GoalItem): GoalPriority {
  return goal.priority ?? 'medium'
}

export function GoalList({ scope, heading, lead, goals, parents, parentLabel, onChat, onTimebox }: Props) {
  const { data, date, addGoal, updateGoal, toggleGoal, deleteGoal, setGoalParent, setGoalCategory, setGoalPriority, setGoalTargetMonth, setGoalBrief, setItemPlace } = usePlanner()
  const [draft, setDraft] = useState('')
  const [parentId, setParentId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [expandedEditId, setExpandedEditId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const [briefId, setBriefId] = useState<string | null>(null)
  const [briefText, setBriefText] = useState('')
  const chipCounts = goalChipCounts(data, goals)
  const [selected, setSelected] = useState<string[]>([])
  const [sortByPriority, setSortByPriority] = useState(false)
  const [priorityFilter, setPriorityFilter] = useState<'all' | GoalPriority>('all')
  const [groupByTarget, setGroupByTarget] = useState(false)
  const [termFilter, setTermFilter] = useState<'all' | GoalTerm>('all')
  const [groupByTerm, setGroupByTerm] = useState(false)
  const onlyUnplanned = useUnplannedFilter()
  const planning = planningIndex(data)
  const goalYear = scope === 'year' ? date.slice(0, 4) : (goals.find((g) => g.targetMonth)?.targetMonth ?? date).slice(0, 4)
  const thisMonth = todayKey().slice(0, 7)
  const hours = goalHours(data)
  const visibleGoals = goals
    .filter((goal) => (scope !== 'year' || termFilter === 'all' || termOf(data, goal) === termFilter) && (priorityFilter === 'all' || goalPriority(goal) === priorityFilter) && (!onlyUnplanned || planning.get(planningKey.goal(goal.id)) === true))
    .map((goal, index) => ({ goal, index }))
    .sort((a, b) =>
      groupByTerm
        ? TERMS.indexOf(termOf(data, a.goal)) - TERMS.indexOf(termOf(data, b.goal)) || a.index - b.index
        : groupByTarget
        ? (a.goal.targetMonth ?? '9999-99').localeCompare(b.goal.targetMonth ?? '9999-99') || a.index - b.index
        : sortByPriority
          ? PRIORITY_RANK[goalPriority(a.goal)] - PRIORITY_RANK[goalPriority(b.goal)] || a.index - b.index
          : a.index - b.index,
    )
    .map((item) => item.goal)
  const selectedOpen = selected.filter((id) => goals.some((goal) => goal.id === id && !goal.done))
  useAiSelection(onTimebox ? selectedOpen : [])

  const [confirmDuplicate, setConfirmDuplicate] = useState(false)
  function submit(event: FormEvent) {
    event.preventDefault()
    if ((parentId || scope === 'year') && duplicateWarnings(data, parentId || undefined, draft).length && !confirmDuplicate) {
      setConfirmDuplicate(true)
      return
    }
    setConfirmDuplicate(false)
    addGoal(scope, draft, parentId || undefined, categoryId || undefined)
    setDraft('')
  }

  function commitEdit() {
    if (editingId) updateGoal(scope, editingId, editingText)
    setEditingId(null)
  }

  return (
    <section className="panel" aria-labelledby={`${scope}-goals-heading`}>
      <div className="panel-head">
        <h2>{heading}<InfoTip label={'About ' + heading} text={lead} /></h2>
      </div>
      {chipCounts.length > 0 ? (
        <ul className="goal-chips" aria-label="Goals by category">
          {chipCounts.map((chip) => (
            <li key={chip.id} className="goal-chip">
              <span
                className="category-dot"
                style={{ background: chip.color === 'none' ? 'var(--muted)' : chip.color === 'ink' ? 'var(--inkblue)' : 'var(--' + chip.color + ')' }}
              />
              {chip.name} <strong>{chip.count}</strong>
            </li>
          ))}
        </ul>
      ) : null}
      {goals.length > 1 || (scope === 'year' && goals.length > 0) ? (
        <div className="goal-tools">
          <label className="goal-filter">
            <span>Show</span>
            <select value={priorityFilter} aria-label="Filter goals by priority" onChange={(event) => setPriorityFilter(event.target.value as 'all' | GoalPriority)}>
              <option value="all">All priorities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <button
            type="button"
            className={sortByPriority ? 'chip-toggle on' : 'chip-toggle'}
            aria-pressed={sortByPriority}
            onClick={() => setSortByPriority((value) => !value)}
          >
            Sort by priority
          </button>
          {scope === 'year' ? (
            <button
              type="button"
              className={groupByTarget ? 'chip-toggle on' : 'chip-toggle'}
              aria-pressed={groupByTarget}
              onClick={() => { setGroupByTerm(false); setGroupByTarget((value) => !value) }}
            >
              Sort by target month
            </button>
          ) : null}
          {scope === 'year' ? (
            <>
              <label className="goal-filter">
                <span>Term</span>
                <select aria-label="Filter goals by term" value={termFilter} onChange={(e) => setTermFilter(e.target.value as 'all' | GoalTerm)}>
                  <option value="all">All terms</option>
                  {TERMS.map((t) => <option key={t} value={t}>{TERM_LABEL[t]} ({TERM_RANGE[t]})</option>)}
                </select>
              </label>
              <button type="button" className={groupByTerm ? 'chip-toggle on' : 'chip-toggle'} aria-pressed={groupByTerm}
                onClick={() => { setGroupByTarget(false); setGroupByTerm((v) => !v) }}>Group by term</button>
            </>
          ) : null}
        </div>
      ) : null}
      <ul className="goal-list">
        {goals.length === 0 ? (
          <li className="empty-state">
            <strong>No goals yet</strong>
            <span>Add one below. You can link it later and break it into the next smaller horizon.</span>
          </li>
        ) : null}
        {visibleGoals.map((goal, visibleIndex) => {
          const priority = goalPriority(goal)
          const previous = visibleIndex > 0 ? visibleGoals[visibleIndex - 1] : null
          const showGroup = groupByTerm
            ? !previous || termOf(data, previous) !== termOf(data, goal)
            : groupByTarget && (!previous || (previous.targetMonth ?? '') !== (goal.targetMonth ?? ''))
          const groupLabel = groupByTerm
            ? TERM_LABEL[termOf(data, goal)] + ' · ' + TERM_RANGE[termOf(data, goal)]
            : goal.targetMonth ? 'Target: ' + monthShort(goal.targetMonth) : 'No target month'
          const goalTime = hours.get(goal.id)
          const linked = parents?.find((parent) => parent.id === goal.parentId)
          const category = data.categories.find((item) => item.id === goal.categoryId)
          const catColor = resolveCategoryColor(data, { categoryId: goal.categoryId, goalId: goal.id })
          return (
            <Fragment key={goal.id}>
            {showGroup ? <li className="goal-group-head">{groupLabel}</li> : null}
            <li className={`goal-item${goal.done ? ' done' : ''}${category ? ` cat-${category.color}` : ''}${planning.get(planningKey.goal(goal.id)) ? ' unplanned-card' : ''}`} data-goal-id={goal.id} style={catColor && (scope === 'year' || scope === 'month') ? { borderLeft: '3px solid ' + catColor.spec.accent } : undefined}>
              {onTimebox ? (
                <label className={goal.done ? 'goal-select disabled' : 'goal-select'}>
                  <input
                    type="checkbox"
                    checked={selected.includes(goal.id)}
                    disabled={goal.done}
                    aria-label={'Select ' + goal.text + ' for AI timeboxing'}
                    onChange={() =>
                      setSelected((current) =>
                        current.includes(goal.id) ? current.filter((id) => id !== goal.id) : [...current, goal.id],
                      )
                    }
                  />
                </label>
              ) : null}
              <button
                type="button"
                className="check"
                aria-pressed={goal.done}
                aria-label={goal.done ? `Mark ${goal.text} not done` : `Mark ${goal.text} done`}
                onClick={() => toggleGoal(scope, goal.id)}
              >
                {goal.done ? '✓' : ''}
              </button>
              <div className="goal-body">
                <div className="goal-summary-line">
                  {editingId === goal.id ? (
                    <input
                      className="goal-edit"
                      value={editingText}
                      aria-label="Edit goal"
                      autoFocus
                      onChange={(event) => setEditingText(event.target.value)}
                      onBlur={commitEdit}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitEdit()
                        if (event.key === 'Escape') setEditingId(null)
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="goal-text"
                      onClick={() => {
                        setEditingId(goal.id)
                        setEditingText(goal.text)
                      }}
                    >
                      {catColor ? <span className="cat-dot-inline" style={{ backgroundColor: catColor.spec.accent }} title={catColor.name} aria-hidden="true" /> : null}<GoalNumber id={goal.id} />{goal.text}
                    </button>
                  )}
                  <GoalHealthBadge goalId={goal.id} />
                  <TermChip goal={goal} />
                  {resolver(data).goalPlace(goal.id) ? <PlaceChips data={data} placeIds={resolver(data).goalPlaces(goal.id)} /> : null}
                  {goalTime && goalTime.scheduled > 0 ? (
                    <span className="goal-hours">
                      {hoursFromMinutes(goalTime.done)}h/{hoursFromMinutes(goalTime.scheduled)}h
                    </span>
                  ) : goal.estimatedHours ? (
                    <span className="goal-hours">~{goal.estimatedHours}h</span>
                  ) : null}
                  <BookedTimes goalId={goal.id} />
                  <UnplannedGoal goalId={goal.id} />
                  <GoalProgressBadge goalId={goal.id} />
                </div>
                {expandedEditId === goal.id ? (
                  <div className="goal-edit-drawer" data-goal-edit-drawer={goal.id}>
                    <div className="goal-meta">
                      <label className={'priority-chip priority-' + priority}>
                        <select
                          value={priority}
                          aria-label={'Priority for ' + goal.text}
                          onChange={(event) => setGoalPriority(scope, goal.id, event.target.value as GoalPriority)}
                        >
                          {PRIORITIES.map((value) => (
                            <option key={value} value={value}>
                              {PRIORITY_LABEL[value]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={'target-chip' + (goal.targetMonth ? '' : ' empty') + (goal.targetMonth && !goal.done && goal.targetMonth < thisMonth ? ' overdue' : '')}>
                        <span>{goal.targetMonth ? 'Target: ' + monthShort(goal.targetMonth) + (goal.targetMonth.slice(0, 4) !== goalYear ? ' ' + goal.targetMonth.slice(0, 4) : '') : 'Target month'}</span>
                        <select
                          value={goal.targetMonth ?? ''}
                          aria-label={'Target month for ' + goal.text}
                          onChange={(event) => setGoalTargetMonth(scope, goal.id, event.target.value)}
                        >
                          <option value="">No target</option>
                          {targetYears(goalYear, goal.targetMonth).map((year) => (
                            <optgroup key={year} label={year}>
                              {MONTH_NAMES.map((name, index) => {
                                const value = year + '-' + String(index + 1).padStart(2, '0')
                                return (
                                  <option key={value} value={value}>
                                    {name} {year}
                                  </option>
                                )
                              })}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                      <label className="term-later-year" title="Choose a target in another year">
                        <input type="month" min={goalYear + '-01'} max="2199-12"
                          aria-label={'Target year and month for ' + goal.text}
                          value={goal.targetMonth ?? ''}
                          onChange={(e) => { if (e.target.value) setGoalTargetMonth(scope, goal.id, e.target.value) }} />
                      </label>
                    </div>
                    <label className="goal-link">
                      <span>Category</span>
                      <select
                        value={goal.categoryId ?? ''}
                        aria-label={`Category for ${goal.text}`}
                        onChange={(event) => setGoalCategory(scope, goal.id, event.target.value)}
                      >
                        <option value="">No category</option>
                        {data.categories.map((category) => (
                          <option key={category.id} value={category.id}>
                            {category.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <PlaceMultiSelect
                      compact
                      label={'Place for ' + goal.text}
                      item={goal}
                      inherited={resolver(data).goalPlaces(goal.parentId)}
                      onChange={(values) => setItemPlace(scope, goal.id, values)}
                    />
                    {parents && scope !== 'year' ? (
                      <label className="goal-link">
                        <span>{parentLabel}</span>
                        <select
                          value={goal.parentId ?? ''}
                          aria-label={`Link ${goal.text}`}
                          onChange={(event) => setGoalParent(scope, goal.id, event.target.value)}
                        >
                          <option value="">Not linked</option>
                          {parents.map((parent) => (
                            <option key={parent.id} value={parent.id}>
                              {numberedText(data, parent.id, parent.text)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : linked ? (
                      <p className="goal-linked"><GoalNumber id={linked.id} />{linked.text}</p>
                    ) : null}
                    {briefId === goal.id ? (
                      <div className="goal-brief-edit">
                        <textarea
                          value={briefText}
                          rows={4}
                          maxLength={1200}
                          placeholder="Outcome, success criteria, constraints, notes. The AI uses this brief."
                          aria-label={'Goal brief for ' + goal.text}
                          onChange={(event) => setBriefText(event.target.value)}
                        />
                        <div className="goal-brief-actions">
                          <button type="button" className="ghost-btn" onClick={() => setBriefId(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="primary-btn"
                            onClick={() => {
                              setGoalBrief(goal.id, briefText)
                              setBriefId(null)
                            }}
                          >
                            Save brief
                          </button>
                        </div>
                      </div>
                    ) : goal.brief ? (
                      <p className="goal-brief">{goal.brief}</p>
                    ) : null}
                    <div className="goal-drawer-actions">
                      {onChat ? (
                        <button type="button" className="text-btn goal-chat-open" onClick={() => onChat(goal)}>
                          Chat
                        </button>
                      ) : null}
                      <button type="button" className="text-btn goal-brief-toggle" onClick={() => { setBriefText(goal.brief ?? ''); setBriefId(briefId === goal.id ? null : goal.id) }}>
                        {goal.brief ? 'Edit brief' : 'Add brief'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="goal-actions">
                <button
                  type="button"
                  className="ghost-btn goal-edit-toggle"
                  aria-expanded={expandedEditId === goal.id}
                  aria-label={(expandedEditId === goal.id ? 'Close edit options for ' : 'Edit ') + goal.text}
                  onClick={() => setExpandedEditId((cur) => cur === goal.id ? null : goal.id)}
                >
                  {expandedEditId === goal.id ? 'Done' : 'Edit'}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete ${goal.text}`}
                  onClick={() => {
                    deleteGoal(scope, goal.id)
                    haptic()
                  }}
                >
                  <CloseIcon />
                </button>
              </div>
              <ChildSubgoals parentId={goal.id} />
            </li>
            </Fragment>
          )
        })}
      </ul>
      {onTimebox && selectedOpen.length > 0 ? (
        <p className="fine-print ai-selection-note">{selectedOpen.length} selected for Timebox with AI in Plan with AI.</p>
      ) : null}
      <form className="composer goal-composer" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => { setDraft(event.target.value); setConfirmDuplicate(false) }}
          placeholder="Add a goal"
          aria-label="Add a goal"
        />
        {parents && parents.length > 0 ? (
          <select value={parentId} aria-label={parentLabel} onChange={(event) => setParentId(event.target.value)}>
            <option value="">No link</option>
            {parents.map((parent) => (
              <option key={parent.id} value={parent.id}>
                {numberedText(data, parent.id, parent.text)}
              </option>
            ))}
          </select>
        ) : null}
        <select value={categoryId} aria-label="Goal category" onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">No category</option>
          {data.categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
        <button type="submit" className="primary-btn">
          {confirmDuplicate ? 'Add anyway' : 'Add'}
        </button>
      </form>
      {parentId || scope === 'year' ? <DuplicateNotice parentId={parentId || undefined} text={draft} /> : null}
    </section>
  )
}

function targetYears(base: string, target?: string): string[] {
  const first = Number(base)
  const years = new Set(Array.from({ length: 11 }, (_, i) => String(first + i).padStart(4, '0')))
  if (target) years.add(target.slice(0, 4))
  return [...years].sort()
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function monthShort(month: string): string {
  const index = Number(month.slice(5, 7)) - 1
  return MONTH_NAMES[index] ?? month
}
