import { defaultData } from '../src/time.ts'
import { mergePlanners } from '../src/sync/merge.ts'
import { applyRecord, payloadsFromData, plannerFromRecords, recordsFromData, stampLocalChanges, syncableSettings } from '../src/sync/records.ts'
import { reconcileRecords } from '../src/sync/reconcile.ts'
import type { PlannerData } from '../src/types.ts'

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message)
}

const local: PlannerData = defaultData()
local.days['2026-12-31'] = {
  date: '2026-12-31',
  dump: [{ id: 'dump-local', text: 'Call the bank', done: false }],
  priorities: [{ id: 'p-local', text: 'Finish notes', done: false }, null, null],
  blocks: [{ id: 'b-local', title: 'Finish notes', startMinutes: 9 * 60, durationMinutes: 60, color: 'ochre', done: false, priority: true }],
  skippedRecurring: [],
}
local.settings.nvidiaProxyUrl = 'https://proxy.example/local'
local.settings.theme = 'dark'

const remote: PlannerData = defaultData()
remote.days['2026-12-31'] = {
  date: '2026-12-31',
  dump: [{ id: 'dump-remote', text: 'Buy tea', done: false }],
  priorities: [{ id: 'p-remote', text: 'Walk', done: false }, null, null],
  blocks: [{ id: 'b-remote', title: 'Walk', startMinutes: 17 * 60, durationMinutes: 30, color: 'sage', done: false, priority: false }],
  skippedRecurring: [],
}
remote.days['2027-01-01'] = {
  date: '2027-01-01',
  dump: [{ id: 'dump-new-year', text: 'Plan the year', done: false }],
  priorities: [null, null, null],
  blocks: [],
  skippedRecurring: [],
}
remote.habits = [...remote.habits, { id: 'habit-read', name: 'Read' }]
remote.settings.theme = 'light'
remote.settings.nvidiaProxyUrl = 'https://proxy.example/cloud'
remote.years['2026'] = { year: '2026', goals: [{ id: 'g-cloud', text: 'Pass CFA', done: false }] }

const present = new Set(['settings', 'categories', 'habits', 'recurring', 'day:2026-12-31', 'day:2027-01-01', 'year:2026'])
const merged = mergePlanners(local, remote, present)
const day = merged.days['2026-12-31']
assert(day?.dump.some((item) => item.text === 'Call the bank'), 'local dump survived merge')
assert(day?.dump.some((item) => item.text === 'Buy tea'), 'remote dump survived merge')
assert(day?.priorities.some((item) => item?.text === 'Finish notes'), 'local priority survived merge')
assert(day?.priorities.some((item) => item?.text === 'Walk'), 'remote priority survived merge')
assert(day?.blocks.some((block) => block.title === 'Finish notes'), 'local block survived merge')
assert(day?.blocks.some((block) => block.title === 'Walk'), 'remote block survived merge')
assert(merged.days['2027-01-01']?.dump[0]?.text === 'Plan the year', 'remote-only day survived merge')
assert(merged.habits.some((habit) => habit.name === 'Read'), 'remote habit survived merge')
assert(merged.years['2026']?.goals[0]?.text === 'Pass CFA', 'remote year goal survived merge')
assert(merged.settings.theme === 'dark', 'custom local settings won first merge')
assert(merged.settings.nvidiaProxyUrl === 'https://proxy.example/local', 'proxy URL stayed local')

const fresh = defaultData()
fresh.settings.nvidiaProxyUrl = 'https://proxy.example/device'
const pulled = mergePlanners(fresh, remote, present)
assert(pulled.settings.theme === 'light', 'default local settings took cloud settings')
assert(pulled.settings.nvidiaProxyUrl === 'https://proxy.example/device', 'cloud proxy URL was ignored')

const payloads = payloadsFromData(merged)
assert(!('nvidiaProxyUrl' in (payloads.settings as Record<string, unknown>)), 'settings payload omitted proxy URL')
assert(syncableSettings(merged.settings).theme === 'dark', 'syncable settings kept theme')

const now = 1000
const stamps = stampLocalChanges(null, merged, {}, now)
const records = recordsFromData(merged, stamps, now)
const rebuilt = plannerFromRecords(records, 'https://proxy.example/device')
assert(rebuilt.data.days['2026-12-31']?.dump.length === day?.dump.length, 'records round-trip kept the merged day')
assert(rebuilt.data.settings.nvidiaProxyUrl === 'https://proxy.example/device', 'record rebuild kept the local proxy')

const older = { ...records.find((record) => record.key === 'day:2027-01-01')!, updatedAt: 10 }
const newerLocal = defaultData()
newerLocal.days['2027-01-01'] = {
  date: '2027-01-01',
  dump: [{ id: 'newer', text: 'Local newer note', done: false }],
  priorities: [null, null, null],
  blocks: [],
  skippedRecurring: [],
}
const newerStamps = { 'day:2027-01-01': { updatedAt: 50, deleted: false } }
const kept = reconcileRecords(newerLocal, newerStamps, [older], 80)
assert(kept.data.days['2027-01-01']?.dump[0]?.text === 'Local newer note', 'newer local record won')
assert(kept.uploads.some((record) => record.key === 'day:2027-01-01'), 'newer local record was queued for upload')

const remoteWins = reconcileRecords(newerLocal, newerStamps, [{ ...older, updatedAt: 90, payload: remote.days['2027-01-01'] }], 100)
assert(remoteWins.data.days['2027-01-01']?.dump[0]?.text === 'Plan the year', 'newer remote record won')

const cleared = applyRecord(merged, { key: 'day:2027-01-01', updatedAt: 120, deleted: true, payload: null })
assert(!cleared.days['2027-01-01'], 'deleted remote day was removed')

console.log('sync unit tests passed')
