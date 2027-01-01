import { locatedGoals, type LocatedGoal } from './subgoalVisibility'
import { todayKey } from './time'
import type { PlannerData } from './types'

export type OrphanItem = { id: string; date: string; text: string; parentId?: string; done: boolean }
export type LinkSuggestion = { itemId: string; itemText: string; date: string; parentId: string; reason: string; source: 'ai' | 'text' | 'manual' }

const stop = new Set(['the','a','an','and','or','to','of','for','in','on','at','with','my','is','it','this','that','do','get','make','work','from','by','be','as','into'])
function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((w) => w.length > 1 && !stop.has(w))
    .map((w) => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
}

export function orphanedDumpItems(data: PlannerData, today = todayKey()): OrphanItem[] {
  const ids = new Set<string>()
  for (const pages of [data.years, data.months, data.weeks]) for (const p of Object.values(pages)) for (const g of p.goals) ids.add(g.id)
  for (const d of Object.values(data.days)) for (const g of d.dump) ids.add(g.id)
  const out: OrphanItem[] = []
  for (const [date, day] of Object.entries(data.days)) {
    for (const item of day.dump) {
      const created = typeof (item as { createdAt?: number }).createdAt === 'number'
        ? todayKey(new Date((item as { createdAt?: number }).createdAt!)) : date
      if (date >= today && created >= today) continue
      if (item.parentId && ids.has(item.parentId)) continue
      out.push({ id: item.id, date, text: item.text, done: item.done, ...(item.parentId ? { parentId: item.parentId } : {}) })
    }
  }
  return out.sort((a, b) => Number(a.done) - Number(b.done) || b.date.localeCompare(a.date))
}

function createsCycle(data: PlannerData, itemId: string, parentId: string): boolean {
  const map = new Map<string, string | undefined>()
  for (const l of locatedGoals(data)) map.set(l.goal.id, l.goal.parentId)
  for (const d of Object.values(data.days)) for (const g of d.dump) map.set(g.id, g.parentId)
  const seen = new Set<string>()
  let cur: string | undefined = parentId
  while (cur) {
    if (cur === itemId || seen.has(cur)) return true
    seen.add(cur)
    cur = map.get(cur)
  }
  return false
}

export function linkParentOptions(data: PlannerData, itemId: string): LocatedGoal[] {
  const seen = new Set<string>()
  return locatedGoals(data).filter((l) => {
    if (l.goal.done || seen.has(l.goal.id) || createsCycle(data, itemId, l.goal.id)) return false
    seen.add(l.goal.id)
    return true
  })
}

export function textLinkSuggestions(data: PlannerData, item: OrphanItem): Array<LinkSuggestion & { score: number }> {
  const words = tokens(item.text)
  const catalog = new Map(locatedGoals(data).map((l) => [l.goal.id, l.goal]))
  const linked = [...new Set(Object.values(data.days).flatMap((d) => d.blocks)
    .filter((b) => b.sourceKind === 'dump' && b.sourceId === item.id && b.goalId && b.goalId !== item.id)
    .map((b) => b.goalId!))]
  const source = data.days[item.date]?.dump.find((d) => d.id === item.id)
  const numberedParent = data.goalNumbers?.entries[item.id]?.parentId ??
    (source?.numberFrom ? data.goalNumbers?.entries[source.numberFrom]?.parentId : undefined)
  const out: Array<LinkSuggestion & { score: number }> = []
  for (const l of linkParentOptions(data, item.id)) {
    const g = l.goal
    let score = 0
    const own = tokens(g.text + ' ' + (g.brief ?? ''))
    let overlap = 0
    for (const w of words) if (own.has(w)) overlap += tokens(g.text).has(w) ? 2 : 1
    score += overlap
    let childOverlap = 0
    for (const c of catalog.values()) {
      if (c.parentId !== g.id || c.id === item.id) continue
      let n = 0
      for (const w of tokens(c.text)) if (words.has(w)) n++
      childOverlap = Math.max(childOverlap, n)
    }
    score += childOverlap * 0.75
    let reason = [...words].filter((w) => own.has(w)).join(', ')
    if (numberedParent === g.id) { score += 10; reason = 'Previously recorded parent' }
    else if (linked.includes(g.id)) { score += 8; reason = 'Linked through a time box' }
    if (score <= 0) continue
    const samePeriod = l.scope === 'month' ? item.date.startsWith(l.key)
      : l.scope === 'year' ? item.date.startsWith(l.key)
      : l.scope === 'week' ? item.date >= l.key && item.date <= new Date(Date.parse(l.key + 'T00:00:00Z') + 6 * 86400000).toISOString().slice(0, 10)
      : false
    if (samePeriod) score += 0.25
    out.push({
      itemId: item.id, itemText: item.text, date: item.date, parentId: g.id,
      reason: reason ? (numberedParent === g.id || linked.includes(g.id) ? reason : 'Matching text: ' + reason) : 'Similar to an existing sub-goal',
      source: 'text', score,
    })
  }
  return out.sort((a, b) => b.score - a.score || a.parentId.localeCompare(b.parentId))
}

/** Link exactly one item after confirmation. No items are removed or merged. */
export function confirmOrphanLink(data: PlannerData, suggestion: LinkSuggestion): PlannerData {
  const day = data.days[suggestion.date]
  const item = day?.dump.find((d) => d.id === suggestion.itemId)
  if (!day || !item) throw new Error('This brain dump item no longer exists on that day.')
  if (item.text !== suggestion.itemText) throw new Error('This item changed. Review the suggestion again.')
  if (!orphanedDumpItems(data).some((o) => o.id === item.id && o.date === suggestion.date)) {
    throw new Error('This item already has a parent goal or is no longer available to link.')
  }
  const parent = linkParentOptions(data, item.id).find((l) => l.goal.id === suggestion.parentId)
  if (!parent) throw new Error('The selected goal is no longer available.')
  return {
    ...data,
    days: {
      ...data.days,
      [suggestion.date]: {
        ...day,
        dump: day.dump.map((d) => d.id === item.id ? { ...d, parentId: parent.goal.id } : d),
      },
    },
  }
}
