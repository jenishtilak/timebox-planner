export { emptyDay } from './time'
export function emptyWeekSafe(key: string) {
  return { weekStart: key, goals: [], reviewWell: '', reviewImprove: '' }
}
