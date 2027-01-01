import type { PlannerView } from './types'
export type GoalScope = 'year' | 'month' | 'week'

export type QuickAddKind = 'dump' | 'priority' | 'goal'

export function defaultQuickAddKind(view: PlannerView): QuickAddKind {
  if (view === 'year' || view === 'month' || view === 'week') return 'goal'
  return 'dump'
}

export function defaultQuickAddGoalScope(view: PlannerView): GoalScope {
  if (view === 'year' || view === 'month' || view === 'week') return view
  return 'week'
}

export function shouldIgnoreQuickAddShortcut(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown }
  const tag = (el.tagName || '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"]')) return true
  return false
}
