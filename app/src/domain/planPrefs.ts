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

const UNIT_MIN = (n: number, unit: string): number =>
  /^h/i.test(unit) ? Math.round(n * 60) : Math.round(n)

/** the subject of a rule, without "my" / "the" in front */
const subject = (raw: string): string =>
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

/** One rule as the model reads it: "match → value". */
export const prefLine = (p: PrefPayload, read: RuleRead = AS_SAID): string =>
  `${read.name(p)} → ${read.value(p)}`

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
    length (one, or a range) with its unit */
function flexRule(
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

/* ── task 86: a rule said in plain talk ─────────────────────────────── */
/* Each reader writes exactly the record its documented form writes, with the
   owner's own words as `stated`. */

const cleanSaid = (text: string) => text.trim().replace(/[.!]+$/, '')

/** "lunch is 45 minutes, any time between 11:00 and 13:30" → the flex rule
    "lunch between 11:00 and 13:30 for 45 min" writes (one length: that length) */
export function parseFlexSaid(text: string): PrefPayload | null {
  const t = cleanSaid(text)
  const m = t.match(
    /^(.+?)\s+(?:is|takes|lasts|runs)\s+(?:for\s+)?(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(h|hrs?|hours?|m|mins?|minutes?)\s*,?\s*(?:(?:at\s+)?any\s*time\s+|anywhere\s+|sometime\s+|starting\s+)?between\s+(\S+(?:\s*[ap]m)?)\s+and\s+(\S+(?:\s*[ap]m)?)$/i
  )
  return m ? flexRule(m[1], m[5], m[6], [m[2], m[3], m[4]], t) : null
}

const CLOCK = '(\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm)?|noon)'
const WORK_STOP_SAID = [
  `^i\\s+(?:stop|finish|end|wrap\\s+up)\\s+(?:work(?:ing)?|my\\s+work\\s*day|the\\s+work\\s*day)\\s+(?:at|by)\\s+${CLOCK}$`,
  `^no\\s+work\\s+(?:after|past)\\s+${CLOCK}$`,
  `^(?:my\\s+)?work(?:\\s*day)?\\s+(?:ends|stops|finishes)\\s+(?:at|by)\\s+${CLOCK}$`,
].map((source) => new RegExp(source, 'i'))

/** "I stop work at 16:45" · "no work after 16:45" · "work ends at 16:45" →
    the work stop the planner reads, as "work stop is always at 16:45" writes
    it (plannerTerms' WORK_STOP_MATCH) */
export function parseWorkStop(text: string): PrefPayload | null {
  const t = cleanSaid(text)
  for (const re of WORK_STOP_SAID) {
    const m = t.match(re)
    const at = m ? clockMin(m[1]) : null
    if (at == null) continue
    const hh = String(Math.floor(at / 60)).padStart(2, '0')
    const mm = String(at % 60).padStart(2, '0')
    return { kind: 'time-default', match: 'work stop', value: `starts ${hh}:${mm}`, stated: t }
  }
  return null
}

/** "fitness 3 times a week, 40 min" → the budget "about 3 sessions of fitness
    a week" writes, and the length "fitness takes 40 min" writes: two records,
    one step */
export function parseWeeklyCount(text: string): { pref: PrefPayload; more?: PrefPayload[] } | null {
  const t = cleanSaid(text)
  const m = t.match(
    /^(.+?)\s+(\d+|once|twice)\s*(?:times?|x)?\s+(?:a|per|each|every)\s+week(?:\s*,\s*(?:for\s+)?(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)(?:\s+(?:each|a\s+session|a\s+time))?)?$/i
  )
  if (!m || /\d/.test(m[1])) return null
  const w = m[2].toLowerCase()
  const n = w === 'once' ? 1 : w === 'twice' ? 2 : Number(w)
  const match = subject(m[1])
  if (!match || !(n > 0)) return null
  const spec: Extract<PrefSpec, { t: 'budget' }> = { t: 'budget', unit: 'count', target: n }
  const pref: PrefPayload = {
    kind: 'budget',
    match,
    value: budgetText(spec),
    stated: t,
    spec,
    source: 'stated',
  }
  const mins = m[3] != null ? UNIT_MIN(Number(m[3]), m[4]) : 0
  if (!(mins > 0)) return { pref }
  const name = m[1].replace(/^(the|my)\s+/i, '').trim()
  return { pref, more: [{ kind: 'duration-default', match: name, value: `${mins}m`, stated: t }] }
}

/* what a to-do starts with, and what names a time rather than a thing: "call
   mom after lunch" and "gym after work" stay what they were */
const TODO_VERB =
  /^(?:call|ring|phone|e-?mail|text|message|write|send|reply|answer|buy|order|pay|book|fix|clean|tidy|pick|collect|read|finish|start|do|go|get|make|take|bring|check|submit|review|plan|prep|prepare|cook|meet|visit|see|watch|remember|remind|forget|move|put|push|pull|shift|block|schedule|add|hold|cancel|drop|delete|remove|swap|split|merge|done|undo|i|we|you|he|she|they|it|this|that|there|what|when|how|why|who|where|can|could|would|should|will|does|did|is|are|was|were)\b/i
const WHEN_WORD =
  /^(?:today|tonight|tomorrow|noon|midnight|breakfast|lunch(?:time)?|dinner|work|school|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:the|this|next|each|every)\s+\w+)\b/i

/** "paperwork after partner time" → the ordering "paperwork comes after
    partner time" writes */
export function parseOrderSaid(text: string): PrefPayload | null {
  const t = cleanSaid(text)
  const m = t.match(/^(.+?)\s+(?:always\s+)?(?:comes?\s+|goes?\s+)?(before|after)\s+(.+)$/i)
  if (!m || /\d/.test(t)) return null
  const [x, y] = [m[1].trim(), m[3].trim()]
  const words = (s: string) => s.split(/\s+/).length
  if (words(x) > 4 || words(y) > 4 || TODO_VERB.test(x) || WHEN_WORD.test(y)) return null
  return {
    kind: 'ordering',
    match: x.replace(/^(the|my)\s+/i, '').trim(),
    value: `${m[2].toLowerCase()} ${y}`,
    stated: t,
  }
}

/** A rule said in plain talk, the records it writes, or null. `remembered`:
    said after "remember (that)", where parsePref already reads an order. */
export function plainRule(
  text: string,
  remembered = false
): { pref: PrefPayload; more?: PrefPayload[] } | null {
  const one = parseFlexSaid(text) ?? parseWorkStop(text)
  if (one) return { pref: one }
  const counted = parseWeeklyCount(text)
  if (counted || remembered) return counted
  const order = parseOrderSaid(text)
  return order ? { pref: order } : null
}

/* ── the remember tool's spec, made safe ────────────────────────────── */

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : undefined
const DAY_MIN = 24 * 60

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
