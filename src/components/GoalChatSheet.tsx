import { ChildSubgoals } from './SubgoalVisibility'
import { GoalPriorityTree } from './PriorityHierarchy'
import { GoalNumber } from './GoalNumber'
import { useEffect, useRef, useState } from 'react'
import { askGoalChat, findGoal, type GoalChatAction } from '../aiGoalChat'
import { usePlanner } from '../PlannerContext'
import type { GoalChatMessage } from '../types'

type Props = {
  goalId: string
  apiKey: string
  onClose: () => void
  onSubgoals: (goalId: string, items: Array<{ text: string; estimatedHours?: number }>) => void
  onTimebox: (goalId: string, hours: number) => void
  onBreakdown: (goalId: string) => Promise<void>
}

export function GoalChatSheet({ goalId, apiKey, onClose, onSubgoals, onTimebox, onBreakdown }: Props) {
  const { data, date, appendGoalChat, setGoalBrief, setGoalPriority, setGoalTargetMonth } = usePlanner()
  const goal = findGoal(data, goalId)
  const history = goal?.chat ?? []
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [breaking, setBreaking] = useState(false)
  const [error, setError] = useState('')
  const [proposedBrief, setProposedBrief] = useState('')
  const [actions, setActions] = useState<GoalChatAction[]>([])
  const started = useRef(false)
  const endRef = useRef<HTMLDivElement | null>(null)

  async function send(text: string, starter = false) {
    if (!goal || typing || breaking) return
    const now = new Date().toISOString()
    const userMessage: GoalChatMessage[] = starter ? [] : [{ role: 'user', text, at: now }]
    if (userMessage.length) appendGoalChat(goalId, userMessage)
    setDraft('')
    setTyping(true)
    setError('')
    setActions([])
    try {
      const reply = await askGoalChat(data, goal, [...history, ...userMessage], text, date, apiKey)
      appendGoalChat(goalId, [{ role: 'assistant', text: reply.reply, at: new Date().toISOString() }])
      setProposedBrief(reply.brief ?? '')
      setActions(reply.actions)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The AI helper could not be reached.')
    } finally {
      setTyping(false)
    }
  }

  useEffect(() => {
    if (started.current || !goal) return
    started.current = true
    if (history.length === 0) void send('', true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalId])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [history.length, typing])

  if (!goal) return null

  function scopeOf(): 'year' | 'month' | 'week' {
    if (Object.values(data.years).some((page) => page.goals.some((g) => g.id === goalId))) return 'year'
    if (Object.values(data.months).some((page) => page.goals.some((g) => g.id === goalId))) return 'month'
    return 'week'
  }

  async function breakDownChat() {
    if (breaking || typing) return
    setBreaking(true)
    setError('')
    try {
      await onBreakdown(goalId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The AI helper could not finish that request.')
    } finally {
      setBreaking(false)
    }
  }

  function runAction(action: GoalChatAction) {
    if (action.kind === 'subgoals') onSubgoals(goalId, action.items)
    else if (action.kind === 'priority') setGoalPriority(scopeOf(), goalId, action.priority)
    else if (action.kind === 'targetMonth') setGoalTargetMonth(scopeOf(), goalId, action.targetMonth)
    else onTimebox(goalId, action.hours)
    setActions((current) => current.filter((item) => item !== action))
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet timebox-sheet goal-chat" role="dialog" aria-modal="true" aria-labelledby="goal-chat-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="goal-chat-title">Chat about this goal</h2>
          <button type="button" className="icon-btn" aria-label="Close chat" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="goal-chat-goal"><GoalNumber id={goal.id} />{goal.text}</p>
        <ChildSubgoals parentId={goal.id} onNavigate={onClose} />
        <GoalPriorityTree goalId={goal.id} />
        {goal.brief ? (
          <details className="goal-chat-brief">
            <summary>Goal brief</summary>
            <p>{goal.brief}</p>
          </details>
        ) : (
          <p className="fine-print">No goal brief yet. Answer the questions below so the AI understands this goal.</p>
        )}
        {history.some((m) => m.text.trim()) ? (
          <button type="button" className="ghost-btn goal-chat-breakdown" disabled={typing || breaking} onClick={() => void breakDownChat()}>
            {breaking ? 'Breaking down from this chat…' : 'Break down from this chat'}
          </button>
        ) : null}
        <div className="goal-chat-log" aria-live="polite">
          {history.map((message, index) => (
            <p key={message.at + index} className={'goal-chat-msg ' + message.role}>
              {message.text}
            </p>
          ))}
          {typing ? <p className="goal-chat-msg assistant typing">Nemotron is typing…</p> : null}
          <div ref={endRef} />
        </div>
        {proposedBrief ? (
          <div className="goal-chat-proposal">
            <strong>{goal.brief ? 'Proposed brief update' : 'Proposed goal brief'}</strong>
            <p>{proposedBrief}</p>
            <div className="goal-brief-actions">
              <button type="button" className="ghost-btn" onClick={() => setProposedBrief('')}>
                Dismiss
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={() => {
                  setGoalBrief(goalId, proposedBrief)
                  setProposedBrief('')
                }}
              >
                Accept brief
              </button>
            </div>
          </div>
        ) : null}
        {actions.length ? (
          <div className="goal-chat-actions">
            {actions.map((action) => (
              <button key={action.label} type="button" className="chip-toggle" onClick={() => runAction(action)}>
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
        {error ? <p className="form-error">{error}</p> : null}
        <form
          className="goal-chat-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (draft.trim()) void send(draft.trim())
          }}
        >
          <input value={draft} placeholder="Ask how to start, if you are on track…" aria-label="Message to the goal chat" onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" className="primary-btn" disabled={!draft.trim() || typing || breaking}>
            Send
          </button>
        </form>
      </div>
    </div>
  )
}
