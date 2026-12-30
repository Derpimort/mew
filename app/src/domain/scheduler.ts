/* The proactive scheduler's scoring oracle (#80, per docs/spikes/scheduling.md).
   Pure + keyless: given an item and the live week, enumerate candidate slots in
   the REAL free gaps — never overlapping, never over fixed/external blocks,
   ending by a due deadline — and SCORE each in [0,1] by time-of-day fit, rest
   spacing, and stored preferences. The suggest_slots tool (slice 2) hands these
   to the model, which picks; the hard gate makes a bad pick impossible.

   Slice 1 of #80 is this scorer + its tests. The suggest_slots tool, the
   execPlan/execMove rewire to consult it, and rest-block auto-insertion are
   slice 2 — see the ADR's impl plan. */
import type { Block, PrefPayload, Tag, TimeWindow } from './types'
import { DEFAULT_PLANNABLE_HOURS, type PlannableHours } from './types'
import { addDaysKey, fmtTime, roundness, snapStart, START_GRID_MIN } from './time'
import type { PlacementNote } from './preview'
import { spanText } from './ledger'
import {
  anchorTerm,
  budgetTerm,
  flexTerm,
  followOrder,
  outranks,
  plannerTermsFor,
  rankFor,
} from './plannerTerms'
import { mealAdjacencyPenalty, mealClassOf, mealWindowFor, type MealWindow } from './sustenance'
import { flexOverride, matchesPref, parseTimeValue } from './prefs'
import {
  blocksForDay,
  conflictsWith,
  DAY_END,
  DAY_START,
  duration,
  findFreeSlot,
  freeWindows,
  isAllDay,
  isBackground,
  isFixedTime,
  move,
} from './week'

export type { TimeWindow }

export interface SlotQuery {
  title: string
  tag: Tag
  durationMin: number
  /** must END by this minute-of-day today (a same-day deadline); omit = none */
  due?: number
  /** soft time-of-day preference; omit = inferred from tag */
  window?: TimeWindow
  /** #328: the window is FIRM — a confirmed rule (or an explicit ask) chose it,
      so off-window candidates collapse like the meal seam, not a 0.25 nudge.
      Absent/false ⇒ the window stays the soft `timeOfDayScore` term (today's
      behavior, byte-identical). Ignored when `window` is unset. */
  windowFirm?: boolean
}

export interface SlotCandidate {
  dayKey: string
  startMin: number
  endMin: number
  /** [0,1], higher is better — only conflict-free candidates ever appear */
  score: number
  /** human-readable reason, for the model to reason over and for transparency */
  why: string
  /** PLANNER 5: what a planner rule says about this slot (off the anchor's
      tolerance, outside the flex window, past the work stop, past a weekly
      cap); present only when one does */
  notes?: PlacementNote[]
  /** PLANNER 8: the block this slot follows by the owner's "X after Y" rule,
      on the one slot that keeps that order (the first after Y ends) */
  after?: string
}

export interface ScoreWeights {
  timeOfDay: number
  rest: number
  preference: number
}

const DEFAULT_WEIGHTS: ScoreWeights = { timeOfDay: 0.4, rest: 0.35, preference: 0.25 }
/** continuous-work minutes beyond which a back-to-back placement is penalised (#79) */
const REST_RUN_CAP = 90
const STEP = 30
const MORNING_END = 12 * 60
const AFTERNOON_END = 17 * 60

/** exported for the scenario engine's stated-window rule (#292) — one home for the band edges */
export function windowOf(startMin: number): TimeWindow {
  if (startMin < MORNING_END) return 'morning'
  if (startMin < AFTERNOON_END) return 'afternoon'
  return 'evening'
}
/** the query's preferred window, or a tag default (deep work → mornings) */
function preferredWindow(q: SlotQuery): TimeWindow | null {
  return q.window ?? (q.tag === 'work' ? 'morning' : null)
}

/** Non-overlapping candidate placements in the real free gaps, today (from
    `nowMin`) through +horizonDays. Each gap offers its leftmost (tight-pack)
    start plus a clock-aligned :00/:30 grid, so the scorer can honour a
    time-of-day or a "gym → 07:00" preference. Hard gate: duration must fit, and
    a `due` deadline (must END by) confines candidates to today. `freeWindows`
    already excludes fixed, external, optional and background blocks, so a
    candidate can never overlap. */
/** The earliest start the slot oracle offers on a day: today from the clock
    (never before the owner's start), any other day from the owner's start.
    The option preview draws a slot-picked landing from here too. */
export function oracleFloorMin(isToday: boolean, nowMin: number, dayStartMin: number): number {
  return isToday ? Math.max(dayStartMin, nowMin) : dayStartMin
}

export function candidateSlots(
  blocks: Block[],
  q: SlotQuery,
  todayKey: string,
  nowMin: number,
  horizonDays = 7,
  /* #22: the plannable day's end (the evening exists); the meal seam may
     widen it for a dinner window that runs later */
  dayEndMin: number = DEFAULT_PLANNABLE_HOURS.endMin,
  /* #302: forwarded to freeWindows so candidates keep MEW's meeting buffer;
     default 0 ⇒ unchanged (the seam lives in freeWindows) */
  bufferMin = 0,
  /* #22: the plannable day's start — 08:00 by default, byte-identical */
  dayStartMin: number = DEFAULT_PLANNABLE_HOURS.startMin
): { dayKey: string; startMin: number; endMin: number }[] {
  const out: { dayKey: string; startMin: number; endMin: number }[] = []
  const lastDay = q.due != null ? 0 : horizonDays // a same-day due confines to today
  for (let d = 0; d <= lastDay; d++) {
    const day = addDaysKey(todayKey, d)
    const from = oracleFloorMin(d === 0, nowMin, dayStartMin)
    for (const w of freeWindows(blocks, day, from, dayEndMin, bufferMin)) {
      const starts = new Set<number>()
      /* tight pack, at a human start (#22): a quarter-hour stays put; a ragged
         anchor (now, an odd block end) moves on to :00/:30, :15/:45, or the
         5-minute grid — the first that still fits */
      const tight = snapStart(w.startMin, w.endMin - q.durationMin)
      if (tight != null) starts.add(tight)
      for (let s = Math.ceil(w.startMin / STEP) * STEP; s + q.durationMin <= w.endMin; s += STEP)
        starts.add(s)
      for (const startMin of [...starts].sort((a, b) => a - b)) {
        const endMin = startMin + q.durationMin
        if (q.due != null && endMin > q.due) continue // must end by the deadline
        out.push({ dayKey: day, startMin, endMin })
      }
    }
  }
  return out
}

/** spacing factor [0,1]: 1 = breathing room; lower when the slot sits
    back-to-back with adjacent work, worse when it extends a continuous run past
    the rest cap (#79). Rest blocks don't count as work to space around. */
function restScore(
  blocks: Block[],
  cand: { dayKey: string; startMin: number; endMin: number }
): number {
  const work = blocksForDay(blocks, cand.dayKey).filter(
    (b) => b.status === 'open' && !isBackground(b) && b.tag !== 'rest' && !isAllDay(b)
  )
  const before = work
    .filter((b) => b.endMin <= cand.startMin)
    .sort((a, b) => b.endMin - a.endMin)[0]
  const after = work
    .filter((b) => b.startMin >= cand.endMin)
    .sort((a, b) => a.startMin - b.startMin)[0]
  let score = 1
  if (before && before.endMin === cand.startMin) {
    const runLen = cand.endMin - before.startMin
    score -= runLen > REST_RUN_CAP ? 0.5 : 0.2
  }
  if (after && after.startMin === cand.endMin) score -= 0.2
  return Math.max(0, score)
}

/** parse a clock time out of a pref value ("starts 07:00" → 420); null if none */
function parseTime(value: string): number | null {
  const m = /(\d{1,2}):(\d{2})/.exec(value)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h >= 0 && h < 24 && min >= 0 && min < 60 ? h * 60 + min : null
}

/** preference factor [0,1]: a stored time-default rule ("gym → starts 07:00")
    rewards candidates near that time; no matching rule → neutral (no signal). */
function prefScore(q: SlotQuery, startMin: number, prefs: PrefPayload[]): number {
  const title = q.title.toLowerCase()
  const rule = prefs.find((p) => p.kind === 'time-default' && title.includes(p.match.toLowerCase()))
  const want = rule ? parseTime(rule.value) : null
  if (want == null) return 0.5
  return Math.max(0, 1 - Math.abs(startMin - want) / 120) // full at the time, fading over 2h
}

function timeOfDayScore(q: SlotQuery, startMin: number): number {
  const want = preferredWindow(q)
  if (!want) return 0.5
  return windowOf(startMin) === want ? 1 : 0.4
}

/* ── firm time-of-day windows ──────────────────────────────────────────
   Two seams collapse an off-window candidate to near-zero (listed, so a packed
   day can still force one and the reply names the time, but never silently
   preferred): the circadian meal anchors (#298 — a meal-titled query with no
   stated window) and a CONFIRMED-rule window (#328 — `q.windowFirm`). Both are
   HARD preferences, not the 0.25 nudge; a soft tag default / stated-but-unfirm
   window keeps the plain `timeOfDayScore` term. */
const OFF_WINDOW = 0.05

/* #22: past the classic working day (DAY_END) a candidate EXISTS but ranks
   low. Under the default weights an in-day candidate never scores below 0.265
   (tod 0.4 · rest 0.3 · pref 0) and a damped late one never above 0.237
   (0.675 × 0.35), so whenever the day still has room inside 08:00–18:30 the
   pick stays byte-identical. The evening leads when the ask names it (window
   'evening' — "tonight", "after dinner"), a remembered rule points there, or a
   meal window anchors it (the meal seam scores on its own terms). */
const LATE_DAMP = 0.35

/** in-window = the whole meal fits inside one of its windows */
function inMealWindow(
  wins: readonly MealWindow[],
  c: { startMin: number; endMin: number }
): boolean {
  return wins.some((w) => c.startMin >= w.startMin && c.endMin <= w.endMin)
}

/** off-window time-of-day fit fades with distance from the nearest window,
    so a forced off-window pick still lands close to mealtime, not at 9:00 */
function mealTimeScore(wins: readonly MealWindow[], startMin: number): number {
  const dist = Math.min(
    ...wins.map((w) =>
      startMin < w.startMin ? w.startMin - startMin : Math.max(0, startMin - w.endMin)
    )
  )
  return Math.max(0, 0.4 * (1 - dist / 240))
}

/** Rank the conflict-free candidate slots for an item. Pure, deterministic,
    keyless (`brainLines` is optional future enrichment, unused in the floor).
    Highest score first; ties broken by the earlier slot. */
export function scoreSlots(
  blocks: Block[],
  q: SlotQuery,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[] = [],
  weights: ScoreWeights = DEFAULT_WEIGHTS,
  horizonDays = 7,
  /* #299: the scaffold hands its Settings-tuned window as the meal seam's
     base — a remembered pref still recenters it. Omitted (every other
     caller) ⇒ the circadian defaults: byte-identical to before the param. */
  mealBase?: readonly MealWindow[],
  /* #302: forwarded through candidateSlots to freeWindows so ranked candidates
     keep MEW's meeting buffer; default 0 ⇒ unchanged */
  bufferMin = 0,
  /* #22: the owner's plannable day — the candidate span, start to end */
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS
): SlotCandidate[] {
  /* #298: meal anchoring engages only on a meal-classified title with the
     `when` left open — a stated q.window outranks the class default, and a
     non-meal query takes byte-identical scoring to before the seam. */
  const meal = q.window == null ? mealClassOf(q.title) : null
  const mealWins = meal ? mealWindowFor(meal, prefs, mealBase) : null
  /* #328: a confirmed-rule window is firm here (the meal seam's twin). The two
     never overlap — meal anchoring only engages when q.window is unset, and a
     firm window sets q.window — so at most one collapse applies to a candidate. */
  const firmWindow = q.window != null && q.windowFirm === true
  const dayEnd = mealWins ? Math.max(hours.endMin, ...mealWins.map((w) => w.endMin)) : hours.endMin
  /* PLANNER 5: the owner's planner rules for this item (anchor, flex window,
     weekly budget, the work stop). Null when none speaks for it, and then every
     line below scores exactly as before the slice. */
  const terms = plannerTermsFor(q, prefs)
  /* the budget weighs a whole day the same, so each day reads its ledger once */
  const budgetByDay = new Map<string, ReturnType<typeof budgetTerm>>()
  const budgetOn = (dayKey: string) => {
    if (!terms?.budget) return null
    if (!budgetByDay.has(dayKey))
      budgetByDay.set(dayKey, budgetTerm(terms.budget, blocks, dayKey, q.durationMin))
    return budgetByDay.get(dayKey)!
  }
  const scored = candidateSlots(
    blocks,
    q,
    todayKey,
    nowMin,
    horizonDays,
    dayEnd,
    bufferMin,
    hours.startMin
  ).map((c): SlotCandidate => {
    const inWin = mealWins ? inMealWindow(mealWins, c) : false
    /* a flex window holds the start when no meal or firm window speaks */
    const flex = terms?.flex && !mealWins && !firmWindow ? flexTerm(terms.flex, c.startMin) : null
    const tod = mealWins
      ? inWin
        ? 1
        : mealTimeScore(mealWins, c.startMin)
      : flex?.inside
        ? 1
        : timeOfDayScore(q, c.startMin)
    const rest = restScore(blocks, c)
    const notes: PlacementNote[] = []
    /* an anchor generalises the time-default rule: full inside its
         tolerance, fading over two hours past it */
    const anchor = terms?.anchor ? anchorTerm(terms.anchor, c.dayKey, c.startMin) : null
    if (anchor?.note) notes.push(anchor.note)
    const pref = anchor ? anchor.score : prefScore(q, c.startMin, prefs)
    let score = weights.timeOfDay * tod + weights.rest * rest + weights.preference * pref
    const reasons: string[] = []
    if (meal && mealWins) {
      const adj = mealAdjacencyPenalty(meal, c.startMin, blocksForDay(blocks, c.dayKey))
      if (!inWin) score *= OFF_WINDOW
      score *= adj
      reasons.push(inWin ? `${meal} window fit` : `outside the usual ${meal} window`)
      if (adj < 1) reasons.push('close to another meal')
    } else if (firmWindow) {
      const hit = windowOf(c.startMin) === q.window
      if (!hit) score *= OFF_WINDOW
      reasons.push(hit ? `your usual ${q.window}` : `outside your usual ${q.window}`)
    } else if (flex) {
      if (flex.note) {
        score *= OFF_WINDOW
        notes.push(flex.note)
      }
      reasons.push(flex.inside ? 'inside your window' : 'outside your window')
    } else if (tod >= 1) {
      reasons.push(`${preferredWindow(q)} fit`)
    }
    /* the evening ranks low past the work stop the owner set (work only),
         else past the classic day's end; a flex window there holds its own */
    const lateAt = terms?.workStopMin ?? DAY_END
    if (!mealWins && !flex?.inside && c.endMin > lateAt && q.window !== 'evening' && pref <= 0.5)
      score *= LATE_DAMP
    if (terms?.workStopMin != null && c.endMin > terms.workStopMin)
      notes.push({
        kind: 'past-hours',
        text: `runs ${spanText(c.endMin - terms.workStopMin)} past your ${fmtTime(terms.workStopMin)} stop`,
        minutes: c.endMin - terms.workStopMin,
      })
    /* a weekly budget: past the cap scores down, a day behind its floor up */
    const budget = budgetOn(c.dayKey)
    if (budget) {
      score = Math.min(1, score * budget.factor)
      if (budget.note) notes.push(budget.note)
    }
    if (pref >= 1) reasons.push('matches your rule')
    if (rest >= 1) reasons.push('breathing room')
    else if (rest < 0.6) reasons.push('back-to-back')
    return {
      dayKey: c.dayKey,
      startMin: c.startMin,
      endMin: c.endMin,
      score: Number(score.toFixed(3)),
      why: reasons.length ? reasons.join(', ') : 'fits a free gap',
      ...(notes.length ? { notes } : {}),
    }
  })
  /* PLANNER 8: on a day that holds what the owner does first, the item goes
     into the first slot after it */
  return (terms?.order ? followOrder(scored, blocks, terms.order) : scored).sort(
    (a, b) =>
      b.score - a.score ||
      a.dayKey.localeCompare(b.dayKey) ||
      halfHourOf(a.startMin) - halfHourOf(b.startMin) ||
      roundness(a.startMin) - roundness(b.startMin) ||
      a.startMin - b.startMin
  )
}

/* #22 tie-break: among equal scores the earlier half-hour still wins, and
   inside one half-hour the rounder start does — :15 shares a bucket with the
   :30 after it and :45 with the :00 after it, so :00 beats :45, :30 beats :15,
   and a quarter beats any other 5-minute mark. Earliest-wins is otherwise kept. */
function halfHourOf(startMin: number): number {
  return Math.floor((startMin + 15) / 30)
}

/* ── rest insertion (#103) — the #80 follow-up ────────────────────────
   #80 made placement rest-AWARE (the REST_RUN_CAP scoring factor biases away
   from long back-to-back runs) but never INSERTS a rest. This pass closes the
   loop: after a plan/reshape, if a day holds a continuous committed-work run
   past the cap with no break, find a short pacing rest to sit inside it.

   Rationale, not a cadence: a long unbroken stretch erodes focus (Pomodoro;
   WHO ICD-11 burn-out QD85 is the *why* MEW protects rest) — NOT a literal
   90-min clock (the round number is popularised, not physiological). So the
   rest is short and UNPROTECTED: a later reshape can absorb it, never an
   orphaned-break duplicate. The executor (store) is the only mutation path —
   this pass just says where (or that it'd have to displace, so only offer). */

/** a short pacing rest stays absorbable: ≤20m so a reshape can dissolve it */
export const PACING_REST_MIN = 15
const PACING_REST_MAX = 20
/** below this a break isn't worth a block; mirrors dayShape's rest threshold */
const PACING_REST_FLOOR = 10
/** <15m of air doesn't break a run — same continuity notion as dayShape */
const RUN_GAP = 15

/** the committed work that forms a run: open, focus, non-rest, non-optional,
    never an all-day label — the same set the day's load and streak math trust. */
function committedWork(blocks: Block[], dayKey: string): Block[] {
  return blocksForDay(blocks, dayKey).filter(
    (b) =>
      b.status === 'open' && !b.optional && !isBackground(b) && b.tag !== 'rest' && !isAllDay(b)
  )
}

interface WorkRun {
  startMin: number
  endMin: number
}

/** Continuous committed-work runs: consecutive work blocks with <RUN_GAP of
    air between them, split by any real rest (≥floor) — a rest already breaks
    the run, so a day that's broken up yields only short runs and no insertion. */
function workRuns(blocks: Block[], dayKey: string): WorkRun[] {
  const day = blocksForDay(blocks, dayKey).filter(
    (b) => b.status === 'open' && !b.optional && !isBackground(b) && !isAllDay(b)
  )
  const runs: WorkRun[] = []
  let cur: WorkRun | null = null
  for (const b of day) {
    if (b.tag === 'rest') {
      if (b.endMin - b.startMin >= PACING_REST_FLOOR) cur = null // a real break ends the run
      continue
    }
    if (cur && b.startMin - cur.endMin < RUN_GAP) cur.endMin = Math.max(cur.endMin, b.endMin)
    else runs.push((cur = { startMin: b.startMin, endMin: b.endMin }))
  }
  return runs
}

export interface RestInsertion {
  dayKey: string
  /** where the pacing rest goes (place), or the run that needs one (suggest) */
  startMin: number
  endMin: number
  /** auto-place into a free seam, or only offer (inserting would displace work) */
  kind: 'place' | 'suggest'
  why: string
}

/** the next 5-minute mark at or after `min` — on-grid minutes stay put */
function gridUp(min: number): number {
  return Math.ceil(min / START_GRID_MIN) * START_GRID_MIN
}

/** The pacing-rest pass over one already-placed day. Pure + idempotent: returns
    at most one rest for the LONGEST over-cap run that has no break, and nothing
    once a rest sits inside that run (re-running a reshape can't stack rests).

    Prefer the natural seam — a free gap touching the run that fits the rest
    without moving anything (auto `place`). If the run is wall-to-wall so the
    only way in is to displace a committed block, `suggest` instead: MEW offers
    it in chat rather than seizing time. `freeWindows` already excludes fixed,
    external, optional and background blocks, so a placed rest never overlaps. */
export function restInsertion(
  blocks: Block[],
  dayKey: string,
  /** #116: the earliest a breather may start (today: now), so a pass never
      tucks a rest into time already gone; 0 for a day still ahead */
  fromMin = 0,
  /** the span this MEW-initiated pass seeks seams in: the owner's own-pass day
      (plannable.ts ownPassDay); absent ⇒ the classic day */
  day: PlannableHours = { startMin: DAY_START, endMin: DAY_END }
): RestInsertion | null {
  const work = committedWork(blocks, dayKey)
  if (!work.length) return null
  /* a run is the unbroken non-rest stretch (dayShape's notion: errands abutting
     work extend the same stretch), but only one ANCHORED BY WORK earns a rest —
     a long string of pure errands isn't the focus fatigue this paces. */
  const runs = workRuns(blocks, dayKey)
    .filter((r) => r.endMin - r.startMin > REST_RUN_CAP)
    .filter((r) => work.some((w) => w.startMin < r.endMin && w.endMin > r.startMin))
  if (!runs.length) return null
  // the longest over-cap run is the one most in need of a break
  const run = runs.sort((a, b) => b.endMin - b.startMin - (a.endMin - a.startMin))[0]

  const rests = blocksForDay(blocks, dayKey).filter((b) => b.tag === 'rest' && b.status === 'open')
  /* idempotent: any rest inside the run OR touching its edge (the breather we
     tuck right after a stretch sits at run.endMin) already paces it — re-running
     a reshape must never stack a second. Inclusive bounds make adjacency count. */
  const runEnd = gridUp(run.endMin) // #22: a breather after a ragged run starts on the grid
  if (rests.some((r) => r.startMin <= runEnd && r.endMin >= run.startMin)) return null

  /* candidate seams: free gaps from inside the run through the moment it ends —
     never before it (a breather ahead of the work breaks nothing). Leftmost
     first, so an internal split wins over the gap right after the stretch; a
     sliver only counts if it clears the floor. The run being continuous means
     internal gaps are <RUN_GAP, so the usual seam is the air just after it. */
  /* #22: a MEW-initiated pass — it seeks seams in the owner's own-pass day
     only (the classic day by default), so a wall-to-wall 8:00–18:30 stretch is
     still OFFERED a breather, never handed one in the evening unasked
     (placement on request reads plannable hours) */
  const fits = freeWindows(blocks, dayKey, day.startMin, day.endMin)
    .map((w) => ({ startMin: gridUp(w.startMin), endMin: w.endMin }))
    .filter((w) => w.startMin >= run.startMin && w.startMin <= runEnd && w.startMin >= fromMin)
    .filter((w) => w.endMin - w.startMin >= PACING_REST_FLOOR)
    .sort((a, b) => a.startMin - b.startMin)

  if (fits.length) {
    const seam = fits[0]
    const dur = Math.min(
      PACING_REST_MAX,
      Math.max(PACING_REST_FLOOR, PACING_REST_MIN),
      seam.endMin - seam.startMin
    )
    return {
      dayKey,
      startMin: seam.startMin,
      endMin: seam.startMin + dur,
      kind: 'place',
      why: 'a short breather inside a long stretch',
    }
  }
  /* a stretch that's already over needs no break now (#116) */
  if (run.endMin <= fromMin) return null
  // no seam — breaking the run means moving committed work, so only offer it
  return {
    dayKey,
    startMin: run.startMin,
    endMin: run.endMin,
    kind: 'suggest',
    why: 'a long unbroken stretch that needs a break',
  }
}

/* ── own-vs-own collision drift (#324) ─────────────────────────────────
   When the user lands new explicit-time work over their OWN FLEXIBLE blocks
   (meals, errands, unpinned work), those blocks are MEW's to move — so they
   drift clear in the SAME pass the work lands, and the reply names what moved.
   This is the placement-time sibling of #345's edit-time drift-offer: same
   principle (an explicit time is the user's judgment; the flexible side
   yields), resolved now instead of asked-after (the #102 place-then-offer).

   Never moved: EXTERNAL/FIXED blocks (a meeting is a fact — surfaced as an
   honest overlap note, not a drift) and PROTECTED `rest` blocks (the dedicated
   protect-rest flow owns sacred rest, with the opposite default — keep the
   rest, move the work; an unprotected pacing breather is absorbable and drifts
   like any flexible block). Task 105: a block moves only where its own rules
   hold (ownStarts): an anchor never moves (`held`, named); a meal re-anchors
   through the circadian scorer (#298/#323) inside its window, gap-respecting;
   every other flexible block takes the nearest LATER gap inside the owner's
   hours, its flex window, its float time and, for work, the work stop (the
   same later-only give-way rescue #286 uses, so evening work never teleports
   to the morning). A flexible block with nowhere clean inside its rules stays
   and is returned as `stuck` — the offer_choices fallback, never a silent
   overlap. Pure: the plan is computed here; the executor applies it. */

export interface FlexDrift {
  /** the own-flexible block that yields to the new work */
  block: Block
  toDayKey: string
  toStartMin: number
  toEndMin: number
  /** re-anchored through the circadian scorer (a meal) vs the nearest gap */
  viaScorer: boolean
}

export interface CollisionDrift {
  /** flexible blocks relocated to a clean slot — apply these, name them */
  drifts: FlexDrift[]
  /** external/fixed collisions — never moved, an honest overlap note */
  fixed: Block[]
  /** own-flexible blocks with no clean slot — the offer_choices fallback */
  stuck: Block[]
  /** PLANNER 5: own-flexible blocks the owner ranks above the new work — they
      keep their time, and the caller names why and offers the choice; present
      only when one does, so a week with no priorities reads as before */
  kept?: Block[]
  /** #122: protected rest the placement runs over — never moved here (the
      protect-rest flow owns sacred rest), but named in the reply */
  rests: Block[]
  /** task 105: own blocks an anchor rule holds at their usual time — never
      moved to clear anything; the caller names the overlap. Present only when
      one does */
  held?: Block[]
}

/** One range of starts, both ends included, in minutes from midnight. */
export interface StartRange {
  from: number
  to: number
}

/** The float rule a block fills: its own match, or one of its uses. */
function floatFor(title: string, prefs: readonly PrefPayload[]) {
  const p = prefs.find(
    (x) =>
      x.spec?.t === 'float' &&
      (matchesPref(title, x.match) || x.spec.uses.some((u) => matchesPref(title, u)))
  )
  return p?.spec?.t === 'float' ? p.spec : null
}

/** Task 105: where a block's own rules let it start, as ranges of starts for
    its length; 'held' when its rule keeps it where it is (an anchor: a block
    with a usual time is never moved to clear anything). A meal keeps to its
    windows; everything else keeps to the owner's hours, a flex rule's start
    window, a float's time, and work ends by the work stop. Empty = nowhere
    its rules allow. */
export function ownStarts(
  b: Pick<Block, 'title' | 'tag' | 'startMin' | 'endMin'>,
  prefs: readonly PrefPayload[] = [],
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS
): StartRange[] | 'held' {
  const len = b.endMin - b.startMin
  const terms = plannerTermsFor({ title: b.title, tag: b.tag }, prefs)
  if (terms?.anchor) return 'held'
  const meal = mealClassOf(b.title)
  let ranges: StartRange[] = meal
    ? mealWindowFor(meal, [...prefs]).map((w) => ({ from: w.startMin, to: w.endMin - len }))
    : [{ from: hours.startMin, to: hours.endMin - len }]
  const cut = (from: number, to: number) => {
    ranges = ranges.map((r) => ({ from: Math.max(r.from, from), to: Math.min(r.to, to) }))
  }
  if (terms?.flex) cut(terms.flex.spec.earliestStartMin, terms.flex.spec.latestStartMin)
  const float = floatFor(b.title, prefs)
  if (float) cut(float.startMin, float.endMin - len)
  if (terms?.workStopMin != null) cut(-Infinity, terms.workStopMin - len)
  return ranges.filter((r) => r.from <= r.to)
}

const inStarts = (ranges: readonly StartRange[], startMin: number) =>
  ranges.some((r) => startMin >= r.from && startMin <= r.to)

/** Task 105 (rule 5): the block's own rule that starting at `startMin` takes
    it away from, in owner words ("fitness is usually 5:45"), or null when the
    start keeps to it: a usual time (an anchor beyond its tolerance, or a
    standing time), a block the owner said stays where it is, a flex rule's
    start window, the float time, work past the work stop. A meal's window has
    its own note (the store's mealWindowNote), so a meal is left to it. */
export function ruleBentBy(
  b: Pick<Block, 'title' | 'tag' | 'startMin' | 'endMin'>,
  startMin: number,
  prefs: readonly PrefPayload[]
): string | null {
  if (mealClassOf(b.title)) return null
  const name = b.title.split('—')[0].trim()
  const len = b.endMin - b.startMin
  const terms = plannerTermsFor({ title: b.title, tag: b.tag }, prefs)
  if (terms?.anchor) {
    const { atMin, toleranceMin } = terms.anchor.spec
    return Math.abs(startMin - atMin) > toleranceMin ? `${name} is usually ${fmtTime(atMin)}` : null
  }
  const standing = prefs.find((p) => p.kind === 'time-default' && matchesPref(b.title, p.match))
  const usual = standing ? parseTimeValue(standing.value) : null
  if (usual != null) return startMin !== usual ? `${name} is usually ${fmtTime(usual)}` : null
  if (flexOverride(b.title, [...prefs]) === 'fixed') return `${name} stays where it is, as you said`
  if (terms?.flex) {
    const { earliestStartMin: from, latestStartMin: to } = terms.flex.spec
    if (startMin < from || startMin > to)
      return `${name} usually starts between ${fmtTime(from)} and ${fmtTime(to)}`
  }
  const float = floatFor(b.title, prefs)
  if (float && (startMin < float.startMin || startMin + len > float.endMin))
    return `${name} usually sits in ${fmtTime(float.startMin)}–${fmtTime(float.endMin)}`
  if (terms?.workStopMin != null && startMin + len > terms.workStopMin)
    return `work stops at ${fmtTime(terms.workStopMin)}`
  return null
}

/** The nearest conflict-free home for one flexible block yielding to `placed`,
    inside its own rules (`starts`, task 105). A meal re-anchors through the
    circadian scorer (same day — today's lunch is today's), landing at the best
    slot inside its window clear of the new work; every other flexible block
    takes the nearest later gap its rules allow, that day or the next. Null =
    nowhere clean inside its rules: it stays. */
function driftSlot(
  blocks: Block[],
  flex: Block,
  placed: Block,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[],
  starts: readonly StartRange[],
  hours: PlannableHours
): { dayKey: string; startMin: number; viaScorer: boolean } | null {
  if (!starts.length) return null
  if (mealClassOf(flex.title)) {
    const q: SlotQuery = { title: flex.title, tag: flex.tag, durationMin: duration(flex) }
    // free the meal's own slot, keep `placed` so candidates avoid the new work
    const best = scoreSlots(
      blocks.filter((b) => b.id !== flex.id),
      q,
      todayKey,
      nowMin,
      prefs,
      DEFAULT_WEIGHTS,
      7,
      undefined,
      0,
      hours
    ).find((c) => c.dayKey === placed.dayKey && inStarts(starts, c.startMin))
    return best ? { dayKey: best.dayKey, startMin: best.startMin, viaScorer: true } : null
  }
  const len = duration(flex)
  const others = blocks.filter((x) => x.id !== flex.id)
  /* the nearest later gap inside a range: the earliest free start from `from` */
  const firstFree = (dayKey: string, from: number) => {
    for (const r of starts) {
      if (r.to < from) continue
      const slot = findFreeSlot(others, dayKey, len, Math.max(r.from, from), r.to + len)
      if (slot) return slot.startMin
    }
    return null
  }
  const today = firstFree(flex.dayKey, Math.max(flex.startMin, placed.endMin))
  if (today != null) return { dayKey: flex.dayKey, startMin: today, viaScorer: false }
  const tomorrow = addDaysKey(flex.dayKey, 1)
  const next = firstFree(tomorrow, 9 * 60)
  return next != null ? { dayKey: tomorrow, startMin: next, viaScorer: false } : null
}

/** Resolve the collisions a newly-landed explicit block creates against the
    user's own flexible blocks (see the section note). `blocks` MUST already
    include `placed`. Deterministic; drifts chain in start order so each later
    move sees the earlier one's new slot (no re-collision between drifted
    blocks). A background hold shares the clock, not the slot — it clears
    nothing. A drag reads the owner's protected blocks as held
    (`holdProtected`, PLANNER 1b): they stay where they are, and the caller
    names them with the way back. PLANNER 5: rank decides who yields — a
    flexible block the owner ranks above the new work keeps its time (`kept`),
    so the reply says why and offers the choice. */
export function driftCollisions(
  blocks: Block[],
  placed: Block,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[] = [],
  holdProtected = false,
  /* #22: the owner's plannable day — a moved block stays inside it (task 105) */
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS
): CollisionDrift {
  const drifts: FlexDrift[] = []
  const fixed: Block[] = []
  const stuck: Block[] = []
  const kept: Block[] = []
  const rests: Block[] = []
  const held: Block[] = []
  if (isBackground(placed)) return { drifts, fixed, stuck, rests }
  const clash = conflictsWith(
    blocks,
    placed.dayKey,
    placed.startMin,
    placed.endMin,
    placed.id,
    prefs
  )
  let working = blocks
  const placedRank = rankFor(placed, prefs)
  for (const c of [...clash].sort((a, b) => a.startMin - b.startMin)) {
    if (isFixedTime(c, prefs)) {
      fixed.push(c) // external/fixed: a fact to schedule around, never moved
      continue
    }
    if (c.tag === 'rest' && c.protected) {
      rests.push(c) // sacred rest → protect-rest's to move, never here; named (#122)
      continue
    }
    if (holdProtected && c.protected) continue // held: it stays, the caller names it
    if (outranks(rankFor(c, prefs), placedRank)) {
      kept.push(c) // ranked above the new work: it keeps its time, the owner chooses
      continue
    }
    /* task 105: it moves only where its own rules hold; an anchor never moves */
    const starts = ownStarts(c, prefs, hours)
    if (starts === 'held') {
      held.push(c)
      continue
    }
    const slot = driftSlot(working, c, placed, todayKey, nowMin, prefs, starts, hours)
    if (!slot) {
      stuck.push(c)
      continue
    }
    drifts.push({
      block: c,
      toDayKey: slot.dayKey,
      toStartMin: slot.startMin,
      toEndMin: slot.startMin + duration(c),
      viaScorer: slot.viaScorer,
    })
    working = move(working, c.id, slot.dayKey, slot.startMin)
  }
  return {
    drifts,
    fixed,
    stuck,
    rests,
    ...(kept.length ? { kept } : {}),
    ...(held.length ? { held } : {}),
  }
}

/* ── direct-manipulation drop validity (#347) ──────────────────────────
   A drag/keyboard MOVE must never land a block OVER one MEW can't schedule
   around it: an external/fixed meeting (a fact — the "scheduled around, never
   over" law) or a block the owner has protected (held — a stray gesture never
   shoves it). Those are the reasons a drop bounces. Every OTHER conflict is an
   unprotected own-flexible neighbour, which yields through #324 drift on the
   commit — so it is NOT a blocker here. Pure; the store gates the commit on a
   non-empty result. A RESIZE grows in place and moves nothing, so it gates on
   the stricter week.conflictsWith instead (any occupied minute bounces it). */
export function moveBlockedBy(
  blocks: Block[],
  dayKey: string,
  startMin: number,
  endMin: number,
  movingId: string,
  prefs: PrefPayload[] = []
): Block[] {
  return conflictsWith(blocks, dayKey, startMin, endMin, movingId, prefs).filter(
    (b) => isFixedTime(b, prefs) || b.protected
  )
}
