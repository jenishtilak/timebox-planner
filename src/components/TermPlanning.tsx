import { useMemo, useRef, useState } from 'react'
import { InfoTip } from './InfoTip'
import { usePlanner } from '../PlannerContext'
import { fmtHours, capacitySummary } from '../capacity'
import { defaultTarget, TERM_LABEL, termOf } from '../goalTerms'
import {
  boxRestOfTerm,
  dailyGoalLimitInfo,
  formatBoxRange,
  planEntireTerm,
  removeTermPlan,
  reservedMinutes,
  termAvailableDays,
  termCandidates,
  termPlanHoursPerDay,
  termQueue,
  termTotalMinutes,
} from '../termPlan'
import { locatedGoals } from '../subgoalVisibility'
import { allocationKey, parentAllocations } from '../parentAllocation'
import { addDays, formatMonthLabel, todayKey } from '../time'
import type { PlannerData, TermBoxRange } from '../types'
import '../terms.css'

const MAX_RENDERED_BOXES = 60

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
                  : 'No free time found in the next 12 months'}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="fine-print">No queued work.</p>}
    </section>
  )
}

function TermSummary({ data, title, saved = false }: { data: PlannerData; title: string; saved?: boolean }) {
  const today = todayKey()
  const now = useMemo(() => new Date(), [])
  const { openDay, updateTravelData } = usePlanner()
  const allGoals = useMemo(() => locatedGoals(data), [data])
  const goalById = useMemo(() => new Map(allGoals.map((l) => [l.goal.id, l.goal])), [allGoals])
  const plans = allGoals.filter((l) => l.goal.termPlan && !l.goal.done)
  const allocations = useMemo(() => parentAllocations(data), [data])
  if (!plans.length) return null
  const months = new Set<string>()
  let anyReserved = false
  for (const l of plans) {
    for (const r of l.goal.termPlan!.reservations) if (r.month >= today.slice(0, 7)) {
      months.add(r.month)
      anyReserved = true
    }
  }
  const boxes = Object.entries(data.days).flatMap(([date, day]) => day.blocks
    .filter((b) => b.termGoalId && date >= today && !b.done).map((block) => ({ date, block })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.block.startMinutes - b.block.startMinutes)
  for (const b of boxes) months.add(b.date.slice(0, 7))

  const shownBoxes = boxes.slice(0, MAX_RENDERED_BOXES)
  const extraBoxes = boxes.length - shownBoxes.length

  return (
    <section className="panel term-panel" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2></div>
      <ul className="term-list">
        {plans.map(({ goal }) => {
          const plan = goal.termPlan!
          const hpd = plan.hoursPerDay ?? termPlanHoursPerDay(data, goal.id, now)
          const booked = boxes.filter((b) => b.block.termGoalId === goal.id).reduce((n, b) => n + b.block.durationMinutes, 0)
          const reserved = plan.reservations.filter((r) => r.month >= today.slice(0, 7)).reduce((n, r) => n + r.minutes, 0)
          const rangeLabel = plan.boxRange ? formatBoxRange(plan.boxRange) : (reserved > 0 ? 'Near term (legacy)' : 'Entire term')
          return <li key={goal.id} data-term-plan={goal.id}>
            <div>
              <strong>{goal.text}</strong>
              <p className="fine-print">
                {TERM_LABEL[termOf(data, goal)]} · until {formatMonthLabel(plan.targetMonth)} · {hpd}h/day · ≈ {fmtHours(plan.totalMinutes)}h this term · Boxed: {rangeLabel}
              </p>
            </div>
            <div className="term-row">
              <span>
                {fmtHours(booked)}h booked
                {reserved > 0 ? ' · ' + fmtHours(reserved) + 'h reserved' : ''}
                {' · ' + fmtHours(plan.queuedMinutes) + 'h queued'}
              </span>
              {saved && reserved > 0 ? (
                <button
                  type="button"
                  className="ghost-btn"
                  data-box-rest={goal.id}
                  onClick={() => updateTravelData(() => boxRestOfTerm(data, goal.id), 'Boxed rest of term')}
                >
                  Box rest of term
                </button>
              ) : null}
            </div>
          </li>
        })}
      </ul>
      <div className="term-table-wrap">
        <table className="term-table">
          <thead>
            <tr>
              <th>Month</th>
              <th>Booked</th>
              {anyReserved ? <th>Reserved</th> : null}
              <th>Month capacity left</th>
            </tr>
          </thead>
          <tbody>
            {[...months].sort().map((month) => {
              const booked = boxes.filter((b) => b.date.startsWith(month)).reduce((n, b) => n + b.block.durationMinutes, 0)
              const reserved = anyReserved ? reservedMinutes(data, { month }) : 0
              const s = capacitySummary(data, month)
              return <tr key={month}>
                <td>{formatMonthLabel(month)}</td>
                <td>{fmtHours(booked)}h</td>
                {anyReserved ? <td>{fmtHours(reserved)}h</td> : null}
                <td>{s.remaining === undefined ? 'No limit' : fmtHours(Math.max(0, s.remaining - reserved)) + 'h of ' + fmtHours(s.futureCapacity ?? 0) + 'h'}</td>
              </tr>
            })}
          </tbody>
        </table>
      </div>
      <details open={boxes.length <= 12}>
        <summary>Parent-goal time boxes ({boxes.length})</summary>
        <ul className="term-list">
          {shownBoxes.map(({ date, block }) => {
            const children = allocations.byBox.get(allocationKey(date, block.id)) ?? []
            return <li key={date + block.id}>
              <div>
                <strong>{block.title}</strong>
                <p className="fine-print">{date} · {String(Math.floor(block.startMinutes / 60)).padStart(2, '0')}:{String(block.startMinutes % 60).padStart(2, '0')} · {fmtHours(block.durationMinutes)}h</p>
                {children.length ? <p className="fine-print">{children.map((c) =>
                  (goalById.get(c.goalId)?.text ?? 'Sub-goal') + ' ' + fmtHours(c.durationMinutes) + 'h').join(' → ')}</p> : null}
              </div>
              <button type="button" className="ghost-btn" onClick={() => openDay(date)}>Open day</button>
            </li>
          })}
        </ul>
        {extraBoxes > 0 ? <p className="fine-print">Showing first {MAX_RENDERED_BOXES} boxes — plus {extraBoxes} more daily boxes across the term.</p> : null}
      </details>
    </section>
  )
}

export function TermPlanning() {
  const { data, updateTravelData } = usePlanner()
  const now = useMemo(() => new Date(), [])
  const today = todayKey(now)
  const defaultCustomUntil = addDays(today, 13)
  const candidates = useMemo(() => termCandidates(data, today), [data, today])
  const [selection, setSelection] = useState<string[] | null>(null)
  const [hoursPerDay, setHoursPerDay] = useState<Record<string, string>>({})
  const [ranges, setRanges] = useState<Record<string, TermBoxRange>>({})
  const [allRange, setAllRange] = useState<TermBoxRange>({ kind: 'term' })
  const [preview, setPreview] = useState<{ basis: PlannerData; result: PlannerData } | null>(null)
  const [error, setError] = useState('')
  const previewRef = useRef<HTMLDivElement>(null)
  const defaults = candidates.filter((l) => l.scope === 'year' || l.goal.termPlan).map((l) => l.goal.id)
  const chosen = candidates.filter((l) => (selection ?? (defaults.length ? defaults : candidates.map((c) => c.goal.id))).includes(l.goal.id))
  const chosenIds = new Set(chosen.map((l) => l.goal.id))
  const value = (id: string) => hoursPerDay[id] ?? String(termPlanHoursPerDay(data, id, now))
  const rangeOf = (id: string): TermBoxRange => {
    if (ranges[id]) return ranges[id]!
    const saved = candidates.find((c) => c.goal.id === id)?.goal.termPlan?.boxRange
    return saved ?? { kind: 'term' }
  }
  const stale = !!preview && preview.basis !== data

  const availByGoal = useMemo(() => {
    const map = new Map<string, number>()
    for (const { goal } of candidates) {
      map.set(goal.id, termAvailableDays(data, goal, now, goal.termPlan?.targetMonth).length)
    }
    return map
  }, [candidates, data, now])

  const { rawLimitHours, habitHours, goalLimitHours } = useMemo(() => dailyGoalLimitInfo(data, now), [data, now])
  const selectedDailyTotal = chosen.reduce((sum, { goal }) => {
    const n = Number(value(goal.id))
    return sum + (Number.isFinite(n) && n > 0 ? n : 0)
  }, 0)
  const exceedsDaily = chosen.length > 0 && selectedDailyTotal > goalLimitHours + 0.001

  const applyAllRange = (next: TermBoxRange) => {
    setAllRange(next)
    const updated: Record<string, TermBoxRange> = {}
    for (const c of candidates) updated[c.goal.id] = next
    setRanges(updated)
    setPreview(null)
  }

  const selectionsPayload = () =>
    chosen.map((l) => ({
      id: l.goal.id,
      hoursPerDay: Number(value(l.goal.id)),
      boxRange: rangeOf(l.goal.id),
    }))

  const build = () => {
    setError('')
    for (const l of chosen) {
      const n = Number(value(l.goal.id))
      if (!Number.isFinite(n) || n < 0.5 || n > 24) {
        setError('Enter between 0.5 and 24 hours per day for ' + l.goal.text + '.')
        return
      }
      const r = rangeOf(l.goal.id)
      if (r.kind === 'custom' && (!r.from || !r.until)) {
        setError('Choose both From and Until dates for ' + l.goal.text + '.')
        return
      }
    }
    const result = planEntireTerm(data, selectionsPayload(), 'month')
    setPreview({ basis: data, result })
    window.setTimeout(() => previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  return (
    <div className="horizon-stack" data-term-planning>
      <section className="panel term-panel" aria-label="Plan entire term">
        <div className="panel-head">
          <h2>
            Plan entire term
            <InfoTip
              label="How term planning works"
              text="Goals are planned from now to their target month, following Year priority order. Every available day gets real parent-goal time boxes by default; you can restrict boxing to a week, month, or custom date range while keeping the rest of the term reserved."
            />
          </h2>
        </div>
        <div className="term-controls">
          <label>Box for (all goals)
            <select
              aria-label="Box for all goals"
              value={allRange.kind}
              onChange={(e) => {
                const kind = e.target.value as TermBoxRange['kind']
                applyAllRange(kind === 'custom' ? { kind: 'custom', from: today, until: defaultCustomUntil } : { kind })
              }}
            >
              <option value="term">Entire term (default)</option>
              <option value="week">This week</option>
              <option value="month">This month</option>
              <option value="custom">Custom date range</option>
            </select>
          </label>
          {allRange.kind === 'custom' ? (
            <div className="term-row">
              <label>From
                <input type="date" aria-label="Box all goals from" value={allRange.from}
                  onChange={(e) => applyAllRange({ kind: 'custom', from: e.target.value, until: allRange.until })} />
              </label>
              <label>Until
                <input type="date" aria-label="Box all goals until" value={allRange.until}
                  onChange={(e) => applyAllRange({ kind: 'custom', from: allRange.from, until: e.target.value })} />
              </label>
            </div>
          ) : null}
        </div>
        {candidates.length ? <ul className="term-list">
          {candidates.map(({ goal }, i) => {
            const hpd = Number(value(goal.id))
            const days = availByGoal.get(goal.id) ?? 0
            const totalMin = Number.isFinite(hpd) && hpd > 0 ? termTotalMinutes(hpd, days) : 0
            const r = rangeOf(goal.id)
            const overGoalBudget = Number.isFinite(hpd) && hpd > goalLimitHours + 0.001
            return (
              <li key={goal.id} className="term-item-compact">
                <div className="term-row-compact">
                  <label className="term-check-compact">
                    <input type="checkbox" aria-label={'Plan entire term for ' + goal.text} checked={chosenIds.has(goal.id)}
                      onChange={(e) => {
                        const next = new Set(chosenIds)
                        if (e.target.checked) next.add(goal.id); else next.delete(goal.id)
                        setSelection([...next]); setPreview(null)
                      }} />
                    <span className="term-goal-name"><strong>{i + 1}. {goal.text}</strong></span>
                  </label>
                  <span className="term-chip-sm">{TERM_LABEL[termOf(data, goal)]} · {formatMonthLabel(defaultTarget(data, goal, today))}</span>
                  <label className="term-hpd-field">
                    <input type="number" min="0.5" max="24" step="0.5" aria-label={'Hours per day for ' + goal.text}
                      value={value(goal.id)} onChange={(e) => { setHoursPerDay((h) => ({ ...h, [goal.id]: e.target.value })); setPreview(null) }} />
                    <span>h/d</span>
                  </label>
                  <span className="fine-print term-total-compact" data-term-total={goal.id}>
                    {Number.isFinite(hpd) && hpd > 0 ? '≈ ' + fmtHours(totalMin) + 'h (' + days + 'd)' : ''}
                  </span>
                </div>
                <details className="term-row-more">
                  <summary>More options{r.kind !== 'term' ? ' · ' + r.kind : ''}</summary>
                  <div className="term-row-more-body">
                    <label className="term-row">Box for
                      <select
                        aria-label={'Box for ' + goal.text}
                        value={r.kind}
                        onChange={(e) => {
                          const kind = e.target.value as TermBoxRange['kind']
                          const nextRange: TermBoxRange = kind === 'custom'
                            ? { kind: 'custom', from: r.kind === 'custom' ? r.from : today, until: r.kind === 'custom' ? r.until : defaultCustomUntil }
                            : { kind }
                          setRanges((prev) => ({ ...prev, [goal.id]: nextRange }))
                          setPreview(null)
                        }}
                      >
                        <option value="term">Entire term</option>
                        <option value="week">This week</option>
                        <option value="month">This month</option>
                        <option value="custom">Custom</option>
                      </select>
                    </label>
                    {r.kind === 'custom' ? (
                      <>
                        <label className="term-row">From
                          <input type="date" aria-label={'Box from for ' + goal.text} value={r.from}
                            onChange={(e) => { setRanges((prev) => ({ ...prev, [goal.id]: { kind: 'custom', from: e.target.value, until: r.until } })); setPreview(null) }} />
                        </label>
                        <label className="term-row">Until
                          <input type="date" aria-label={'Box until for ' + goal.text} value={r.until}
                            onChange={(e) => { setRanges((prev) => ({ ...prev, [goal.id]: { kind: 'custom', from: r.from, until: e.target.value } })); setPreview(null) }} />
                        </label>
                      </>
                    ) : null}
                    {overGoalBudget ? (
                      <span className="fine-print">Max ~{fmtHours(termTotalMinutes(goalLimitHours, days))}h fit after habits ({goalLimitHours}h/day budget).</span>
                    ) : null}
                    {goal.termPlan ? <button type="button" className="ghost-btn" onClick={() => {
                      const next = removeTermPlan(data, goal.id)
                      updateTravelData(() => {
                        const hasOthers = locatedGoals(next).some((l) => l.goal.termPlan)
                        return hasOthers ? planEntireTerm(next, [], 'month', new Date(), true) : next
                      }, 'Term plan removed')
                      setSelection([...chosenIds].filter((id) => id !== goal.id))
                      setPreview(null)
                    }}>Remove plan</button> : null}
                  </div>
                </details>
              </li>
            )
          })}
        </ul> : <p className="empty-state">Add a goal to plan its entire term.</p>}
        {exceedsDaily ? (
          <div className="term-warning-compact" role="status" data-daily-overflow-warning>
            <span>{Math.round(selectedDailyTotal * 10) / 10}h/day exceeds {goalLimitHours}h goal budget — overflow moves to Queue</span>
            <InfoTip
              label="Daily budget overflow details"
              text={
                'Selected goals total ' + (Math.round(selectedDailyTotal * 10) / 10) + 'h/day, exceeding your ' + goalLimitHours + 'h daily goal budget' +
                (habitHours > 0 ? ' (' + rawLimitHours + 'h daily limit − ' + habitHours + 'h habits = ' + goalLimitHours + 'h for goals)' : '') +
                '. Higher-priority goals are booked first and any overflow moves to the Queue.'
              }
            />
          </div>
        ) : null}
        <p className="fine-print">
          Daily budget: {goalLimitHours}h/day for goals (0.5h steps)
          <InfoTip
            label="How daily limits and totals are calculated"
            text={
              'Daily limits count scheduled and reserved habit time (' +
              (habitHours > 0 ? rawLimitHours + 'h limit − ' + habitHours + 'h habits = ' + goalLimitHours + 'h/day for goals' : rawLimitHours + 'h/day for goals') +
              '). Term totals multiply by available days through the target month, excluding skip days and travel (counting today only if time remains). Goals without an estimate default to 1h/day or derive from sub-goals. Restricting "Box for" keeps the rest of the term reserved.'
            }
          />
        </p>
        {error ? <p role="alert">{error}</p> : null}
        <button type="button" className="primary-btn" disabled={!chosen.length} onClick={build}>Preview entire-term plan</button>
      </section>

      {preview ? (
        <div className="horizon-stack" ref={previewRef}>
          <section className="panel">
            <div className="term-row">
              <button type="button" className="primary-btn" onClick={() => {
                const applied = planEntireTerm(data, selectionsPayload(), 'month')
                updateTravelData(() => applied, 'Term plan applied')
                setPreview(null)
                setHoursPerDay({})
                setRanges({})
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
      ) : <TermSummary data={data} title="Saved entire-term plan" saved />}
      <TermQueue />
    </div>
  )
}
