/* The week model — pure operations on blocks. The live week is the single
   source of truth; everything here is synchronous and side-effect free. */

import type { Block, Capture, ClearScope, PrefPayload, Tag } from './types'
import { DEFAULT_PLANNABLE_HOURS, type PlannableHours } from './types'
import { markOf } from './modelCopy'
import { flexOverride, parseTimeValue } from './prefs'
import { addDaysKey, fmtTime, fromDayKey, snapStart, uid, windowOf } from './time'

/** Background holds the clock, not the user — a different axis from
    optional (which holds no time at all). Undefined ⇒ focus. */
export function isBackground(b: Block): boolean {
  return b.attention === 'background'
}

/** All-day holds neither time nor you — a label on the day (#27). The ONE
    predicate every time-claim reader skips on: slot search, conflicts, load,
    live-now, rescue, nudges, insights. */
export function isAllDay(b: Block): boolean {
  return b.allDay === true
}

/** The all-day entries labelling `dayKey` — a multi-day span (dayKey …
    endDayKey, inclusive) labels every day it covers, not only its first.
    Rolled blocks stay out, same as blocksForDay. */
export function allDayOn(blocks: Block[], dayKey: string): Block[] {
  return blocks
    .filter(
      (b) =>
        isAllDay(b) &&
        b.status !== 'rolled' &&
        b.dayKey <= dayKey &&
        dayKey <= (b.endDayKey ?? b.dayKey)
    )
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.title.localeCompare(b.title))
}

/* The classic working day: close-the-loop (dayEndMin) and the load math read
   it. Placement reads the plannable hours instead (#22) — the evening exists. */
export const DAY_START = 8 * 60
export const DAY_END = 18 * 60 + 30
/** task 93: the span a place said with a part of the day lands inside ("add
    paperwork this afternoon"): the morning until 12:00, the afternoon 13:00
    to 17:00, as "block this afternoon" holds it. The evening starts where
    the owner's day says (#117). The parser's parts of the day (parse.ts
    PARTS) read the afternoon and the morning's end from here; its morning
    starts at 9:00, where a block said for "the morning" is laid, and this
    one at 0:00, since a placement inside the morning may start earlier. */
export const PART_SPAN = {
  morning: { from: 0, until: 12 * 60 },
  afternoon: { from: 13 * 60, until: 17 * 60 },
}
export const LOAD_SCALE_MIN = 10 * 60 // week-rail bars are % of a 10h day

export function blocksForDay(blocks: Block[], dayKey: string): Block[] {
  return blocks
    .filter((b) => b.dayKey === dayKey && b.status !== 'rolled')
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
}

export function duration(b: Block): number {
  return b.endMin - b.startMin
}

/** Deep work = a work block of an hour or more. Used for load math + realistic best.
    An all-day label is never deep work, whatever its span. */
export function isDeep(b: Block): boolean {
  return b.tag === 'work' && !isAllDay(b) && duration(b) >= 60
}

/** Day load by rail segment (health rides with private in the bars; legend stays work/private/rest). */
export function loadBySegment(
  blocks: Block[],
  dayKey: string
): { work: number; priv: number; rest: number } {
  const out = { work: 0, priv: 0, rest: 0 }
  for (const b of blocksForDay(blocks, dayKey)) {
    if (b.optional || isAllDay(b)) continue // tentative time and day labels aren't load
    const d = duration(b)
    if (b.tag === 'work') out.work += d
    else if (b.tag === 'rest') out.rest += d
    else out.priv += d
  }
  return out
}

export function plannedDeepMin(blocks: Block[], dayKey: string): number {
  return blocksForDay(blocks, dayKey)
    .filter((b) => isDeep(b) && b.status !== 'rolled' && !b.optional)
    .reduce((s, b) => s + duration(b), 0)
}

export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

export interface Rollup {
  plannedMin: number
  doneMin: number
  done: number
  open: number
  rolled: number
}

/** How much the matching blocks have eaten across `dayKeys` — real sums from
    the live week, never an estimate. Optional blocks hold no time and stay
    out, same as load math; so do all-day labels. */
export function rollup(blocks: Block[], dayKeys: string[], match: (b: Block) => boolean): Rollup {
  const days = new Set(dayKeys)
  const out: Rollup = { plannedMin: 0, doneMin: 0, done: 0, open: 0, rolled: 0 }
  for (const b of blocks) {
    if (!days.has(b.dayKey) || b.optional || isAllDay(b) || !match(b)) continue
    if (b.status === 'rolled') {
      out.rolled++
      continue // a rolled block's time moved with it — counting both doubles it
    }
    out.plannedMin += duration(b)
    if (b.status === 'done') {
      out.done++
      out.doneMin += duration(b)
    } else {
      out.open++
    }
  }
  return out
}

/** First free slot of `durationMin` on `dayKey` within [windowStart, windowEnd). */
/* Fixed-time blocks own their clock slot — interviews, calls, meetings, and
   anything from a connected calendar. Tasks are flexible: they can shift or
   end early; these can't. (Heuristic now; usage patterns can refine it.) */
const FIXED_WORDS =
  /\b(interview|call|meeting|meet|standup|stand-up|sync|1:1|one[- ]on[- ]one|demo|huddle|screening|onsite|panel|intro)\b/i
/* "interview prep" is OUR work about their meeting — a flexible task */
const PREP_WORDS =
  /\b(prep|prepare|preparation|practice|practise|debrief|notes|research|draft|write[- ]?up)\b/i
export function isFixedTime(b: Block, prefs: PrefPayload[] = []): boolean {
  if (b.external) return true
  return isFixedTitle(b.title, prefs)
}

/** isFixedTime by the title alone: what a finished block's history can say
    (a memory row keeps the title, not where the block came from). */
export function isFixedTitle(title: string, prefs: PrefPayload[] = []): boolean {
  /* the user's own rule outranks the word heuristic ("my syncs are movable") */
  const override = flexOverride(title, prefs)
  if (override) return override === 'fixed'
  if (PREP_WORDS.test(title)) return false
  return FIXED_WORDS.test(title)
}

/** Open, time-holding blocks overlapping [startMin,endMin) that day. Optional
    blocks are transparent — unless they're fixed-time (a tentative interview
    still matters). Background blocks are transparent unconditionally: they
    hold the clock, not the slot — meetings place straight over them. All-day
    labels hold no slot at all: MEW schedules straight through a holiday. */
export function conflictsWith(
  blocks: Block[],
  dayKey: string,
  startMin: number,
  endMin: number,
  excludeId?: string,
  prefs: PrefPayload[] = []
): Block[] {
  return blocksForDay(blocks, dayKey).filter(
    (b) =>
      b.id !== excludeId &&
      b.status === 'open' &&
      (!b.optional || isFixedTime(b, prefs)) &&
      !isBackground(b) &&
      !isAllDay(b) &&
      overlaps(b.startMin, b.endMin, startMin, endMin)
  )
}

/** #302: a block's busy span for candidate generation — EXTERNAL (calendar)
    meetings inflate by bufferMin on both sides so MEW's own placements keep a
    prep/decompress margin around them; everything else (fixed non-external,
    tasks) stays exact. bufferMin 0 ⇒ the exact span, byte-identical. One home
    for the inflation rule, shared by findFreeSlot, freeWindows and the line
    where an order gives way (plannerTerms' orderGivesWayNote). */
export function busySpan(b: Block, bufferMin: number): { startMin: number; endMin: number } {
  return bufferMin > 0 && b.external
    ? { startMin: b.startMin - bufferMin, endMin: b.endMin + bufferMin }
    : { startMin: b.startMin, endMin: b.endMin }
}

export function findFreeSlot(
  blocks: Block[],
  dayKey: string,
  durationMin: number,
  windowStart = DEFAULT_PLANNABLE_HOURS.startMin,
  windowEnd = DEFAULT_PLANNABLE_HOURS.endMin,
  /* #302: EXTERNAL meetings inflate by bufferMin (via busySpan) so an
     auto-slotted placement keeps clear of a meeting's edges; default 0 ⇒
     byte-identical. Inflate THEN sort — a left-inflated meeting can precede an
     earlier-starting neighbor, and the forward cursor needs true start order. */
  bufferMin = 0
): { startMin: number; endMin: number } | null {
  /* optional events don't hold time — except fixed-time ones (a tentative
     interview is still an interview; auto-placement keeps clear of it).
     background blocks don't hold the slot either: place right over them.
     all-day labels are transparent: people work on holidays */
  const day = blocksForDay(blocks, dayKey)
    .filter((b) => (!b.optional || isFixedTime(b)) && !isBackground(b) && !isAllDay(b))
    .map((b) => busySpan(b, bufferMin))
    .sort((a, b) => a.startMin - b.startMin)
  /* #22: every gap's start snaps to a human time (snapStart) — a quarter-hour
     cursor stays put, so already-round inputs land byte-identically */
  let cursor = windowStart
  for (const b of day) {
    if (b.endMin <= cursor) continue
    const fit = snapStart(cursor, Math.min(b.startMin, windowEnd) - durationMin)
    if (fit != null) return { startMin: fit, endMin: fit + durationMin }
    cursor = Math.max(cursor, b.endMin)
  }
  const fit = snapStart(cursor, windowEnd - durationMin)
  return fit == null ? null : { startMin: fit, endMin: fit + durationMin }
}

/** The soonest genuinely clear window of `durationMin`, scanning `todayKey`
    (from `fromMin`) forward up to `horizonDays` — the cross-day sibling of
    findFreeSlot, for a "next free slot" relocation (#335). Fixed and external
    blocks are obstacles it lands clear of (findFreeSlot's own law, buffer and
    all); background/optional blocks stay transparent. Returns the day-key +
    start, or null when nothing fits inside the horizon. Pure: pass the pool
    already minus the block being relocated so its own slot reads as free. */
export function nextFreeSlot(
  blocks: Block[],
  todayKey: string,
  fromMin: number,
  durationMin: number,
  horizonDays = 13,
  bufferMin = 0,
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS // #22: the owner's plannable day
): { dayKey: string; startMin: number } | null {
  for (let off = 0; off <= horizonDays; off++) {
    const key = addDaysKey(todayKey, off)
    const windowStart = off === 0 ? Math.max(hours.startMin, fromMin) : hours.startMin
    const slot = findFreeSlot(blocks, key, durationMin, windowStart, hours.endMin, bufferMin)
    if (slot) return { dayKey: key, startMin: slot.startMin }
  }
  return null
}

/** Context markers for one block, as the model sees them. 'calendar' =
    synced from a connected calendar (not MEW's to edit or remove). 'fixed' =
    the time owns its slot (schedule around it) — the block itself is still
    fully editable/removable. The two are different facts. */
export function contextMarkers(b: Block): string {
  /* an all-day entry reads as a day label, tag-neutral — its clock span is
     not a time it holds, so the model never has to explain one away (#27) */
  if (isAllDay(b)) {
    const parts = [b.endDayKey ? `all-day through ${b.endDayKey}` : 'all-day']
    if (b.external) parts.push('calendar')
    return parts.join(', ')
  }
  const parts = [b.tag as string]
  if (b.external) parts.push('calendar')
  else if (isFixedTime(b)) parts.push('fixed')
  if (b.optional) parts.push('optional')
  if (isBackground(b)) parts.push('background')
  if (b.due != null) parts.push(`due ${fmtTime(b.due)}`)
  if (b.status === 'done') parts.push('done')
  return parts.join(', ')
}

/** The when-where proposal: the first 30-min slot from now+15 today (9:00
    floor), scanning up to a week forward. One rule, one home — the engine's
    capture nudge, the chat accept, and the thread rail all read THIS. */
export function proposeCaptureSlot(
  blocks: Block[],
  todayKey: string,
  nowMin: number,
  /** the capture's stated length; the offer's slot holds all of it */
  durationMin = 30
): { dayKey: string; startMin: number } | null {
  for (let i = 0; i <= 6; i++) {
    const key = addDaysKey(todayKey, i)
    const windowStart = i === 0 ? Math.max(nowMin + 15, 9 * 60) : 9 * 60
    const slot = findFreeSlot(blocks, key, durationMin, windowStart)
    if (slot) return { dayKey: key, startMin: slot.startMin }
  }
  return null
}

/** The blocks that must yield when `target` is promoted to focus: every
    OTHER open focus-attention block on the day whose span overlaps the
    target's. Demoting exactly this set keeps at most one focus inside any
    overlapping cluster — the center stays deterministic now and later. */
export function overlappingFocus(blocks: Block[], target: Block): Block[] {
  return blocksForDay(blocks, target.dayKey).filter(
    (b) =>
      b.id !== target.id &&
      b.status === 'open' &&
      (b.attention ?? 'focus') === 'focus' &&
      !isAllDay(b) &&
      overlaps(b.startMin, b.endMin, target.startMin, target.endMin)
  )
}

/** Whether a block holds its time when MEW looks for room (freeWindows):
    an open block, unless it is optional and not fixed in time, a background
    block or an all-day one. A line that says the hours are full reads the
    same (tasks 83 and 237, plannerTerms' orderGivesWayNote). */
export function holdsTime(b: Block): boolean {
  return b.status === 'open' && (!b.optional || isFixedTime(b)) && !isBackground(b) && !isAllDay(b)
}

/** Every clear window within [fromMin, toMin) on the day — air that holds
    nothing busy. Busy = open blocks that hold time (optional ones only when
    fixed: a tentative interview is still an interview).

    #302: `bufferMin` (default 0) is the prep/decompress margin MEW keeps around
    EXTERNAL (calendar) meetings for its OWN placements — their busy spans
    inflate by bufferMin on both sides so a candidate never abuts a meeting's
    edge. Candidate generation ONLY: the events never move (their calendar copy,
    conflicts, and rendering read the exact spans elsewhere). Fixed non-external
    blocks keep exact spans — MEW still schedules around them, without a margin.
    Default 0 ⇒ every span is exact, byte-identical to before the seam. Inflate
    THEN sort: a left-inflated meeting can precede an earlier-starting neighbor,
    and the merge below needs true start order to close the gap correctly. */
export function freeWindows(
  blocks: Block[],
  dayKey: string,
  fromMin: number,
  toMin: number,
  bufferMin = 0
): { startMin: number; endMin: number }[] {
  const busy = blocksForDay(blocks, dayKey)
    .filter(holdsTime)
    .map((b) => busySpan(b, bufferMin))
    .sort((a, b) => a.startMin - b.startMin)
  const out: { startMin: number; endMin: number }[] = []
  let cursor = fromMin
  for (const b of busy) {
    if (b.endMin <= cursor) continue
    if (b.startMin > cursor) out.push({ startMin: cursor, endMin: Math.min(b.startMin, toMin) })
    cursor = Math.max(cursor, b.endMin)
    if (cursor >= toMin) break
  }
  if (cursor < toMin) out.push({ startMin: cursor, endMin: toMin })
  return out.filter((w) => w.endMin > w.startMin)
}

/** #302: the earliest junction on `dayKey` where two EXTERNAL (calendar)
    meetings sit ≤ bufferMin apart — too tight for MEW's buffer to fit a block
    between them. Returns the later meeting's start (the pivot the user goes
    straight into), or null when the buffer is off (0) or no pair is that tight.
    Pure observation only — external events never move. */
export function tightMeetingJunction(
  blocks: Block[],
  dayKey: string,
  bufferMin: number
): number | null {
  if (bufferMin <= 0) return null
  const ext = blocksForDay(blocks, dayKey)
    .filter((b) => b.status === 'open' && b.external && !isAllDay(b))
    .sort((a, b) => a.startMin - b.startMin)
  for (let i = 1; i < ext.length; i++) {
    if (ext[i].startMin - ext[i - 1].endMin <= bufferMin) return ext[i].startMin
  }
  return null
}

/** The first start a next-day search may take: the owner's hours, shared by
    the mover and the shift chip. */
export const nextDayStartMin = (hours: PlannableHours) => hours.startMin

/** Where a block moves when it has to give way: the next free slot at or
    after BOTH its original start and `fromMin` — never earlier in the day
    (an evening block must not teleport to 8:00 am), else tomorrow morning. */
export function nextSlotAfter(
  blocks: Block[],
  b: Block,
  fromMin: number,
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS // #22: the owner's plannable day
): { dayKey: string; startMin: number } | null {
  const from = Math.max(b.startMin, fromMin)
  const today = findFreeSlot(
    blocks.filter((x) => x.id !== b.id),
    b.dayKey,
    duration(b),
    from,
    hours.endMin
  )
  if (today) return { dayKey: b.dayKey, startMin: today.startMin }
  const tomorrow = addDaysKey(b.dayKey, 1)
  const slot = findFreeSlot(blocks, tomorrow, duration(b), nextDayStartMin(hours), hours.endMin)
  return slot ? { dayKey: tomorrow, startMin: slot.startMin } : null
}

export interface PlaceSpec {
  title: string
  tag: Tag
  dayKey: string
  startMin?: number
  endMin?: number
  durationMin?: number
  protected?: boolean
  estimateSource?: Block['estimateSource']
  attention?: Block['attention']
  due?: number
  /** Links a block to its recurring series; the rule it came from (#159). */
  recurringBlockId?: string
  rrule?: Block['rrule']
  /** MEW's own scaffolding (#123) */
  placedBy?: Block['placedBy']
  /** SEC 5b: a piece or a copy of a calendar's event keeps where its words came from */
  takenFrom?: string
  /** SEC 5d: a piece or a copy of a block whose title repeats an invite keeps that mark
      (outsideText.ts's keptMarks, wordsMark). Without one, place reads the title against
      the week. */
  titleFrom?: string
}

/** Place a block; when no explicit time, the first free slot wins. Returns null if the day is full. */
export function place(
  blocks: Block[],
  spec: PlaceSpec,
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS // #22: first-fit looks inside the plannable day
): Block | null {
  let startMin = spec.startMin
  let endMin = spec.endMin
  const dur = spec.durationMin ?? (startMin != null && endMin != null ? endMin - startMin : 60)
  if (startMin == null) {
    const slot = findFreeSlot(blocks, spec.dayKey, dur, hours.startMin, hours.endMin)
    if (!slot) return null
    startMin = slot.startMin
    endMin = slot.endMin
  }
  if (endMin == null) endMin = startMin + dur
  /* SEC 5d (task 222): a new block whose title repeats an invite in the week keeps
     that invite's mark, whoever chose the words (the model, the owner, a chip), so
     the model reads them quoted for as long as the block stands */
  const titleFrom =
    spec.takenFrom == null ? (spec.titleFrom ?? markOf(spec.title, blocks)) : undefined
  return {
    id: uid(),
    title: spec.title,
    tag: spec.tag,
    dayKey: spec.dayKey,
    startMin,
    endMin,
    protected: spec.protected ?? true,
    status: 'open',
    calendarRefs: [],
    estimateSource: spec.estimateSource ?? 'user',
    ...(spec.attention === 'background' ? { attention: 'background' as const } : {}),
    ...(spec.due != null ? { due: spec.due } : {}),
    ...(spec.recurringBlockId != null ? { recurringBlockId: spec.recurringBlockId } : {}),
    ...(spec.rrule != null ? { rrule: spec.rrule } : {}),
    ...(spec.placedBy ? { placedBy: spec.placedBy } : {}),
    ...(spec.takenFrom != null ? { takenFrom: spec.takenFrom } : {}),
    ...(titleFrom != null ? { titleFrom } : {}),
  }
}

export function complete(blocks: Block[], id: string, now: number): Block[] {
  return blocks.map((b) => (b.id === id ? { ...b, status: 'done' as const, completedAt: now } : b))
}

export function uncomplete(blocks: Block[], id: string): Block[] {
  return blocks.map((b) => {
    if (b.id !== id) return b
    const { completedAt: _drop, ...rest } = b
    return { ...rest, status: 'open' as const }
  })
}

/** The block as it stands on `toDayKey`. A shape's mark means a shape laid
    the piece on that day (task 245), so a block that changes day leaves the
    mark behind: on its new day it is the owner's. A move inside the day
    keeps it. */
export function onDay(b: Block, toDayKey: string): Block {
  if (!b.setBy || b.dayKey === toDayKey) return b
  const { setBy: _laid, ...kept } = b
  return kept
}

/** Graceful roll: original is kept (status 'rolled', linked), a fresh open block lands tomorrow. */
export function roll(
  blocks: Block[],
  id: string,
  toDayKey: string,
  toStartMin: number
): { blocks: Block[]; rolled: Block | null } {
  const src = blocks.find((b) => b.id === id)
  if (!src) return { blocks, rolled: null }
  const next: Block = {
    ...onDay(src, toDayKey),
    id: uid(),
    dayKey: toDayKey,
    startMin: toStartMin,
    endMin: toStartMin + duration(src),
    status: 'open',
    estimateSource: 'mew',
  }
  return {
    blocks: blocks
      .map((b) => (b.id === id ? { ...b, status: 'rolled' as const, rolledToId: next.id } : b))
      .concat(next),
    rolled: next,
  }
}

export function move(
  blocks: Block[],
  id: string,
  toDayKey: string,
  toStartMin: number,
  durationMin?: number // omitted → the move keeps the block's length
): Block[] {
  return blocks.map((b) =>
    b.id === id
      ? {
          ...onDay(b, toDayKey),
          dayKey: toDayKey,
          startMin: toStartMin,
          endMin: toStartMin + (durationMin ?? duration(b)),
        }
      : b
  )
}

/* Fuzzy title matching (#81) — pure, keyless. findByQuery keeps its exact →
   prefix → substring tiers; this token-overlap fallback fires ONLY when
   substring finds nothing, so "management sync" can reach "Management Team
   Monday" while existing matches never regress. */
const QUERY_STOP = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'for',
  'with',
  'on',
  'in',
  'at',
  'my',
  'me',
  'meeting',
  'sync',
  'call',
  'session',
  'chat',
  'time',
])
/** title/query → meaningful lowercase word tokens; stopwords dropped, but never
    to empty (an all-stopword query keeps its raw words so it still has signal). */
function queryTokens(s: string): string[] {
  const raw = s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const kept = raw.filter((w) => !QUERY_STOP.has(w))
  return kept.length ? kept : raw
}
/** Levenshtein edit distance — tokens are short, so the O(m·n) DP is cheap. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (!m || !n) return m || n
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[n]
}
/** token similarity in [0,1]: 1 = identical, high for a typo, ~0 for unrelated. */
function tokenSim(a: string, b: string): number {
  if (a === b) return 1
  const longer = Math.max(a.length, b.length)
  return longer ? 1 - editDistance(a, b) / longer : 0
}
/** Fuzzy score [0,1]: the fraction of query tokens that find a near-match
    (sim ≥ 0.8) in the title, weighted by closeness. Recall-oriented — naming
    one real word of a longer title ("management" → "Management Team Monday")
    scores high; unrelated words score ~0. */
function fuzzyScore(query: string, title: string): number {
  const q = queryTokens(query)
  const t = queryTokens(title.split('—')[0])
  if (!q.length || !t.length) return 0
  let acc = 0
  for (const qt of q) {
    let best = 0
    for (const tt of t) best = Math.max(best, tokenSim(qt, tt))
    if (best >= 0.8) acc += best
  }
  return acc / q.length
}
const FUZZY_MIN = 0.6 // confident-match floor
const FUZZY_TIE = 0.08 // two DIFFERENT blocks within this → ambiguous, don't guess

/** Find a block by title query: exact → prefix → substring, then a fuzzy
    token-overlap fallback (#81). A weak or ambiguous fuzzy match returns
    undefined so the caller asks rather than acting on the wrong block. */
export function findByQuery(blocks: Block[], query: string, todayKey: string): Block | undefined {
  const q = query.toLowerCase().trim()
  if (!q) return undefined
  /* "lunch" must find "Lunch", not "Order lunch": exact base title beats
     prefix beats substring, and a tighter (shorter) title beats a looser one */
  const rank = (b: Block): number => {
    const base = b.title.split('—')[0].trim().toLowerCase()
    if (base === q) return 0
    if (base.startsWith(q)) return 1
    return 2
  }
  const candidates = blocks
    .filter((b) => b.status !== 'rolled' && b.title.toLowerCase().includes(q))
    .sort((a, b) => {
      const ar = rank(a)
      const br = rank(b)
      if (ar !== br) return ar - br
      const ao = a.status === 'open' ? 0 : 1
      const bo = b.status === 'open' ? 0 : 1
      if (ao !== bo) return ao - bo
      const al = a.title.length
      const bl = b.title.length
      if (al !== bl) return al - bl
      const ad = Math.abs(a.dayKey.localeCompare(todayKey))
      const bd = Math.abs(b.dayKey.localeCompare(todayKey))
      return ad - bd || a.startMin - b.startMin
    })
  if (candidates.length) return candidates[0]

  /* substring found nothing → fuzzy fallback. Return the best ONLY if it clears
     the floor and isn't a near-tie with a DIFFERENT block; a weak/ambiguous
     score returns undefined, and the executor's "say it another way?" path
     keeps us from silently mutating the wrong block. */
  const scored = blocks
    .filter((b) => b.status !== 'rolled')
    .map((b) => ({ b, score: fuzzyScore(q, b.title) }))
    .filter((x) => x.score >= FUZZY_MIN)
    .sort((a, z) => {
      if (z.score !== a.score) return z.score - a.score
      const ao = a.b.status === 'open' ? 0 : 1
      const zo = z.b.status === 'open' ? 0 : 1
      if (ao !== zo) return ao - zo
      return a.b.title.length - z.b.title.length
    })
  if (!scored.length) return undefined
  if (
    scored.length > 1 &&
    scored[0].b.id !== scored[1].b.id &&
    scored[0].score - scored[1].score < FUZZY_TIE
  ) {
    return undefined // two plausible, different blocks — ask, don't guess
  }
  return scored[0].b
}

/** Every open block matching the query — for targeted removal ("drop both
    prod release blocks"). Same matching as findByQuery, minus the pick-one. */
export function findAllByQuery(blocks: Block[], query: string): Block[] {
  const q = query.toLowerCase().trim()
  if (!q) return []
  const substring = blocks.filter((b) => b.status === 'open' && b.title.toLowerCase().includes(q))
  if (substring.length) return substring
  /* substring missed → fuzzy fallback. This feeds execRemove's bulk delete, and
     a fuzzy match across SEVERAL different blocks is inherently a guess — so
     never return an ambiguous fuzzy spread (it would silently delete several
     blocks). Resolve to the single confident block, or nothing (caller then
     asks). Genuine bulk removal goes through the explicit substring tier above
     ("drop both prod release blocks"). (#81, #84 review) */
  const scored = blocks
    .filter((b) => b.status === 'open')
    .map((b) => ({ b, score: fuzzyScore(q, b.title) }))
    .filter((x) => x.score >= FUZZY_MIN)
    .sort((a, z) => z.score - a.score || a.b.title.length - z.b.title.length)
  if (!scored.length) return []
  if (
    scored.length > 1 &&
    scored[0].b.id !== scored[1].b.id &&
    scored[0].score - scored[1].score < FUZZY_TIE
  ) {
    return [] // ambiguous fuzzy spread — don't silently bulk-act on a guess
  }
  return [scored[0].b]
}

/** The outcome of resolving a precise edit/move/remove target (#334). `ok` is
    the one block to act on; `none` is nothing by that name; `ambiguous` carries
    the candidate set so the caller asks (offer_choices) rather than guessing. */
export type TargetResolution =
  { status: 'ok'; block: Block } | { status: 'none' } | { status: 'ambiguous'; candidates: Block[] }

/** Non-rolled blocks matching `query` at the single best title tier — exact base
    title → prefix → substring, NO fuzzy. Precise addressing must never widen to
    a fuzzy guess (that is how the transcript's rename hit the wrong block); the
    tiers mirror findByQuery so the two agree on what "matches". */
export function titleMatches(blocks: Block[], query: string): Block[] {
  const q = query.toLowerCase().trim()
  if (!q) return []
  const hits = blocks
    .filter((b) => b.status !== 'rolled' && b.title.toLowerCase().includes(q))
    .map((b) => {
      const base = b.title.split('—')[0].trim().toLowerCase()
      return { b, tier: base === q ? 0 : base.startsWith(q) ? 1 : 2 }
    })
  if (!hits.length) return []
  const best = Math.min(...hits.map((h) => h.tier))
  return hits.filter((h) => h.tier === best).map((h) => h.b)
}

/** Keep only the blocks on the SOONEST day present. A name shared across days
    ("gym" every weekday) then resolves to the next one, while several on the
    SAME day (the transcript's two evening blocks) stay a real ambiguity to ask
    about — cross-day proximity is a fair disambiguator, same-day is not. */
function soonestDay(blocks: Block[]): Block[] {
  if (blocks.length <= 1) return blocks
  const day = blocks.reduce((min, b) => (b.dayKey < min ? b.dayKey : min), blocks[0].dayKey)
  return blocks.filter((b) => b.dayKey === day)
}

/** Precise targeting (#334) — resolve a title query to exactly ONE block, or
    report the candidate set so the caller asks instead of silently picking one.

    The user's rule is "check name AND timestamp both": when `at` (a start minute)
    is given, name and time must BOTH match, which addresses exactly one block; a
    name that matches only at OTHER times comes back `ambiguous` with those
    matches, so the caller lists the real times rather than act on a time that
    isn't there. A bare name (no `at`) that matches several blocks on the soonest
    day is `ambiguous` too — the set is for offer_choices, never a guess.

    Only today-or-ahead blocks are targetable (a past block isn't what "the
    release" means now). A done block stays reachable when `includeDone` — a ✓
    block is still there, so an explicit edit/remove can name it (the mew guard
    lifts for named single-target intent); a bare name prefers the still-open
    block, so completing/moving skips finished ones unless nothing open matches. */
export function findTarget(
  blocks: Block[],
  query: string,
  todayKey: string,
  opts: { at?: number | null; includeDone?: boolean } = {}
): TargetResolution {
  const pool = titleMatches(blocks, query).filter(
    (b) => b.dayKey >= todayKey && (opts.includeDone || b.status !== 'done')
  )
  if (!pool.length) return { status: 'none' }

  if (opts.at != null) {
    const atHits = soonestDay(pool.filter((b) => b.startMin === opts.at))
    if (atHits.length === 1) return { status: 'ok', block: atHits[0] }
    if (atHits.length > 1) return { status: 'ambiguous', candidates: atHits }
    // the name matched, but not at that time — surface what's really there
    return { status: 'ambiguous', candidates: soonestDay(pool) }
  }

  // bare name: prefer the still-open target, then narrow to the soonest day
  const open = pool.filter((b) => b.status !== 'done')
  const scope = soonestDay(open.length ? open : pool)
  if (scope.length === 1) return { status: 'ok', block: scope[0] }
  return { status: 'ambiguous', candidates: scope }
}

export interface RemovalOpts {
  /** A clock start time ("22:30", "10am") pinning which of several same-named
      blocks to drop — resolved against the block's startMin, exact minute. */
  at?: string
  /** Remove every match, not just one — only when the user explicitly says
      "both/all/every" ("drop both prod release blocks"). */
  all?: boolean
  /** A day-key pin (#62): only blocks on this day are candidates. Lets a reply
      name one occurrence when the same title sits at the same time on several
      days ("remove the lunch on thursday at 12:00"). */
  day?: string
}

/** Resolve which open, ahead blocks a removal actually touches — pure, so the
    caller mutates only what was unambiguously identified. Removing a block the
    user didn't name is silent data loss, so when several share a title and
    nothing singles one out, this REPORTS the candidates instead of guessing
    (caller asks). `at` pins by start minute (cross-midnight is irrelevant —
    only the start enters the match); `all` keeps every match. */
export function resolveRemoval(
  blocks: Block[],
  query: string,
  opts: RemovalOpts,
  todayKey: string
): { remove: Block[]; candidates: Block[] } {
  const matches = findAllByQuery(blocks, query).filter(
    (b) => b.dayKey >= todayKey && (opts.day == null || b.dayKey === opts.day)
  )
  if (matches.length <= 1) return { remove: matches, candidates: [] }

  const at = opts.at != null ? parseTimeValue(opts.at) : null
  if (at != null) {
    const pinned = matches.filter((b) => b.startMin === at)
    /* an `at` that hits nothing is a miss, not a license to drop all — report
       the matches so the caller can ask which one they meant */
    if (!pinned.length) return { remove: [], candidates: matches }
    /* #62: a time pins a start MINUTE, not a day. The same title at 12:00 on
       several days is several blocks the owner didn't single out, so ask
       (unless they said all). Removing them all was silent data loss. */
    const days = new Set(pinned.map((b) => b.dayKey))
    if (days.size > 1 && !opts.all) return { remove: [], candidates: pinned }
    return { remove: pinned, candidates: [] }
  }

  if (opts.all) return { remove: matches, candidates: [] }

  /* several matches, no pin, no explicit "all" → ask, never nuke */
  return { remove: [], candidates: matches }
}

/* ── one reading for the executor and the option preview ────────────────
   Where a placement lands is decided here, once, so the preview of an option
   and the executor that carries it out read the week the same way. */

/** #89: the block a plan place re-plans (moves) instead of twinning: an open,
    owned, foreground block already on that day with the place's exact base
    title (before any "—" qualifier, so "lunch" never collapses "order lunch").
    Generic pacing rests repeat freely, and a background hold claims no slot. */
export function replanTarget(
  blocks: Block[],
  place: { title: string; tag: Tag; background?: boolean },
  dayKey: string
): Block | undefined {
  if (place.background || place.tag === 'rest') return undefined
  const base = place.title.split('—')[0].trim().toLowerCase()
  return blocks.find(
    (b) =>
      b.dayKey === dayKey &&
      b.status === 'open' &&
      !isBackground(b) &&
      !b.external &&
      b.title.split('—')[0].trim().toLowerCase() === base
  )
}

/** Where a copy with no time lands on its own day (execDuplicate): the first
    free stretch inside the owner's hours, from a quarter hour past the clock
    today or from the owner's start on another day. */
export function copySlot(
  blocks: Block[],
  dayKey: string,
  durationMin: number,
  at: { todayKey: string; nowMin: number; hours: PlannableHours; bufferMin: number }
): { startMin: number; endMin: number } | null {
  const from = dayKey === at.todayKey ? at.nowMin + 15 : at.hours.startMin
  return findFreeSlot(blocks, dayKey, durationMin, from, at.hours.endMin, at.bufferMin)
}

/** Where "the next free slot" starts looking (a relative move's next_free):
    the clock rounded up to five minutes, plus a quarter hour. */
export function nextFreeStartMin(nowMin: number): number {
  return Math.ceil(nowMin / 5) * 5 + 15
}

/* ── clear: the broom's reach ─────────────────────────────────────────────
   One rule for what "clear today / tomorrow / this week / everything" sweeps,
   shared by the executor (execClear) and the option preview, so the picture of
   a clear chip and the clear itself read the week one way. */

/** Whether `b` sits on a day the clear scope covers, counted from `todayKey`:
    today, tomorrow, the rest of this week (to Sunday), or today on. Open or
    done is decided on top of this. */
export function inClearDays(
  b: Pick<Block, 'dayKey' | 'startMin'>,
  scope: ClearScope | undefined,
  todayKey: string
): boolean {
  switch (scope) {
    case 'morning':
    case 'afternoon':
      return b.dayKey === todayKey && windowOf(b.startMin) === scope
    case 'today':
      return b.dayKey === todayKey
    case 'tomorrow':
      return b.dayKey === addDaysKey(todayKey, 1)
    case 'week': {
      const weekEnd = addDaysKey(todayKey, 6 - ((fromDayKey(todayKey).getDay() + 6) % 7))
      return b.dayKey >= todayKey && b.dayKey <= weekEnd
    }
    default:
      return b.dayKey >= todayKey
  }
}

/** The blocks a clear removes: open, MEW's own (a synced calendar event stays),
    on the scope's days. Done blocks stay; the executor offers them separately. */
export function clearSweep(
  blocks: Block[],
  scope: ClearScope | undefined,
  todayKey: string
): Block[] {
  return blocks.filter((b) => b.status === 'open' && !b.external && inClearDays(b, scope, todayKey))
}

/* ── merge (#74): adjacent same-tag blocks become one ───────────────────
   "merge my two deck blocks" names blocks by title; the parts are the matches
   on ONE day (never across days). The run keeps its first block — its id grows
   to span every part — and the rest go. A merge joins open, one-off parts of
   one block and one tag, as the owner asked (PLANNER 1c): a calendar part
   joins as MEW's own copy, and anything else in the span (a fixed call, a
   calendar event, another block, a done one) stays exactly where it is while
   the merged block runs over it, named. */

/** A block's own name for merging: its title before any "—" qualifier,
    lowercased, with the " (part N)" a split adds (#73) read as the same block
    (#121). Only that trailing suffix: "Part 2 planning" keeps its name. */
export function mergeName(b: Pick<Block, 'title'>): string {
  return b.title
    .split('—')[0]
    .trim()
    .replace(/\s+\(part \d+\)$/i, '')
    .toLowerCase()
}

export type MergeCandidates =
  | { status: 'ok'; dayKey: string; parts: Block[] }
  | { status: 'none' }
  /** one match on the day asked about (or on every day): nothing to join */
  | { status: 'single'; block: Block }

/** The blocks a merge ask names. `dayKey` pins the day; `at` pins the run's
    first block (the run is then that block and the next match after it that
    day). With neither, the run is every match on the soonest day (today on)
    that has at least two. Done and calendar matches are included on purpose,
    so mergeRun can say why they don't merge rather than skip them silently. */
export function mergeCandidates(
  blocks: Block[],
  query: string,
  todayKey: string,
  opts: { dayKey?: string; at?: number | null } = {}
): MergeCandidates {
  /* a split's pieces come along with whatever the query names (#121): "deck
     polish" names "Deck polish" exactly, and its "Deck polish (part 2)" is the
     same block's other piece */
  const named = titleMatches(blocks, query)
  const names = new Set(named.map(mergeName))
  const pool = blocks
    .filter((b) => named.includes(b) || (b.status !== 'rolled' && names.has(mergeName(b))))
    .filter((b) => b.dayKey >= todayKey && !isAllDay(b))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
  if (!pool.length) return { status: 'none' }
  const onDay = (k: string) => pool.filter((b) => b.dayKey === k)
  if (opts.at != null) {
    const first = pool.find(
      (b) => b.startMin === opts.at && (opts.dayKey == null || b.dayKey === opts.dayKey)
    )
    if (!first) return { status: 'none' }
    const next = onDay(first.dayKey).find((b) => b.id !== first.id && b.startMin >= first.startMin)
    return next
      ? { status: 'ok', dayKey: first.dayKey, parts: [first, next] }
      : { status: 'single', block: first }
  }
  if (opts.dayKey != null) {
    const parts = onDay(opts.dayKey)
    if (!parts.length) return { status: 'none' }
    return parts.length === 1
      ? { status: 'single', block: parts[0] }
      : { status: 'ok', dayKey: opts.dayKey, parts }
  }
  const days = [...new Set(pool.map((b) => b.dayKey))]
  const day = days.find((k) => onDay(k).length >= 2)
  return day
    ? { status: 'ok', dayKey: day, parts: onDay(day) }
    : { status: 'single', block: pool[0] }
}

export type MergeRun =
  | {
      ok: true
      keep: Block
      removeIds: string[]
      startMin: number
      endMin: number
      /** the kept block as it becomes: the span, holding its time as firmly as
          its firmest part — protected if any part was, background only if every
          part was, and the earliest due. MEW's own block: a calendar part
          joins as MEW's own copy (PLANNER 1c) */
      merged: Block
      /** what holds time inside the span and stays where it is (PLANNER 1c:
          the owner's merge lands over it, and the reply names it) */
      over: Block[]
    }
  | {
      ok: false
      /** what stops it, in the order checked: the offending parts */
      reason: 'few' | 'days' | 'done' | 'series' | 'titles' | 'tags'
      parts: Block[]
    }

/** Can these blocks become one? Pure. The span runs from the earliest start to
    the latest end; the kept block is the earliest. The owner's merge lands as
    asked (PLANNER 1c, "land it, note it"): a calendar part joins as MEW's own
    copy, and whatever holds time between the parts stays where it is, named
    in `over`. Parts on other days, done or repeating parts, and parts of two
    different blocks or tags stay apart, and the reason says which. */
export function mergeRun(blocks: Block[], ids: string[]): MergeRun {
  const parts = blocks
    .filter((b) => ids.includes(b.id))
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
  const no = (reason: Exclude<MergeRun, { ok: true }>['reason'], offending: Block[]): MergeRun => ({
    ok: false,
    reason,
    parts: offending,
  })
  if (parts.length < 2) return no('few', parts)
  if (new Set(parts.map((b) => b.dayKey)).size > 1) return no('days', parts)
  const done = parts.filter((b) => b.status !== 'open')
  if (done.length) return no('done', done)
  const series = parts.filter((b) => b.recurringBlockId)
  if (series.length) return no('series', series)
  /* one block's parts, not two different blocks that share a word ("deck" matches
     "Deck polish" and "Deck review"): the merged block would keep only one name.
     A split's "(part N)" pieces are the same block (#121) */
  if (new Set(parts.map(mergeName)).size > 1) return no('titles', parts)
  if (new Set(parts.map((b) => b.tag)).size > 1) return no('tags', parts)
  const startMin = parts[0].startMin
  const endMin = Math.max(...parts.map((b) => b.endMin))
  /* every other block that holds time in the span stays where it is, and the
     merged block lands over it: done blocks included, all-day labels and
     background blocks aside (they hold no slot) */
  const partIds = new Set(parts.map((b) => b.id))
  const over = blocksForDay(blocks, parts[0].dayKey).filter(
    (b) =>
      !partIds.has(b.id) &&
      !isAllDay(b) &&
      !isBackground(b) &&
      b.startMin < endMin &&
      b.endMin > startMin
  )
  const keep = parts[0]
  const dues = parts.map((b) => b.due).filter((d): d is number => d != null)
  const {
    attention: _attention,
    due: _due,
    optional: _optional,
    external: _external,
    ...rest
  } = keep
  const merged: Block = {
    ...rest,
    startMin,
    endMin,
    protected: parts.some((b) => b.protected),
    ...(parts.every((b) => b.attention === 'background')
      ? { attention: 'background' as const }
      : keep.attention === 'focus'
        ? { attention: 'focus' as const }
        : {}),
    ...(dues.length ? { due: Math.min(...dues) } : {}),
    /* tentative only if every part was: one firm part holds the whole span */
    ...(parts.every((b) => b.optional) ? { optional: true } : {}),
    /* SEC 5b: a calendar's event merged as the owner's copy keeps where its words came from */
    ...(keep.external ? { takenFrom: keep.external.calId } : {}),
  }
  return {
    ok: true,
    keep,
    removeIds: parts.slice(1).map((b) => b.id),
    startMin,
    endMin,
    merged,
    over,
  }
}

/** Conversational referent resolution (#320) — turn a parse.ts sentinel
    ("@referent", "@next", "@after:lunch", "@before:standup", "@at:900") into a
    concrete block against the LIVE week. Pure and keyless-first: the SAME
    function serves the rules floor and any keyed turn, so a referent resolves
    identically on every path (no drift). A plain title (no "@") is passthrough
    — the caller resolves it with findByQuery as before. Nothing here reads the
    clock: the caller passes `nowMin` for "@next". */
export type ReferentResolution =
  | { status: 'passthrough' } // not a sentinel — resolve the query normally
  | { status: 'ok'; block: Block }
  | { status: 'none' } // a sentinel that matched nothing (ask which block)
  | { status: 'ambiguous'; candidates: Block[] } // several equally plausible (offer a pick)

export function resolveReferent(
  blocks: Block[],
  query: string,
  referentId: string | null,
  todayKey: string,
  nowMin: number
): ReferentResolution {
  if (!query.startsWith('@')) return { status: 'passthrough' }

  /* "@referent" — the session's last-touched block, by id. Gone (removed, or a
     new session) ⇒ none, so "move it" with no referent asks rather than guesses. */
  if (query === '@referent') {
    const b = referentId ? blocks.find((x) => x.id === referentId) : undefined
    return b ? { status: 'ok', block: b } : { status: 'none' }
  }

  const open = blocks.filter((b) => b.status === 'open')

  /* "@next" — the next open block from now: today at/after nowMin, else the
     earliest open block on the soonest future day. */
  if (query === '@next') {
    const ahead = open
      .filter((b) => b.dayKey > todayKey || (b.dayKey === todayKey && b.endMin > nowMin))
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
    return ahead.length ? { status: 'ok', block: ahead[0] } : { status: 'none' }
  }

  /* "@at:<min>" — the block starting at that clock time, soonest from today
     forward. Two at the same time on the same soonest day is a real ambiguity. */
  const atM = query.match(/^@at:(\d+)$/)
  if (atM) {
    const min = Number(atM[1])
    const hits = open
      .filter((b) => b.startMin === min && b.dayKey >= todayKey)
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.title.length - b.title.length)
    if (!hits.length) return { status: 'none' }
    if (hits.length > 1 && hits[0].dayKey === hits[1].dayKey)
      return { status: 'ambiguous', candidates: hits.filter((b) => b.dayKey === hits[0].dayKey) }
    return { status: 'ok', block: hits[0] }
  }

  /* "@after:<name>" / "@before:<name>" — adjacency to a named anchor, same day.
     The anchor is matched with the ordinary fuzzy matcher; adjacency is
     deterministic (the immediately next/previous open block by start). */
  const adjM = query.match(/^@(after|before):(.+)$/)
  if (adjM) {
    const anchor = findByQuery(blocks, adjM[2], todayKey)
    if (!anchor) return { status: 'none' }
    const sameDay = open.filter((b) => b.dayKey === anchor.dayKey && b.id !== anchor.id)
    if (adjM[1] === 'after') {
      const next = sameDay
        .filter((b) => b.startMin >= anchor.endMin)
        .sort((a, b) => a.startMin - b.startMin)[0]
      return next ? { status: 'ok', block: next } : { status: 'none' }
    }
    const prev = sameDay
      .filter((b) => b.endMin <= anchor.startMin)
      .sort((a, b) => b.startMin - a.startMin)[0]
    return prev ? { status: 'ok', block: prev } : { status: 'none' }
  }

  return { status: 'none' }
}

/** Every open block in the same recurring series as `target` (#159) — for a
    "remove all gym sessions" sweep. Matches on recurringBlockId, so deleting
    the series leaves nothing orphaned; a one-off block (no id) returns just
    itself. Open-only and ahead-agnostic: the caller decides the time horizon. */
export function seriesOf(blocks: Block[], target: Block): Block[] {
  if (!target.recurringBlockId) return [target]
  return blocks.filter((b) => b.status === 'open' && b.recurringBlockId === target.recurringBlockId)
}

/** Where a block sits in its recurring series (#343) — the target-resolution
    read the store makes right after findTarget lands a block, so it knows a
    scope choice (just this one / this & following / the whole series) is even
    worth surfacing. Null for a one-off (no recurringBlockId). `count` is the
    OPEN occurrences the series still holds (this one included), `position` is
    where the block falls among them ('only' when it stands alone) — the store
    offers the three chips only when count > 1, since with a single occurrence
    the three answers collapse to one. Pure; open-only, mirroring seriesOf. */
export interface SeriesMembership {
  recurringBlockId: string
  position: 'first' | 'middle' | 'last' | 'only'
  count: number
}

export function seriesMembership(blocks: Block[], block: Block): SeriesMembership | null {
  if (!block.recurringBlockId) return null
  const members = seriesOf(blocks, block).sort(
    (a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin
  )
  const count = members.length
  if (count <= 1) return { recurringBlockId: block.recurringBlockId, position: 'only', count }
  const idx = members.findIndex((b) => b.id === block.id)
  const position = idx <= 0 ? 'first' : idx === count - 1 ? 'last' : 'middle'
  return { recurringBlockId: block.recurringBlockId, position, count }
}

/** All of the day's non-rest items are done → the day is clear, rest is earned.
    A holiday label is not an item: it never holds a day open, and neither does
    the scaffolding MEW placed itself (a seeded meal, a pacing breather: #123). */
export function dayClear(blocks: Block[], dayKey: string): boolean {
  const day = blocksForDay(blocks, dayKey).filter(
    (b) => b.tag !== 'rest' && !b.optional && !isAllDay(b) && !b.placedBy
  )
  return day.length > 0 && day.every((b) => b.status === 'done')
}

/** The day's unfinished items: the owner's own open blocks. MEW's scaffolding
    (a seeded lunch) is never "not done" work to close the loop on or carry. */
export function openItems(blocks: Block[], dayKey: string): Block[] {
  return blocksForDay(blocks, dayKey).filter(
    (b) => b.status === 'open' && b.tag !== 'rest' && !b.optional && !isAllDay(b) && !b.placedBy
  )
}

/** The working day ends at the later of 18:30 and the last non-rest block. */
export function dayEndMin(blocks: Block[], dayKey: string): number {
  const day = blocksForDay(blocks, dayKey).filter((b) => b.tag !== 'rest' && !isAllDay(b))
  return Math.max(DAY_END, ...day.map((b) => b.endMin))
}

/* ── loose threads — everything alive that isn't the current focus ────── */

export interface LooseThreads {
  /** background blocks actually started and inside their window right now */
  running: Block[]
  /** the owner's own focus commitments whose window passed today without completion */
  slipped: Block[]
  /** interrupt follow-ups: open blocks some rolled block points at (rolledToId) */
  paused: Block[]
  /** captured intentions that never got a time */
  unplaced: Capture[]
}

/** A pure derived query — nothing here is persisted, so it can never go
    stale. Optional invites never slip (they hold no commitment), nor does the
    scaffolding MEW placed itself (a seeded meal, a pacing breather: #123) —
    the rail is the owner's own loose ends, never MEW's. The groups may overlap
    by design: membership is per-definition, not a partition. */
export function looseThreads(
  blocks: Block[],
  captures: Capture[],
  todayKey: string,
  nowMin: number
): LooseThreads {
  const day = blocksForDay(blocks, todayKey)
  const running = day.filter(
    (b) =>
      b.status === 'open' &&
      isBackground(b) &&
      b.startedAt != null &&
      b.startMin <= nowMin &&
      nowMin < b.endMin
  )
  const slipped = day.filter(
    (b) =>
      b.status === 'open' &&
      !isBackground(b) &&
      !b.optional &&
      !isAllDay(b) &&
      !b.placedBy &&
      b.endMin < nowMin
  )
  const rolledTargets = new Set(blocks.map((b) => b.rolledToId).filter((id): id is string => !!id))
  const paused = blocks.filter((b) => b.status === 'open' && rolledTargets.has(b.id))
  const unplaced = captures.filter((c) => c.status === 'open')
  return { running, slipped, paused, unplaced }
}
