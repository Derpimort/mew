/* The planner's standing rules (PLANNER slice 2): priorities, weekly
   budgets and the shapes of a day, told in chat and kept in the same
   preference memory as every other standing rule. A rule is a PrefPayload
   with a `spec` (plain JSON, design 1.1), so the brain's page carries it as-is
   and the newest event per kind + match decides, as for every rule.

   Pure, like the rest of domain/: the keyless grammar for the three shapes the
   owner says out loud, the tool's spec made safe, the ranking math a reorder
   needs (one set per rank that changes), and the positive one-line wording the
   model and the memory console read. */

import { prefKey } from './prefMerge'
import { fmtTime } from './time'
import type { Dow, PrefKind, PrefPayload, PrefSpec, Tag } from './types'

/** The planner's kinds, in the order the design lists them. */
export const PLANNER_KINDS: readonly PrefKind[] = [
  'priority',
  'budget',
  'anchor',
  'flex',
  'float',
  'if-then',
]

const DOWS: readonly Dow[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const TAGS: readonly Tag[] = ['work', 'private', 'health', 'rest']

/** "11:00" · "13:30" · "11am" · "1:30pm" · "noon" → minutes from midnight. A
    bare hour reads from 13 up (a bare "11" could be either end of the day). */
export function clockMin(raw: string): number | null {
  const t = raw.trim().toLowerCase()
  if (t === 'noon') return 12 * 60
  if (t === 'midnight') return 0
  const m = t.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/)
  if (!m) return null
  const h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    return ((h % 12) + (m[3] === 'pm' ? 12 : 0)) * 60 + min
  }
  if (m[2] || (h >= 13 && h <= 23)) return h <= 23 ? h * 60 + min : null
  return null
}

/** minutes as the owner says them: "45 min", "2h", "1.5h" */
export function lengthText(min: number): string {
  if (min < 60) return `${min} min`
  const h = min / 60
  return `${Number.isInteger(h) ? h : Number(h.toFixed(1))}h`
}

export const UNIT_MIN = (n: number, unit: string): number =>
  /^h/i.test(unit) ? Math.round(n * 60) : Math.round(n)

/** the subject of a rule, without "my" / "the" in front */
export const subject = (raw: string): string =>
  raw
    .trim()
    .replace(/^(?:my|the|some)\s+/i, '')
    .trim()

/* ── what the model and the owner read ──────────────────────────────── */

/** A rule's value as one positive line. Older flexibility rules say "never
    moves" or "can always move"; they read on, worded as what MEW does. */
export function prefValueText(p: PrefPayload): string {
  if (p.kind === 'flexibility') {
    if (/never moves|can'?t move/i.test(p.value)) return 'stays where it is'
    if (/can (?:always )?move/i.test(p.value)) return 'can move'
  }
  return p.value
}

/** How a rule's match and words are written: as said, or as the model reads them
    (SEC 5b, modelCopy.ts ruleRead). */
export type RuleRead = { name: (p: PrefPayload) => string; value: (p: PrefPayload) => string }
export const AS_SAID: RuleRead = { name: (p) => p.match, value: (p) => prefValueText(p) }

/** Task 86: a rule whose name is its own words (a note kept as said) says
    them once, where "match → value" would say them twice */
export const saysOnce = (p: Pick<PrefPayload, 'match' | 'value'>): boolean =>
  p.match.trim().toLowerCase() === p.value.trim().toLowerCase()

/** One rule as the model reads it: "match → value", or a note's words once
    (its name, which carries where they came from). */
export const prefLine = (p: PrefPayload, read: RuleRead = AS_SAID): string =>
  saysOnce(p) ? read.name(p) : `${read.name(p)} → ${read.value(p)}`

/** A priority rule's rank: its spec, else the first number in its words. */
export function rankOf(p: PrefPayload): number | null {
  if (p.spec?.t === 'priority') return p.spec.rank
  const n = p.value.match(/\d+/)
  return n ? Number(n[0]) : null
}

/** The priority rules in rank order. `prefs` comes newest first (the merged
    rulebook), so of two rules on one rank the newer one leads. */
export function prioritiesFrom(prefs: readonly PrefPayload[]): PrefPayload[] {
  return prefs
    .map((p, i) => ({ p, i, rank: p.kind === 'priority' ? rankOf(p) : null }))
    .filter((x): x is { p: PrefPayload; i: number; rank: number } => x.rank != null)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.p)
}

/** The ranked matches, first first. */
export const priorityOrder = (prefs: readonly PrefPayload[]): string[] =>
  prioritiesFrom(prefs).map((p) => p.match)

/** "1 fitness · 2 paperwork · 3 work", or null with no priorities. The
    position is the rank the owner sees, so a gap never shows. */
export function priorityLine(
  prefs: readonly PrefPayload[],
  read: RuleRead = AS_SAID
): string | null {
  const order = prioritiesFrom(prefs)
  return order.length ? order.map((p, i) => `${i + 1} ${read.name(p)}`).join(' · ') : null
}

/** One priority rule. */
export function priorityPref(match: string, rank: number, stated: string, tag?: Tag): PrefPayload {
  return {
    kind: 'priority',
    match,
    value: `priority ${rank}`,
    stated,
    spec: { t: 'priority', rank, ...(tag ? { tag } : {}) },
    source: 'stated',
  }
}

/** What turns today's ranking into `order`: one set per entry whose rank
    changes (or that joins), and a forget per entry that leaves. Matches compare
    the way rules do (case and edge spaces aside), and an entry keeps its own
    spelling and tag; `tags` (by lowercase match) gives one its tag anew.
    `named` is what the owner's words named (all of `order` when absent): a
    named or joining entry is recorded as told, with `stated`; an entry only
    renumbered keeps its own words and where it came from. */
export function priorityChanges(
  current: readonly PrefPayload[],
  order: readonly string[],
  stated: string,
  tags: Readonly<Record<string, Tag>> = {},
  named?: readonly string[]
): { set: PrefPayload[]; forget: PrefPayload[] } {
  const ranked = prioritiesFrom(current)
  const key = (m: string) => prefKey({ kind: 'priority', match: m })
  const byKey = new Map(ranked.map((p) => [prefKey(p), p] as const))
  const seen = new Set<string>()
  const wanted = order
    .map((m) => m.trim())
    .filter((m) => m && !seen.has(key(m)) && seen.add(key(m)))
  const set: PrefPayload[] = []
  wanted.forEach((m, i) => {
    const had = byKey.get(key(m))
    const given = tags[m.toLowerCase()]
    const own = had?.spec?.t === 'priority' ? had.spec.tag : undefined
    if (had && rankOf(had) === i + 1 && (!given || given === own)) return
    const tag = given ?? own
    const told = !had || !named || named.some((n) => key(n) === key(m))
    set.push(
      told
        ? priorityPref(had?.match ?? m, i + 1, stated, tag)
        : { ...priorityPref(had.match, i + 1, had.stated, tag), source: had.source ?? 'stated' }
    )
  })
  const forget = ranked.filter((p) => !seen.has(prefKey(p)))
  return { set, forget }
}

/** The entries of `order` the owner's words name, each as a whole word or
    phrase ("put reading first" names reading, and leaves "reading list" alone
    unless it says it). The longest entries read first, and the words each one
    names are spent: "then deep work" names deep work, and the work inside it
    stays with deep work. Returned in `order`'s own order. */
export function namedIn(said: string, order: readonly string[]): string[] {
  const norm = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  let words = ` ${norm(said)} `
  const named = new Set<string>()
  const longestFirst = [...order].sort((a, b) => norm(b).length - norm(a).length)
  for (const m of longestFirst) {
    const w = norm(m)
    if (!w || !words.includes(` ${w} `)) continue
    named.add(m)
    /* spend every place it is said, so a shorter entry reads only its own
       (`w` holds letters, digits and single spaces only) */
    words = words.replace(new RegExp(`(?<= )${w}(?= )`, 'gu'), '\u0000')
  }
  return order.filter((m) => named.has(m))
}

/** `order` with `match` at rank `to` (1 = first; 'last' = the end). A match
    the list does not hold yet joins at that rank. */
export function movedOrder(order: readonly string[], match: string, to: number | 'last'): string[] {
  const k = match.trim().toLowerCase()
  const at = order.findIndex((m) => m.trim().toLowerCase() === k)
  const name = at >= 0 ? order[at] : match.trim()
  const rest = order.filter((_, i) => i !== at)
  const pos = to === 'last' ? rest.length : Math.max(0, Math.min(rest.length, to - 1))
  return [...rest.slice(0, pos), name, ...rest.slice(pos)]
}

/** A budget's words, from its spec. */
export function budgetText(spec: Extract<PrefSpec, { t: 'budget' }>): string {
  const amount = (n: number) =>
    spec.unit === 'count' ? `${n} session${n === 1 ? '' : 's'}` : lengthText(n)
  const parts: string[] = []
  if (spec.floor != null && spec.cap != null)
    parts.push(
      spec.unit === 'count'
        ? `${spec.floor}–${spec.cap} sessions a week`
        : `${lengthText(spec.floor)}–${lengthText(spec.cap)} a week`
    )
  else if (spec.floor != null) parts.push(`at least ${amount(spec.floor)} a week`)
  else if (spec.cap != null) parts.push(`at most ${amount(spec.cap)} a week`)
  if (spec.target != null)
    parts.push(
      parts.length ? `aiming for ${amount(spec.target)}` : `about ${amount(spec.target)} a week`
    )
  if (spec.dailyFloorMin != null)
    parts.push(
      `at least ${lengthText(spec.dailyFloorMin)} each ${spec.days?.length ? spec.days.join(', ') : 'weekday'}`
    )
  return parts.join(', ') || 'a weekly budget'
}

/** "personal time at least 21h a week · gaming 3–4 sessions a week", or null. */
export function budgetLine(prefs: readonly PrefPayload[], read: RuleRead = AS_SAID): string | null {
  const lines = prefs
    .filter((p) => p.kind === 'budget')
    .map((p) => `${read.name(p)} ${read.value(p)}`)
  return lines.length ? lines.join(' · ') : null
}

/** The planner's one-liners for the model's context block: <priorities> and
    <budgets>, each present only when there is something to say. */
export function plannerContextLines(
  prefs: readonly PrefPayload[],
  read: RuleRead = AS_SAID
): {
  priorityLine?: string
  budgetLine?: string
} {
  const p = priorityLine(prefs, read)
  const b = budgetLine(prefs, read)
  return { ...(p ? { priorityLine: p } : {}), ...(b ? { budgetLine: b } : {}) }
}

/* ── the keyless grammar ────────────────────────────────────────────── */

/** "priorities: fitness, paperwork, work" · "my priorities are fitness,
    paperwork and work" → the ranked list, first first. A list with commas
    keeps "and" inside a name ("partner time and family, work"); only its
    last item splits on "and", the way a list ends in English (review #255). */
export function parsePriorityList(text: string): string[] | null {
  const m = text
    .trim()
    .replace(/[.!]+$/, '')
    .match(/^(?:my\s+)?(?:top\s+)?priorities\s*(?::|=|\bare\b)\s*(.+)$/i)
  if (!m) return null
  const seen = new Set<string>()
  const SEP = /\s*(?:,|;|>|→|\bthen\b)\s*/i
  const parts = m[1].split(SEP)
  const last = parts[parts.length - 1].replace(/\s+/g, ' ')
  const cut = last.toLowerCase().lastIndexOf(' and ')
  const raw =
    parts.length > 1
      ? [...parts.slice(0, -1), ...(cut > 0 ? [last.slice(0, cut), last.slice(cut + 5)] : [last])]
      : m[1].split(/\s+and\s+/i)
  const items = raw
    .map((x) => x.replace(/^and\s+/i, ''))
    .map((x) => subject(x.replace(/^(?:\d+[.)]|#\d+)\s*/, '')))
    .filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))
  return items.length ? items : null
}

/** "at least 21h of personal time a week" · "at most 4h of gaming a week" ·
    "about 3 sessions of paperwork a week" → a budget rule. */
export function parseBudget(text: string, stated = text): PrefPayload | null {
  const m = text
    .trim()
    .replace(/[.!]+$/, '')
    .match(
      /^(at\s+least|at\s+most|about|around)\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)\s+(?:of\s+)?(.+?)\s+(?:a|per|each|every)\s+week$/i
    )
  if (!m) return null
  const count = /^(?:sessions?|times)$/i.test(m[3])
  const n = count ? Math.round(Number(m[2])) : UNIT_MIN(Number(m[2]), m[3])
  const match = subject(m[4])
  if (!match || !(n > 0)) return null
  const which = m[1].toLowerCase().replace(/\s+/g, ' ')
  const spec: Extract<PrefSpec, { t: 'budget' }> = {
    t: 'budget',
    unit: count ? 'count' : 'min',
    ...(which === 'at least' ? { floor: n } : which === 'at most' ? { cap: n } : { target: n }),
  }
  return { kind: 'budget', match, value: budgetText(spec), stated, spec, source: 'stated' }
}

/** a flex rule's words: "45–60 min, starting between 11:00 and 13:30" */
function flexText(minMin: number, maxMin: number, from: number, to: number): string {
  const len =
    minMin === maxMin
      ? lengthText(minMin)
      : maxMin <= 90
        ? `${minMin}–${maxMin} min`
        : `${lengthText(minMin)}–${lengthText(maxMin)}`
  return `${len}, starting between ${fmtTime(from)} and ${fmtTime(to)}`
}

/** A planner rule's words, read from its spec: what the remember tool stores
    when the model sends the spec alone (review #255). */
export function specValueText(spec: PrefSpec): string {
  switch (spec.t) {
    case 'priority':
      return `priority ${spec.rank}`
    case 'budget':
      return budgetText(spec)
    case 'anchor':
      return `at ${fmtTime(spec.atMin)}${spec.durationMin ? ` for ${lengthText(spec.durationMin)}` : ''}${spec.toleranceMin ? `, give or take ${spec.toleranceMin} min` : ''}`
    case 'flex':
      return flexText(spec.minMin, spec.maxMin, spec.earliestStartMin, spec.latestStartMin)
    case 'float':
      return `${spec.uses.join(' or ')}, ${fmtTime(spec.startMin)}–${fmtTime(spec.endMin)}`
    case 'if-then':
      return `when ${spec.when}, ${spec.then}`
  }
}

/** "lunch between 11:00 and 13:30 for 45-60 min" → a flex rule: a length
    range that starts anywhere in the window. `needRange` (a message on its
    own, outside "remember") reads only a length range, so "lunch between
    11:00 and 13:30 for 45 min" stays an ask to place lunch. */
export function parseFlex(text: string, stated = text, needRange = false): PrefPayload | null {
  const m = text
    .trim()
    .replace(/[.!]+$/, '')
    .match(
      /^(.+?)\s+(?:starts?\s+|starting\s+)?(?:anywhere\s+)?between\s+(\S+(?:\s*[ap]m)?)\s+and\s+(\S+(?:\s*[ap]m)?)\s+for\s+(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(h|hrs?|hours?|m|mins?|minutes?)$/i
    )
  if (!m || (needRange && m[5] == null)) return null
  return flexRule(m[1], m[2], m[3], [m[4], m[5], m[6]], stated)
}

/** a flex rule from its said parts: the name, the window's two ends, and the
    length (one, or a range) with its unit (parseFlex here, and task 86's
    plain form in plainRules.ts) */
export function flexRule(
  name: string,
  fromRaw: string,
  toRaw: string,
  [aRaw, bRaw, unit]: [string, string | undefined, string],
  stated: string
): PrefPayload | null {
  const from = clockMin(fromRaw)
  const to = clockMin(toRaw)
  if (from == null || to == null || to < from) return null
  const a = UNIT_MIN(Number(aRaw), unit)
  const b = bRaw != null ? UNIT_MIN(Number(bRaw), unit) : a
  const [minMin, maxMin] = a <= b ? [a, b] : [b, a]
  const match = subject(name)
  if (!match || !(minMin > 0)) return null
  return {
    kind: 'flex',
    match,
    value: flexText(minMin, maxMin, from, to),
    stated,
    spec: { t: 'flex', minMin, maxMin, earliestStartMin: from, latestStartMin: to },
    source: 'stated',
  }
}

/** The planner shapes "remember that …" reads before the older ones. */
export const parsePlannerPref = (text: string): PrefPayload | null =>
  parseBudget(text) ?? parseFlex(text)

/* ── the remember tool's spec, made safe ────────────────────────────── */

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : undefined
const DAY_MIN = 24 * 60

/* ── a console edit read back through the same safe shapes ───────────── */

const countUnit = (unit: string): boolean => /^(?:sessions?|times)$/i.test(unit)

function budgetFromWords(value: string): PrefSpec | undefined {
  let unit: 'min' | 'count' = 'min'
  const raw: {
    unit: 'min' | 'count'
    floor?: number
    target?: number
    cap?: number
    dailyFloorMin?: number
    days?: Dow[]
  } = { unit }
  const amount = (n: string, rawUnit: string) =>
    unit === 'count' ? Math.round(Number(n)) : UNIT_MIN(Number(n), rawUnit)
  const readUnit = (rawUnit: string) => {
    unit = countUnit(rawUnit) ? 'count' : 'min'
    raw.unit = unit
  }
  const range = value.match(
    /(\d+(?:\.\d+)?)(?:\s*(?:h|hrs?|hours?|m|mins?|minutes?|sessions?|times))?\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)\s+(?:a|per|each|every)\s+week/i
  )
  if (range) {
    readUnit(range[3])
    raw.floor = amount(range[1], range[3])
    raw.cap = amount(range[2], range[3])
  }
  const floor = value.match(
    /\bat least\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)\s+(?:a|per|each|every)\s+week/i
  )
  if (floor) {
    readUnit(floor[2])
    raw.floor = amount(floor[1], floor[2])
  }
  const cap = value.match(
    /\bat most\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)\s+(?:a|per|each|every)\s+week/i
  )
  if (cap) {
    readUnit(cap[2])
    raw.cap = amount(cap[1], cap[2])
  }
  const target = value.match(
    /\b(?:about|around)\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)\s+(?:a|per|each|every)\s+week/i
  )
  const bare = value.match(
    /^\s*(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)\s+(?:a|per|each|every)\s+week\b/i
  )
  const aiming = value.match(
    /\baiming for\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?|sessions?|times)/i
  )
  const weeklyTarget = target ?? bare
  if (weeklyTarget) {
    readUnit(weeklyTarget[2])
    raw.target = amount(weeklyTarget[1], weeklyTarget[2])
  }
  if (aiming) {
    readUnit(aiming[2])
    raw.target = amount(aiming[1], aiming[2])
  }
  const daily = value.match(
    /\bat least\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)\s+each\s+(weekday|(?:mon|tue|wed|thu|fri|sat|sun)(?:\s*,\s*(?:mon|tue|wed|thu|fri|sat|sun))*)\b/i
  )
  if (daily) {
    raw.dailyFloorMin = UNIT_MIN(Number(daily[1]), daily[2])
    if (daily[3].toLowerCase() !== 'weekday') {
      raw.days = daily[3]
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter((d): d is Dow => DOWS.includes(d as Dow))
    }
  }
  return normalizeSpec('budget', raw, value)
}

function flexLength(raw: string): { minMin: number; maxMin: number } | null {
  const range = raw.match(
    /^(\d+(?:\.\d+)?)(?:\s*(?:h|hrs?|hours?|m|mins?|minutes?))?\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)$/i
  )
  const one = raw.match(/^(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)$/i)
  if (!range && !one) return null
  const a = range ? UNIT_MIN(Number(range[1]), range[3]) : UNIT_MIN(Number(one![1]), one![2])
  const b = range ? UNIT_MIN(Number(range[2]), range[3]) : a
  return { minMin: Math.min(a, b), maxMin: Math.max(a, b) }
}

function flexFromWords(pref: PrefPayload): PrefSpec | undefined {
  const old = pref.spec?.t === 'flex' ? pref.spec : null
  const normalize = (raw: unknown) =>
    normalizeSpec(
      'flex',
      {
        ...(raw && typeof raw === 'object' ? raw : {}),
        ...(old?.skippable ? { skippable: true } : {}),
      },
      pref.value
    )
  const direct = parseFlex(`${pref.match} ${pref.value}`, pref.stated)
  if (direct?.spec?.t === 'flex') return normalize(direct.spec)
  const canonical = pref.value.match(
    /^(.+?),\s*starting between\s+(\S+(?:\s*[ap]m)?)\s+and\s+(\S+(?:\s*[ap]m)?)$/i
  )
  if (canonical) {
    const length = flexLength(canonical[1])
    const earliestStartMin = clockMin(canonical[2])
    const latestStartMin = clockMin(canonical[3])
    if (!length || earliestStartMin == null || latestStartMin == null) return undefined
    return normalize({ ...length, earliestStartMin, latestStartMin })
  }
  const window = pref.value.match(
    /^(?:starts?\s+|starting\s+)?(?:between\s+)?(\S+(?:\s*[ap]m)?)\s+(?:to|and)\s+(\S+(?:\s*[ap]m)?)$/i
  )
  if (!window || !old) return undefined
  const earliestStartMin = clockMin(window[1])
  const latestStartMin = clockMin(window[2])
  return normalize({
    minMin: old.minMin,
    maxMin: old.maxMin,
    earliestStartMin,
    latestStartMin,
  })
}

/** The structured rule an edited row's words express. Fields the words cannot
    carry stay only where their meaning is unchanged: a priority's tag, a flex
    rule's skippable flag, and a float's day assignment while its uses stay the
    same. Anchor fields stay when the edit leaves them silent. */
export function specFromWords(pref: PrefPayload): PrefSpec | undefined {
  if (pref.kind === 'priority') {
    const tag = pref.spec?.t === 'priority' ? pref.spec.tag : undefined
    return normalizeSpec(
      'priority',
      { rank: rankOf({ ...pref, spec: undefined }), ...(tag ? { tag } : {}) },
      pref.value
    )
  }
  if (pref.kind === 'anchor') {
    const time = pref.value.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\b/i)
    const atMin = time ? clockMin(time[1]) : null
    const old = pref.spec?.t === 'anchor' ? pref.spec : null
    const duration = pref.value.match(
      /\bfor\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)\b/i
    )
    const tolerance = pref.value.match(
      /\bgive or take\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)\b/i
    )
    return normalizeSpec(
      'anchor',
      {
        atMin,
        durationMin: duration ? UNIT_MIN(Number(duration[1]), duration[2]) : old?.durationMin,
        toleranceMin: tolerance
          ? UNIT_MIN(Number(tolerance[1]), tolerance[2])
          : (old?.toleranceMin ?? 0),
        weekendToleranceMin: old?.weekendToleranceMin,
      },
      pref.value
    )
  }
  if (pref.kind === 'budget') return budgetFromWords(pref.value)
  if (pref.kind === 'flex') return flexFromWords(pref)
  if (pref.kind === 'float') {
    const m = pref.value.match(/^(.+?),\s*(\S+(?:\s*[ap]m)?)\s*(?:-|–|to)\s*(\S+(?:\s*[ap]m)?)$/i)
    if (!m) return undefined
    const startMin = clockMin(m[2])
    const endMin = clockMin(m[3])
    const uses = m[1].split(/\s+or\s+/i).map((u) => u.trim())
    const old = pref.spec?.t === 'float' ? pref.spec : null
    const sameUses =
      old != null && old.uses.length === uses.length && old.uses.every((u, i) => u === uses[i])
    return normalizeSpec(
      'float',
      { startMin, endMin, uses, ...(sameUses && old ? { useByDay: old.useByDay } : {}) },
      pref.value
    )
  }
  if (pref.kind === 'if-then') {
    const m = pref.value.match(/^when\s+(.+?),\s*(.+)$/i)
    return m ? normalizeSpec('if-then', { when: m[1], then: m[2] }, pref.value) : undefined
  }
  if (pref.kind === 'ordering') {
    const m = pref.value.trim().match(/^(after|before)\s+(?:the\s+|my\s+)?(.+?)\s*$/i)
    if (!m || m[1].toLowerCase() !== 'after') return undefined
    return normalizeSpec('if-then', { when: `${m[2]} is done`, then: pref.match }, pref.value)
  }
  return undefined
}

/** The spec a model sent, kept only where its shape holds. A planner kind
    whose spec is missing or partial still stores its words; a priority reads
    its rank from the words ("priority 2") when the spec leaves it out. The
    older kinds carry no spec. */
export function normalizeSpec(kind: PrefKind, raw: unknown, value: string): PrefSpec | undefined {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  switch (kind) {
    case 'priority': {
      const rank = num(o.rank, 1, 99) ?? num(Number(value.match(/\d+/)?.[0]), 1, 99)
      if (rank == null) return undefined
      const tag = TAGS.includes(o.tag as Tag) ? (o.tag as Tag) : undefined
      return { t: 'priority', rank, ...(tag ? { tag } : {}) }
    }
    case 'budget': {
      const unit = o.unit === 'count' ? 'count' : 'min'
      const hi = unit === 'count' ? 100 : 7 * DAY_MIN
      const days = Array.isArray(o.days)
        ? o.days.filter((d): d is Dow => DOWS.includes(d as Dow))
        : []
      const fields = {
        floor: num(o.floor, 0, hi),
        target: num(o.target, 0, hi),
        cap: num(o.cap, 0, hi),
        dailyFloorMin: num(o.dailyFloorMin, 0, DAY_MIN),
      }
      const kept = Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null))
      if (!Object.keys(kept).length) return undefined
      return { t: 'budget', unit, ...kept, ...(days.length ? { days } : {}) }
    }
    case 'anchor': {
      const atMin = num(o.atMin, 0, DAY_MIN - 1)
      if (atMin == null) return undefined
      const durationMin = num(o.durationMin, 1, DAY_MIN)
      const weekendToleranceMin = num(o.weekendToleranceMin, 0, DAY_MIN)
      return {
        t: 'anchor',
        atMin,
        toleranceMin: num(o.toleranceMin, 0, DAY_MIN) ?? 0,
        ...(durationMin != null ? { durationMin } : {}),
        ...(weekendToleranceMin != null ? { weekendToleranceMin } : {}),
      }
    }
    case 'flex': {
      const a = num(o.minMin, 1, DAY_MIN)
      const b = num(o.maxMin, 1, DAY_MIN)
      const e = num(o.earliestStartMin, 0, DAY_MIN - 1)
      const l = num(o.latestStartMin, 0, DAY_MIN - 1)
      if (a == null || b == null || e == null || l == null) return undefined
      return {
        t: 'flex',
        minMin: Math.min(a, b),
        maxMin: Math.max(a, b),
        earliestStartMin: Math.min(e, l),
        latestStartMin: Math.max(e, l),
        ...(o.skippable === true ? { skippable: true } : {}),
      }
    }
    case 'float': {
      const startMin = num(o.startMin, 0, DAY_MIN - 1)
      const endMin = num(o.endMin, 1, DAY_MIN)
      const uses = Array.isArray(o.uses)
        ? o.uses
            .filter((u): u is string => typeof u === 'string' && !!u.trim())
            .map((u) => u.trim())
        : []
      if (startMin == null || endMin == null || endMin <= startMin || !uses.length) return undefined
      const byDay =
        o.useByDay && typeof o.useByDay === 'object'
          ? Object.fromEntries(
              Object.entries(o.useByDay as Record<string, unknown>).filter(
                ([d, u]) => DOWS.includes(d as Dow) && typeof u === 'string' && !!u.trim()
              )
            )
          : {}
      return {
        t: 'float',
        startMin,
        endMin,
        uses,
        ...(Object.keys(byDay).length ? { useByDay: byDay as Partial<Record<Dow, string>> } : {}),
      }
    }
    case 'if-then': {
      const when = typeof o.when === 'string' ? o.when.trim() : ''
      const then = typeof o.then === 'string' ? o.then.trim() : ''
      return when && then ? { t: 'if-then', when, then } : undefined
    }
    default:
      return undefined
  }
}
