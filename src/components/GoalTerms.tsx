import { usePlanner } from '../PlannerContext'
import { TERM_LABEL, TERM_RANGE, TERMS, mapGoal, suggestedGoalTerm, termOf } from '../goalTerms'
import { locatedGoals } from '../subgoalVisibility'
import type { GoalItem, GoalTerm } from '../types'
import '../terms.css'

export function TermChip({ goal }: { goal: GoalItem }) {
  const { data, updateTravelData } = usePlanner()
  const term = termOf(data, goal)
  const suggested = suggestedGoalTerm(data, goal)
  return (
    <label className={'term-chip term-' + term} data-term={term} title={TERM_LABEL[term] + ': ' + TERM_RANGE[term]}>
      <span className="term-chip-text">{TERM_LABEL[term]} ▾</span>
      <select aria-label={'Term for ' + goal.text} value={goal.term ?? ''}
        onChange={(e) => {
          const value = e.target.value as GoalTerm | ''
          updateTravelData((current) => mapGoal(current, goal.id, (g) => {
            const next = { ...g }
            if (value) next.term = value
            else delete next.term
            return next
          }), 'Goal term changed')
        }}>
        <option value="">Auto: {TERM_LABEL[suggested]} ({TERM_RANGE[suggested]})</option>
        {TERMS.map((t) => <option key={t} value={t}>{TERM_LABEL[t]} ({TERM_RANGE[t]})</option>)}
      </select>
    </label>
  )
}

export function BeyondYear({ year }: { year: string }) {
  const { data, setDate } = usePlanner()
  const items = locatedGoals(data).filter((l) => l.scope === 'year' && !l.goal.done && (
    (l.key === year && !!l.goal.targetMonth && l.goal.targetMonth > year + '-12') ||
    (l.key < year && !!l.goal.targetMonth && l.goal.targetMonth.slice(0, 4) >= year)
  )).sort((a, b) => (a.goal.targetMonth ?? '').localeCompare(b.goal.targetMonth ?? ''))
  if (!items.length) return null
  return (
    <section className="panel beyond-year" aria-label="Beyond this year">
      <div className="panel-head"><h2>Beyond this year</h2></div>
      <p className="panel-lead">Long-running goals that continue into later years.</p>
      <ul className="term-list">
        {items.map(({ goal, key }) => (
          <li key={goal.id} data-beyond-goal={goal.id}>
            <div><strong>{goal.text}</strong>
              <p className="fine-print">Target: {goal.targetMonth!.slice(0, 4)}-{goal.targetMonth!.slice(5)}{key !== year ? ' · started in ' + key : ''}</p>
            </div>
            <div className="term-row">
              {key === year ? <TermChip goal={goal} /> : (
                <>
                  <span className={'term-chip term-' + termOf(data, goal)}>{TERM_LABEL[termOf(data, goal)]}</span>
                  <button type="button" className="ghost-btn" onClick={() => setDate(key + '-01-01')}>Open {key}</button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function TermStats() {
  const { data, date } = usePlanner()
  const year = date.slice(0, 4)
  const goals = Object.entries(data.years).flatMap(([key, page]) => page.goals.filter((g) =>
    key === year || (key < year && !g.done && !!g.targetMonth && g.targetMonth.slice(0, 4) >= year)))
  const unique = [...new Map(goals.map((g) => [g.id, g])).values()]
  return (
    <section className="panel" aria-label="Goals by term">
      <div className="panel-head"><h2>Goals by term · {year}</h2></div>
      <div className="summary-grid">
        {TERMS.map((term) => {
          const list = unique.filter((g) => termOf(data, g) === term)
          const done = list.filter((g) => g.done).length
          const hours = list.reduce((sum, g) => sum + (g.estimatedHours ?? 0), 0)
          return <div key={term} data-term-stat={term}>
            <strong>{list.length}</strong>
            <span>{TERM_LABEL[term]}<br />{TERM_RANGE[term]}<br />{done} done · {hours}h estimated</span>
          </div>
        })}
      </div>
    </section>
  )
}
