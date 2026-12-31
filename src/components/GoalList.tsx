import { useState, type FormEvent } from 'react'
import { haptic } from '../haptic'
import { goalChipCounts } from '../analytics'
import { usePlanner } from '../PlannerContext'
import type { GoalItem } from '../types'
import { CloseIcon } from './Icons'

type ParentOption = { id: string; text: string }

type Props = {
  scope: 'year' | 'month' | 'week'
  heading: string
  lead: string
  goals: GoalItem[]
  parents?: ParentOption[]
  parentLabel?: string
  onBreakDown?: (goal: GoalItem) => void
}

export function GoalList({ scope, heading, lead, goals, parents, parentLabel, onBreakDown }: Props) {
  const { data, addGoal, updateGoal, toggleGoal, deleteGoal, setGoalParent, setGoalCategory } = usePlanner()
  const [draft, setDraft] = useState('')
  const [parentId, setParentId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const chipCounts = goalChipCounts(data, goals)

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
      <ul className="goal-list">
        {goals.length === 0 ? (
          <li className="empty-state">
            <strong>No goals yet</strong>
            <span>Add one below. You can link it later and break it into the next smaller horizon.</span>
          </li>
        ) : null}
        {goals.map((goal) => {
          const linked = parents?.find((parent) => parent.id === goal.parentId)
          const category = data.categories.find((item) => item.id === goal.categoryId)
          return (
            <li key={goal.id} className={`goal-item${goal.done ? ' done' : ''}${category ? ` cat-${category.color}` : ''}`}>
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
                <button type="button" className="text-btn goal-break" onClick={() => onBreakDown?.(goal)}>
                  Break down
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
          )
        })}
      </ul>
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
