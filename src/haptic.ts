export function haptic(pattern: number | number[] = 12): void {
  if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(pattern)
}
