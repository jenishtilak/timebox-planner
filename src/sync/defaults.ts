import type { PlannerData } from '../types'
import { defaultSettings } from '../time'
import { stableStringify, syncableSettings } from './records'

export function payloadSettingsDefault(data: PlannerData): boolean {
  return stableStringify(syncableSettings(data.settings)) === stableStringify(syncableSettings(defaultSettings()))
}
