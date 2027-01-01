import type { PlannerData, PriorityItem } from './types'
import { rankedPriorities, type PriorityScopeAll, type QueuePage } from './completedPriorities'

export type PrioritySlotSettings = {
  count: 1 | 2 | 3 | 4 | 5
  overrides?: Partial<Record<'day' | 'week' | 'month' | 'year', 1 | 2 | 3 | 4 | 5>>
  updatedAt?: number
}

export function isPrioritySlotCount(value: unknown): value is 1 | 2 | 3 | 4 | 5 {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
}

export function sanitizePrioritySlots(value: unknown): PrioritySlotSettings | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const overrides: NonNullable<PrioritySlotSettings['overrides']> = {}
  if (row.overrides && typeof row.overrides === 'object') {
    const input = row.overrides as Record<string, unknown>
    for (const scope of ['day', 'week', 'month', 'year'] as const) {
      const v = input[scope]
      if (isPrioritySlotCount(v)) overrides[scope] = v
    }
  }
  return {
    count: isPrioritySlotCount(row.count) ? row.count : 3,
    ...(Object.keys(overrides).length ? { overrides } : {}),
    ...(typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? { updatedAt: row.updatedAt } : {}),
  }
}

export function topPriorityCount(data: Pick<PlannerData, 'settings'>, scope: PriorityScopeAll): number {
  const s = data.settings.topPriorities
  const override = s?.overrides?.[scope]
  if (isPrioritySlotCount(override)) return override
  return isPrioritySlotCount(s?.count) ? s.count : 3
}

export function topPrioritySlots<T extends PriorityItem>(data: Pick<PlannerData, 'settings'>, scope: PriorityScopeAll, page: QueuePage<T>): Array<T | null> {
  const all = rankedPriorities(page)
  return Array.from({ length: topPriorityCount(data, scope) }, (_, i) => all[i] ?? null)
}

export function mergePrioritySlots(local?: PrioritySlotSettings, remote?: PrioritySlotSettings): PrioritySlotSettings | undefined {
  if (!local) return remote
  if (!remote) return local
  return (remote.updatedAt ?? 0) > (local.updatedAt ?? 0) ? remote : local
}
