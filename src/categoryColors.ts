import type { PlannerData } from './types'

export type CategoryColorSpec = {
  key: string
  label: string
  accent: string
  soft: string
}

export const CATEGORY_PALETTE: CategoryColorSpec[] = [
  { key: 'blue', label: 'Blue', accent: '#2f6bff', soft: 'rgba(47, 107, 255, 0.10)' },
  { key: 'purple', label: 'Purple', accent: '#7c3aed', soft: 'rgba(124, 58, 237, 0.10)' },
  { key: 'green', label: 'Green', accent: '#15803d', soft: 'rgba(21, 128, 61, 0.10)' },
  { key: 'amber', label: 'Amber', accent: '#d97706', soft: 'rgba(217, 119, 6, 0.11)' },
  { key: 'rose', label: 'Rose', accent: '#e11d48', soft: 'rgba(225, 29, 72, 0.10)' },
  { key: 'teal', label: 'Teal', accent: '#0d9488', soft: 'rgba(13, 148, 136, 0.10)' },
  { key: 'sage', label: 'Sage', accent: '#2e7d5b', soft: 'rgba(46, 125, 91, 0.10)' },
  { key: 'clay', label: 'Clay', accent: '#c2593f', soft: 'rgba(194, 89, 63, 0.10)' },
  { key: 'ink', label: 'Ink', accent: '#334155', soft: 'rgba(51, 65, 85, 0.10)' },
  { key: 'ochre', label: 'Ochre', accent: '#b45309', soft: 'rgba(180, 83, 9, 0.11)' },
]

const BY_KEY = new Map(CATEGORY_PALETTE.map((c) => [c.key, c]))

const NAMED_DEFAULTS: Array<[RegExp, string]> = [
  [/\bwork\b|office|business|sales|client|joshi/i, 'blue'],
  [/\bstudy\b|cfa|exam|learn|course|read/i, 'purple'],
  [/\bhealth\b|workout|gym|run|fitness|exercise|sleep/i, 'green'],
  [/\bfamily\b|home|house|kids|parent/i, 'amber'],
  [/\bfaith\b|church|pray|bible|ministry|mission/i, 'rose'],
]

export function defaultCategoryColorKey(name: string): string {
  for (const [re, key] of NAMED_DEFAULTS) {
    if (re.test(name)) return key
  }
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
  const idx = Math.abs(hash) % CATEGORY_PALETTE.length
  return CATEGORY_PALETTE[idx]!.key
}

export function categoryColorSpec(colorKey?: string, fallbackName = ''): CategoryColorSpec {
  if (colorKey && BY_KEY.has(colorKey)) return BY_KEY.get(colorKey)!
  const fallbackKey = fallbackName ? defaultCategoryColorKey(fallbackName) : 'blue'
  return BY_KEY.get(fallbackKey) ?? CATEGORY_PALETTE[0]!
}

function findGoal(data: PlannerData, goalId: string) {
  for (const y of Object.values(data.years ?? {})) {
    const g = y.goals.find((x) => x.id === goalId)
    if (g) return g
  }
  for (const m of Object.values(data.months ?? {})) {
    const g = m.goals.find((x) => x.id === goalId)
    if (g) return g
  }
  for (const w of Object.values(data.weeks ?? {})) {
    const g = w.goals.find((x) => x.id === goalId)
    if (g) return g
  }
  return undefined
}

export function resolveCategoryColor(
  data: PlannerData,
  opts: { categoryId?: string; goalId?: string; habitId?: string; travel?: boolean; journey?: boolean },
): { name: string; spec: CategoryColorSpec } | null {
  if (opts.travel || opts.journey) return null

  const lookup = (catId?: string) => {
    if (!catId) return null
    const cat = data.categories.find((c) => c.id === catId)
    if (!cat) return null
    return { name: cat.name, spec: categoryColorSpec(cat.color, cat.name) }
  }

  const direct = lookup(opts.categoryId)
  if (direct) return direct

  if (opts.habitId) {
    const habit = data.habits.find((h) => h.id === opts.habitId) as { id: string; name: string; categoryId?: string } | undefined
    if (habit) {
      const fromHabit = lookup(habit.categoryId)
      if (fromHabit) return fromHabit
      return { name: habit.name, spec: categoryColorSpec(undefined, habit.name) }
    }
  }

  if (opts.goalId) {
    const seen = new Set<string>()
    let cur = findGoal(data, opts.goalId)
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      const hit = lookup(cur.categoryId)
      if (hit) return hit
      cur = cur.parentId ? findGoal(data, cur.parentId) : undefined
    }
  }

  return null
}
