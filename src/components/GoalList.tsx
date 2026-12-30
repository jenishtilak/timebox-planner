import { useState, type FormEvent } from 'react'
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
}

export function GoalList({ scope, heading, lead, goals, parents, parentLabel }: Props) {
  const { addGoal, updateGoal, toggleGoal, deleteGoal, setGoalParent } = usePlanner()
  const [draft, setDraft] = useState('')
  const [parentId, setParentId] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    addGoal(scope, draft, parentId || undefined)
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
      <ul className="goal-list">
        {goals.length === 0 ? <li className="empty">No goals yet.</li> : null}
        {goals.map((goal) => {
          const linked = parents?.find((parent) => parent.id === goal.parentId)
          return (
            <li key={goal.id} className={`goal-item${goal.done ? ' done' : ''}`}>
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
              <button type="button" className="icon-btn" aria-label={`Delete ${goal.text}`} onClick={() => deleteGoal(scope, goal.id)}>
                <CloseIcon />
              </button>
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
        <button type="submit" className="primary-btn">
          Add
        </button>
      </form>
    </section>
  )
}
