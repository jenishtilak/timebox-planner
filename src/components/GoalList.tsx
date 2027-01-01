import { getPeriodPriorities } from '../periodPriorities'
import { PlaceChip, PlaceSelect } from './Places'
import { resolver } from '../places'
import { Fragment, useState, type FormEvent } from 'react'
import { haptic } from '../haptic'
import { goalChipCounts } from '../analytics'
import { usePlanner } from '../PlannerContext'
import { goalHours } from '../goalHours'
import { subGoalProgress } from '../aiBreakdown'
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

export function GoalList({ scope, heading, lead, goals, parents, parentLabel, onBreakDown, onChat, onTimebox, timeboxBusy }: Props) {
  const { data, date, addGoal, updateGoal, toggleGoal, deleteGoal, setGoalParent, setGoalCategory, setGoalPriority, setGoalTargetMonth, setGoalBrief, setItemPlace } = usePlanner()
  const [draft, setDraft] = useState('')
  const [parentId, setParentId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const [briefId, setBriefId] = useState<string | null>(null)
  const [briefText, setBriefText] = useState('')
  const chipCounts = goalChipCounts(data, goals)
  const [selected, setSelected] = useState<string[]>([])
  const [sortByPriority, setSortByPriority] = useState(false)
  const [priorityFilter, setPriorityFilter] = useState<'all' | GoalPriority>('all')
  const [groupByTarget, setGroupByTarget] = useState(false)
  const goalYear = scope === 'year' ? date.slice(0, 4) : (goals.find((g) => g.targetMonth)?.targetMonth ?? date).slice(0, 4)
  const thisMonth = todayKey().slice(0, 7)
  const hours = goalHours(data)
  const visibleGoals = goals
    .filter((goal) => priorityFilter === 'all' || goalPriority(goal) === priorityFilter)
    .map((goal, index) => ({ goal, index }))
    .sort((a, b) =>
      groupByTarget
        ? (a.goal.targetMonth ?? '9999-99').localeCompare(b.goal.targetMonth ?? '9999-99') || a.index - b.index
        : sortByPriority
          ? PRIORITY_RANK[goalPriority(a.goal)] - PRIORITY_RANK[goalPriority(b.goal)] || a.index - b.index
          : a.index - b.index,
    )
    .map((item) => item.goal)
  const periodPriorityCount = scope === 'week' || scope === 'month'
    ? getPeriodPriorities(data, scope, date).filter((p) => p && !p.done).length
    : 0
  const selectedOpen = selected.filter((id) => goals.some((goal) => goal.id === id && !goal.done))

  function submit(event: FormEvent) {
    event.preventDefault()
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
        <h2 id={`${scope}-goals-heading`}>{heading}</h2>
      </div>
      <p className="panel-lead">{lead}</p>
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
      {goals.length > 1 ? (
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
              onClick={() => setGroupByTarget((value) => !value)}
            >
              Sort by target month
            </button>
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
          const showGroup = groupByTarget && (!previous || (previous.targetMonth ?? '') !== (goal.targetMonth ?? ''))
          const groupLabel = goal.targetMonth ? 'Target: ' + monthShort(goal.targetMonth) : 'No target month'
          const goalTime = hours.get(goal.id)
          const linked = parents?.find((parent) => parent.id === goal.parentId)
          const category = data.categories.find((item) => item.id === goal.categoryId)
          return (
            <Fragment key={goal.id}>
            {showGroup ? <li className="goal-group-head">{groupLabel}</li> : null}
            <li className={`goal-item${goal.done ? ' done' : ''}${category ? ` cat-${category.color}` : ''}`}>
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
                    {goal.text}
                  </button>
                )}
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
                    <span>{goal.targetMonth ? 'Target: ' + monthShort(goal.targetMonth) : 'Target month'}</span>
                    <select
                      value={goal.targetMonth ?? ''}
                      aria-label={'Target month for ' + goal.text}
                      onChange={(event) => setGoalTargetMonth(scope, goal.id, event.target.value)}
                    >
                      <option value="">No target</option>
                      {MONTH_NAMES.map((name, index) => {
                        const value = goalYear + '-' + String(index + 1).padStart(2, '0')
                        return (
                          <option key={value} value={value}>
                            {name} {goalYear}
                          </option>
                        )
                      })}
                    </select>
                  </label>
                  {(() => {
                    const progress = subGoalProgress(data, goal.id)
                    return progress ? (
                      <span className="goal-hours subgoal-progress">
                        {progress.done}/{progress.total} sub-goals done
                      </span>
                    ) : null
                  })()}
                  {resolver(data).goalPlace(goal.id) ? <PlaceChip data={data} placeId={resolver(data).goalPlace(goal.id)} /> : null}
                  {goal.estimatedHours ? <span className="goal-hours">~{goal.estimatedHours}h estimated</span> : null}
                  {goalTime && goalTime.scheduled > 0 ? (
                    <span className="goal-hours">
                      {hoursFromMinutes(goalTime.done)}h done / {hoursFromMinutes(goalTime.scheduled)}h scheduled
                    </span>
                  ) : null}
                </div>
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
                <PlaceSelect
                  compact
                  hideWhenEmpty
                  label={'Place for ' + goal.text}
                  value={goal.placeId}
                  inherited={resolver(data).goalPlace(goal.parentId)}
                  onChange={(value) => setItemPlace(scope, goal.id, value)}
                />
                <button type="button" className="text-btn goal-break" onClick={() => onBreakDown?.(goal)}>
                  Break down with AI
                </button>
                {onChat ? (
                  <button type="button" className="text-btn goal-chat-open" onClick={() => onChat(goal)}>
                    Chat
                  </button>
                ) : null}
                <button type="button" className="text-btn goal-brief-toggle" onClick={() => { setBriefText(goal.brief ?? ''); setBriefId(briefId === goal.id ? null : goal.id) }}>
                  {goal.brief ? 'Goal brief' : 'Add brief'}
                </button>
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
                          {parent.text}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : linked ? (
                  <p className="goal-linked">{linked.text}</p>
                ) : null}
              </div>
              <div className="goal-actions">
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
            </li>
            </Fragment>
          )
        })}
      </ul>
      {onTimebox ? (
        <div className="timebox-bar">
          <span>
            {selectedOpen.length > 0
              ? selectedOpen.length + (selectedOpen.length === 1 ? ' goal selected' : ' goals selected')
              : periodPriorityCount > 0 ? 'Timebox your ' + periodPriorityCount + (periodPriorityCount === 1 ? ' top priority' : ' top priorities') + ' first' : 'Tick goals to timebox them with AI'}
          </span>
          <button
            type="button"
            className="primary-btn"
            disabled={(selectedOpen.length === 0 && periodPriorityCount === 0) || timeboxBusy}
            onClick={() => {
              onTimebox(selectedOpen)
              haptic()
            }}
          >
            {timeboxBusy ? 'Asking Nemotron…' : 'Timebox with AI'}
          </button>
        </div>
      ) : null}
      <form className="composer goal-composer" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Add a goal"
          aria-label="Add a goal"
        />
        {parents && parents.length > 0 ? (
          <select value={parentId} aria-label={parentLabel} onChange={(event) => setParentId(event.target.value)}>
            <option value="">No link</option>
            {parents.map((parent) => (
              <option key={parent.id} value={parent.id}>
                {parent.text}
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
          Add
        </button>
      </form>
    </section>
  )
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function monthShort(month: string): string {
  const index = Number(month.slice(5, 7)) - 1
  return MONTH_NAMES[index] ?? month
}
