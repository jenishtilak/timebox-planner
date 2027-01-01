import type { GoalChatMessage } from './types'

/** The relay accepts at most 64 KB per request; stay well below it, including JSON escaping. */
export const RELAY_SAFE_BYTES = 56 * 1024

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/** Conservative estimate: about 3 ASCII characters per token, and more for non-Latin scripts such as Tamil. */
export function estimateTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const ch of text) {
    if (ch.charCodeAt(0) <= 127) ascii += 1
    else other += 1
  }
  return Math.ceil(ascii / 3 + other * 1.5)
}

export function promptFits(
  system: string,
  user: string,
  maxTokens: number,
): boolean {
  const messages = [{ role: 'system', content: system + ' '.repeat(100) }, { role: 'user', content: user }]
  return estimateTokens(system) + estimateTokens(user) + 100 <= maxTokens &&
    byteLength(JSON.stringify(messages)) <= RELAY_SAFE_BYTES
}

/** Measure escaped size too, because chat is nested inside the request JSON. */
function escaped(text: string): string {
  return JSON.stringify(JSON.stringify(text))
}

export function recentChat(
  chat: GoalChatMessage[] | undefined,
  opts: { maxMessages?: number; maxWords?: number; maxTokens?: number } = {},
  fits: (context: string) => boolean = () => true,
): string[] {
  const maxMessages = opts.maxMessages ?? 20
  const maxWords = opts.maxWords ?? 1500
  const maxTokens = opts.maxTokens ?? 3000
  const messages = (chat ?? []).filter((m) => typeof m.text === 'string' && m.text.trim())
  if (maxMessages <= 0 || maxWords <= 0 || maxTokens <= 0) return []
  const out: string[] = []
  let words = 0
  let tokens = 0
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - maxMessages); i--) {
    const m = messages[i]!
    const prefix = m.role === 'user' ? 'User: ' : 'AI: '
    const parts = m.text.trim().split(/\s+/)
    const line = prefix + parts.join(' ')
    const cost = estimateTokens(escaped(line)) + 2
    const ok = (candidate: string, n: number, c: number) =>
      words + n <= maxWords && tokens + c <= maxTokens && fits([candidate, ...out].join('\n'))
    if (ok(line, parts.length, cost)) {
      out.unshift(line)
      words += parts.length
      tokens += cost
      continue
    }
    // Keep the beginning and a short excerpt only when even the newest message is too large.
    // Otherwise trim the oldest message that crosses the boundary, preserving its ending.
    const remainingWords = maxWords - words
    if (remainingWords >= 5) {
      const kept = out.length === 0 ? parts.slice(0, remainingWords) : parts.slice(-remainingWords)
      let lo = 0
      let hi = kept.length
      const build = (n: number) => out.length === 0
        ? prefix + kept.slice(0, n).join(' ') + ' …'
        : prefix + '… ' + kept.slice(kept.length - n).join(' ')
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        const candidate = build(mid)
        if (ok(candidate, mid, estimateTokens(escaped(candidate)) + 2)) lo = mid
        else hi = mid - 1
      }
      if (lo > 0) out.unshift(build(lo))
    }
    break
  }
  return out
}

export function hasChat(chat: GoalChatMessage[] | undefined): boolean {
  return !!chat?.some((m) => typeof m.text === 'string' && m.text.trim())
}
