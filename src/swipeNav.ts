import type { PlannerView } from './types'

export const SWIPE_THRESHOLD_PX = 60
export const SWIPE_RATIO = 1.5
const SWIPE_VIEWS = new Set<PlannerView>(['day', 'week', 'month', 'year'])

export function isSwipeableView(view: PlannerView): boolean {
  return SWIPE_VIEWS.has(view)
}

export function evaluateSwipe(input: {
  dx: number
  dy: number
  view: PlannerView
  dragging: boolean
  hasSelection: boolean
}): -1 | 0 | 1 {
  if (!isSwipeableView(input.view)) return 0
  if (input.dragging || input.hasSelection) return 0
  const absX = Math.abs(input.dx)
  const absY = Math.abs(input.dy)
  if (absX < SWIPE_THRESHOLD_PX) return 0
  if (absX < absY * SWIPE_RATIO) return 0
  // Swipe left (dx < 0) -> next period (+1); swipe right (dx > 0) -> previous period (-1)
  return input.dx < 0 ? 1 : -1
}

export function shouldIgnoreSwipeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (
    target.closest(
      'input, textarea, select, button, a, [contenteditable="true"], .time-block, .timeline, .priority-drag, .sheet, [role="dialog"]',
    )
  ) {
    return true
  }
  let el: HTMLElement | null = target
  while (el && el !== document.body) {
    const style = window.getComputedStyle(el)
    const ox = style.overflowX
    if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 4) {
      return true
    }
    el = el.parentElement
  }
  return false
}
