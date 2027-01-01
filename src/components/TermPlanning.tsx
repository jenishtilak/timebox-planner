import { useMemo, useRef, useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { fmtHours, capacitySummary } from '../capacity'
import { defaultTarget, TERM_LABEL, termOf } from '../goalTerms'
import { defaultTermHours, planEntireTerm, removeTermPlan, reservedMinutes, termCandidates, termQueue } from '../termPlan'
import { locatedGoals } from '../subgoalVisibility'
import { allocationKey, parentAllocations } from '../parentAllocation'
import { formatMonthLabel, todayKey } from '../time'
import type { PlannerData, TermNear } from '../types'
import '../terms.css'

export function TermQueue({ compact = false }: { compact?: boolean }) {
  const { data } = usePlanner()
  const queue = termQueue(data)
  const hasPlan = locatedGoals(data).some((l) => l.goal.termPlan)
  if (compact && !hasPlan) return null
  const total = queue.reduce((n, q) => n + q.plan.queuedMinutes, 0)
  return (
    <section className="panel term-queue" aria-label="Queue">
      <div className="panel-head"><h2>Queue</h2><span>{fmtHours(total)}h waiting</span></div>
      <p className="panel-lead">Work that does not fit yet moves into the plan automatically when time becomes available.</p>
      {queue.length ? (
        <ol className="term-list">
          {queue.map(({ goal, plan }) => (
            <li key={goal.id} data-queue-goal={goal.id}>
              <div className="term-full">
                <strong>{goal.text}</strong> <span className={'term-chip term-' + termOf(data, goal)}>{TERM_LABEL[termOf(data, goal)]}</span>
                <p><strong>{fmtHours(plan.queuedMinutes)}h queued</strong> · Target {formatMonthLabel(plan.targetMonth)}</p>
                <p>{plan.reason}</p>
                <p className="fine-print">Earliest possible start: {plan.earliestStart
                  ? plan.earliestStart + (plan.earliestStart.slice(0, 7) > plan.targetMonth ? ' (after the target; extend the target or free earlier time)' : '')
                  : 'No free time found in the next 18 months'}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="fine-print">No queued work.</p>}
    </section>
  )
}

function TermSummary({ data, title }: { data: PlannerData; title: string }) {
  const today = todayKey()
  const { openDay } = usePlanner()
  const plans = locatedGoals(data).filter((l) => l.goal.termPlan && !l.goal.done)
  const allocations = useMemo(() => parentAllocations(data), [data])
  if (!plans.length) return null
  const months = new Set<string>()
  for (const l of plans) {
    for (const r of l.goal.termPlan!.reservations) if (r.month >= today.slice(0, 7)) months.add(r.month)
  }
  const boxes = Object.entries(data.days).flatMap(([date, day]) => day.blocks
    .filter((b) => b.termGoalId && date >= today && !b.done).map((block) => ({ date, block })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.block.startMinutes - b.block.startMinutes)
  for (const b of boxes) months.add(b.date.slice(0, 7))

  return (
    <section className="panel term-panel" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2></div>
      <ul className="term-list">
        {plans.map(({ goal }) => {
          const plan = goal.termPlan!
          const booked = boxes.filter((b) => b.block.termGoalId === goal.id).reduce((n, b) => n + b.block.durationMinutes, 0)
          const reserved = plan.reservations.filter((r) => r.month >= today.slice(0, 7)).reduce((n, r) => n + r.minutes, 0)
          return <li key={goal.id} data-term-plan={goal.id}>
            <div><strong>{goal.text}</strong><p className="fine-print">{TERM_LABEL[termOf(data, goal)]} · until {formatMonthLabel(plan.targetMonth)} · {fmtHours(plan.totalMinutes)}h total</p></div>
            <span>{fmtHours(booked)}h booked · {fmtHours(reserved)}h reserved · {fmtHours(plan.queuedMinutes)}h queued</span>
          </li>
        })}
      </ul>
      <div className="term-table-wrap">
        <table className="term-table">
          <thead><tr><th>Month</th><th>Booked for term</th><th>Reserved</th><th>Total reserved</th><th>Month capacity left</th></tr></thead>
          <tbody>
            {[...months].sort().map((month) => {
              const booked = boxes.filter((b) => b.date.startsWith(month)).reduce((n, b) => n + b.block.durationMinutes, 0)
              const reserved = reservedMinutes(data, { month })
              const s = capacitySummary(data, month)
              return <tr key={month}>
                <td>{formatMonthLabel(month)}</td>
                <td>{fmtHours(booked)}h</td>
                <td>{fmtHours(reserved)}h</td>
                <td>{fmtHours(booked + reserved)}h</td>
                <td>{s.remaining === undefined ? 'No limit' : fmtHours(Math.max(0, s.remaining - reserved)) + 'h of ' + fmtHours(s.futureCapacity ?? 0) + 'h'}</td>
              </tr>
            })}
          </tbody>
        </table>
      </div>
      <details open={boxes.length <= 12}>
        <summary>Near-term parent-goal boxes ({boxes.length})</summary>
        <ul className="term-list">
          {boxes.map(({ date, block }) => {
            const children = allocations.byBox.get(allocationKey(date, block.id)) ?? []
            return <li key={date + block.id}>
              <div>
                <strong>{block.title}</strong>
                <p className="fine-print">{date} · {String(Math.floor(block.startMinutes / 60)).padStart(2, '0')}:{String(block.startMinutes % 60).padStart(2, '0')} · {fmtHours(block.durationMinutes)}h</p>
                {children.length ? <p className="fine-print">{children.map((c) =>
                  (locatedGoals(data).find((l) => l.goal.id === c.goalId)?.goal.text ?? 'Sub-goal') + ' ' + fmtHours(c.durationMinutes) + 'h').join(' → ')}</p> : null}
              </div>
              <button type="button" className="ghost-btn" onClick={() => openDay(date)}>Open day</button>
            </li>
          })}
        </ul>
      </details>
    </section>
  )
}

export function TermPlanning() {
  const { data, updateTravelData } = usePlanner()
  const today = todayKey()
  const candidates = useMemo(() => termCandidates(data, today), [data, today])
  const [selection, setSelection] = useState<string[] | null>(null)
  const [hours, setHours] = useState<Record<string, string>>({})
  const [near, setNear] = useState<TermNear>(() => locatedGoals(data).find((l) => l.goal.termPlan)?.goal.termPlan?.near ?? 'week')
  const [preview, setPreview] = useState<{ basis: PlannerData; result: PlannerData } | null>(null)
  const [error, setError] = useState('')
  const previewRef = useRef<HTMLDivElement>(null)
  const defaults = candidates.filter((l) => l.scope === 'year' || l.goal.termPlan).map((l) => l.goal.id)
  const chosen = candidates.filter((l) => (selection ?? (defaults.length ? defaults : candidates.map((c) => c.goal.id))).includes(l.goal.id))
  const chosenIds = new Set(chosen.map((l) => l.goal.id))
  const value = (id: string) => hours[id] ?? String(defaultTermHours(data, id, today))
  const stale = !!preview && preview.basis !== data

  const build = () => {
    setError('')
    for (const l of chosen) {
      const n = Number(value(l.goal.id))
      if (!Number.isFinite(n) || n <= 0 || n > 10000) { setError('Enter between 0.5 and 10,000 hours for ' + l.goal.text + '.'); return }
    }
    const result = planEntireTerm(data, chosen.map((l) => ({ id: l.goal.id, hours: Number(value(l.goal.id)) })), near)
    setPreview({ basis: data, result })
    window.setTimeout(() => previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  return (
    <div className="horizon-stack" data-term-planning>
      <section className="panel term-panel" aria-label="Plan entire term">
        <div className="panel-head"><h2>Plan entire term</h2></div>
        <p className="panel-lead">Goals are planned from now to their target month, following Year priority order. Near-term hours become parent-goal time boxes; later hours are reserved. Sub-goals flow into their parent boxes by priority.</p>
        <div className="term-controls">
          <label>Book time boxes for
            <select aria-label="Book time boxes for" value={near} onChange={(e) => { setNear(e.target.value as TermNear); setPreview(null) }}>
              <option value="today">Today</option>
              <option value="week">This week</option>
              <option value="month">This month</option>
            </select>
          </label>
        </div>
        {candidates.length ? <ul className="term-list">
          {candidates.map(({ goal }, i) => (
            <li key={goal.id}>
              <label className="term-check">
                <input type="checkbox" aria-label={'Plan entire term for ' + goal.text} checked={chosenIds.has(goal.id)}
                  onChange={(e) => {
                    const next = new Set(chosenIds)
                    if (e.target.checked) next.add(goal.id); else next.delete(goal.id)
                    setSelection([...next]); setPreview(null)
                  }} />
                <span><strong>{i + 1}. {goal.text}</strong><br />
                  <span className="fine-print">{TERM_LABEL[termOf(data, goal)]} · until {formatMonthLabel(defaultTarget(data, goal, today))}</span>
                </span>
              </label>
              <div className="term-row">
                <label className="term-row">Hours
                  <input type="number" min="0.5" max="10000" step="0.5" aria-label={'Total hours for ' + goal.text}
                    value={value(goal.id)} onChange={(e) => { setHours((h) => ({ ...h, [goal.id]: e.target.value })); setPreview(null) }} />
                </label>
                {goal.termPlan ? <button type="button" className="ghost-btn" onClick={() => {
                  const next = removeTermPlan(data, goal.id)
                  updateTravelData(() => {
                    const hasOthers = locatedGoals(next).some((l) => l.goal.termPlan)
                    return hasOthers ? planEntireTerm(next, [], near, new Date(), true) : next
                  }, 'Term plan removed')
                  setSelection([...chosenIds].filter((id) => id !== goal.id))
                  setPreview(null)
                }}>Remove plan</button> : null}
              </div>
            </li>
          ))}
        </ul> : <p className="empty-state">Add a goal to plan its entire term.</p>}
        <p className="fine-print">Hours are the total for each goal, including work already booked. Goals without an estimate start at 4 hours per month. Applying replans all saved term plans.</p>
        {error ? <p role="alert">{error}</p> : null}
        <button type="button" className="primary-btn" disabled={!chosen.length} onClick={build}>Preview entire-term plan</button>
      </section>

      {preview ? (
        <div className="horizon-stack" ref={previewRef}>
          <section className="panel">
            <div className="term-row">
              <button type="button" className="primary-btn" onClick={() => {
                const result = stale ? planEntireTerm(data, chosen.map((l) => ({ id: l.goal.id, hours: Number(value(l.goal.id)) })), near) : preview.result
                const applied = stale ? result : planEntireTerm(data, chosen.map((l) => ({ id: l.goal.id, hours: Number(value(l.goal.id)) })), near)
                updateTravelData(() => applied, 'Term plan applied')
                setPreview(null)
                setHours({})
              }}>Apply entire-term plan</button>
              <button type="button" className="ghost-btn" onClick={() => setPreview(null)}>Discard preview</button>
              {stale ? <span className="fine-print">Your planner changed. Applying will refresh this plan.</span> : null}
            </div>
            {termQueue(preview.result).length ? <div>
              <h3>Queue in this preview</h3>
              <ul>{termQueue(preview.result).map(({ goal, plan }) => <li key={goal.id}>{goal.text}: {fmtHours(plan.queuedMinutes)}h — {plan.reason} Earliest possible start: {plan.earliestStart ?? 'not available'}.</li>)}</ul>
            </div> : null}
          </section>
          <TermSummary data={preview.result} title="Entire-term preview" />
        </div>
      ) : <TermSummary data={data} title="Saved entire-term plan" />}
      <TermQueue />
    </div>
  )
}
