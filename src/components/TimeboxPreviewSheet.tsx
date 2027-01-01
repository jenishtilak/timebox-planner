import { DuplicateNotice, currentPeriods } from './SubgoalVisibility'
import { AiTweakChat } from './AiTweakChat'
import { groupItems, ungroup } from '../aiTweak'
import { monthWeeks, periodDays } from '../aiTimebox'
import { isSkipDay } from '../skipDays'
import { parseDateKey } from '../time'
import { nextChildNumbers } from '../goalNumbers'
import { GoalNumber } from './GoalNumber'
import { PlaceChip, PlaceMultiSelect, PlaceChips } from './Places'
import { formatTravel, plainBlocks, resolver, travelLabel, travelTransitions, travelWarning } from '../places'
import { nudgeBlock, proposalCapacityIssues, type TimeboxOptions, type TimeboxProposal } from '../aiTimebox'
import { formatDayLabel, formatMinutes, formatWeekLabel, hoursFromMinutes } from '../time'
import type { PlannerData } from '../types'

type Props = {
  proposal: TimeboxProposal
  data: PlannerData
  options: TimeboxOptions
  onChange: (proposal: TimeboxProposal) => void
  onBack: () => void
  onCancel: () => void
  onApply: () => void
}

function colorOf(color: string): string {
  if (color === 'ink') return 'var(--inkblue)'
  return 'var(--' + color + ')'
}

export function TimeboxPreviewSheet({ proposal, data, options, onChange, onBack, onCancel, onApply }: Props) {
  const dates = [...new Set(proposal.blocks.map((block) => block.date))].sort()
  const weeks = [...new Set(proposal.subGoals.map((item) => item.weekStart))].sort()
  const includedBlocks = proposal.blocks.filter((block) => block.include && !block.habitId)
  const habitIncluded = proposal.blocks.filter((block) => block.include && block.habitId)
  const capacityIssues = proposalCapacityIssues(data, proposal)
  const includedSubs = proposal.subGoals.filter((item) => item.include)
  const previewNumbers: Record<string, string> = {}
  for (const parent of new Set(includedSubs.map((item) => item.parentId ?? item.goalId))) {
    Object.assign(previewNumbers, nextChildNumbers(data, parent, includedSubs.filter((item) => (item.parentId ?? item.goalId) === parent).map((item) => item.key)))
  }

  const minutes = includedBlocks.reduce((sum, block) => sum + block.durationMinutes, 0)
  const highMinutes = includedBlocks.filter((block) => block.priority === 'high').reduce((sum, block) => sum + block.durationMinutes, 0)
  const title =
    proposal.level === 'day' ? 'Day plan preview' : proposal.level === 'week' ? 'Week plan preview' : 'Month plan preview'

  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet timebox-sheet preview-sheet" role="dialog" aria-modal="true" aria-labelledby="timebox-preview-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="timebox-preview-title">{proposal.catchUpGoalId ? 'Catch-up plan preview' : title}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onCancel}>
            ×
          </button>
        </div>
        <p className="panel-lead">Untick anything you do not want, and nudge times by 30 minutes. Nothing is saved until you tap Apply.</p>
        <div className="preview-summary">
          {proposal.blocks.length > 0 ? (
            <span>
              <strong>{includedBlocks.length}</strong> boxes · <strong>{hoursFromMinutes(minutes)}h</strong>
              {highMinutes ? <> · {hoursFromMinutes(highMinutes)}h high priority</> : null}
            </span>
          ) : null}
          {proposal.blocks.some((block) => block.habitId) ? (
            <span className="habit-badge">
              {habitIncluded.length} habit box{habitIncluded.length === 1 ? '' : 'es'} ·{' '}
              {hoursFromMinutes(habitIncluded.reduce((sum, block) => sum + block.durationMinutes, 0))}h
            </span>
          ) : null}
          {proposal.subGoals.length > 0 ? (
            <span>
              <strong>{includedSubs.length}</strong> weekly sub-goal{includedSubs.length === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>
        {proposal.notes.map((note) => (
          <p key={note} className="fine-print">
            {note}
          </p>
        ))}

        {weeks.length > 0 ? (
          <div className="destination-actions">
            <button type="button" className="ghost-btn" onClick={() => onChange({ ...proposal, subGoals: proposal.subGoals.map((item) => item.include ? { ...item, weekStart: currentPeriods().week } : item) })}>
              Put selected sub-goals in this week
            </button>
          </div>
        ) : null}
        {weeks.length > 0 ? (
          <div className="preview-weeks">
            {weeks.map((weekStart) => (
              <section key={weekStart} className="preview-day">
                <h3>Week of {formatWeekLabel(weekStart)}</h3>
                <ul>
                  {proposal.subGoals
                    .filter((item) => item.weekStart === weekStart)
                    .map((item) => {
                      const category = data.categories.find((entry) => entry.id === item.categoryId)
                      return (
                        <li key={item.key} data-tweak-ref={'subGoals:' + item.key} className={item.include ? 'preview-subgoal' : 'preview-subgoal off'}>
                          <label className="preview-check">
                            <input
                              type="checkbox"
                              checked={item.include}
                              aria-label={'Include ' + item.text}
                              onChange={() =>
                                onChange({
                                  ...proposal,
                                  subGoals: proposal.subGoals.map((entry) =>
                                    entry.key === item.key ? { ...entry, include: !entry.include } : entry,
                                  ),
                                })
                              }
                            />
                          </label>
                          <span className="preview-bar" style={{ background: colorOf(category?.color ?? 'sage') }} />
                          <span className="preview-subgoal-text">
                            <strong><GoalNumber code={previewNumbers[item.key]} preview />{item.text}</strong>
                            <PlaceChips data={data} placeIds={resolver(data).validPlaces(item).length ? resolver(data).validPlaces(item) : resolver(data).goalPlaces(item.parentId).length ? resolver(data).goalPlaces(item.parentId) : resolver(data).goalPlaces(item.goalId)} />
                            <PlaceMultiSelect compact label={'Place for ' + item.text} item={item} inherited={resolver(data).goalPlaces(item.parentId).length ? resolver(data).goalPlaces(item.parentId) : resolver(data).goalPlaces(item.goalId)} onChange={(values) => onChange({ ...proposal, subGoals: proposal.subGoals.map((entry) => entry.key === item.key ? { ...entry, placeId: values[0], placeIds: values } : entry) })} />
                            <select aria-label={'Target week for ' + item.text} value={item.weekStart}
                              onChange={(event) => onChange({ ...proposal, subGoals: proposal.subGoals.map((entry) => entry.key === item.key ? { ...entry, weekStart: event.target.value } : entry) })}>
                              {[...new Set([currentPeriods().week, ...weeks, ...(proposal.level === 'month' ? monthWeeks(proposal.anchor).map((w) => w.weekStart) : [])])].sort().map((w) => (
                                <option key={w} value={w}>{w === currentPeriods().week ? 'This week · ' : ''}Week of {formatWeekLabel(w)}</option>
                              ))}
                            </select>
                            <DuplicateNotice parentId={item.parentId ?? item.goalId} text={item.include ? item.text : ''}
                              preview={proposal.subGoals.slice(0, proposal.subGoals.indexOf(item)).filter((o) => o.include && (o.parentId ?? o.goalId) === (item.parentId ?? item.goalId)).map((o) => o.text)} />
                            <small>
                              {item.hours}h{category ? ' · ' + category.name : ''}
                            </small>
                          </span>
                          <span className={'priority-chip static priority-' + item.priority}>{item.priority}</span>
                        </li>
                      )
                    })}
                </ul>
              </section>
            ))}
          </div>
        ) : null}

        {dates.length > 0 ? (
          <div className="preview-days">
            {proposal.level === 'month' && weeks.length > 0 ? <h3 className="preview-subtitle">Daily boxes</h3> : null}
            {dates.map((date) => (
              <section key={date} className="preview-day">
                <h3>{formatDayLabel(date)}</h3>
                {data.places?.items.length ? (() => {
                  const combined = [
                    ...plainBlocks(data.days[date]?.blocks ?? []),
                    ...proposal.blocks.filter((b) => b.date === date && b.include).map((b) => ({ ...b, id: b.key })),
                  ]
                  const trips = travelTransitions(data, combined)
                  if (!trips.length) return null
                  return (
                    <div className="preview-travel">
                      <small>Travel for the day: {formatTravel(trips.reduce((sum, t) => sum + t.minutes, 0))}</small>
                      {trips.map((t) => t.start === null
                        ? <p key={t.key} className="travel-warning" role="alert">{travelWarning(data, t)}</p>
                        : <div key={t.key} className="preview-travel-leg">
                            <span>{travelLabel(data, t.from, t.to)}</span>
                            <small>{formatMinutes(t.start)} – {formatMinutes(t.start + t.minutes)} · {t.minutes} min</small>
                          </div>)}
                    </div>
                  )
                })() : null}
                <ul>
                  {proposal.blocks
                    .filter((block) => block.date === date)
                    .map((block) => (
                      <li key={block.key} data-tweak-ref={'blocks:' + block.key} className={(block.include ? 'preview-block' : 'preview-block off') + (block.habitId ? ' habit-preview' : '')}>
                        <label className="preview-check">
                          <input
                            type="checkbox"
                            checked={block.include}
                            aria-label={'Include ' + block.title}
                            onChange={() =>
                              onChange({
                                ...proposal,
                                blocks: proposal.blocks.map((entry) =>
                                  entry.key === block.key ? { ...entry, include: !entry.include } : entry,
                                ),
                              })
                            }
                          />
                        </label>
                        <span
                          className="preview-block-body"
                          style={{
                            borderLeftColor: colorOf(block.color),
                            background:
                              'linear-gradient(135deg, color-mix(in srgb, ' +
                              colorOf(block.color) +
                              ' 24%, var(--card)), color-mix(in srgb, ' +
                              colorOf(block.color) +
                              ' 8%, var(--card)))',
                          }}
                        >
                          <span className="preview-block-title">
                            <strong><GoalNumber id={block.goalId} />{block.title}</strong>
                            {block.habitId ? <span className="habit-badge">Habit</span> : <span className={'priority-chip static priority-' + block.priority}>{block.priority}</span>}
                          </span>
                          <small>
                            {formatMinutes(block.startMinutes)} – {formatMinutes(block.startMinutes + block.durationMinutes)} ·{' '}
                            {hoursFromMinutes(block.durationMinutes)}h
                          </small>
                          <PlaceChip data={data} placeId={block.placeId ?? resolver(data).blockPlace(block)} />
                          <span className="preview-nudge">
                            <button
                              type="button"
                              aria-label={'Move ' + block.title + ' 30 minutes earlier'}
                              disabled={!block.include}
                              onClick={() => onChange(nudgeBlock(data, proposal, block.key, { startDelta: -30 }, options))}
                            >
                              ◀
                            </button>
                            <button
                              type="button"
                              aria-label={'Move ' + block.title + ' 30 minutes later'}
                              disabled={!block.include}
                              onClick={() => onChange(nudgeBlock(data, proposal, block.key, { startDelta: 30 }, options))}
                            >
                              ▶
                            </button>
                            <button
                              type="button"
                              aria-label={'Shorten ' + block.title + ' by 30 minutes'}
                              disabled={!block.include || block.durationMinutes <= 30}
                              onClick={() => onChange(nudgeBlock(data, proposal, block.key, { durationDelta: -30 }, options))}
                            >
                              −
                            </button>
                            <button
                              type="button"
                              aria-label={'Lengthen ' + block.title + ' by 30 minutes'}
                              disabled={!block.include}
                              onClick={() => onChange(nudgeBlock(data, proposal, block.key, { durationDelta: 30 }, options))}
                            >
                              +
                            </button>
                          </span>
                        </span>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>
        ) : null}

        {capacityIssues.map((issue) => <p key={issue} className="capacity-warning" role="alert">{issue}</p>)}
        <AiTweakChat
value={proposal}
groups={['blocks', 'subGoals']}
encode={(p) => [...groupItems('blocks', p.blocks), ...groupItems('subGoals', p.subGoals)]}
decode={(items, p) => ({ ...p, blocks: ungroup<TimeboxProposal['blocks'][number]>('blocks', items), subGoals: ungroup<TimeboxProposal['subGoals'][number]>('subGoals', items) })}
context={() => {
  const days = (proposal.catchUpDates ?? periodDays(proposal.level, proposal.anchor)).filter((d) => !isSkipDay(data, d) && !options.skipWeekdays.includes(parseDateKey(d).getDay()))
  return {
    kind: 'timebox', data, options, level: proposal.level,
    allowed: { blocks: days, subGoals: proposal.level === 'month' ? [...new Set([currentPeriods().week, ...monthWeeks(proposal.anchor).map((w) => w.weekStart), ...weeks])] : [...weeks], subGoalDays: days },
    extra: { planningNotes: options.notes },
  }
}}
onChange={onChange}
onApply={onApply}
onDiscard={onCancel}
onBack={proposal.catchUpGoalId ? undefined : onBack}
applyDisabled={includedBlocks.length + habitIncluded.length + includedSubs.length === 0 || capacityIssues.length > 0}
/>
      </div>
    </div>
  )
}
