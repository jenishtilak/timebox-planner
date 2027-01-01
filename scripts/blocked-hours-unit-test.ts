import assert from 'node:assert/strict'
import { blockedHours, hours, unionMinutes } from '../src/blockedHours'
import { defaultData } from '../src/time'
import type { TimeBlock } from '../src/types'

const b = (startMinutes: number, durationMinutes: number, extra: Partial<TimeBlock> = {}): TimeBlock =>
  ({ id: String(startMinutes), title: 'Box', startMinutes, durationMinutes, color: 'sage', done: false, priority: false, ...extra })

assert.equal(unionMinutes([]), 0)
assert.equal(unionMinutes([b(600, 60), b(600, 30)]), 60)
assert.equal(unionMinutes([b(600, 60), b(660, 30), b(720, 30)]), 120)
assert.equal(unionMinutes([b(570, 120), b(600, 30), b(660, 60), b(660, 0)]), 150)

const data = defaultData()
data.settings = { ...data.settings, dayStartMinutes: 480, dayEndMinutes: 1320 }
data.days['2027-01-01'] = {
  ...data.days['2027-01-01'],
  date: '2027-01-01', dump: [], priorities: [null, null, null], skippedRecurring: [],
  blocks: [
    b(450, 60, { habitId: 'h1' }),
    b(540, 120),
    b(600, 120, { done: true }),
    b(720, 30, { travel: { from: 'home', to: 'office', auto: true } }),
  ],
}
assert.deepEqual(blockedHours(data, ['2027-01-01']), { blocked: 270, available: 840, free: 600, outside: 30, elapsed: 0, pastBlocked: 0, futureBlocked: 240, skippedDays: 0 })
assert.deepEqual(blockedHours(data, ['2027-01-01', '2027-01-02']), { blocked: 270, available: 1680, free: 1440, outside: 30, elapsed: 0, pastBlocked: 0, futureBlocked: 240, skippedDays: 0 })
assert.equal(hours(0), '0')
assert.equal(hours(390), '6.5')
console.log('blocked hours unit tests passed')
