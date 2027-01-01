import { useMemo, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { fmtHours } from '../capacity'
import { goalNumber } from '../goalNumbers'
import { parentAllocations } from '../parentAllocation'
import { usePlanner } from '../PlannerContext'
import { goalCatalog } from '../priorityHierarchy'
import { buildTermBoardData, type TermBoardRow } from '../termBoard'
import {
  boxRestOfTerm,
  planEntireTerm,
  removeTermPlan,
  termCandidates,
  termPlanHoursPerDay,
} from '../termPlan'
import { addDays, formatMonthLabel, todayKey } from '../time'
import { locatedGoals } from '../subgoalVisibility'
import type { TermBoxRange } from '../types'
import { InfoTip } from './InfoTip'

const RANGE_OPTIONS: Array<{ kind: TermBoxRange['kind']; label: string }> = [
  { kind: 'term', label: 'Entire term' },
  { kind: 'week', label: 'This week' },
  { kind: 'month', label: 'This month' },
  { kind: 'custom', label: 'Custom' },
]

function shortMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y || 2027, (m || 1) - 1, 1)
  return d.toLocaleDateString('en-US', { month: 'short' })
}

export function TermBoard() {
  const { data, date, updateTravelData, updatePriorityQueue, removeQueuedDayPriorityItem } = usePlanner()
  const now = useMemo(() => new Date(), [])
  const today = todayKey(now)
  const defaultCustomUntil = addDays(today, 13)
  const candidates = useMemo(() => termCandidates(data, today), [data, today])

  const defaultSelected = useMemo(() => {
    const pre = candidates.filter((c) => c.scope === 'year' || c.goal.termPlan).map((c) => c.goal.id)
    return new Set(pre.length ? pre : candidates.map((c) => c.goal.id))
  }, [candidates])

  const [selectedOverride, setSelectedOverride] = useState<Set<string> | null>(null)
  const [hoursDraft, setHoursDraft] = useState<Record<string, number>>({})
  const [rangesDraft, setRangesDraft] = useState<Record<string, TermBoxRange>>({})
  const [allRange, setAllRange] = useState<TermBoxRange>({ kind: 'term' })
  const [sheetGoalId, setSheetGoalId] = useState<string | null>(null)
  const [dragGoalId, setDragGoalId] = useState<string | null>(null)

  const selectedIds = selectedOverride ?? defaultSelected

  const board = useMemo(
    () =>
      buildTermBoardData(
        data,
        {
          selectedIds,
          hoursPerDay: hoursDraft,
          ranges: rangesDraft,
        },
        now,
      ),
    [data, selectedIds, hoursDraft, rangesDraft, now],
  )

  const sheetRow: TermBoardRow | null = sheetGoalId ? board.rows.find((r) => r.goal.id === sheetGoalId) ?? null : null
  const catalog = useMemo(() => goalCatalog(board.previewData), [board.previewData])
  const allocations = useMemo(() => parentAllocations(board.previewData, now), [board.previewData, now])

  const toggleInclude = (goalId: string) => {
    const next = new Set(selectedIds)
    if (next.has(goalId)) next.delete(goalId)
    else next.add(goalId)
    setSelectedOverride(next)
  }

  const stepHours = (goalId: string, delta: number) => {
    const cur = hoursDraft[goalId] ?? termPlanHoursPerDay(data, goalId, now)
    const next = Math.max(0.5, Math.min(24, Math.round((cur + delta) * 2) / 2))
    setHoursDraft((prev) => ({ ...prev, [goalId]: next }))
    if (!selectedIds.has(goalId)) {
      const nextSel = new Set(selectedIds)
      nextSel.add(goalId)
      setSelectedOverride(nextSel)
    }
  }

  const setGoalRange = (goalId: string, kind: TermBoxRange['kind'], cur?: TermBoxRange) => {
    const nextRange: TermBoxRange =
      kind === 'custom'
        ? {
            kind: 'custom',
            from: cur?.kind === 'custom' ? cur.from : today,
            until: cur?.kind === 'custom' ? cur.until : defaultCustomUntil,
          }
        : { kind }
    setRangesDraft((prev) => ({ ...prev, [goalId]: nextRange }))
  }

  const applyAllRange = (kind: TermBoxRange['kind']) => {
    const nextRange: TermBoxRange =
      kind === 'custom'
        ? {
            kind: 'custom',
            from: allRange.kind === 'custom' ? allRange.from : today,
            until: allRange.kind === 'custom' ? allRange.until : defaultCustomUntil,
          }
        : { kind }
    setAllRange(nextRange)
    const next: Record<string, TermBoxRange> = {}
    for (const r of board.rows) next[r.goal.id] = nextRange
    setRangesDraft(next)
  }

  const handleRowDrop = (e: DragEvent, targetIndex: number) => {
    e.preventDefault()
    const draggedId = dragGoalId || e.dataTransfer.getData('text/plain')
    setDragGoalId(null)
    if (!draggedId) return
    const yearKey = date.slice(0, 4)
    const yearPage = data.years[yearKey]
    if (!yearPage) return
    const priorityItem = [...(yearPage.priorities ?? []), ...(yearPage.priorityQueue ?? [])].find(
      (p) => p && (p.goalId === draggedId || p.autoGoalId === draggedId),
    )
    if (priorityItem) {
      updatePriorityQueue('year', date, { type: 'move', id: priorityItem.id, rank: targetIndex })
    }
  }

  const applyPlan = () => {
    updateTravelData(() => board.previewData, 'Term plan applied')
    setHoursDraft({})
    setRangesDraft({})
    setSelectedOverride(null)
  }

  const meterPct =
    board.goalLimitHours > 0
      ? Math.min(100, Math.round((board.dailyAskedHours / board.goalLimitHours) * 100))
      : 100
  const meterState =
    board.dailyAskedHours > board.goalLimitHours * 1.25
      ? 'is-danger'
      : board.overBudget
        ? 'is-warn'
        : 'is-ok'

  const queuedTermGoals = board.rows.filter((r) => r.queuedMinutes > 0)
  const queuedDayItems = data.queuedDayPriorities ?? []

  return (
    <div className="term-board-wrap" data-term-board>
      {/* Top summary meter (sticky on mobile) */}
      <section className={'panel term-meter-bar ' + meterState} aria-label="Daily term budget">
        <div className="term-meter-line">
          <span>
            <strong>Daily: {board.dailyAskedHours}h asked</strong> · {board.goalLimitHours}h available
            <span className="fine-print">
              {' '}
              ({board.rawLimitHours}h limit{board.habitHours > 0 ? ' − ' + board.habitHours + 'h habits' : ''})
            </span>
          </span>
          <InfoTip
            label="Daily budget details"
            text={
              'Daily limit is ' +
              board.rawLimitHours +
              'h/day' +
              (board.habitHours > 0 ? ' minus ' + board.habitHours + 'h reserved for habits = ' + board.goalLimitHours + 'h/day for goals' : '') +
              '. Higher-priority goals are booked first; overflow moves to the Queue automatically.'
            }
          />
        </div>
        <div className="term-meter-track" role="progressbar" aria-valuenow={meterPct} aria-valuemin={0} aria-valuemax={100}>
          <div className="term-meter-fill" style={{ width: meterPct + '%' }} />
        </div>
      </section>

      {/* Styled segmented control for Box for (all goals) */}
      <div className="term-board-toolbar">
        <span className="term-toolbar-label">Box for:</span>
        <div className="segmented-control" role="radiogroup" aria-label="Box for all goals">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.kind}
              type="button"
              role="radio"
              aria-checked={allRange.kind === opt.kind}
              className={'seg-btn' + (allRange.kind === opt.kind ? ' active' : '')}
              onClick={() => applyAllRange(opt.kind)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {allRange.kind === 'custom' ? (
          <div className="term-custom-dates">
            <input
              type="date"
              aria-label="Box all goals from"
              value={allRange.from}
              onChange={(e) => {
                const next: TermBoxRange = { kind: 'custom', from: e.target.value, until: allRange.until }
                setAllRange(next)
                const map: Record<string, TermBoxRange> = {}
                for (const r of board.rows) map[r.goal.id] = next
                setRangesDraft(map)
              }}
            />
            <span>–</span>
            <input
              type="date"
              aria-label="Box all goals until"
              value={allRange.until}
              onChange={(e) => {
                const next: TermBoxRange = { kind: 'custom', from: allRange.from, until: e.target.value }
                setAllRange(next)
                const map: Record<string, TermBoxRange> = {}
                for (const r of board.rows) map[r.goal.id] = next
                setRangesDraft(map)
              }}
            />
          </div>
        ) : null}
      </div>

      {/* Desktop Gantt-style Term Board */}
      {board.rows.length === 0 ? (
        <section className="panel">
          <p className="empty-state">Add a top-level goal in Year view to plan its term on the board.</p>
        </section>
      ) : (
        <>
          <section className="panel term-gantt-panel" aria-label="Term planning board">
            <div className="term-board-scroll">
              <div
                className="term-gantt-grid"
                style={{ gridTemplateColumns: `290px repeat(${board.months.length}, minmax(76px, 1fr))` }}
              >
                <div className="term-gantt-head term-gantt-sticky-col">Goal &amp; hours/day</div>
                {board.months.map((m) => (
                  <div
                    key={m}
                    className={'term-gantt-head term-gantt-month' + (m === board.currentMonth ? ' is-now' : '')}
                  >
                    <span>{shortMonth(m)}</span>
                    <small>{m.slice(2, 4)}</small>
                  </div>
                ))}

                {board.rows.map((row, rowIdx) => (
                  <div
                    key={row.goal.id}
                    className="term-gantt-row-group"
                    style={{ display: 'contents' }}
                  >
                    <div
                      className={'term-gantt-left term-gantt-sticky-col' + (row.included ? '' : ' is-excluded')}
                      draggable
                      onDragStart={(e) => {
                        setDragGoalId(row.goal.id)
                        e.dataTransfer.setData('text/plain', row.goal.id)
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleRowDrop(e, rowIdx)}
                    >
                      <div className="term-left-top">
                        <input
                          type="checkbox"
                          checked={row.included}
                          aria-label={'Include ' + row.goal.text}
                          onChange={() => toggleInclude(row.goal.id)}
                        />
                        <span className="term-rank-badge" title="Drag to reorder Year priority">{row.rank}</span>
                        <button
                          type="button"
                          className="term-goal-btn"
                          onClick={() => setSheetGoalId(row.goal.id)}
                        >
                          <span className="cat-dot-inline" style={{ backgroundColor: row.accent }} aria-hidden="true" />
                          <span className="term-goal-label">{row.goal.text}</span>
                        </button>
                      </div>
                      <div className="term-left-bottom">
                        <span className="term-chip-sm">{row.termLabel}</span>
                        <div className="term-stepper" role="group" aria-label={'Hours per day for ' + row.goal.text}>
                          <button type="button" aria-label={'Decrease hours for ' + row.goal.text} onClick={() => stepHours(row.goal.id, -0.5)}>−</button>
                          <span>{row.hoursPerDay}h</span>
                          <button type="button" aria-label={'Increase hours for ' + row.goal.text} onClick={() => stepHours(row.goal.id, 0.5)}>+</button>
                        </div>
                      </div>
                      <div className="term-left-total fine-print">
                        ≈ {fmtHours(row.totalMinutes)}h · {row.availableDays} days
                        {row.queuedMinutes > 0 ? <span className="term-queued-badge">+{fmtHours(row.queuedMinutes)}h queued</span> : null}
                      </div>
                    </div>

                    {row.cells.map((cell) => (
                      <button
                        key={cell.month}
                        type="button"
                        className={
                          'term-gantt-cell' +
                          (cell.isCurrent ? ' is-now' : '') +
                          (cell.inRange ? ' in-range' : '') +
                          (cell.isTarget ? ' is-target' : '')
                        }
                        aria-label={row.goal.text + ' in ' + formatMonthLabel(cell.month) + ': ' + fmtHours(cell.boxedMinutes) + 'h boxed'}
                        onClick={() => setSheetGoalId(row.goal.id)}
                      >
                        {cell.inRange && row.included ? (
                          <span className="term-bar-track">
                            {cell.boxedMinutes > 0 ? (
                              <span
                                className="term-bar-solid"
                                style={{ backgroundColor: row.accent }}
                                title={fmtHours(cell.boxedMinutes) + 'h boxed'}
                              >
                                {fmtHours(cell.boxedMinutes)}h
                              </span>
                            ) : null}
                            {cell.reservedMinutes > 0 ? (
                              <span
                                className="term-bar-hatched"
                                style={{ borderColor: row.accent }}
                                title={fmtHours(cell.reservedMinutes) + 'h reserved'}
                              />
                            ) : null}
                            {cell.isTarget && row.queuedMinutes > 0 ? (
                              <span className="term-bar-queued" title={fmtHours(row.queuedMinutes) + 'h queued'} />
                            ) : null}
                          </span>
                        ) : null}
                        {cell.isTarget ? <span className="term-target-flag" title={'Target: ' + formatMonthLabel(row.targetMonth)}>⚑</span> : null}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Mobile 390px stacked goal cards */}
          <div className="term-mobile-cards">
            {board.rows.map((row) => {
              const totalBar = Math.max(1, row.boxedTotalMinutes + row.reservedTotalMinutes + row.queuedMinutes)
              const boxedPct = Math.round((row.boxedTotalMinutes / totalBar) * 100)
              const reservedPct = Math.round((row.reservedTotalMinutes / totalBar) * 100)
              const queuedPct = Math.round((row.queuedMinutes / totalBar) * 100)
              return (
                <article key={row.goal.id} className={'panel term-mobile-card' + (row.included ? '' : ' is-excluded')}>
                  <div className="term-left-top">
                    <input
                      type="checkbox"
                      checked={row.included}
                      aria-label={'Include ' + row.goal.text}
                      onChange={() => toggleInclude(row.goal.id)}
                    />
                    <span className="term-rank-badge">{row.rank}</span>
                    <button type="button" className="term-goal-btn" onClick={() => setSheetGoalId(row.goal.id)}>
                      <span className="cat-dot-inline" style={{ backgroundColor: row.accent }} aria-hidden="true" />
                      <strong>{row.goal.text}</strong>
                    </button>
                  </div>
                  <div className="term-left-bottom">
                    <span className="term-chip-sm">{row.termLabel} · {formatMonthLabel(row.targetMonth)}</span>
                    <div className="term-stepper">
                      <button type="button" aria-label={'Decrease hours for ' + row.goal.text} onClick={() => stepHours(row.goal.id, -0.5)}>−</button>
                      <span>{row.hoursPerDay}h</span>
                      <button type="button" aria-label={'Increase hours for ' + row.goal.text} onClick={() => stepHours(row.goal.id, 0.5)}>+</button>
                    </div>
                  </div>
                  <div className="term-mini-bar" onClick={() => setSheetGoalId(row.goal.id)}>
                    {boxedPct > 0 ? <span className="term-bar-solid" style={{ width: boxedPct + '%', backgroundColor: row.accent }} /> : null}
                    {reservedPct > 0 ? <span className="term-bar-hatched" style={{ width: reservedPct + '%', borderColor: row.accent }} /> : null}
                    {queuedPct > 0 ? <span className="term-bar-queued" style={{ width: queuedPct + '%' }} /> : null}
                  </div>
                  <div className="term-mobile-card-foot fine-print">
                    <span>≈ {fmtHours(row.totalMinutes)}h · {row.availableDays}d</span>
                    <button type="button" className="text-btn" onClick={() => setSheetGoalId(row.goal.id)}>Options ›</button>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}

      {/* Compact Queue panel under the board (queued term goals + queued Day priorities) */}
      {(queuedTermGoals.length > 0 || queuedDayItems.length > 0) ? (
        <section className="panel term-queue-compact" aria-label="Queue">
          <div className="real-queue-head">
            <strong>Queue ({queuedTermGoals.length + queuedDayItems.length})</strong>
            <span className="fine-print">Auto-promotes when capacity frees up</span>
          </div>
          <ul className="real-queue-list">
            {queuedTermGoals.map((r) => (
              <li key={r.goal.id} className="real-queue-item">
                <span>
                  <span className="cat-dot-inline" style={{ backgroundColor: r.accent }} aria-hidden="true" />
                  {r.goal.text} <small className="fine-print">({fmtHours(r.queuedMinutes)}h queued)</small>
                </span>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    const next = removeTermPlan(data, r.goal.id)
                    updateTravelData(() => next, 'Term plan removed')
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
            {queuedDayItems.map((q) => (
              <li key={q.id} className="real-queue-item" data-queued-priority={q.id}>
                <span>{q.text} <small className="fine-print">({q.durationMinutes}m · Day priority)</small></span>
                <button type="button" className="text-btn" onClick={() => removeQueuedDayPriorityItem(q.id)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Sticky Apply bar */}
      <div className="term-apply-sticky">
        <span className="term-unsaved-note">
          {board.hasUnsavedChanges ? 'Unsaved changes — live preview active' : 'Board matches saved plans'}
        </span>
        <button type="button" className="primary-btn" disabled={!selectedIds.size} onClick={applyPlan}>
          Apply plan
        </button>
      </div>

      {/* Side sheet for row/bar options */}
      {sheetRow ? createPortal(
        <div className="sheet-backdrop" onClick={() => setSheetGoalId(null)}>
          <div
            className="sheet term-detail-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="term-sheet-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Escape') setSheetGoalId(null) }}
          >
            <div className="sheet-head">
              <h2 id="term-sheet-title">{sheetRow.goal.text}</h2>
              <button type="button" className="icon-btn" aria-label="Close goal options" onClick={() => setSheetGoalId(null)}>×</button>
            </div>
            <p className="fine-print">
              {sheetRow.termLabel} · Target {formatMonthLabel(sheetRow.targetMonth)} · ≈ {fmtHours(sheetRow.totalMinutes)}h ({sheetRow.availableDays} days)
            </p>
            {sheetRow.exceedsGoalBudget ? (
              <p className="term-warning-compact">
                Max ~{fmtHours(sheetRow.maxFitMinutes)}h fit after habits ({board.goalLimitHours}h/day goal budget).
              </p>
            ) : null}
            <div className="field">
              <span>Box for</span>
              <div className="segmented-control" role="radiogroup" aria-label={'Box for ' + sheetRow.goal.text}>
                {RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.kind}
                    type="button"
                    role="radio"
                    aria-checked={sheetRow.boxRange.kind === opt.kind}
                    className={'seg-btn' + (sheetRow.boxRange.kind === opt.kind ? ' active' : '')}
                    onClick={() => setGoalRange(sheetRow.goal.id, opt.kind, sheetRow.boxRange)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {sheetRow.boxRange.kind === 'custom' ? (
                <div className="term-custom-dates">
                  <input
                    type="date"
                    aria-label="Custom from date"
                    value={sheetRow.boxRange.from}
                    onChange={(e) =>
                      setRangesDraft((prev) => ({
                        ...prev,
                        [sheetRow.goal.id]: { kind: 'custom', from: e.target.value, until: sheetRow.boxRange.kind === 'custom' ? sheetRow.boxRange.until : defaultCustomUntil },
                      }))
                    }
                  />
                  <span>–</span>
                  <input
                    type="date"
                    aria-label="Custom until date"
                    value={sheetRow.boxRange.until}
                    onChange={(e) =>
                      setRangesDraft((prev) => ({
                        ...prev,
                        [sheetRow.goal.id]: { kind: 'custom', from: sheetRow.boxRange.kind === 'custom' ? sheetRow.boxRange.from : today, until: e.target.value },
                      }))
                    }
                  />
                </div>
              ) : null}
            </div>

            <div className="sheet-actions">
              {sheetRow.reservedTotalMinutes > 0 && sheetRow.goal.termPlan ? (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    updateTravelData(() => boxRestOfTerm(data, sheetRow.goal.id), 'Boxed rest of term')
                    setSheetGoalId(null)
                  }}
                >
                  Box rest of term
                </button>
              ) : null}
              {sheetRow.goal.termPlan ? (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    const next = removeTermPlan(data, sheetRow.goal.id)
                    updateTravelData(() => {
                      const hasOthers = locatedGoals(next).some((l) => l.goal.termPlan)
                      return hasOthers ? planEntireTerm(next, [], 'month', new Date(), true) : next
                    }, 'Term plan removed')
                    setSheetGoalId(null)
                  }}
                >
                  Remove plan
                </button>
              ) : null}
            </div>

            {/* Sub-goal allocations */}
            <div className="term-sheet-subgoals">
              <strong>Sub-goal allocations</strong>
              {(() => {
                const segs = [...allocations.byBox.values()].flat().filter((s) => s.parentId === sheetRow.goal.id)
                if (!segs.length) return <p className="fine-print">No sub-goal allocations yet.</p>
                const byGoal = new Map<string, number>()
                for (const s of segs) byGoal.set(s.goalId, (byGoal.get(s.goalId) ?? 0) + s.durationMinutes)
                return (
                  <ul className="real-queue-list">
                    {[...byGoal.entries()].map(([gid, mins]) => (
                      <li key={gid} className="real-queue-item">
                        <span>{goalNumber(board.previewData, gid) ?? ''} {catalog.get(gid)?.text ?? 'Sub-goal'}</span>
                        <small className="fine-print">{fmtHours(mins)}h</small>
                      </li>
                    ))}
                  </ul>
                )
              })()}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
