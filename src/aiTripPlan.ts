import { dayDifference, splitJourney, journeyOnDay, lastJourneyDay, MAX_JOURNEY_MINUTES } from './journeys'
import { returnPlace, tripRouteLabel } from './tripLocation'
import { tripJourneys } from './trips'
import { allGoals } from './capacity'
import { promptFits, recentChat } from './chatContext'
import { applyRecurring } from './follow'
import { AiError, chatNemotronJson } from './nvidia'
import { dayPlacesMap, placeName, travelMinutes } from './places'
import { addDays, getDay, todayKey } from './time'
import { findPlaceId, habitPortable, nearestSlot, sanitizeTripPlan, samePlace, tripDates } from './trips'
import type { PlannerData, Trip, TripItem, TripItemKind, TripPlan, TripPrep } from './types'

const hhmm = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')

function parseTime(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string') return NaN
  const m = /^\s*([0-9]{1,2})(?::([0-9]{2}))?\s*(am|pm)?\s*$/i.exec(v)
  if (!m) return NaN
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  if (min > 59 || h > 24) return NaN
  if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0
  return h * 60 + min
}

function prepDates(trip: Trip, today: string): string[] {
  const out: string[] = []
  for (const before of [7, 3, 1]) {
    let d = addDays(trip.startDate, -before)
    if (d < today) d = today
    if (d >= trip.startDate) {
      // No available pre-trip day in the future: keep preparation on the day before, if possible.
      d = today < trip.startDate ? today : addDays(trip.startDate, -1)
    }
    out.push(d)
  }
  return out
}

type Raw = Record<string, unknown>
const rec = (v: unknown): Raw => v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : {}
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : []

function routeMinutes(data: PlannerData, from: string, to: string): number | undefined {
  const a = findPlaceId(data, from)
  const b = findPlaceId(data, to)
  if (!a || !b) return undefined
  const route = data.places?.routes.find((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a))
  return route ? travelMinutes(data, a, b) : undefined
}

function mockItems(data: PlannerData, trip: Trip, dates: string[]): unknown[] {
  const out: Raw[] = []
  const start = Math.max(data.settings.dayStartMinutes, 8 * 60)
  for (const date of dates) {
    let cursor = start
    const add = (kind: TripItemKind, title: string, duration: number, extra: Raw = {}) => {
      out.push({ date, start: hhmm(cursor), durationMinutes: duration, kind, title, ...(kind === 'travel' ? {} : { place: trip.to }), ...extra })
      cursor += duration
    }
    const travel = Math.max(30, routeMinutes(data, trip.from, trip.to) ?? 120)
    if (date === trip.startDate) add('travel', 'Travel to ' + trip.to, travel, { from: trip.from, to: trip.to })
    else add('meal', 'Breakfast', 30)
    add('meeting', trip.purpose ? trip.purpose.slice(0, 100) : 'Visit ' + trip.to, 60, { ...(trip.goalIds[0] ? { goalId: trip.goalIds[0] } : {}) })
    if (cursor < 13 * 60) {
      const gap = 13 * 60 - cursor
      if (gap >= 60) out.push({ date, start: hhmm(cursor), durationMinutes: Math.min(60, gap), kind: 'free', title: 'Rest and free time', place: trip.to })
    }
    cursor = Math.max(cursor, 13 * 60)
    add('meal', 'Lunch', 60)
    const habit = data.habits.find((h) => habitPortable(data, h.id, trip))
    if (habit) add('habit', habit.name, habit.durationMinutes ?? 30)
    add('visit', 'Explore ' + trip.to, 90)
    if (date === trip.endDate && !samePlace(trip.from, trip.to) && (!trip.journeys || trip.returnTrip)) {
      add('travel', 'Return to ' + returnPlace(trip), travel, { from: trip.to, to: returnPlace(trip) })
      add('meal', 'Dinner', 60, { place: returnPlace(trip) })
    } else {
      add('free', 'Free time', 60)
      add('meal', 'Dinner', 60)
    }
  }
  return out
}

function normalize(data: PlannerData, trip: Trip, dates: string[], rawItems: unknown[]): TripItem[] {
  const out: TripItem[] = []
  const goals = allGoals(data)
  const overnight: TripItem[] = []
  const nightRaw = new Map<Raw, TripItem>()
  const occupied = (date: string) => [
    ...getDay(applyRecurring(data, date), date).blocks.filter((b) => !b.travel?.auto && !(b.tripId === trip.id && !b.done)),
    ...(trip.journeys ? tripJourneys(data, trip).flatMap((l) => { const p = journeyOnDay(l, date); return p ? [p] : [] }) : []),
  ]
  for (const i of rawItems.map(rec)) {
    if (typeof i.date !== 'string' || !dates.includes(i.date)) continue
    const rawKind = String(i.kind ?? '').toLowerCase()
    if (!/travel|transit|flight|train|bus/.test(rawKind)) continue
    const title = typeof i.title === 'string' ? i.title.trim().slice(0, 140) : ''
    if (!title) continue
    const from = String(i.from || trip.from).trim().slice(0, 80)
    const to = String(i.to || trip.to).trim().slice(0, 80)
    const start = Math.round(parseTime(i.start ?? i.startMinutes))
    let duration = Number(i.durationMinutes ?? i.minutes ?? 60)
    const endTime = parseTime(i.end ?? i.endTime)
    if ((i.durationMinutes === undefined && i.minutes === undefined) && Number.isFinite(start) && Number.isFinite(endTime)) {
      const days = typeof i.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.endDate)
        ? dayDifference(i.date, i.endDate) : endTime < start ? 1 : 0
      duration = days * 1440 + endTime - start
    }
    if (!Number.isFinite(duration) || duration <= 0) continue
    duration = Math.max(duration, routeMinutes(data, from, to) ?? 0)
    duration = Math.round(duration)
    if (!Number.isFinite(start) || start < 0 || start >= 1440 || start + duration <= 1440 || duration > MAX_JOURNEY_MINUTES) continue
    if (lastJourneyDay(i.date, start, duration) > addDays(trip.startDate, 59)) continue
    const candidate: Raw = { date: i.date, startMinutes: start, durationMinutes: duration }
    let conflict = false
    for (let d = i.date; d <= lastJourneyDay(i.date, start, duration); d = addDays(d, 1)) {
      const part = journeyOnDay(candidate as unknown as TripItem, d)
      if (!part) continue
      const blocked = [
        ...occupied(d),
        ...overnight.flatMap((o) => { const p = journeyOnDay(o, d); return p ? [p] : [] }),
      ]
      if (blocked.some((b) => b.startMinutes < part.startMinutes + part.durationMinutes && part.startMinutes < b.startMinutes + b.durationMinutes)) conflict = true
    }
    // Saved main journeys are replaced later; retain the proposal so the wrapper can discard it.
    if (conflict && !trip.journeys) continue
    const goalId = typeof i.goalId === 'string' && trip.goalIds.includes(i.goalId) && goals.has(i.goalId) ? i.goalId : undefined
    const item: TripItem = {
      id: 'i-' + i.date + '-night-' + overnight.length, date: i.date, title, kind: 'travel',
      startMinutes: start, durationMinutes: duration, from, to, ...(goalId ? { goalId } : {}),
    }
    overnight.push(item)
    nightRaw.set(i, item)
  }
  const kinds: TripItemKind[] = ['travel', 'meeting', 'visit', 'free', 'meal', 'habit']
  for (const date of dates) {
    const existing = getDay(applyRecurring(data, date), date).blocks.filter((b) => !b.travel?.auto && !(b.tripId === trip.id && !b.done))
    const busy: Array<{ startMinutes: number; durationMinutes: number }> = [
      ...existing,
      ...overnight.flatMap((o) => { const p = journeyOnDay(o, date); return p ? [p] : [] }),
      ...(trip.journeys ? tripJourneys(data, trip).filter((l) => l.startMinutes + l.durationMinutes > 1440)
        .flatMap((l) => { const p = journeyOnDay(l, date); return p ? [p] : [] }) : []),
    ]
    out.push(...overnight.filter((o) => o.date === date))
    const items = rawItems.map(rec).filter((i) => i.date === date)
      .sort((a, b) => {
        const x = parseTime(a.start ?? a.startMinutes), y = parseTime(b.start ?? b.startMinutes)
        return (Number.isFinite(x) ? x : 1440) - (Number.isFinite(y) ? y : 1440)
      })
    let previousEnd = data.settings.dayStartMinutes
    for (const i of items.slice(0, 12)) {
      if (nightRaw.has(i)) continue
      const title = typeof i.title === 'string' ? i.title.trim().slice(0, 140) : ''
      if (!title) continue
      const rawKind = String(i.kind ?? '').toLowerCase()
      const kind: TripItemKind = kinds.includes(rawKind as TripItemKind) ? rawKind as TripItemKind
        : /meal|breakfast|lunch|dinner|breakfast/.test((rawKind + ' ' + title).toLowerCase()) ? 'meal'
        : /travel|transit|flight|train/.test(rawKind) ? 'travel' : 'visit'
      const from = String(i.from || trip.from).trim().slice(0, 80)
      const to = String(i.to || trip.to).trim().slice(0, 80)
      let duration = Number(i.durationMinutes ?? i.minutes ?? 60)
      if (!Number.isFinite(duration) || duration <= 0) duration = 60
      if (kind === 'travel' && routeMinutes(data, from, to)) duration = Math.max(duration, routeMinutes(data, from, to)!)
      duration = Math.max(kind === 'travel' ? 5 : 30, Math.min(720, Math.round(duration / 5) * 5))
      const want = parseTime(i.start ?? i.startMinutes)
      let preferred = Number.isFinite(want) ? Math.round(want / 5) * 5 : previousEnd
      preferred = Math.max(data.settings.dayStartMinutes, Math.min(preferred, data.settings.dayEndMinutes - duration))
      // Keep the itinerary in order when possible.
      let start = preferred >= previousEnd && preferred + duration <= data.settings.dayEndMinutes &&
        !busy.some((b) => b.startMinutes < preferred + duration && preferred < b.startMinutes + b.durationMinutes)
        ? preferred : nearestSlot(busy, Math.max(preferred, previousEnd), duration, Math.max(data.settings.dayStartMinutes, Math.min(previousEnd, data.settings.dayEndMinutes)), data.settings.dayEndMinutes)
      if (start === null) start = nearestSlot(busy, preferred, duration, data.settings.dayStartMinutes, data.settings.dayEndMinutes)
      if (start === null) continue
      const goalId = typeof i.goalId === 'string' && trip.goalIds.includes(i.goalId) && goals.has(i.goalId) ? i.goalId : undefined
      const item: TripItem = {
        id: 'i-' + date + '-' + out.length,
        date, title, kind, startMinutes: start, durationMinutes: duration,
        ...(kind === 'travel'
          ? { from, to }
          : { place: String(typeof i.place === 'string' && i.place.trim() ? i.place : trip.to).trim().slice(0, 80) }),
        ...(goalId ? { goalId } : {}),
      }
      out.push(item)
      busy.push(item)
      previousEnd = Math.max(previousEnd, start + duration)
    }
  }
  return out
}

async function planTripBase(data: PlannerData, trip: Trip, apiKey: string, today = todayKey()): Promise<TripPlan> {
  const dates = tripDates(trip)
  if (!dates.length) throw new AiError('Check the trip dates.')
  if (addDays(trip.startDate, dates.length - 1) < trip.endDate) throw new AiError('AI trip planning supports trips of up to 60 days.')
  const goals = allGoals(data)
  const prep = prepDates(trip, today)
  const itinerary: TripItem[] = []
  const packing: unknown[] = []
  const preparations: unknown[] = []

  if (apiKey.trim() === 'mock') {
    itinerary.push(...normalize(data, trip, dates, mockItems(data, trip, dates)))
    packing.push('ID and travel documents', 'Tickets and booking details', 'Clothes for each day', 'Toiletries', 'Phone and charger', 'Medicines', 'Water bottle')
    preparations.push(
      { date: prep[0], title: 'Book tickets and accommodation for ' + trip.to, destination: 'dump' },
      { date: prep[1], title: 'Check tickets, hotel confirmation and documents', destination: 'box' },
      { date: prep[2], title: 'Pack for the trip to ' + trip.to, destination: 'box' },
    )
  } else {
    const chunks: string[][] = []
    for (let i = 0; i < dates.length; i += 3) chunks.push(dates.slice(i, i + 3))
    for (let c = 0; c < chunks.length; c++) {
      const chunk = chunks[c]
      const system =
        'You are a practical travel planner. Draft a realistic day-by-day itinerary for every requested date. ' +
        'Include travel legs with start times and durations, meetings or visits related to the purpose and linked goals, free time, and meals. ' +
        (trip.journeys
          ? 'The saved outbound journey starts at trip.departure. During the trip the traveller is away at the destination. ' +
            (trip.returnTrip
              ? 'Plan the return journey at trip.returnTrip to trip.returnTrip.to. Include packing and preparation for both outbound and return journeys, including return tickets. '
              : 'This is a ONE-WAY trip. Do not plan a return journey. The traveller remains at the destination afterwards. Pack and prepare for settling in at the destination. ') +
            'Do not schedule destination activities before the outbound journey ends or after the return journey begins. '
          : 'The first day MUST begin with a travel item from the exact origin place to the destination, and the last day MUST include the return journey to the origin unless the notes say otherwise. Use the exact trip origin and destination names for these main journeys. ') +
        'Only schedule portable habits during the trip. Respect saved travel times and existing boxes. Use 24-hour HH:MM times. Keep activities within the day hours. ' +
        (trip.journeys
          ? 'Keep the saved departure and return journeys unchanged, including overnight ones. '
          : 'Travel may cross midnight or span several days: you may propose overnight trains or buses when useful or requested in the notes. Write each such journey as ONE travel item on its departure date with the total durationMinutes (for example, a train leaving at 21:00 and arriving at 06:00 has durationMinutes 540). Do not repeat it on later days. ') +
        'Do not schedule other activities while the traveller is on an overnight journey. ' +
        'Do not invent confirmed bookings. Keep titles short. Limit each day to about 8 items. ' +
        (c === 0
          ? 'Also draft a packing checklist and preparation tasks (tickets, hotel, documents) dated on days before the trip, not before today. '
          : 'Return empty packing and prep arrays. ') +
        'Reply with JSON only: {"days":[{"date":"YYYY-MM-DD","items":[{"start":"08:00","durationMinutes":60,"kind":"travel","title":"","from":"","to":"","place":"","goalId":""}]}],' +
        '"packing":[""],"prep":[{"date":"YYYY-MM-DD","title":"","destination":"dump"}]}. ' +
        'kind is travel, meeting, visit, free, meal or habit. Use from and to only for travel; use place for other items. ' +
        'Prefer saved place names. Reuse the same place name for nearby activities. Prep destination is dump or box.'
      const payload: Raw = {
        today,
        trip: {
          title: trip.title, from: trip.from, to: trip.to, startDate: trip.startDate, endDate: trip.endDate,
          purpose: trip.purpose, notes: trip.notes.slice(0, 1500),
          ...(trip.journeys ? {
            route: tripRouteLabel(trip),
            departure: { date: trip.startDate, time: hhmm(trip.departureMinutes ?? 480), minutes: tripJourneys(data, trip)[0]!.durationMinutes },
            oneWay: !trip.returnTrip,
            returnTrip: trip.returnTrip ? {
              date: trip.returnTrip.date, time: hhmm(trip.returnTrip.startMinutes),
              from: trip.to, to: returnPlace(trip), minutes: tripJourneys(data, trip)[1]!.durationMinutes,
            } : null,
          } : {}),
        },
        dayStart: hhmm(data.settings.dayStartMinutes),
        dayEnd: data.settings.dayEndMinutes === 1440 ? '23:59' : hhmm(data.settings.dayEndMinutes),
        days: chunk.map((date) => ({
          date,
          busy: ((blocks) => {
            const dayMap = dayPlacesMap(data, blocks)
            return blocks.filter((b) => !b.travel?.auto && b.tripId !== trip.id)
              .slice(0, 20).map((b) => ({ title: b.title.slice(0, 60), start: hhmm(b.startMinutes), minutes: b.durationMinutes, place: placeName(data, dayMap.get(b)) || undefined }))
          })(getDay(applyRecurring(data, date), date).blocks),
        })),
        linkedGoals: trip.goalIds.flatMap((id) => {
          const g = goals.get(id)
          return g ? [{ id: g.id, text: g.text, brief: g.brief?.slice(0, 500), recentChat: recentChat(g.chat, { maxMessages: 4, maxWords: 100, maxTokens: 220 }).join('\n') || undefined }] : []
        }),
        savedPlaces: data.places?.items.slice(0, 40).map((p) => p.name) ?? [],
        travelTimes: (data.places?.routes ?? []).slice(0, 40).map((r) => ({ from: placeName(data, r.from), to: placeName(data, r.to), minutes: r.minutes })),
        defaultTravelMinutes: data.places?.defaultMinutes ?? 30,
        portableHabits: data.habits.filter((h) => habitPortable(data, h.id, trip)).slice(0, 15).map((h) => ({ name: h.name, minutes: h.durationMinutes ?? 30 })),
      }
      let user = JSON.stringify(payload)
      for (const field of ['travelTimes', 'savedPlaces', 'portableHabits', 'linkedGoals']) {
        while (!promptFits(system, user, 8500) && arr(payload[field]).length) {
          const a = arr(payload[field])
          payload[field] = a.slice(0, Math.floor(a.length / 2))
          user = JSON.stringify(payload)
        }
      }
      let raw: Raw | null = null
      let lastError: unknown
      for (let attempt = 0; attempt < 2 && !raw; attempt++) {
        try {
          const value = await chatNemotronJson(data.settings, apiKey, [
            { role: 'system', content: system + (attempt ? ' Keep the reply concise and return one valid JSON object.' : '') },
            { role: 'user', content: user },
          ], 2048, data,)
          const candidate = rec(value)
          if (!arr(candidate.days).length) throw new AiError('The AI did not return a trip itinerary.')
          raw = candidate
        } catch (e) {
          lastError = e
          if (e instanceof AiError && /could not be reached|returned [0-9]+/.test(e.message)) throw e
        }
      }
      if (!raw) throw lastError instanceof Error ? lastError : new AiError('The AI did not return a trip itinerary.')
      const items = arr(raw.days).flatMap((d) => {
        const day = rec(d)
        return arr(day.items).map((i) => ({ ...rec(i), date: day.date }))
      })
      const normalized = normalize(data, trip, chunk, items)
      for (const n of normalized) {
        const parts = splitJourney(n.date, n.startMinutes, n.durationMinutes)
        const conflicts = itinerary.filter((o) => o.startMinutes + o.durationMinutes > 1440).some((o) =>
          parts.some((p) => {
            const q = journeyOnDay(o, p.date)
            return !!q && q.startMinutes < p.startMinutes + p.durationMinutes && p.startMinutes < q.startMinutes + q.durationMinutes
          }))
        if (!conflicts) itinerary.push(n)
      }
      if (c === 0) {
        packing.push(...arr(raw.packing))
        preparations.push(...arr(raw.prep))
      }
    }
  }

  if (!itinerary.length) throw new AiError('No free time was found for this itinerary.')
  // Make sure the main journey between the trip's endpoints is present even if the model only listed local travel.
  const mentions = (value: string | undefined, place: string) => !!value && !!place && value.toLowerCase().includes(place.toLowerCase())
  const oneWay = /one[- ]way|no return|not returning|stay there/i.test(trip.notes + ' ' + trip.purpose)
  const journeyMinutes = Math.max(30, Math.min(720, routeMinutes(data, trip.from, trip.to) ?? 120))
  const repairDay = (date: string, add: TripItem, atStart: boolean) => {
    const day = itinerary.filter((i) => i.date === date)
    const sorted = atStart ? [add, ...day] : [...day, add]
    const raw = sorted.map((i) => ({ ...i, start: hhmm(i.startMinutes) }))
    // Move activities after a newly inserted outbound journey by preserving their relative order.
    if (atStart) {
      let cursor = add.startMinutes + add.durationMinutes
      raw.slice(1).forEach((i, index) => {
        const original = day[index]
        const start = Math.max(original.startMinutes, cursor)
        i.start = hhmm(Math.min(start, 1439))
        cursor = start + original.durationMinutes
      })
    } else {
      const last = day[day.length - 1]
      const end = last ? last.startMinutes + last.durationMinutes : data.settings.dayStartMinutes
      raw[raw.length - 1].start = hhmm(Math.max(data.settings.dayStartMinutes, Math.min(end, data.settings.dayEndMinutes - add.durationMinutes)))
    }
    const fixed = normalize(data, trip, [date], raw)
    itinerary.splice(0, itinerary.length, ...[...itinerary.filter((i) => i.date !== date), ...fixed]
      .sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes))
  }
  if (!samePlace(trip.from, trip.to)) {
    const hasOutbound = itinerary.some((i) => i.kind === 'travel' &&
      (mentions(i.from, trip.from) || (mentions(i.title, trip.from) && mentions(i.title, trip.to) && !mentions(i.to, trip.from))))
    if (!hasOutbound) {
      const first = itinerary.find((i) => i.date === trip.startDate)
      const start = Math.max(data.settings.dayStartMinutes, Math.min(first?.startMinutes ?? 8 * 60, 8 * 60))
      repairDay(trip.startDate, {
        id: 'outbound', date: trip.startDate, kind: 'travel', title: 'Travel from ' + trip.from + ' to ' + trip.to,
        from: trip.from, to: trip.to, startMinutes: start, durationMinutes: journeyMinutes,
      }, true)
    }
    const hasReturn = itinerary.some((i) => i.kind === 'travel' && i.date >= trip.startDate && mentions(i.to, trip.from))
    if (!hasReturn && !oneWay) {
      repairDay(trip.endDate, {
        id: 'return', date: trip.endDate, kind: 'travel', title: 'Return from ' + trip.to + ' to ' + trip.from,
        from: trip.to, to: trip.from, startMinutes: Math.max(data.settings.dayStartMinutes, 16 * 60), durationMinutes: journeyMinutes,
      }, false)
    }
  }
  // Give every itinerary item a unique id across chunks.
  const uniqueItems = itinerary.map((i, index) => ({ ...i, id: 'i-' + index }))
  const prepItems: TripPrep[] = preparations.map(rec).slice(0, 20).flatMap((p, index) => {
    const title = typeof p.title === 'string' ? p.title.trim().slice(0, 140) : ''
    if (!title) return []
    let date = typeof p.date === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(p.date) ? p.date : prep[index % prep.length]
    if (date >= trip.startDate) date = addDays(trip.startDate, -1)
    if (today < trip.startDate && date < today) date = today
    return [{ id: 'p-' + index, date, title, destination: p.destination === 'box' ? 'box' as const : 'dump' as const }]
  })
  const requiredPrep = [
    { pattern: /ticket|transport|train|flight|bus|travel booking/i, title: 'Arrange tickets or transport for ' + trip.to, date: prep[0] },
    { pattern: /hotel|accommodation|lodging|stay|room/i, title: 'Arrange accommodation in ' + trip.to, date: prep[0] },
    { pattern: /document|\bid\b|passport|identification/i, title: 'Check ID and travel documents', date: prep[1] },
  ]
  requiredPrep.forEach((required, index) => {
    if (index === 1 && trip.startDate === trip.endDate) return
    if (index === 1 && /no hotel|stay with|staying with|day trip/i.test(trip.notes)) return
    if (!prepItems.some((p) => required.pattern.test(p.title))) {
      prepItems.push({ id: 'p-required-' + index, date: required.date, title: required.title, destination: 'dump' })
    }
  })
  prepItems.sort((a, b) => a.date.localeCompare(b.date))
  const packed = new Set<string>()
  const packingItems = packing.flatMap((p, index) => {
    const text = (typeof p === 'string' ? p : String(rec(p).text ?? rec(p).name ?? '')).trim()
    if (!text || packed.has(text.toLowerCase())) return []
    packed.add(text.toLowerCase())
    const old = trip.plan?.packing.find((x) => x.text.toLowerCase() === text.toLowerCase())
    return [{ id: 'k-' + index, text, done: old?.done ?? false }]
  })
  const result = sanitizeTripPlan({ itinerary: uniqueItems, packing: packingItems, prep: prepItems }, trip)
  if (!result) throw new AiError('The AI returned an unusable trip plan.')
  return result
}

/** Keep the journeys saved with a trip and fit the suggested activities around them. */
export async function planTrip(data: PlannerData, trip: Trip, apiKey: string, today = todayKey()): Promise<TripPlan> {
  if (!trip.journeys) return planTripBase(data, trip, apiKey, today)
  const base = await planTripBase(data, trip, apiKey, today)
  const legs = tripJourneys(data, trip)
  const outbound = legs[0]!
  const back = legs[1]
  const outboundEnd = outbound.startMinutes + outbound.durationMinutes
  const backEnd = back ? back.startMinutes + back.durationMinutes : 1440
  const destination = returnPlace(trip)

  const isMain = (i: TripItem): boolean => {
    if (i.kind !== 'travel') return false
    const pair = (a?: string, b?: string, x?: string, y?: string) => samePlace(a, x) && samePlace(b, y)
    if (pair(i.from, i.to, trip.from, trip.to) || pair(i.from, i.to, trip.to, trip.from) ||
        pair(i.from, i.to, trip.to, destination)) return true
    return /return|back to|journey home|head home/i.test(i.title) &&
      (samePlace(i.to, trip.from) || samePlace(i.to, destination) || samePlace(i.from, trip.to))
  }

  const out: TripItem[] = legs.map((l) => ({ ...l }))
  const abs = (date: string, minute: number) => dayDifference(trip.startDate, date) * 1440 + minute
  const outboundAbsoluteEnd = abs(outbound.date, outboundEnd)
  const backAbsoluteStart = back ? abs(back.date, back.startMinutes) : Infinity
  const backAbsoluteEnd = back ? abs(back.date, backEnd) : Infinity
  for (const date of tripDates(trip)) {
    const busy: Array<{ startMinutes: number; durationMinutes: number }> = [
      ...getDay(applyRecurring(data, date), date).blocks.filter((b) => !b.travel?.auto && !(b.tripId === trip.id && !b.done)),
      ...legs.flatMap((l) => { const p = journeyOnDay(l, date); return p ? [p] : [] }),
    ]
    const dayItems = base.itinerary.filter((i) => i.date === date)
    // Earlier overnight proposals reserve their continuation on this and later days.
    for (const earlier of out) {
      if (earlier.tripLeg || earlier.startMinutes + earlier.durationMinutes <= 1440) continue
      const p = journeyOnDay(earlier, date)
      if (p) busy.push(p)
    }
    for (const candidate of base.itinerary) {
      if (candidate.kind !== 'travel' || isMain(candidate) || candidate.startMinutes + candidate.durationMinutes <= 1440) continue
      const begin = abs(candidate.date, candidate.startMinutes), end = begin + candidate.durationMinutes
      const allowed = begin >= backAbsoluteStart ? begin >= backAbsoluteEnd : begin >= outboundAbsoluteEnd && end <= backAbsoluteStart
      if (!allowed || lastJourneyDay(candidate.date, candidate.startMinutes, candidate.durationMinutes) > trip.endDate) continue
      const p = journeyOnDay(candidate, date)
      if (p) busy.push(p)
    }
    dayItems.sort((a, b) => {
      const night = (i: TripItem) => i.kind === 'travel' && i.startMinutes + i.durationMinutes > 1440 ? 0 : 1
      return night(a) - night(b)
    })
    for (const original of dayItems) {
      if (isMain(original)) continue
      let item = { ...original }
      const dayStart = abs(date, 0)
      const itemAt = abs(date, item.startMinutes)
      let startWindow = 0
      let endWindow = 1440
      const afterReturn = !!back && itemAt >= backAbsoluteStart
      if (afterReturn) {
        startWindow = Math.max(0, Math.min(1440, backAbsoluteEnd - dayStart))
        if (item.kind === 'travel' && !/return/i.test(item.title)) {
          continue
        }
        item = { ...item, place: destination }
      } else {
        startWindow = Math.max(0, Math.min(1440, outboundAbsoluteEnd - dayStart))
        if (back) endWindow = Math.max(0, Math.min(1440, backAbsoluteStart - dayStart))
        if (item.kind !== 'travel') {
          // Trip days are spent at the destination unless a local saved activity place applies.
          if (!item.place || samePlace(item.place, trip.from)) item = { ...item, place: trip.to }
        }
      }
      item = { ...item, id: original.id }
      const duration = Math.max(item.kind === 'travel' ? 1 : 30, item.durationMinutes)
      if (item.kind === 'travel' && item.startMinutes + duration > 1440) {
        const begin = abs(date, item.startMinutes), end = begin + duration
        const allowed = afterReturn ? begin >= backAbsoluteEnd : begin >= outboundAbsoluteEnd && end <= backAbsoluteStart
        const within = lastJourneyDay(date, item.startMinutes, duration) <= trip.endDate
        const conflict = splitJourney(date, item.startMinutes, duration).some((p) => [
          ...getDay(applyRecurring(data, p.date), p.date).blocks.filter((b) => !b.travel?.auto && !(b.tripId === trip.id && !b.done)),
          ...out.flatMap((o) => { const q = journeyOnDay(o, p.date); return q ? [q] : [] }),
        ].some((b) => b.startMinutes < p.startMinutes + p.durationMinutes && p.startMinutes < b.startMinutes + b.durationMinutes))
        if (allowed && within && !conflict) {
          out.push(item)
          busy.push({ startMinutes: item.startMinutes, durationMinutes: 1440 - item.startMinutes })
        }
        continue
      }
      if (afterReturn) {
        // Keep this item after the return; earlier time belongs to the destination.
      }
      const available = [
        { startMinutes: 0, durationMinutes: startWindow },
        { startMinutes: endWindow, durationMinutes: 1440 - endWindow },
      ].filter((x) => x.durationMinutes > 0)
      if (afterReturn && date === back!.date) {
        // Existing same-day behavior places post-return activities after arrival.
      }
      const start = nearestSlot([...busy, ...available], Math.max(item.startMinutes, startWindow), duration, 0, 1440, 5)
      if (start === null) continue
      item = { ...item, startMinutes: start, durationMinutes: duration }
      out.push(item)
      busy.push(item)
    }
  }

  if (back) {
    const date = back.date
    const duration = 30
    const preferred = Math.max(date === trip.startDate ? outboundEnd : 0, back.startMinutes - duration)
    const busy = [
      ...getDay(applyRecurring(data, date), date).blocks.filter((b) => !b.travel?.auto && !(b.tripId === trip.id && !b.done)),
      ...out.flatMap((i) => { const p = journeyOnDay(i, date); return p ? [p] : [] }),
      { startMinutes: back.startMinutes, durationMinutes: 1440 - back.startMinutes },
    ]
    const start = nearestSlot(busy, preferred, duration, 0, back.startMinutes, 5)
    if (start !== null) out.push({
      id: 'pack-return', date, startMinutes: start, durationMinutes: duration,
      title: 'Pack and check return tickets to ' + destination, kind: 'visit', place: trip.to,
    })
  }

  out.sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes)
  const prep = [...base.prep]
  const prepDate = prepDates(trip, today)[0]!
  const addPrep = (id: string, title: string, date: string) => {
    if (!prep.some((p) => p.title.toLowerCase() === title.toLowerCase())) prep.push({ id, date, title: title.slice(0, 140), destination: 'dump' })
  }
  addPrep('p-outbound-journey', 'Arrange outbound journey from ' + trip.from + ' to ' + trip.to + ' on ' + trip.startDate + ' at ' + hhmm(outbound.startMinutes), prepDate)
  if (back) {
    addPrep('p-return-journey', 'Arrange return journey from ' + trip.to + ' to ' + destination + ' on ' + back.date + ' at ' + hhmm(back.startMinutes), prepDate)
  } else {
    addPrep('p-one-way', 'Prepare to stay in ' + trip.to + ' after this one-way trip', prepDates(trip, today)[1]!)
  }
  prep.sort((a, b) => a.date.localeCompare(b.date))

  const packing = [...base.packing]
  const pack = (id: string, text: string) => {
    if (packing.some((p) => p.text.toLowerCase() === text.toLowerCase())) return
    const old = trip.plan?.packing.find((p) => p.text.toLowerCase() === text.toLowerCase())
    packing.push({ id, text: text.slice(0, 140), done: old?.done ?? false })
  }
  pack('k-outbound', 'Travel ticket and essentials for ' + trip.from + ' → ' + trip.to)
  if (back) pack('k-return', 'Return ticket for ' + trip.to + ' → ' + destination)
  else pack('k-one-way', 'Extra clothing and essentials for staying in ' + trip.to)

  const result = sanitizeTripPlan({ itinerary: out, packing, prep }, trip)
  if (!result) throw new AiError('The AI returned an unusable trip plan.')
  return result
}
