import { usePlanner } from '../PlannerContext'
import { allocationKey, parentAllocations } from '../parentAllocation'
import { goalCatalog } from '../priorityHierarchy'
import { goalNumber } from '../goalNumbers'
import { fmtHours } from '../capacity'
import { formatMinutes } from '../time'
import type { PlannerData } from '../types'
import { usePlannerClock } from './PlannerMenu'

export function AllocationList({ data, date, boxId, now, numbers }: {
  data: PlannerData
  date: string
  boxId: string
  now: Date
  numbers?: Record<string, string>
}) {
  const allocations = parentAllocations(data, now)
  const key = allocationKey(date, boxId)
  if (!allocations.parentBoxes.has(key)) return null
  const segments = allocations.byBox.get(key) ?? []
  if (!segments.length) return null
  const catalog = goalCatalog(data)
  return (
    <span className="parent-allocations" aria-label="Sub-goals allocated by priority">
      {segments.map((s) => {
        const code = goalNumber(data, s.goalId) ?? numbers?.[s.goalId]
        const title = (code ? code + ' ' : '') + (s.label ?? catalog.get(s.goalId)?.text ?? 'Sub-goal')
        return (
          <span className="parent-allocation" key={(s.priorityId ?? s.goalId) + ':' + s.startMinutes} data-allocated-goal={s.goalId}
            title={formatMinutes(s.startMinutes) + '–' + formatMinutes(s.startMinutes + s.durationMinutes) + ' · ' + title}>
            <span className="allocation-rank">{s.queued ? '#' + s.rank : '–'}</span>
            {title} <span className="allocation-hours">({fmtHours(s.durationMinutes)}h)</span>
          </span>
        )
      })}
    </span>
  )
}

export function ParentAllocations({ date, boxId }: { date: string; boxId: string }) {
  const { data } = usePlanner()
  const now = usePlannerClock()
  return <AllocationList data={data} date={date} boxId={boxId} now={now} />
}
