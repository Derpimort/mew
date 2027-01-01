/* The mover (#324, task 105): where a block moved to make room may land, and
   the words and pictures of its way back. It rides the day planner's chunk
   (dayProposal.ts re-exports it), which hydrate loads with its other boot
   chunks; the store reaches it through that chunk alone (the guard in
   state/__tests__/lazy-first-use-guard.test.ts). Pure. */

import type { Block, ChatChoice, ChatMessage, PrefPayload } from './types'
import { DEFAULT_PLANNABLE_HOURS, type PlannableHours } from './types'
import { addDaysKey, dayWord, fmtTime, fromDayKey } from './time'
import { outranks, plannerTermsFor, rankFor } from './plannerTerms'
import { mealClassOf, mealWindowFor } from './sustenance'
import { flexOverride, matchesPref, parseTimeValue } from './prefs'
import {
  blocksForDay,
  conflictsWith,
  duration,
  findFreeSlot,
  isAllDay,
  isBackground,
  isFixedTime,
  move,
  nextDayStartMin,
  nextSlotAfter,
  onDay,
} from './week'
import { DEFAULT_WEIGHTS, scoreSlots, type SlotQuery } from './scheduler'
import { asPlannerPrefs } from './standing'
import { DAY_LOAD_GIVE, plannedWorkMin } from './insights'
import {
  ghostOf,
  previewOf,
  restoreGhosts,
  type GhostBlock,
  type GhostSpan,
  type PlacementNote,
} from './preview'
import { andList, dayLabel, notesText } from './placement'
import { withWhy } from './blockWhy'
import { dayInWords, fmtDowLong } from './time'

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
  /** task 105 round 1: the block's own rule the move bends, in owner words
      (ruleBentBy, the drag's reader), and the usual start it leaves when the
      rule is a usual time; present only when the move bends one */
  bent?: string
  offUsual?: number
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
  /** task 105: own blocks an anchor rule holds, wherever they sit — never
      moved to clear anything; the caller names the overlap (heldNote says
      where each sits). Present only when one does */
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
    its rules allow. The rules are read as the day proposal reads them
    (task 252): a standing time with a length and a weight is an anchor, on
    the days it stands on `day`. */
export function ownStarts(
  b: Pick<Block, 'title' | 'tag' | 'startMin' | 'endMin'>,
  prefs: readonly PrefPayload[] = [],
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS,
  day?: { dayKey: string; blocks: readonly Block[] }
): StartRange[] | 'held' {
  const len = b.endMin - b.startMin
  const terms = plannerTermsFor({ title: b.title, tag: b.tag }, asPlannerPrefs(prefs, day))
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

/** Task 105 round 1: a block's usual start, where the owner said it goes
    (an anchor's time, or a standing time-default), or null when it has none.
    A meal keeps to its window instead. The one reader the drag's ask, the
    mover's receipt and its order read. */
export function usualStartOf(
  b: Pick<Block, 'title' | 'tag'>,
  prefs: readonly PrefPayload[]
): number | null {
  if (mealClassOf(b.title)) return null
  const terms = plannerTermsFor({ title: b.title, tag: b.tag }, prefs)
  if (terms?.anchor) return terms.anchor.spec.atMin
  const standing = prefs.find((p) => p.kind === 'time-default' && matchesPref(b.title, p.match))
  return standing ? parseTimeValue(standing.value) : null
}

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
  const usual = usualStartOf(b, prefs)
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
  const next = firstFree(tomorrow, nextDayStartMin(hours))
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
  /* task 105 round 1: a block with no usual time moves before one with a
     usual time, so where one room would clear either, the block with no rule
     takes it and the usual time is kept; then in start order */
  const hasUsual = (b: Block) => (usualStartOf(b, prefs) != null ? 1 : 0)
  for (const c of [...clash].sort((a, b) => hasUsual(a) - hasUsual(b) || a.startMin - b.startMin)) {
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
    /* task 105: it moves only where its own rules hold; an anchor never moves.
       Task 252: a standing time is an anchor on the days it stands on, so it
       stays also under new work ranked above it: the time beats the rank, as
       it does in the day proposal */
    const starts = ownStarts(c, prefs, hours, { dayKey: c.dayKey, blocks: working })
    if (starts === 'held') {
      held.push(c)
      continue
    }
    const slot = driftSlot(working, c, placed, todayKey, nowMin, prefs, starts, hours)
    if (!slot) {
      stuck.push(c)
      continue
    }
    /* every bend is said (task 105 round 1): a usual time without weight
       is a default, so it may move, and the receipt names what it leaves */
    const bent = ruleBentBy(c, slot.startMin, prefs)
    const usual = bent ? usualStartOf(c, prefs) : null
    drifts.push({
      block: c,
      toDayKey: slot.dayKey,
      toStartMin: slot.startMin,
      toEndMin: slot.startMin + duration(c),
      viaScorer: slot.viaScorer,
      ...(bent ? { bent } : {}),
      ...(usual != null ? { offUsual: usual } : {}),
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

/* ── the way back (task 105): what the mover did, in words and ghosts ── */

const baseOf = (b: Pick<Block, 'title'>) => b.title.split('—')[0].trim()

/** driftReply's part for blocks an anchor holds (a block with a usual time
    is never moved to clear anything), each said as it sits (task 262): at its
    rule's time " — Lunch keeps its usual time, so it shares that time";
    anywhere else where it stays. Past the rule's room it is " — gym stays at
    10:00 (off its usual 9:00)", where and as a move's receipt says it (the
    receipt's own test, ruleBentBy, review Y1); inside that room " — fitness
    stays at 17:50, near its usual 17:45". The usual time is the anchor that
    held it, read as ownStarts reads it. */
export function heldNote(held: readonly Block[], prefs: readonly PrefPayload[]): string {
  if (!held.length) return ''
  const planner = asPlannerPrefs(prefs)
  const atUsual: string[] = []
  const elsewhere: string[] = []
  for (const b of held) {
    const anchor = plannerTermsFor({ title: b.title, tag: b.tag }, planner)?.anchor?.spec
    if (anchor?.atMin === b.startMin) {
      atUsual.push(baseOf(b))
      continue
    }
    const stays = `${baseOf(b)} stays at ${fmtTime(b.startMin)}`
    if (!anchor) {
      elsewhere.push(stays)
      continue
    }
    /* the receipt's test leaves a meal to its window's note, so a held meal
       is read against its anchor's room */
    const off = mealClassOf(b.title)
      ? Math.abs(b.startMin - anchor.atMin) > anchor.toleranceMin
      : ruleBentBy(b, b.startMin, prefs) != null
    elsewhere.push(
      off
        ? `${stays} (off its usual ${fmtTime(anchor.atMin)})`
        : `${stays}, near its usual ${fmtTime(anchor.atMin)}`
    )
  }
  const parts = [
    ...(atUsual.length
      ? [`${atUsual.join(' and ')} ${atUsual.length === 1 ? 'keeps its' : 'keep their'} usual time`]
      : []),
    ...elsewhere,
  ]
  return ` — ${everyOf(parts)}, so ${held.length === 1 ? 'it shares' : 'they share'} that time`
}

/** The drift receipt's moved rows and words. */
export function driftReplyWords(
  blocks: Block[],
  drifts: readonly FlexDrift[],
  placedBase: string,
  placedDay: string,
  todayKey: string
): { blocks: Block[]; driftedIds: string[]; note: string } {
  let next = blocks
  const driftedIds: string[] = []
  const moved: string[] = []
  for (const d of drifts) {
    next = move(next, d.block.id, d.toDayKey, d.toStartMin)
    driftedIds.push(d.block.id)
    const name = baseOf(d.block)
    const where = d.toDayKey === placedDay ? '' : `${dayInWords(d.toDayKey, todayKey)} `
    const bent = d.offUsual != null ? `off its usual ${fmtTime(d.offUsual)}` : (d.bent ?? '')
    const bend = bent ? ` (${bent})` : ''
    next = withWhy(next, d.block.id, {
      by: 'mew',
      act: 'moved',
      on: todayKey,
      cleared: placedBase,
      from: { day: d.block.dayKey, start: d.block.startMin },
      ...(bent ? { notes: [bent] } : {}),
    })
    moved.push(`${name} to ${where}${fmtTime(d.toStartMin)}${bend}`)
  }
  return {
    blocks: next,
    driftedIds,
    note: moved.length ? ` — moved ${moved.join(', ')} to clear ${placedBase}` : '',
  }
}

/** Why blocks ranked above the new work keep their time. */
export function keptLine(kept: Block[], placedBase: string): string {
  const names = kept.map(baseOf)
  const spans = kept.map((b) => `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`)
  const list = (xs: string[]) =>
    xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]
  return `${list(names)} ${kept.length === 1 ? 'comes' : 'come'} before ${placedBase} in your priorities, so ${kept.length === 1 ? 'it keeps' : 'they keep'} ${list(spans)}`
}

/** What moving block `id` to `to` would move out of its way, from the
    mover's own result over the moved week (`d`: the store's driftReply, the
    one function a typed time, a drag and a chip's tap run, rule 4), so a
    chip's preview names exactly what its tap moves. Each such block is a
    ghost that `clears` the moved one; the note names each move ("moves Q3
    deck to 18:00"). */
export function clearingOf(
  blocks: readonly Block[],
  d: { blocks: readonly Block[]; driftedIds: readonly string[] },
  id: string,
  to: GhostSpan,
  todayKey: string
): { ghosts: GhostBlock[]; note: PlacementNote | null } {
  const ghosts: GhostBlock[] = []
  const moves: string[] = []
  for (const did of d.driftedIds) {
    const was = blocks.find((b) => b.id === did)
    const now = d.blocks.find((b) => b.id === did)
    if (!was || !now) continue
    ghosts.push({ ...ghostOf('move', was, now), clears: id })
    const day =
      now.dayKey === to.dayKey
        ? ''
        : `${now.dayKey === todayKey ? 'today' : fmtDowLong(now.dayKey)} `
    moves.push(`${baseOf(was)} to ${day}${fmtTime(now.startMin)}`)
  }
  return {
    ghosts,
    note: moves.length ? { kind: 'moves', text: `moves ${andList(moves)}` } : null,
  }
}

/** Moves paired with what they cleared, each whole: "A to 9:00 for B, and
    B to 13:00 for C". */
function pairList(parts: readonly string[]): string {
  return parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`
}

/** Every name, in order: "report, review, team sync and gaming" (andList
    shortens past three; what shares a block's time is named whole). */
function everyOf(parts: readonly string[]): string {
  return parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/* task 170: the owner's own edits a way-back pick keeps, named for its
   receipt */
const KEPT: Record<string, string> = {
  title: 'its new name',
  tag: 'its tag',
  protected: 'its protection',
  due: 'its deadline',
  attention: 'its focus setting',
  optional: 'its tentative mark',
  recurringBlockId: 'its series',
  rrule: 'its series',
}

/* what the next sync writes over a linked block from its event beyond the
   slot (calendar/merge.ts mergePull) */
const SYNC_WRITES = ['title', 'optional'] as const

/** Task 170: what a way-back pick puts back (store.ts applyRestore), field
    by field, from the block as it stood (`restores`), as the change left it
    (`left`) and live: a field still as the change left it goes back, and one
    the owner changed since stays. So a merge's protection, deadline, focus
    and tentative mark go back with its slot, and a rename since stays.
    `since` names what stays for the receipt ('' when nothing does).
    A calendar copy the change took as MEW's own is linked again only while
    it holds the event's name and tentative mark: the next sync writes those
    over the block, so a copy the owner renamed stays MEW's own and the
    receipt says the calendar keeps the original. */
export function wayBack(
  live: readonly Block[],
  ghosts: readonly GhostBlock[]
): { back: Map<string, Block>; since: string } {
  const now = new Map(live.map((b) => [b.id, b]))
  const back = new Map<string, Block>()
  const kept = new Set<string>()
  const held: Block[] = []
  const field = (x: Block, k: string) =>
    JSON.stringify((x as unknown as Record<string, unknown>)[k])
  for (const g of ghosts) {
    const was = g.restores
    if (g.kind === 'add' || !was || !g.blockId) continue
    const cur = now.get(g.blockId) ?? was
    /* no `left`: a drift's ghost (a drift changes the slot alone), or an
       offer an older session left in chat. It reads as a change of slot and
       calendar link alone, and a shape's mark goes with the day (task 245) */
    const left: Block = g.left ?? {
      ...onDay(was, cur.dayKey),
      dayKey: cur.dayKey,
      startMin: cur.startMin,
      endMin: cur.endMin,
      external: cur.external,
    }
    const out: Record<string, unknown> = {}
    for (const k of new Set([...Object.keys(was), ...Object.keys(left), ...Object.keys(cur)])) {
      /* task 107: the reason goes back with the place, and is no edit */
      if (k === 'why') {
        if (was.why) out.why = was.why
        continue
      }
      const since = field(cur, k) !== field(left, k)
      const v = (since ? cur : was) as unknown as Record<string, unknown>
      if (v[k] !== undefined) out[k] = v[k]
      if (since && k !== 'tagBy' && field(cur, k) !== field(was, k)) kept.add(k)
    }
    const b = out as unknown as Block
    const relinks = !!b.external && !cur.external
    if (relinks && SYNC_WRITES.some((k) => (b[k] ?? false) !== (was[k] ?? false))) {
      /* SEC 5b (task 163): the copy stays MEW's own and keeps where its words came
         from as it does now: the invite's title still marked, the owner's new
         words not (outsideText.ts) */
      const { external: _link, ...rest } = b
      const own = cur.takenFrom != null ? { ...rest, takenFrom: cur.takenFrom } : rest
      back.set(g.blockId, own)
      held.push(own)
    } else back.set(g.blockId, b)
  }
  const words = [...new Set([...kept].map((k) => KEPT[k] ?? 'your other edits'))]
  const one = held.length === 1
  const own = held.length
    ? ` ${andList(held.map(baseOf))} ${one ? 'stays' : 'stay'} MEW's own ${one ? 'copy' : 'copies'} with your edits, and your calendar keeps the original${one ? '' : 's'}.`
    : ''
  return {
    back,
    since: words.length ? ` Your changes since stay: ${andList(words)}.${own}` : own,
  }
}

/** The way back after a receipt that moved blocks to make room: its line,
    its chip and the restore ghosts that draw it. `was` holds each moved
    block as it stood before the act; `blocks` is the week now. The new
    blocks stay where they were asked, so the line says what then shares
    their time; `tail` is that sentence alone, for a drag's receipt that
    already names the moves. `movedFor` names the new block whose landing
    moved a block, when an act placed several (a braindump), so each move is
    paired with what it cleared. Null when nothing the act moved is still
    moved. */
export function driftBackOffer(
  was: Iterable<Block>,
  blocks: readonly Block[],
  placedIds: readonly string[],
  todayKey: string,
  movedFor: (id: string) => string | undefined = () => undefined
): { body: string; tail: string; label: string; reply: string; ghosts: GhostBlock[] } | null {
  const placed = placedIds
    .map((id) => blocks.find((b) => b.id === id))
    .filter((b): b is Block => b != null)
  const moved = [...was]
    .map((old) => [old, blocks.find((b) => b.id === old.id)] as const)
    .filter(
      (pair): pair is readonly [Block, Block] =>
        pair[1] != null &&
        (pair[1].dayKey !== pair[0].dayKey || pair[1].startMin !== pair[0].startMin)
    )
  if (!placed.length || !moved.length) return null
  const one = moved.length === 1
  const name = one ? baseOf(moved[0][1]) : 'them'
  const moveTo = ([old, now]: readonly [Block, Block]) => {
    const day = now.dayKey === old.dayKey ? '' : `${dayLabel(now.dayKey, todayKey)} `
    return `${baseOf(now)} to ${day}${fmtTime(now.startMin)}`
  }
  /* each move with the new block it cleared, when the act placed several
     (round 2, reviewer-mem m2): "Q3 deck v2 to Thursday 9:00 for report and
     report to Thursday 13:00 for review", where one "to make room for
     report and review" had report make room for itself */
  const clearer = (id: string) => {
    const by = movedFor(id)
    return by == null ? undefined : blocks.find((b) => b.id === by)
  }
  const fors = moved.map(([old]) => clearer(old.id))
  const paired = fors.every((b) => b != null) && new Set(fors.map((b) => b!.id)).size > 1
  const movedLine = paired
    ? `Moved ${pairList(moved.map((m, i) => `${moveTo(m)} for ${baseOf(fors[i]!)}`))}.`
    : `Moved ${andList(moved.map(moveTo))} to make room for ${andList(placed.map(baseOf))}.`
  /* "keeps" names only the new blocks the tap leaves where they are; a new
     block the act also moved (a braindump whose own items collide) is named
     by where the tap returns it */
  const span = (b: Block) => `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
  const keeps = placed.filter((b) => !moved.some(([old]) => old.id === b.id))
  const returns = moved
    .filter(([old]) => placed.some((b) => b.id === old.id))
    .map(([old, now]) => {
      const day = now.dayKey === old.dayKey ? '' : `${dayLabel(old.dayKey, todayKey)} `
      return `${baseOf(old)} to ${day}${span(old)}`
    })
  const tapDoes = [
    ...(returns.length ? [`returns ${andList(returns)}`] : []),
    ...(keeps.length
      ? [`keeps ${andList(keeps.map((b) => `${baseOf(b)} at ${span(b)}`))} too`]
      : []),
  ].join(' and ')
  /* what each block the tap returns then shares its time with, in the week
     the tap leaves (round 2, m2): every block there, each pair named once */
  const back = new Map(moved.map(([old]) => [old.id, old]))
  const afterTap = blocks.map((b) => back.get(b.id) ?? b)
  const said = new Set<string>()
  const shares = moved.map(([old]) => {
    said.add(old.id)
    const others = conflictsWith(afterTap, old.dayKey, old.startMin, old.endMin, old.id, [])
      .filter((o) => o.status === 'open' && !said.has(o.id))
      .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
    return { old, others }
  })
  const keepIds = keeps.map((b) => b.id).sort()
  /* the one shape the plain words fit: the tap returns none of the new
     blocks, and each block it returns shares its time with exactly the ones
     it keeps */
  const plain =
    !returns.length &&
    shares.every(
      ({ others }) =>
        others.length === keepIds.length &&
        others
          .map((o) => o.id)
          .sort()
          .every((id, i) => id === keepIds[i])
    )
  const clauses = shares
    .filter(({ others }) => others.length)
    .map(({ old, others }) => {
      const from = Math.max(old.startMin, Math.min(...others.map((o) => o.startMin)))
      const to = Math.min(old.endMin, Math.max(...others.map((o) => o.endMin)))
      return `${baseOf(old)} shares ${fmtTime(from)}–${fmtTime(to)} with ${everyOf(others.map(baseOf))}`
    })
  const sharing = plain
    ? `, and ${one ? 'the two share' : 'they share'} that time.`
    : clauses.length
      ? `. Then ${clauses.length < 3 ? clauses.join(', and ') : `${clauses.slice(0, -1).join('; ')}; and ${clauses.at(-1)}`}.`
      : '.'
  const tail = `Putting ${name} back ${tapDoes}${sharing}`
  return {
    body: `${movedLine} ${tail}`,
    tail,
    label: `put ${name} back`,
    reply: one ? `put the ${name} back` : 'put them back',
    ghosts: moved.map(([old, now]) => ({ ...ghostOf('move', now, old), restores: old })),
  }
}

/** The clearing preview's part of the store's driftReply. */
export type DriftReply = (
  blocks: Block[],
  placed: Block,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[],
  holdProtected: boolean,
  hours: PlannableHours
) => { blocks: Block[]; driftedIds: string[] }

/** What moving `id` to `to` clears, through the same reply as the act. */
export function clearingFor(
  blocks: Block[],
  id: string,
  to: GhostSpan,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[],
  hours: PlannableHours,
  reply: DriftReply
): { ghosts: GhostBlock[]; note: PlacementNote | null } {
  const moved = move(blocks, id, to.dayKey, to.startMin)
  const landed = moved.find((b) => b.id === id)
  if (!landed || landed.tag !== 'work' || isBackground(landed)) return { ghosts: [], note: null }
  const d = reply(moved, landed, todayKey, nowMin, prefs, false, hours)
  return clearingOf(blocks, d, id, to, todayKey)
}

/** The drift's way back as words and its one chip. */
export function driftBackWay(
  was: Iterable<Block>,
  blocks: readonly Block[],
  placedIds: readonly string[],
  todayKey: string,
  movedFor: (id: string) => string | undefined
): { body: string; tail: string; chip: ChatChoice } | null {
  const offer = driftBackOffer(was, blocks, placedIds, todayKey, movedFor)
  if (!offer) return null
  return {
    body: offer.body,
    tail: offer.tail,
    chip: {
      id: 'drift-back',
      label: offer.label,
      reply: offer.reply,
      preview: previewOf(todayKey, offer.ghosts),
      appliesPreview: true,
    },
  }
}

export interface DriftAsk {
  placedId: string
  stuckIds: string[]
  keptIds?: string[]
}

/** The choices for new work whose own flexible blocks have nowhere clean to
    go. The store checks each reply's exact target and posts the messages. */
export function driftChoices(
  blocks: Block[],
  stuck: readonly DriftAsk[],
  todayKey: string,
  hours: PlannableHours,
  make: (body: string, choices: ChatChoice[]) => ChatMessage,
  shift: (
    placed: Block,
    slot: { dayKey: string; startMin: number },
    todayKey: string
  ) => ChatChoice | null,
  drop: (block: Block, todayKey: string) => ChatChoice | null,
  keptLine: (kept: Block[], placedBase: string) => string
): ChatMessage[] {
  const msgs: ChatMessage[] = []
  for (const rec of stuck) {
    const placed = blocks.find((b) => b.id === rec.placedId)
    if (!placed) continue
    const flex = [...rec.stuckIds, ...(rec.keptIds ?? [])]
      .map((id) => blocks.find((b) => b.id === id))
      .filter(
        (b): b is Block =>
          b != null &&
          b.status === 'open' &&
          b.dayKey === placed.dayKey &&
          b.startMin < placed.endMin &&
          b.endMin > placed.startMin
      )
    if (!flex.length) continue
    const choices: ChatChoice[] = []
    const slot = nextSlotAfter(blocks, placed, placed.startMin, hours)
    if (slot) {
      const choice = shift(placed, slot, todayKey)
      if (choice) choices.push(choice)
    }
    for (const b of flex.slice(0, 3)) {
      if (b.recurringBlockId) continue
      const choice = drop(b, todayKey)
      if (choice) choices.push(choice)
    }
    if (!choices.length) continue
    choices.push({ id: 'keep', label: 'keep both', reply: 'ok, keep both as they are' })
    const ranked = flex.filter((b) => rec.keptIds?.includes(b.id))
    const loose = flex.filter((b) => !rec.keptIds?.includes(b.id))
    const parts: string[] = []
    if (loose.length) {
      const overlapStart = Math.max(placed.startMin, Math.min(...loose.map((b) => b.startMin)))
      const overlapEnd = Math.min(placed.endMin, Math.max(...loose.map((b) => b.endMin)))
      const names = [...loose.map(baseOf), baseOf(placed)]
      parts.push(
        `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} share ${fmtTime(overlapStart)}–${fmtTime(overlapEnd)} for now, since the nearby slots are all held.`
      )
    }
    if (ranked.length) parts.push(`${keptLine(ranked, baseOf(placed))}.`)
    msgs.push(make(`${parts.join(' ')} How should it go?`, choices))
  }
  return msgs
}

/** Rule 5's one ask after a drag that took `b` away from its own rule
    (`bent`, ruleBentBy's words): "Fitness is usually 5:45: keep it at 12:05
    today?", with the drop's own notes after it. */
export function bentAsk(
  bent: string,
  b: Pick<Block, 'dayKey' | 'startMin'>,
  notes: PlacementNote[],
  todayKey: string
): string {
  const onDay = b.dayKey === todayKey ? 'today' : `on ${fmtDowLong(b.dayKey)}`
  return `${bent.charAt(0).toUpperCase()}${bent.slice(1)}: keep it at ${fmtTime(b.startMin)} ${onDay}?${notes.length ? ` It ${notesText(notes)} there.` : ''}`
}

/** "Lunch shares 12:00–12:45 with paperwork.": what a block put back then
    shares its time with, in `blocks` (the week after the way back); '' when
    it shares nothing. */
export function sharesLine(blocks: readonly Block[], b: Block): string {
  const others = conflictsWith([...blocks], b.dayKey, b.startMin, b.endMin, b.id, []).filter(
    (o) => o.status === 'open'
  )
  if (!others.length) return ''
  const from = Math.max(b.startMin, Math.min(...others.map((o) => o.startMin)))
  const to = Math.min(b.endMin, Math.max(...others.map((o) => o.endMin)))
  return `${baseOf(b)} shares ${fmtTime(from)}–${fmtTime(to)} with ${andList(others.map(baseOf))}.`
}

/** A drag's offers, gathered by kind while its move ran (the store's
    postOffer): the overlap's choices, a runner-up's swap, the way back. */
export type DragOffers = Partial<Record<'overlap' | 'alt' | 'back', readonly ChatMessage[]>>

/** Task 105 (round 1): one drag, one message. The words after the drag's
    "Moved — …" sentence, and its one row of chips. With a question (a bent
    rule, or the way back from held time) the receipt asks it, and the row is
    the question's two chips: "put it back" takes back the whole act, every
    block the drag moved (`before` is the week before it, when it moved
    others), and keeping the drop is what brings the overlap's choices
    (`keepId`). Without one, the receipt carries the overlap's choices and the
    drift's way back (`way`) in one row. A runner-up's swap chip joins either. */
export function dragMessage(d: {
  offers: DragOffers
  /** the dragged block as it stood before the drag, and where it landed */
  target: Block
  landed: Block
  todayKey: string
  prefs: readonly PrefPayload[]
  /** ruleBentBy's words for the drop, when it bends the block's own rule */
  bent: string | null
  /** the week before the drag, when the drag moved other blocks; the week now */
  before: readonly Block[] | null
  after: readonly Block[]
  /** the sentence a calendar copy adds ('' for the owner's own block) */
  copy: string
  keepId: string
  way: () => { tail: string; chip: ChatChoice } | null
}): { tail: string; chips: ChatChoice[] } {
  const { offers, target, landed, todayKey } = d
  const ask = offers.back?.[0]
  const chips: ChatChoice[] = []
  let tail = d.copy
  if (ask) {
    /* "put it back" goes where the drag began; when that start bends the
       rule too, the chip says where it goes */
    const startBent = d.bent ? ruleBentBy(target, target.startMin, d.prefs) : null
    /* with blocks the drag moved out of its way, the way back puts every
       block it touched back in its slot (PLANNER 1c's restore) */
    const whole = d.before ? restoreGhosts(d.before, d.after) : null
    for (const c of ask.choices ?? []) {
      if (c.id === 'keep') chips.push({ ...c, id: d.keepId })
      else if (c.id === 'back')
        chips.push({
          ...c,
          ...(startBent
            ? { label: `back to ${dayLabel(target.dayKey, todayKey)} ${fmtTime(target.startMin)}` }
            : {}),
          ...(whole ? { preview: previewOf(todayKey, whole) } : {}),
        })
    }
    if (d.bent) tail += ` ${bentAsk(d.bent, landed, [], todayKey)}`
    else {
      /* the one message names the day the way back returns to, when the
         drop changed it (the put-back's own line said it before) */
      const from = dayLabel(target.dayKey, todayKey)
      const day =
        target.dayKey === landed.dayKey
          ? ''
          : ` ${from === 'today' || from === 'tomorrow' ? from : `on ${from}`}`
      tail += ` Putting it back${day} at ${fmtTime(target.startMin)} is one tap away on screen.`
    }
  } else {
    for (const m of offers.overlap ?? []) {
      tail += ` ${m.body}`
      chips.push(...(m.choices ?? []))
    }
    const way = d.way()
    if (way) {
      tail += ` ${way.tail}`
      chips.push(way.chip)
    }
  }
  /* an order's or a held day's runner-up: its swap chip joins the row */
  for (const m of offers.alt ?? []) chips.push(...(m.choices ?? []).filter((c) => c.id === 'alt'))
  return { tail, chips }
}

export interface TrimMove {
  blockId: string
  /** base title, exactly as the reply speaks it */
  title: string
  toDayKey: string
  toStartMin: number
  toEndMin: number
  /** a plain ask ruleParse executes verbatim (parse.ts `move` intent),
      with the exact landing found below, so the tap works keylessly */
  reply: string
}

/** The one honest keyless trim for an over-line day: move ONE work block to
    a lighter weekday the floor can name. Preference order: the smallest
    block that covers the whole excess (least disruption, lands the day at
    its usual), else the largest that fits anywhere (closest to it). A
    candidate must be MEW's to move (open, not external/fixed/anchored/background,
    still ahead of the clock today) and addressable by words alone — a base
    title that repeats on another non-rolled block, or one carrying " to "
    (the move grammar's own separator), can't be targeted unambiguously and
    is skipped. Targets keep the kinder-plan rules: weekdays only (weekend
    moves are louder, not kinder), lightest first, never pushed over their
    own line, with clear air inside the owner's hours and meeting buffer. Null =
    nothing honest to offer — the tint still tells the density; no fake taps. */
export function trimMove(
  blocks: Block[],
  overDayKey: string,
  todayKey: string,
  nowMin: number,
  throughputMin: number,
  prefs: readonly PrefPayload[] = [],
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS,
  bufferMin = 0
): TrimMove | null {
  const base = (b: Block) => b.title.split('—')[0].trim()
  const excess = plannedWorkMin(blocks, overDayKey) - throughputMin

  const movable = blocksForDay(blocks, overDayKey).filter(
    (b) =>
      b.tag === 'work' &&
      b.status === 'open' &&
      !b.external &&
      !b.optional &&
      !isBackground(b) &&
      !isAllDay(b) &&
      !isFixedTime(b, [...prefs]) &&
      ownStarts(b, prefs, DEFAULT_PLANNABLE_HOURS, { dayKey: overDayKey, blocks }) !== 'held' &&
      (overDayKey !== todayKey || b.startMin >= nowMin) &&
      base(b).length > 0 &&
      !/\bto\b/i.test(base(b)) &&
      !blocks.some(
        (o) =>
          o.id !== b.id && o.status !== 'rolled' && base(o).toLowerCase() === base(b).toLowerCase()
      )
  )
  const covering = movable
    .filter((b) => duration(b) >= excess)
    .sort((a, z) => duration(a) - duration(z))
  const partial = movable
    .filter((b) => duration(b) < excess)
    .sort((a, z) => duration(z) - duration(a))

  const isWeekday = (k: string) => (fromDayKey(k).getDay() + 6) % 7 < 5
  const targets = Array.from({ length: 6 }, (_, i) => addDaysKey(todayKey, i + 1))
    .filter((k) => k !== overDayKey && isWeekday(k))
    .map((k) => ({ k, load: plannedWorkMin(blocks, k) }))
    .sort((a, z) => a.load - z.load)

  for (const cand of [...covering, ...partial]) {
    for (const t of targets) {
      if (t.load + duration(cand) > throughputMin * DAY_LOAD_GIVE) continue
      const slot = findFreeSlot(
        blocks.filter((b) => b.id !== cand.id),
        t.k,
        duration(cand),
        hours.startMin,
        hours.endMin,
        bufferMin
      )
      if (!slot) continue
      const word = dayWord(t.k, todayKey)
      if (!word || word === 'today') continue
      return {
        blockId: cand.id,
        title: base(cand),
        toDayKey: t.k,
        toStartMin: slot.startMin,
        toEndMin: slot.endMin,
        reply: `move the ${base(cand)} to ${word} at ${fmtTime(slot.startMin)}`,
      }
    }
  }
  return null
}
