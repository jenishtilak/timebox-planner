import { usePlanner } from '../PlannerContext'
import { blockGoalId, goalNumber } from '../goalNumbers'
import type { TimeBlock } from '../types'

export function GoalNumber({ id, code: explicit, preview = false }: { id?: string; code?: string; preview?: boolean }) {
  const { data } = usePlanner()
  const code = explicit ?? goalNumber(data, id)
  if (!code) return null
  return <span className="goal-number" data-goal-number={code} title={(preview ? 'Number when applied: ' : 'Goal number: ') + code}>{code}</span>
}

export function BlockGoalNumber({ block, date }: { block: Pick<TimeBlock, 'goalId' | 'sourceKind' | 'sourceId'>; date?: string }) {
  const { data, date: current } = usePlanner()
  return <GoalNumber id={blockGoalId(data, block, date ?? current)} />
}
