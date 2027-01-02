import type { GoalNumberBook, GoalNumberEntry, PlannerData, TimeBlock } from './types'

type Node = { id: string; parentId?: string; alias?: string; text: string; period: string; level: number; order: number; createdAt?: number }

const CODE = /^G[1-9]\d*(?:\.[1-9]\d*)*$/
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

export function emptyGoalNumbers(): GoalNumberBook {
  return { counter: 0, childCounters: {}, entries: {} }
}

function put<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true })
}

function get<T>(record: Record<string, T> | undefined, key: string | undefined): T | undefined {
  if (!record || key === undefined || !Object.prototype.hasOwnProperty.call(record, key)) return undefined
  return record[key]
}

function splitCode(code: string): { parent?: string; n: number } {
  const dot = code.lastIndexOf('.')
  if (dot < 0) return { parent: undefined, n: Number(code.slice(1)) }
  return { parent: code.slice(0, dot), n: Number(code.slice(dot + 1)) }
}

function noteCode(book: GoalNumberBook, code: string, parentId?: string) {
  const { n } = splitCode(code)
  if (parentId && code.includes('.')) {
    put(book.childCounters, parentId, Math.max(get(book.childCounters, parentId) ?? 0, n))
  } else if (!code.includes('.')) {
    book.counter = Math.max(book.counter, n)
  }
}

export function cloneGoalNumbers(book?: GoalNumberBook): GoalNumberBook {
  if (!book) return emptyGoalNumbers()
  return {
    counter: book.counter,
    childCounters: { ...book.childCounters },
    entries: Object.fromEntries(Object.entries(book.entries).map(([id, e]) => [id, { ...e }])),
    ...(book.owner ? { owner: book.owner } : {}),
    ...(book.pending ? { pending: [...book.pending] } : {}),
  }
}

export function sanitizeGoalNumbers(value: unknown): GoalNumberBook | undefined {
  if (!object(value)) return undefined
  const book = emptyGoalNumbers()
  if (positive(value.counter)) book.counter = value.counter
  if (object(value.childCounters)) {
    for (const [id, n] of Object.entries(value.childCounters)) if (positive(n)) put(book.childCounters, id, n)
  }
  const used = new Set<string>()
  if (object(value.entries)) {
    for (const [id, raw] of Object.entries(value.entries)) {
      if (!object(raw) || typeof raw.code !== 'string' || !CODE.test(raw.code)) continue
      const entry: GoalNumberEntry = { code: raw.code }
      if (typeof raw.parentId === 'string' && raw.parentId) entry.parentId = raw.parentId
      if (typeof raw.alias === 'string' && raw.alias) entry.alias = raw.alias
      if (!entry.alias) {
        if (used.has(raw.code)) continue
        used.add(raw.code)
      }
      put(book.entries, id, entry)
      noteCode(book, entry.code, entry.parentId)
    }
  }
  if (typeof value.owner === 'string' && value.owner) book.owner = value.owner
  if (Array.isArray(value.pending)) book.pending = [...new Set(value.pending.filter((id): id is string => typeof id === 'string'))]
  return book
}

export function numberedItems(data: PlannerData): Node[] {
  const nodes: Node[] = []
  const add = (item: { id: string; parentId?: string; text: string; numberFrom?: string; createdAt?: number }, period: string, level: number) => {
    nodes.push({
      id: item.id, text: item.text, period, level, order: nodes.length,
      ...(item.parentId ? { parentId: item.parentId } : {}),
      ...(item.numberFrom ? { alias: item.numberFrom } : {}),
      ...(typeof item.createdAt === 'number' ? { createdAt: item.createdAt } : {}),
    })
  }
  const sorted = <T,>(record: Record<string, T>) => Object.entries(record ?? {}).sort(([a], [b]) => a.localeCompare(b))
  for (const [key, page] of sorted(data.years)) for (const g of page.goals) add(g, key + '-01-01', 0)
  for (const [key, page] of sorted(data.months)) for (const g of page.goals) add(g, key + '-01', 1)
  for (const [key, page] of sorted(data.weeks)) for (const g of page.goals) add(g, key, 2)
  for (const [key, page] of sorted(data.days)) for (const g of page.dump) if (g.parentId || get(data.goalNumbers?.entries, g.id)) add(g, key, 3)
  return nodes.sort((a, b) => {
    if (a.createdAt !== undefined && b.createdAt !== undefined && a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return a.period.localeCompare(b.period) || a.level - b.level || a.order - b.order
  })
}

function allocate(book: GoalNumberBook, node: { id: string; parentId?: string; alias?: string }, byId: Map<string, Node>, visiting = new Set<string>()): string {
  const existing = get(book.entries, node.id)
  if (existing) return existing.code
  if (node.alias) {
    const source = get(book.entries, node.alias)
    if (source) {
      put(book.entries, node.id, { code: source.code, alias: source.alias ?? node.alias, ...(source.parentId ? { parentId: source.parentId } : {}) })
      return source.code
    }
    const sourceNode = byId.get(node.alias)
    if (sourceNode && !visiting.has(node.alias)) {
      visiting.add(node.id)
      const code = allocate(book, sourceNode, byId, visiting)
      const created = get(book.entries, node.alias)!
      put(book.entries, node.id, { code, alias: created.alias ?? node.alias, ...(created.parentId ? { parentId: created.parentId } : {}) })
      return code
    }
  }
  visiting.add(node.id)
  let parentCode: string | undefined
  if (node.parentId && !visiting.has(node.parentId)) {
    parentCode = get(book.entries, node.parentId)?.code
    if (!parentCode) {
      const parent = byId.get(node.parentId)
      if (parent) parentCode = allocate(book, parent, byId, visiting)
    }
  }
  visiting.delete(node.id)
  let code: string
  if (node.parentId && parentCode) {
    const n = (get(book.childCounters, node.parentId) ?? 0) + 1
    put(book.childCounters, node.parentId, n)
    code = parentCode + '.' + n
    put(book.entries, node.id, { code, parentId: node.parentId })
  } else {
    // Never reuse a root number, including deleted roots.
    book.counter += 1
    code = 'G' + book.counter
    put(book.entries, node.id, { code })
  }
  return code
}

/** Assign permanent numbers to every goal and linked brain-dump sub-goal. */
export function assignGoalNumbers(data: PlannerData, previous?: GoalNumberBook): PlannerData {
  const combined = previous ? mergeLocalGoalNumbers(previous, data.goalNumbers) : data.goalNumbers
  const current = combined ? { ...data, goalNumbers: combined } : data
  const nodes = numberedItems(current)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const unlinked = new Set<string>()
  if (combined) {
    for (const node of nodes) {
      const entry = get(combined.entries, node.id)
      if (entry && !entry.alias && entry.parentId && !node.parentId && !byId.has(entry.parentId)) {
        unlinked.add(node.id)
      }
    }
    if (unlinked.size) {
      let grew = true
      while (grew) {
        grew = false
        for (const node of nodes) {
          if (node.parentId && unlinked.has(node.parentId) && !unlinked.has(node.id)) {
            unlinked.add(node.id)
            grew = true
          }
        }
      }
    }
  }
  if (combined && unlinked.size === 0 && nodes.every((n) => get(combined.entries, n.id))) {
    return combined === data.goalNumbers ? data : current
  }
  if (!combined && nodes.length === 0) return data
  const book = cloneGoalNumbers(combined)
  const before = new Set(Object.keys(book.entries))
  const pending = new Set(book.pending ?? [])
  for (const id of unlinked) {
    delete book.entries[id]
    delete book.childCounters[id]
    pending.add(id)
  }
  for (const node of nodes) if (!get(book.entries, node.id)) allocate(book, node, byId)
  for (const id of Object.keys(book.entries)) if (!before.has(id)) pending.add(id)
  if (pending.size) book.pending = [...pending]
  return { ...data, goalNumbers: book }
}

function compareCodes(a: string, b: string): number {
  const x = a.slice(1).split('.').map(Number)
  const y = b.slice(1).split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1
    if (y[i] === undefined) return 1
    if (x[i] !== y[i]) return x[i]! - y[i]!
  }
  return 0
}

function codeUsed(book: GoalNumberBook, code: string): boolean {
  return Object.values(book.entries).some((e) => !e.alias && e.code === code)
}

/** Add registry entries without changing entries already held by base. */
function appendBook(base: GoalNumberBook, incoming: GoalNumberBook): { book: GoalNumberBook; added: string[] } {
  const book = cloneGoalNumbers(base)
  const added: string[] = []
  const missing = Object.entries(incoming.entries)
    .filter(([id]) => !get(book.entries, id))
    .sort(([, a], [, b]) => compareCodes(a.code, b.code))
  const nodes = new Map<string, Node>()
  for (const [id, e] of Object.entries(incoming.entries)) {
    nodes.set(id, { id, text: '', period: '', level: 0, order: 0, ...(e.parentId ? { parentId: e.parentId } : {}), ...(e.alias ? { alias: e.alias } : {}) })
  }

  // Reuse an incoming code only when it was never allocated in the base registry.
  const insert = (id: string) => {
    if (get(book.entries, id)) return
    const e = get(incoming.entries, id)!
    if (e.alias) {
      if (!get(book.entries, e.alias) && get(incoming.entries, e.alias)) insert(e.alias)
      allocate(book, nodes.get(id)!, nodes)
      added.push(id)
      return
    }
    if (e.parentId && !get(book.entries, e.parentId) && get(incoming.entries, e.parentId)) insert(e.parentId)
    const desired = splitCode(e.code)
    const parent = e.parentId ? get(book.entries, e.parentId)?.code : undefined
    let accepted = false
    if (!e.parentId && !desired.parent && desired.n > book.counter && !codeUsed(book, e.code)) {
      // Only preserve when it is the next available number, avoiding gaps.
      if (desired.n === book.counter + 1) {
        book.counter = desired.n
        accepted = true
      }
    } else if (e.parentId && parent && desired.parent === parent) {
      const n = get(book.childCounters, e.parentId) ?? 0
      if (desired.n === n + 1 && !codeUsed(book, e.code)) {
        put(book.childCounters, e.parentId, desired.n)
        accepted = true
      }
    }
    if (accepted) put(book.entries, id, { ...e })
    else allocate(book, nodes.get(id)!, nodes)
    added.push(id)
  }
  for (const [id] of missing) insert(id)
  return { book, added }
}

function sameBook(a?: GoalNumberBook, b?: GoalNumberBook): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return JSON.stringify(cloneGoalNumbers(a)) === JSON.stringify(cloneGoalNumbers(b))
}

export function mergeLocalGoalNumbers(current?: GoalNumberBook, incoming?: GoalNumberBook): GoalNumberBook | undefined {
  if (!current) return incoming
  if (!incoming || sameBook(current, incoming)) return current
  const missing = Object.keys(incoming.entries).some((id) => !get(current.entries, id))
  if (!missing) {
    // Keep counters monotonic even when an older snapshot is restored.
    let raise = incoming.counter > current.counter && current.owner && current.owner === incoming.owner
    for (const [id, n] of Object.entries(incoming.childCounters)) {
      if (current.owner && current.owner === incoming.owner && n > (get(current.childCounters, id) ?? 0)) raise = true
    }
    if (!raise) return current
  }
  const result = appendBook(current, incoming)
  const pending = new Set(result.book.pending ?? [])
  for (const id of result.added) pending.add(id)
  if (pending.size) result.book.pending = [...pending]
  // Account for counters that record allocations not represented by entries.
  if (current.owner && current.owner === incoming.owner) {
    result.book.counter = Math.max(result.book.counter, incoming.counter)
    for (const [id, n] of Object.entries(incoming.childCounters)) {
      put(result.book.childCounters, id, Math.max(get(result.book.childCounters, id) ?? 0, n))
    }
  }
  return result.book
}

export function cloudGoalNumbers(book: GoalNumberBook): GoalNumberBook {
  const clean = cloneGoalNumbers(book)
  delete clean.owner
  delete clean.pending
  return clean
}

/** Compute the result of one Firestore transaction. Existing cloud assignments win. */
export function reconcileGoalNumbers(cloudValue: unknown, local: GoalNumberBook | undefined, data: PlannerData): GoalNumberBook {
  const cloud = sanitizeGoalNumbers(cloudValue)
  const withLocal = local ? { ...data, goalNumbers: local } : data
  const assigned = assignGoalNumbers(withLocal).goalNumbers ?? emptyGoalNumbers()
  let result: GoalNumberBook
  if (!cloud || (cloud.counter === 0 && Object.keys(cloud.entries).length === 0)) {
    result = cloudGoalNumbers(assigned)
  } else {
    result = cloudGoalNumbers(cloud)
    result = cloudGoalNumbers(appendBook(result, cloudGoalNumbers(assigned)).book)
  }
  return result
}

/** Apply an authoritative cloud registry while retaining local edits made during the transaction. */
export function applyCloudGoalNumberBook(data: PlannerData, cloud: GoalNumberBook, uid: string): PlannerData {
  const base = cloudGoalNumbers(cloud)
  base.owner = uid
  const local = data.goalNumbers
  let book = base
  if (local) {
    const pending = new Set(local.pending ?? (local.owner === uid ? [] : Object.keys(local.entries)))
    const entries = Object.fromEntries(Object.entries(local.entries).filter(([id]) => pending.has(id) && !get(base.entries, id)))
    if (Object.keys(entries).length) {
      const appended = appendBook(base, { ...cloudGoalNumbers(local), entries })
      book = appended.book
      book.pending = appended.added
    }
  }
  const next = assignGoalNumbers({ ...data, goalNumbers: book })
  return sameBook(local, next.goalNumbers) ? data : next
}

export function goalNumber(data: PlannerData, id?: string): string | undefined {
  return get(data.goalNumbers?.entries, id)?.code
}

export function numberedText(data: PlannerData, id: string | undefined, text: string): string {
  const code = goalNumber(data, id)
  return code ? code + ' · ' + text : text
}

export function blockGoalId(data: PlannerData, block: Pick<TimeBlock, 'goalId' | 'sourceKind' | 'sourceId'>, date?: string): string | undefined {
  if (block.goalId) return block.goalId
  if (!block.sourceId) return undefined
  if (block.sourceKind === 'dump') return get(data.goalNumbers?.entries, block.sourceId) ? block.sourceId : undefined
  if (block.sourceKind === 'priority') {
    const pages = date && data.days[date] ? [data.days[date]] : Object.values(data.days)
    for (const page of pages) {
      const p = [...page.priorities, ...(page.priorityQueue ?? []), ...(page.donePriorities ?? [])].find((item) => item?.id === block.sourceId)
      if (p?.dumpId && get(data.goalNumbers?.entries, p.dumpId)) return p.dumpId
    }
  }
  return undefined
}

export function nextChildNumbers(data: PlannerData, parentId: string, keys: string[]): Record<string, string> {
  const parent = goalNumber(data, parentId)
  if (!parent) return {}
  let n = get(data.goalNumbers?.childCounters, parentId) ?? 0
  return Object.fromEntries(keys.map((key) => [key, parent + '.' + ++n]))
}

export function sameGoalNumberContent(a?: GoalNumberBook, b?: GoalNumberBook): boolean {
  if (!a || !b) return a === b
  const normalize = (book: GoalNumberBook) => {
    const c = cloudGoalNumbers(book)
    return JSON.stringify({
      counter: c.counter,
      childCounters: Object.entries(c.childCounters).sort(([x], [y]) => x.localeCompare(y)),
      entries: Object.entries(c.entries).sort(([x], [y]) => x.localeCompare(y)),
    })
  }
  return normalize(a) === normalize(b)
}
