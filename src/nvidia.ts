import { withGoalTermPrompt } from './goalTerms'
import { minFutureStart, isPastTime } from './capacityTime'
import { rankedPriorities } from './completedPriorities'
import { withGoalNumberPrompt } from './goalNumberPrompts'
import { skipDayInfo } from './skipDays'
import { tripOn } from './trips'
import { CapacityLedger, capacitySummary } from './capacity'
import { addTempBlocks, habitContext, reserveHabits } from './habitSchedule'
import type { DayPlanDraft, PlannerData, Settings } from './types'
import { fitPlanBlocks } from './follow'
import { formatMinutes, getDay } from './time'

/** Cloudflare relay that holds the NVIDIA key server-side. Used when Settings has no proxy URL. */
export const DEFAULT_NVIDIA_PROXY_URL = 'https://timebox-planner-ai.christfocusmission.workers.dev'

export class AiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiError'
  }
}

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export function proxyUrl(settings: Settings): string {
  return settings.nvidiaProxyUrl.trim().replace(/\/$/, '') || DEFAULT_NVIDIA_PROXY_URL
}

function endpoint(settings: Settings): string {
  const proxy = proxyUrl(settings)
  return proxy.endsWith('/v1/chat/completions') ? proxy : proxy + '/v1/chat/completions'
}

function extractJson(text: string): unknown {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)
  const source = fenced?.[1] ?? trimmed
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start < 0 || end <= start) throw new AiError('The model did not return a usable plan.')
  return JSON.parse(source.slice(start, end + 1)) as unknown
}

function mockReply(kind: string): unknown {
  if (kind === 'day-plan') {
    return {
      priorities: ['Review the job pipeline', 'Study one CFA reading', 'Teach Joshi for 30 minutes'],
      blocks: [
        { title: 'CFA study', startMinutes: 9 * 60, durationMinutes: 90 },
        { title: 'Teach Joshi', startMinutes: 16 * 60, durationMinutes: 30 },
      ],
    }
  }
  if (kind === 'breakdown') {
    return { items: ['Choose the next concrete step', 'Block two focused sessions', 'Review progress on Friday'] }
  }
  return { improvement: 'Protect one uninterrupted study block before noon.' }
}

export async function askNemotron(
  settings: Settings,
  apiKey: string,
  kind: string,
  originalMessages: ChatMessage[],
  data?: PlannerData,
): Promise<unknown> {
  const messages = withGoalTermPrompt(data, withGoalNumberPrompt(data, originalMessages))
  const key = apiKey.trim()
  // No key needed: the default relay adds the NVIDIA key itself. A key typed in Settings
  // is only sent when it is set (for a self-hosted relay), or "mock" for previews.
  if (key === 'mock') return mockReply(kind)

  let response: Response
  try {
    response = await fetch(endpoint(settings), {
      method: 'POST',
      headers: {
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: settings.nvidiaModel.trim() || 'nvidia/nemotron-3.5-lightning-30b-a3b',
        temperature: 0.3,
        max_tokens: 900,
        messages,
      }),
    })
  } catch {
    throw new AiError('The AI helper could not be reached. Check your connection or the proxy URL in Settings.')
  }

  if (!response.ok) {
    throw new AiError(`The AI helper returned ${response.status}. Check the model id and proxy URL in Settings.`)
  }

  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
  const content = payload.choices?.[0]?.message?.content
  if (!content) throw new AiError('The model returned an empty reply.')
  try {
    return extractJson(content)
  } catch (error) {
    if (error instanceof AiError) throw error
    throw new AiError('The model reply could not be read as a plan.')
  }
}

/** Raw JSON call for AI timeboxing. Throws AiError on network/relay errors or unreadable JSON. */
export async function chatNemotronJson(
  settings: Settings,
  apiKey: string,
  originalMessages: ChatMessage[],
  maxTokens = 1800,
  data?: PlannerData,
): Promise<unknown> {
  const messages = withGoalTermPrompt(data, withGoalNumberPrompt(data, originalMessages))
  let response: Response
  try {
    response = await fetch(endpoint(settings), {
      method: 'POST',
      headers: {
        ...(apiKey.trim() ? { Authorization: 'Bearer ' + apiKey.trim() } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: settings.nvidiaModel.trim() || 'nvidia/nemotron-3.5-lightning-30b-a3b',
        temperature: 0.3,
        max_tokens: Math.min(maxTokens, 2048),
        messages,
      }),
    })
  } catch {
    throw new AiError('The AI helper could not be reached. Check your connection or the proxy URL in Settings.')
  }
  if (!response.ok) {
    throw new AiError('The AI helper returned ' + response.status + '. Check the model id and proxy URL in Settings.')
  }
  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
  const content = payload.choices?.[0]?.message?.content
  if (!content) throw new AiError('The model returned an empty reply.')
  return extractJson(content)
}

export async function suggestDayPlan(data: PlannerData, date: string, apiKey: string): Promise<DayPlanDraft> {
  const off = skipDayInfo(data, date)
  if (off) throw new AiError('This day is marked as a skip day (' + off.label + '). Restore it or pick another day.')
  const reserved = reserveHabits(data, date, { notBefore: minFutureStart(date) })
  const withHabits = addTempBlocks(data, reserved.blocks.map((block) => ({ date, block })))
  const page = getDay(withHabits, date)
  const capacity = capacitySummary(data, date.slice(0, 7))
  const raw = await askNemotron(data.settings, apiKey, 'day-plan', [
    {
      role: 'system',
      content:
        'You help a person plan one day. Reply with JSON only: {"priorities":["","",""],"blocks":[{"title":"","startMinutes":0,"durationMinutes":30}]}. Use at most 3 priorities. Schedule unfinished priorityQueue tasks in their listed order, first items first.  startMinutes and durationMinutes are minutes from midnight, in 30-minute steps. Do not overlap existing blocks. Stay inside the day hours. Plan only from planFromMinutes onward, never in the past. Take the daily habits into account; they are already reserved. If monthlyCapacity is set, do not plan more goal time than the remaining hours.',
    },
    {
      role: 'user',
      content: JSON.stringify({
        date,
        planFromMinutes: minFutureStart(date),
        ...(tripOn(data, date) ? { trip: { title: tripOn(data, date)!.title, destination: tripOn(data, date)!.to, rule: 'Trip day is busy. Suggest only portable tasks that can be done while away from home, at most 60 minutes in total.' } } : {}),
        dayStart: formatMinutes(data.settings.dayStartMinutes),
        dayEnd: formatMinutes(data.settings.dayEndMinutes),
        dayStartMinutes: data.settings.dayStartMinutes,
        dayEndMinutes: data.settings.dayEndMinutes,
        dump: page.dump.filter((item) => !item.done).map((item) => item.text),
        priorities: page.priorities.map((item) => item?.text ?? null),
        priorityQueue: rankedPriorities(page).filter((item) => !item.done).map((item) => item.text),
        blocks: page.blocks.map((block) => ({
          title: block.title,
          startMinutes: block.startMinutes,
          durationMinutes: block.durationMinutes,
        })),
        dailyHabits: habitContext(withHabits, [date])[0].habits,
        monthlyCapacity: capacity.available === undefined ? undefined : {
          availableHours: capacity.available / 60,
          plannedHours: capacity.planned / 60,
          remainingHours: (capacity.remaining ?? 0) / 60,
        },
        weekGoals: data.weeks,
        monthGoals: data.months,
      }),
    },
  ], data)
  const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const priorities = Array.isArray(row.priorities) ? row.priorities.map((item) => String(item).trim()).filter(Boolean) : []
  const blocks = Array.isArray(row.blocks)
    ? row.blocks.flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const block = item as Record<string, unknown>
        const title = String(block.title ?? '').trim()
        const startMinutes = Number(block.startMinutes)
        const durationMinutes = Number(block.durationMinutes)
        if (!title || !Number.isFinite(startMinutes) || !Number.isFinite(durationMinutes)) return []
        return [{ title, startMinutes, durationMinutes }]
      })
    : []
  const dayTrip = tripOn(data, date)
  let portableLeft = 60
  const allowed = dayTrip ? blocks.flatMap((block) => {
    if (!/\b(read|reading|journal|meditat\w*|pray\w*|bible|stretch\w*|write|writing|study|learn\w*|listen\w*|podcast|walk\w*|call)\b/i.test(block.title)) return []
    const duration = Math.min(block.durationMinutes, portableLeft)
    if (duration < 30) return []
    portableLeft -= duration
    return [{ ...block, durationMinutes: duration }]
  }) : blocks
  const ledger = new CapacityLedger(data)
  const month = date.slice(0, 7)
  const fitted = fitPlanBlocks(withHabits, date, allowed).flatMap((block) => {
    if (!ledger.limited(month)) return [block]
    const duration = Math.min(block.durationMinutes, Math.floor(ledger.available(month, block.categoryId) / 30) * 30)
    if (duration < 30) return []
    ledger.add(month, block.categoryId, duration)
    return [{ ...block, durationMinutes: duration }]
  })
  return {
    priorities: [priorities[0] ?? '', priorities[1] ?? '', priorities[2] ?? ''],
    blocks: [
      ...reserved.blocks.filter((block) => !isPastTime(date, block.startMinutes)).map((block) => ({
        title: block.title,
        startMinutes: block.startMinutes,
        durationMinutes: block.durationMinutes,
        habitId: block.habitId,
        ...(block.categoryId ? { categoryId: block.categoryId } : {}),
      })),
      ...fitted,
    ].sort((a, b) => a.startMinutes - b.startMinutes),
  }
}

export async function suggestBreakdown(
  data: PlannerData,
  apiKey: string,
  input: { level: 'year' | 'month' | 'week'; text: string; target: string },
): Promise<string[]> {
  const raw = await askNemotron(data.settings, apiKey, 'breakdown', [
    {
      role: 'system',
      content:
        'Break one planning goal into the next smaller horizon. Reply with JSON only: {"items":["",""]}. Return 2 to 4 short items.',
    },
    {
      role: 'user',
      content: JSON.stringify(input),
    },
  ], data)
  const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const items = Array.isArray(row.items) ? row.items.map((item) => String(item).trim()).filter(Boolean) : []
  if (items.length === 0) throw new AiError('The model did not suggest any next steps.')
  return items.slice(0, 4)
}

export async function suggestReview(
  data: PlannerData,
  apiKey: string,
  input: { scope: 'day' | 'week'; summary: unknown },
): Promise<string> {
  const raw = await askNemotron(data.settings, apiKey, 'review', [
    {
      role: 'system',
      content:
        'Read the completion summary and suggest one practical improvement. Reply with JSON only: {"improvement":""}.',
    },
    { role: 'user', content: JSON.stringify(input) },
  ], data)
  const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const improvement = String(row.improvement ?? '').trim()
  if (!improvement) throw new AiError('The model did not suggest an improvement.')
  return improvement
}
