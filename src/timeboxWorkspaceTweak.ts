import { diffTweaks, type TweakItem, type TweakMessage } from './aiTweak'
import { AiError, chatNemotronJson } from './nvidia'
import { addDays, daysInMonth, monthKey, todayKey, uid, weekStartKey } from './time'
import { isDateKey } from './skipDays'
import { activeScopeDates, applyWorkspacePlan, workspaceEnvironment, workspaceHasChanges, type CascadeNode, type WorkspaceBox, type WorkspacePlan } from './timeboxWorkspace'
import { goalCatalog } from './priorityHierarchy'
import type { PlannerData } from './types'

const row = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}

export function encodeWorkspace(p: WorkspacePlan): TweakItem[] {
  return [
    ...p.nodes.map((n) => ({
      ref: 'goal:' + n.id, group: 'goal',
      value: { title: n.title, level: n.level, period: n.period, hours: n.minutes / 60, include: n.include, parent: n.parent ?? null, saved: !n.fresh, ...(n.done ? { done: true } : {}) },
    })),
    ...p.boxes.map((b) => ({
      ref: 'box:' + b.id, group: 'box',
      value: { title: b.title, date: b.date, startMinutes: b.startMinutes, durationMinutes: b.durationMinutes, include: b.include, parent: b.node, saved: !b.fresh },
    })),
  ]
}

function time(v: unknown): number {
  if (typeof v === 'number' && Number.isInteger(v)) return v
  if (typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v)) {
    const [h, m] = v.split(':').map(Number)
    if (h! < 24 && m! < 60) return h! * 60 + m!
  }
  throw new AiError('The AI returned an invalid start time.')
}

function subtree(p: WorkspacePlan, id: string): Set<string> {
  const ids = new Set([id])
  for (let i = 0; i < p.nodes.length; i++) {
    let changed = false
    for (const n of p.nodes) if (n.parent && ids.has(n.parent) && !ids.has(n.id)) { ids.add(n.id); changed = true }
    if (!changed) break
  }
  return ids
}

export function applyWorkspaceTweak(plan: WorkspacePlan, raw: unknown, data: PlannerData, now = new Date()): { plan: WorkspacePlan; summary: string } {
  const r = row(raw)
  if (!Array.isArray(r.changes) && !Array.isArray(r.remove) && !Array.isArray(r.add)) {
    throw new AiError(typeof r.summary === 'string' && r.summary.trim() ? r.summary : 'The AI did not return any changes.')
  }
  const next: WorkspacePlan = { ...plan, nodes: plan.nodes.map((n) => ({ ...n })), boxes: plan.boxes.map((b) => ({ ...b })), notes: [...plan.notes] }
  const notes: string[] = []
  const relocate = new Set<string>()

  const find = (ref: unknown): { node?: CascadeNode; box?: WorkspaceBox } => {
    const text = String(ref ?? '')
    if (text.startsWith('goal:')) {
      const node = next.nodes.find((n) => n.id === text.slice(5))
      if (node) return { node }
    }
    if (text.startsWith('box:')) {
      const box = next.boxes.find((b) => b.id === text.slice(4))
      if (box) return { box }
    }
    throw new AiError('The AI referred to an item that is not in this preview.')
  }

  const changes = (Array.isArray(r.changes) ? r.changes : []).map(row)
  // Move higher levels first so explicit child changes in the same request win.
  const depth = (c: Record<string, unknown>) => {
    const item = find(c.ref)
    if (item.box) return 20
    let n = item.node
    let d = 0
    while (n?.parent && d < 15) { d++; n = next.nodes.find((x) => x.id === n!.parent) }
    return d
  }
  changes.sort((a, b) => depth(a) - depth(b))

  for (const c of changes) {
    const { node, box } = find(c.ref)
    const set = row(c.set)
    if (c.set !== undefined && (!c.set || typeof c.set !== 'object' || Array.isArray(c.set))) throw new AiError('The AI returned an invalid change.')
    for (const [key, value] of Object.entries(set)) {
      const target = node ?? box!
      if (key === 'include') {
        if (typeof value !== 'boolean') throw new AiError('The AI returned an invalid selection.')
        if (box && !box.fresh) throw new AiError('Existing saved boxes cannot be changed in this preview.')
        target.include = value
        continue
      }
      if (!target.fresh) throw new AiError('“' + target.title + '” is already saved. Only new preview items can be edited here.')
      if (key === 'title') {
        if (typeof value !== 'string' || !value.trim()) throw new AiError('An item needs a name.')
        if (node) for (const b of next.boxes) if (b.fresh && b.node === node.id && b.title === node.title) b.title = value.trim().slice(0, 140)
        target.title = value.trim().slice(0, 140)
      } else if (node && key === 'period') {
        if (typeof value !== 'string') throw new AiError('The AI returned an invalid period.')
        if (node.level === 'month') {
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value < monthKey(todayKey(now))) throw new AiError('Choose a current or future month.')
          const parent = next.nodes.find((n) => n.id === node.parent)
          if (parent?.level === 'year') {
            const targetMonth = goalCatalog(data).get(parent.id)?.targetMonth
            if (parent.period >= todayKey(now).slice(0, 4) && value.slice(0, 4) !== parent.period) throw new AiError('The month is outside the yearly goal.')
            if (targetMonth && targetMonth >= monthKey(todayKey(now)) && value > targetMonth) throw new AiError('The month is after the yearly goal’s target.')
          }
          const oldWeeks = [...new Set(daysInMonth(node.period).map(weekStartKey))]
          const newWeeks = [...new Set(daysInMonth(value).filter((d) => d >= todayKey(now)).map(weekStartKey))]
          for (const child of next.nodes.filter((n) => n.parent === node.id)) {
            if (child.level !== 'week') continue
            if (!child.fresh) throw new AiError('This month contains saved weekly goals and cannot be moved here.')
            const index = Math.max(0, oldWeeks.indexOf(child.period))
            child.period = newWeeks[Math.min(index, newWeeks.length - 1)]!
            child.month = value
          }
          node.period = value
          node.month = value
          for (const id of subtree(next, node.id)) for (const b of next.boxes) if (b.fresh && b.node === id) relocate.add(b.id)
        } else if (node.level === 'week') {
          if (!isDateKey(value) || weekStartKey(value) !== value || addDays(value, 6) < todayKey(now)) throw new AiError('Choose a current or future week, identified by its Monday.')
          const parent = next.nodes.find((n) => n.id === node.parent)
          if (parent?.level === 'month' && !daysInMonth(parent.period).some((d) => weekStartKey(d) === value)) throw new AiError('The week is outside its parent month.')
          node.period = value
          for (const id of subtree(next, node.id)) for (const b of next.boxes) if (b.fresh && b.node === id) relocate.add(b.id)
        } else throw new AiError('This item cannot be moved to another period.')
      } else if (node && key === 'hours') {
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 200 || !Number.isInteger(value * 2)) throw new AiError('Use positive hours in half-hour steps.')
        node.minutes = value * 60
      } else if (box && key === 'date') {
        if (typeof value !== 'string' || !activeScopeDates(next.scope, now).includes(value)) throw new AiError('The day is outside the selected scope.')
        box.date = value
        relocate.delete(box.id)
      } else if (box && key === 'startMinutes') {
        box.startMinutes = time(value)
      } else if (box && key === 'durationMinutes') {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 30 || value % 30 !== 0) throw new AiError('Box durations must be at least 30 minutes, in half-hour steps.')
        box.durationMinutes = value
      } else throw new AiError('This preview does not support changing ' + key + '.')
    }
  }

  for (const ref of Array.isArray(r.remove) ? r.remove : []) {
    const { node, box } = find(ref)
    if (box && !box.fresh) throw new AiError('Existing saved boxes cannot be removed in this preview.')
    ;(node ?? box!).include = false
  }

  const additions = Array.isArray(r.add) ? r.add : []
  if (additions.length > 20) throw new AiError('Too many new items in one change.')
  for (const value of additions) {
    const a = row(value)
    const parent = typeof a.parent === 'string' ? next.nodes.find((n) => n.id === a.parent || 'goal:' + n.id === a.parent) : undefined
    if (!parent || parent.done) throw new AiError('A new item needs an existing parent in this preview.')
    const title = typeof a.title === 'string' ? a.title.trim().slice(0, 140) : ''
    if (!title) throw new AiError('A new item needs a name.')
    const id = uid()
    if (a.group === 'box') {
      if (typeof a.date !== 'string' || typeof a.durationMinutes !== 'number' || a.durationMinutes < 30 || a.durationMinutes % 30) throw new AiError('A new box needs a date and a half-hour duration.')
      next.boxes.push({ id, node: parent.id, date: a.date, startMinutes: time(a.startMinutes), durationMinutes: a.durationMinutes, title, include: true, fresh: true })
    } else if (a.group === 'goal') {
      const level = parent.level === 'year' ? 'month' : parent.level === 'month' ? 'week' : undefined
      if (!level || typeof a.period !== 'string' || typeof a.hours !== 'number') throw new AiError('A new sub-goal needs a year or month parent, a period and hours.')
      if (level === 'month') {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(a.period) || a.period < monthKey(todayKey(now))) throw new AiError('Choose a current or future month.')
        const end = goalCatalog(data).get(parent.id)?.targetMonth ?? parent.period + '-12'
        if (a.period > end && end >= monthKey(todayKey(now))) throw new AiError('The month is after the yearly goal’s target.')
      } else if (!isDateKey(a.period) || weekStartKey(a.period) !== a.period) throw new AiError('Choose a week identified by its Monday.')
      next.nodes.push({
        id, parent: parent.id, parentId: parent.id, level, period: a.period,
        month: level === 'month' ? a.period : parent.period, title, minutes: a.hours * 60,
        fresh: true, include: true,
        ...(parent.categoryId ? { categoryId: parent.categoryId } : {}),
        ...(parent.priority ? { priority: parent.priority } : {}),
      })
    } else throw new AiError('The AI tried to add an unsupported item.')
  }

  // When a parent period moves, keep its proposed boxes only if they still fit the chosen scope.
  for (const id of relocate) {
    const b = next.boxes.find((x) => x.id === id)!
    const chain: CascadeNode[] = []
    let n = next.nodes.find((x) => x.id === b.node)
    while (n && chain.length < 15) { chain.push(n); n = next.nodes.find((x) => x.id === n!.parent) }
    const eligible = activeScopeDates(next.scope, now).filter((d) => chain.every((x) =>
      x.level === 'month' ? monthKey(d) === x.period || x.period < monthKey(todayKey(now)) :
      x.level === 'week' ? weekStartKey(d) === x.period || addDays(x.period, 6) < todayKey(now) : true))
    let found = false
    const env = workspaceEnvironment(data, now)
    for (const d of eligible) {
      for (const start of env.day(d).freeStarts) {
        const end = start + b.durationMinutes
        const conflict = [...env.day(d).blocks, ...next.boxes.filter((x) => x.fresh && x.include && x.id !== b.id && x.date === d)]
          .some((x) => start < x.startMinutes + x.durationMinutes && x.startMinutes < end)
        if (conflict || end > data.settings.dayEndMinutes) continue
        const candidate = { ...next, boxes: next.boxes.filter((x) => x.id === b.id).map((x) => ({ ...x, date: d, startMinutes: start })) }
        try {
          if (b.include) applyWorkspacePlan(data, candidate, now)
          b.date = d; b.startMinutes = start; found = true; break
        } catch { /* Try the next free slot. */ }
      }
      if (found) break
    }
    if (!found) {
      b.include = false
      notes.push('The day box for “' + b.title + '” was excluded because the moved sub-goal has no matching free time in this scope.')
    }
  }

  // Child allocations cannot silently exceed a newly planned parent.
  for (const n of next.nodes) {
    if (!n.fresh || !n.include) continue
    const children = next.nodes.filter((c) => c.parent === n.id && c.include)
    if (children.reduce((s, c) => s + c.minutes, 0) > n.minutes) throw new AiError('The weekly or child items under “' + n.title + '” exceed its hours. Adjust both levels together.')
    const boxes = next.boxes.filter((b) => b.node === n.id && b.include)
    if (boxes.reduce((s, b) => s + b.durationMinutes, 0) > n.minutes) throw new AiError('The day boxes under “' + n.title + '” exceed its hours. Adjust the sub-goal and its boxes together.')
  }
  if (workspaceHasChanges(next)) applyWorkspacePlan(data, next, now)
  const summary = typeof r.summary === 'string' && r.summary.trim() ? r.summary.trim().slice(0, 500) : 'Updated the preview.'
  return { plan: next, summary: [summary, ...notes].join(' ') }
}

export async function reviseWorkspacePlan(plan: WorkspacePlan, request: string, history: TweakMessage[], data: PlannerData, apiKey: string) {
  const before = encodeWorkspace(plan)
  let raw: unknown
  if (apiKey.trim() === 'mock') {
    const item = before.find((i) => i.group === 'goal' && !i.value.saved && i.value.level === 'month' && i.value.include) ?? before.find((i) => !i.value.saved)
    if (!item) throw new AiError('There are no new items to tweak.')
    if (/remove|drop|exclude/i.test(request)) raw = { remove: [item.ref], summary: 'Excluded the item from this preview.' }
    else raw = { changes: [{ ref: item.ref, set: { title: request.replace(/^rename( to)?\s*/i, '').slice(0, 140) || item.value.title } }], summary: 'Renamed the preview item.' }
  } else {
    const ids = new Set(plan.nodes.map((n) => n.parentId).concat(plan.roots).filter(Boolean))
    const context = [...ids].flatMap((id) => {
      const g = id ? goalCatalog(data).get(id) : undefined
      return g ? [{ id: g.id, title: g.text, brief: g.brief?.slice(0, 600), targetMonth: g.targetMonth, chat: g.chat?.slice(-4).map((m) => m.role + ': ' + m.text.slice(0, 400)) }] : []
    })
    const user = JSON.stringify({
      items: before, request, conversation: history.slice(-8),
      constraints: {
        today: todayKey(), scopeDays: activeScopeDates(plan.scope),
        dayStartMinutes: data.settings.dayStartMinutes, dayEndMinutes: data.settings.dayEndMinutes,
        skipDays: data.settings.skipDays ?? {}, monthlyCapacity: data.settings.monthlyCapacity,
        weeklyCapacity: data.settings.weeklyCapacity, goals: context.slice(0, 12),
      },
    })
    if (new TextEncoder().encode(user).length > 54000) throw new AiError('This preview is too large to revise at once. Select fewer goals.')
    raw = await chatNemotronJson(data.settings, apiKey, [
      { role: 'system', content:
        'Revise the user’s unsaved goal-planning preview. Return JSON only: {"changes":[{"ref":"","set":{}}],"remove":["ref"],"add":[],"summary":""}. ' +
        'Editable fields for new goals: title, period (month YYYY-MM or week starting Monday YYYY-MM-DD), hours, include. ' +
        'Editable fields for new boxes: title, date, startMinutes (minutes after midnight or HH:MM), durationMinutes, include. ' +
        'Saved items are read-only, except a saved goal can be excluded from this preview. Moving a parent also moves its child periods. ' +
        'Weeks and boxes must stay inside their parents. Keep child hours within parent hours. Respect capacity, habits, skip days and travel. ' +
        'Optional additions: {"group":"goal","parent":"goal id","title":"","period":"","hours":1} or {"group":"box","parent":"goal id","title":"","date":"YYYY-MM-DD","startMinutes":600,"durationMinutes":60}. ' +
        'Change only what the user requests. If impossible return {"summary":"reason"}.' },
      { role: 'user', content: user },
    ], 1800, data)
  }
  const result = applyWorkspaceTweak(plan, raw, data)
  return { ...result, changes: diffTweaks(before, encodeWorkspace(result.plan)) }
}
