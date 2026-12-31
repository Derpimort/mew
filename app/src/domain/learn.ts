/* gbrain Pillar 1 — learn from doing (#327). Pure detection over the append-only
   memory: a task title you place the same way a few times becomes a candidate
   rule MEW offers ONCE. Deterministic frequency + variance — no model, no brain
   I/O, so the keyless floor learns identically. The offer/confirm/dismiss loop
   and persistence live in the store; here is only the math + the phrasing, both
   fully testable. A confirmed candidate becomes a `LearnedRule` (#328/prefs.ts)
   the resolver then applies silently forever. */

import type { MemoryEvent, PrefPayload, Tag, TimeWindow } from './types'
import { addDaysKey } from './time'
import { matchesPref, type LearnedRule } from './prefs'
import { normTitle } from './insights'
import { windowOf } from './scheduler'
import { isFixedTitle } from './week'

/** A rule candidate formed from repetition: the title, how strongly it recurred,
    and ONLY the dimensions that stayed consistent (a dim that varies is absent —
    MEW never invents a rule for something you do differently each time). */
export interface RuleCandidate {
  /** normalized match key (base title, lowercased) — becomes LearnedRule.match */
  match: string
  /** a readable base title for the offer copy */
  title: string
  /** how many completions formed this candidate */
  support: number
  dims: {
    durationMin?: number
    tag?: Tag
    window?: TimeWindow
    /** only ever 'background' — focus is the implicit default (Block law:
        attention undefined ⇒ focus), so a "focus" rule adds nothing to surface */
    attention?: 'focus' | 'background'
  }
}

/** Occurrences below this are an anecdote, not a habit — mirrors taskDurations. */
const MIN_SUPPORT = 3
/** A duration is "consistent" when its spread stays within this, in minutes. */
const DURATION_TOL_MIN = 15

/** Form candidate rules from what the user repeatedly DID. Groups completed
    events by normalized title; a group with ≥ minSupport occurrences and at
    least one consistent dimension yields exactly one candidate. Skips a title
    already covered by a confirmed rule or stated pref (`covered`) or one the
    user has dismissed (`dismissed`). Pure: same events in, same candidates out. */
export function detectTaskRules(
  events: readonly MemoryEvent[],
  covered: readonly string[],
  dismissed: readonly string[],
  opts: { minSupport?: number } = {}
): RuleCandidate[] {
  const minSupport = opts.minSupport ?? MIN_SUPPORT
  const groups = new Map<string, MemoryEvent[]>()
  for (const e of events) {
    if (e.kind !== 'completed' || !e.title) continue
    const k = normTitle(e.title)
    if (!k) continue
    groups.set(k, [...(groups.get(k) ?? []), e])
  }

  const out: RuleCandidate[] = []
  for (const [match, evs] of groups) {
    if (evs.length < minSupport) continue
    if (dismissed.includes(match)) continue
    if (covered.some((c) => matchesPref(match, c))) continue
    const dims = signature(evs)
    if (!hasDim(dims)) continue
    out.push({ match, title: baseTitle(evs[evs.length - 1].title!), support: evs.length, dims })
  }

  /* one candidate is offered at a time: strongest support first, then the
     richer signature, then a stable title order so the pick is deterministic */
  return out.sort(
    (a, b) =>
      b.support - a.support ||
      dimCount(b.dims) - dimCount(a.dims) ||
      (a.match < b.match ? -1 : a.match > b.match ? 1 : 0)
  )
}

/** The consistent dimensions across a group's occurrences — a varying dim is
    left out, which is exactly the "skip dims that vary" law. */
function signature(evs: MemoryEvent[]): RuleCandidate['dims'] {
  const dims: RuleCandidate['dims'] = {}

  // duration: low variance around the median (continuous, so a tolerance band)
  const durs = evs.map((e) => e.plannedMin).filter((d): d is number => d != null)
  if (durs.length === evs.length && durs.length > 0) {
    const sorted = [...durs].sort((a, b) => a - b)
    if (sorted[sorted.length - 1] - sorted[0] <= DURATION_TOL_MIN) dims.durationMin = median(sorted)
  }

  // tag / window / attention: categorical, so "consistent" means unanimous
  const tag = unanimous(evs.map((e) => e.tag))
  if (tag) dims.tag = tag
  const window = unanimous(evs.map((e) => (e.startMin != null ? windowOf(e.startMin) : null)))
  if (window) dims.window = window
  // background is the informative case; focus is the default and never surfaced
  const attention = unanimous(
    evs.map((e) => (e.attention === 'background' ? 'background' : 'focus'))
  )
  if (attention === 'background') dims.attention = 'background'

  return dims
}

/** A confirmed candidate as the flat rule the resolver reads (#328). Only the
    consistent dims travel; `stated` records the provenance for the reply/console. */
export function candidateToRule(c: RuleCandidate): LearnedRule {
  return {
    match: c.match,
    ...(c.dims.durationMin != null ? { durationMin: c.dims.durationMin } : {}),
    ...(c.dims.tag != null ? { tag: c.dims.tag } : {}),
    ...(c.dims.window != null ? { window: c.dims.window } : {}),
    ...(c.dims.attention != null ? { attention: c.dims.attention } : {}),
    stated: `${c.title} — learned from what you do`,
  }
}

/** The one-tap offer, in MEW's positive voice: names what you keep doing and
    asks to just do it — never "you forgot / you always". */
export function offerPhrase(c: RuleCandidate): string {
  return `you've been blocking "${c.title}"${offerHow(c)} a few times — want me to just do that from now on?`
}

/** Task 87: the same pattern, read from the sample week's history while the
    sample is shown. It says whose history it is, and asks nothing: a rule is
    never kept from the sample's history. */
export function sampleOfferPhrase(c: RuleCandidate): string {
  return `in the sample week, "${c.title}" was blocked${offerHow(c)} a few times — MEW would offer to make that a habit`
}

/** how the pattern was blocked: " as 45 min of deep work in the morning" */
function offerHow(c: RuleCandidate): string {
  const d = c.dims
  const parts: string[] = []
  const dur = d.durationMin != null ? `${d.durationMin} min` : ''
  const kind = kindWord(d)
  const core = dur && kind ? `${dur} of ${kind}` : dur || kind
  if (core) parts.push(`as ${core}`)
  if (d.window) parts.push(`in the ${d.window}`)
  if (d.attention === 'background') parts.push('in the background')
  return parts.length ? ` ${parts.join(' ')}` : ''
}

/** The habitual-plural window word for a declarative label ("mornings"), vs
    offerPhrase's "in the morning" — same band, the console just states it. */
const WINDOW_LABEL: Record<TimeWindow, string> = {
  morning: 'mornings',
  afternoon: 'afternoons',
  evening: 'evenings',
}

/** A CONFIRMED rule stated flat, in MEW's positive voice — the console's
    row and the "what I've picked up" reply both read a rule as one line
    ("90 min of deep work, mornings"). Only what repetition pinned appears;
    a rule that pinned nothing describable still reads kind. Shares kindWord
    with the offer, so the console and the offer name a block the same way. */
export function ruleLabel(rule: LearnedRule): string {
  const dur = rule.durationMin != null ? `${rule.durationMin} min` : ''
  const kind = kindWord(rule)
  const core = dur && kind ? `${dur} of ${kind}` : dur || kind
  const parts: string[] = []
  if (core) parts.push(core)
  if (rule.window) parts.push(WINDOW_LABEL[rule.window])
  if (rule.attention === 'background') parts.push('in the background')
  return parts.length ? parts.join(', ') : 'the way you usually do it'
}

/** Name the kind of block for the offer: "deep work" is MEW's word for an hour+
    of work (mirrors prefs.creditPhrase / week.isDeep). */
function kindWord(d: RuleCandidate['dims']): string {
  switch (d.tag) {
    case 'work':
      return (d.durationMin ?? 0) >= 60 ? 'deep work' : 'work'
    case 'private':
      return 'personal time'
    case 'health':
      return 'health'
    case 'rest':
      return 'rest'
    default:
      return ''
  }
}

/** The CONFIRMED learned rules, read from the append-only memory (the always-on
    floor — survives restart, works brain-off). Newest confirmation per match
    wins. This is what the store's `learnedRules` seam returns to the resolver. */
export function confirmedRulesFrom(events: readonly MemoryEvent[]): LearnedRule[] {
  const seen = new Set<string>()
  const out: LearnedRule[] = []
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.kind !== 'learned_rule' || !e.rule || seen.has(e.rule.match)) continue
    seen.add(e.rule.match)
    out.push(e.rule)
  }
  return out
}

/** Normalized titles the user dismissed — a dismissed pattern is never offered
    again (persisted in memory, so the silence survives restart). */
export function dismissedMatchesFrom(events: readonly MemoryEvent[]): string[] {
  const out = new Set<string>()
  for (const e of events) if (e.kind === 'dismissed_rule' && e.rule) out.add(e.rule.match)
  return [...out]
}

/** Parse a rule carried through a chip's payload back to a LearnedRule; null on
    anything malformed, so a bad payload settles the offer without persisting. */
export function parseLearnedRule(raw: string): LearnedRule | null {
  try {
    const r = JSON.parse(raw) as LearnedRule
    return r && typeof r.match === 'string' && r.match.length > 0 ? r : null
  } catch {
    return null
  }
}

function baseTitle(title: string): string {
  return title.split('—')[0].trim()
}
function unanimous<T>(vals: (T | null | undefined)[]): T | null {
  const first = vals[0]
  if (first == null) return null
  return vals.every((v) => v === first) ? first : null
}
function median(sorted: number[]): number {
  const mid = sorted.length >> 1
  const m = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return Math.round(m / 5) * 5
}
function hasDim(d: RuleCandidate['dims']): boolean {
  return d.durationMin != null || d.tag != null || d.window != null || d.attention != null
}
function dimCount(d: RuleCandidate['dims']): number {
  return (
    (d.durationMin != null ? 1 : 0) +
    (d.tag != null ? 1 : 0) +
    (d.window != null ? 1 : 0) +
    (d.attention != null ? 1 : 0)
  )
}

/* ── PLANNER slice 8: what matters, and what follows what ─────────────
   Two more things learned from what the owner DOES, through the same
   offer-once loop: an area that takes most of the finished time becomes an
   offered priority, and two tasks done one right after the other on several
   days become an offered "X after Y" preference. A tap keeps each as a
   standing rule with source 'observed' and a spec, so it reads, merges,
   syncs and forgets like any rule the owner told MEW. Pure and keyless:
   the window, the counts and the wording are all here. */

/** One thing MEW may offer to keep, with the line that shows why. */
export interface PlanCandidate {
  /** the pattern in words, and the key a "leave it off" tap is kept under
      ("work as a priority", "paperwork after partner time"): readable where
      the memory console lists what MEW is not learning */
  key: string
  /** the evidence, one line in MEW's voice */
  evidence: string
  /** what a tap keeps: a standing rule with source 'observed' and a spec */
  pref: PrefPayload
  /** days the pattern held on; orders the offers */
  support: number
}

/** The window, in days before today: four weeks, as the insights read it. */
const PLAN_WINDOW_DAYS = 28
/** Below these the history is too thin to say what matters: total finished
    minutes, and days with something finished. */
const PRIORITY_MIN_TOTAL_MIN = 300
const PRIORITY_MIN_DAYS = 5
/** An area is offered once it holds this share of the finished minutes, on
    at least MIN_SUPPORT days of its own. */
const PRIORITY_SHARE = 0.3
/** "Right after": the next task started within this many minutes of the
    first one's end. */
const AFTER_GAP_MIN = 30

/** The words for a tag as an area, the way the offers name a block. */
const AREA_WORD: Record<Tag, string> = {
  work: 'work',
  private: 'personal time',
  health: 'health',
  rest: 'rest',
}

/** "45 min", "2h", "12.5h": half hours once past an hour */
function spanText(min: number): string {
  if (min < 60) return `${Math.round(min)} min`
  const h = Math.round((min / 60) * 2) / 2
  return `${h}h`
}

const finishedMin = (e: MemoryEvent): number | null =>
  e.plannedMin != null
    ? e.plannedMin
    : e.startMin != null && e.endMin != null && e.endMin > e.startMin
      ? e.endMin - e.startMin
      : null

const sameMatch = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Detect what the last four weeks say: at most one priority (the area with
    the largest share that is not ranked yet) and at most one "X after Y"
    (the pair that held on the most days). `rulebook` is the live standing
    rules: an area already ranked, or a task that already has an ordering
    rule, is covered, so a stated rank always outranks what MEW observed.
    `dismissed` holds the keys the owner said no to. Pure. */
export function detectPlanPrefs(
  events: readonly MemoryEvent[],
  todayKey: string,
  rulebook: readonly PrefPayload[],
  dismissed: readonly string[],
  opts: { minSupport?: number } = {}
): PlanCandidate[] {
  const minSupport = opts.minSupport ?? MIN_SUPPORT
  const floor = addDaysKey(todayKey, -PLAN_WINDOW_DAYS)
  const done = events.filter(
    (e) => e.kind === 'completed' && e.dayKey >= floor && e.dayKey < todayKey
  )
  const out: PlanCandidate[] = []
  const priority = priorityCandidate(done, rulebook, dismissed, minSupport)
  if (priority) out.push(priority)
  const after = afterCandidate(done, rulebook, dismissed, minSupport)
  if (after) out.push(after)
  return out
}

function priorityCandidate(
  done: readonly MemoryEvent[],
  rulebook: readonly PrefPayload[],
  dismissed: readonly string[],
  minSupport: number
): PlanCandidate | null {
  const byTag = new Map<Tag, { min: number; days: Set<string> }>()
  let total = 0
  const allDays = new Set<string>()
  for (const e of done) {
    const min = finishedMin(e)
    if (!e.tag || min == null || min <= 0) continue
    const at = byTag.get(e.tag) ?? { min: 0, days: new Set<string>() }
    at.min += min
    at.days.add(e.dayKey)
    byTag.set(e.tag, at)
    total += min
    allDays.add(e.dayKey)
  }
  if (total < PRIORITY_MIN_TOTAL_MIN || allDays.size < PRIORITY_MIN_DAYS) return null

  const ranked = rulebook.filter((p) => p.kind === 'priority')
  const areas = [...byTag.entries()].sort((a, b) => b[1].min - a[1].min || (a[0] < b[0] ? -1 : 1))
  for (const [tag, at] of areas) {
    if (at.min / total < PRIORITY_SHARE || at.days.size < minSupport) continue
    const area = AREA_WORD[tag]
    const key = `${area} as a priority`
    if (rankHolding(area, tag, rulebook) || dismissed.includes(key)) continue
    const evidence = `${spanText(at.min)} of the ${spanText(total)} you finished these four weeks went to ${area}, on ${at.days.size} days`
    const rank = ranked.length + 1
    return {
      key,
      evidence,
      support: at.days.size,
      pref: {
        kind: 'priority',
        match: area,
        value: `priority ${rank}`,
        stated: evidence,
        spec: { t: 'priority', rank, tag },
        source: 'observed',
      },
    }
  }
  return null
}

function afterCandidate(
  done: readonly MemoryEvent[],
  rulebook: readonly PrefPayload[],
  dismissed: readonly string[],
  minSupport: number
): PlanCandidate | null {
  /* each day's finished tasks in the order they started */
  const days = new Map<string, MemoryEvent[]>()
  for (const e of done) {
    if (!e.title || e.startMin == null || !normTitle(e.title)) continue
    days.set(e.dayKey, [...(days.get(e.dayKey) ?? []), e])
  }
  /* a pair "then after first" counts once per day it happened right after;
     `before` notes the days `then` started before `first`, which breaks it */
  const pairs = new Map<string, { first: string; then: string; days: Set<string> }>()
  const firstStart = new Map<string, Map<string, number>>()
  for (const [day, evs] of days) {
    const sorted = [...evs].sort((a, b) => a.startMin! - b.startMin!)
    const starts = new Map<string, number>()
    for (const e of sorted) {
      const k = normTitle(e.title!)
      if (!starts.has(k)) starts.set(k, e.startMin!)
    }
    firstStart.set(day, starts)
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1]
      const b = sorted[i]
      const end = a.endMin ?? (a.plannedMin != null ? a.startMin! + a.plannedMin : null)
      if (end == null) continue
      const gap = b.startMin! - end
      const first = normTitle(a.title!)
      const then = normTitle(b.title!)
      if (first === then || gap < 0 || gap > AFTER_GAP_MIN) continue
      const k = `${then}\u0000${first}`
      const at = pairs.get(k) ?? {
        first: baseTitle(a.title!),
        then: baseTitle(b.title!),
        days: new Set(),
      }
      at.days.add(day)
      pairs.set(k, at)
    }
  }

  const candidates = [...pairs.entries()]
    .filter(([k, at]) => {
      if (at.days.size < minSupport) return false
      /* a fixed-time block (a call, a meeting, a calendar event) starts when
         its clock says, so what it follows is the calendar's doing */
      if (isFixedTitle(at.then, [...rulebook])) return false
      const [then, first] = k.split('\u0000')
      /* unanimous, as every learned dimension is: on no day did it go the other way */
      for (const starts of firstStart.values()) {
        const t = starts.get(then)
        const f = starts.get(first)
        if (t != null && f != null && t < f) return false
      }
      return true
    })
    .sort((a, b) => b[1].days.size - a[1].days.size || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  for (const [, at] of candidates) {
    const key = `${at.then.toLowerCase()} after ${at.first.toLowerCase()}`
    if (dismissed.includes(key)) continue
    if (orderHolding(at.then, rulebook)) continue
    const evidence = `on ${at.days.size} days these four weeks you did ${at.then} right after ${at.first}`
    return {
      key,
      evidence,
      support: at.days.size,
      pref: {
        kind: 'ordering',
        match: at.then,
        value: `after ${at.first}`,
        stated: evidence,
        spec: { t: 'if-then', when: `${at.first} is done`, then: at.then },
        source: 'observed',
      },
    }
  }
  return null
}

/** The ranked rule that already holds an area: one named for it, or one
    tagged with it ("the job first", tagged work). */
function rankHolding(area: string, tag: Tag | undefined, rulebook: readonly PrefPayload[]) {
  return rulebook.find(
    (p) =>
      p.kind === 'priority' &&
      (sameMatch(p.match, area) || (!!tag && p.spec?.t === 'priority' && p.spec.tag === tag))
  )
}

/** The ordering rule a task already has. */
function orderHolding(task: string, rulebook: readonly PrefPayload[]) {
  return rulebook.find((p) => p.kind === 'ordering' && sameMatch(p.match, task))
}

/** The standing rule that already covers an observed priority or order, or
    null when the observed one is still news. The offer reads this, and the
    tap reads it again: a rule the owner has stated since the offer (or a
    tap already kept) stands, and the observed one keeps nothing. */
export function observedCovered(
  pref: PrefPayload,
  rulebook: readonly PrefPayload[]
): PrefPayload | null {
  if (pref.kind === 'priority')
    return (
      rankHolding(pref.match, pref.spec?.t === 'priority' ? pref.spec.tag : undefined, rulebook) ??
      null
    )
  if (pref.kind === 'ordering') return orderHolding(pref.match, rulebook) ?? null
  return null
}

/** Where the owner lets MEW learn a pattern again: the memory console's
    section in Settings. */
const RELEARN_PLACE = `"Let me learn it" in Settings, under what I've picked up about you,`

/** The line after "leave it off" / "keep it loose" on a planner offer: what
    MEW does from here, and the one tap that brings the offer back. */
export function planDismissLine(pref: PrefPayload): string {
  return pref.kind === 'priority'
    ? `Okay — ${pref.match} stays off your priorities, and I'll leave it there. ${RELEARN_PLACE} brings the offer back.`
    : `Okay — ${pref.match} stays loose, placed wherever it fits best. ${RELEARN_PLACE} brings the offer back.`
}

/** The line after "let me learn it": the pattern is open to learn again, and
    what the owner sees next. */
export function relearnLine(match: string): string {
  return `Learning ${match} again: when what you do shows it, I'll offer it once more, and a tap keeps it.`
}

/** The one-tap offer for a planner pattern: the evidence, then the ask. */
export function planOfferPhrase(c: PlanCandidate): string {
  const ask =
    c.pref.kind === 'priority'
      ? `want me to keep ${c.pref.match} among your priorities?`
      : `want me to plan ${c.pref.match} ${c.pref.value} from now on?`
  return `${c.evidence[0].toUpperCase()}${c.evidence.slice(1)} — ${ask}`
}

/** A planner offer's payload back to the rule it keeps; null on anything
    that is not an observed priority or ordering, so a bad chip settles the
    offer and keeps nothing. */
export function parseObservedPref(raw: string): PrefPayload | null {
  try {
    const p = JSON.parse(raw) as PrefPayload
    if (!p || typeof p.match !== 'string' || !p.match.trim()) return null
    if (p.kind !== 'priority' && p.kind !== 'ordering') return null
    if (p.source !== 'observed' || typeof p.value !== 'string') return null
    return p
  } catch {
    return null
  }
}

/** The task-rule pass skips titles a standing rule already shapes. What MEW
    observed about order and priority shapes no block, so it never hides a
    task rule: those stay out of `covered`. */
export function taskRuleCovered(
  rules: readonly LearnedRule[],
  prefs: readonly PrefPayload[]
): string[] {
  return [
    ...rules.map((r) => r.match),
    ...prefs.filter((p) => p.source !== 'observed').map((p) => p.match),
  ]
}
