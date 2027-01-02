/* The day proposal (PLANNER slice 6, design 1.6). Pure.

   After the morning brief MEW proposes the day against that day's calendar:
   the owner's standing shapes (an anchor with a length, a flex piece, a float)
   resolved around the day's meetings, then the meals and breathers the
   sustenance scaffold adds, each as a ghost the view draws. Nothing here
   changes the week: the store posts the proposal as chips, and the week
   changes only when the owner taps one (or asks for it, propose_day with
   apply).

   How a piece finds its place:
   - an anchor with a length starts as near its time as its tolerance (the
     weekend's on a weekend) allows;
   - a flex piece takes the earliest start inside its window that holds it at
     its length, else the start that holds the most of it, down to its
     shortest;
   - a float keeps its span, or takes the nearest span of the same length
     inside the owner's hours;
   - the meals come from the scaffold over the day as it would be, so a flex
     lunch the owner set stands in for the scaffold's lunch.
   A day that runs over at the owner's maximums shortens its flex pieces,
   the lowest priority first, and names each one. A piece the day has no room
   for is named in `waits`.

   A minutes budget with a daily floor gets its share of the day, after the
   rules and meals (task 102): what the day and these pieces leave of the
   floor, after (or before) what the owner's order names, else in the
   earliest room inside the hours.

   With no planner preferences the proposal is the meal scaffold alone: the
   meals and breathers MEW used to place each morning, now offered. */

import { aboutText, bentLine, fitCheck, unionMin, type FitReport } from './fit'
import { budgetTag, countsFor, dowOf, ledgerLine, minutesOn, spanText } from './ledger'
import { inferTag } from './parseWords'
import { lifeTag } from './lifeTag'
import { budgetSpecOf } from './planPrefs'
import { followedOn, heldOn, orderFor, proposalDay, rankFor, workStopMin } from './plannerTerms'
import { matchesPref, parseTimeValue, type LearnedRule } from './prefs'
import { closeLoopOffer, NUDGES, type NudgeCtx, type NudgeInstance } from './nudges/library'
import { asPlannerPrefs, standingLine, weightOf } from './standing'
import {
  addGhost,
  previewOf,
  type GhostBlock,
  type OptionPreview,
  type PlacementNote,
} from './preview'
import { mealClassOf, olderMealRule, scaffoldDay } from './sustenance'
import { fmtTime, fromDayKey, weekKeys } from './time'
import type {
  Block,
  ChatMessage,
  PlannableHours,
  PrefPayload,
  PrefSpec,
  ScaffoldMealId,
  ScaffoldMealPlan,
  Tag,
  WeekAsk,
} from './types'
import { freeWindows, isAllDay, openItems } from './week'
import { weekPlan, type WeekPlan } from './weekProposal'

/** A closed night has no in-memory queue. The day MEW last ran, or without a
   run marker the latest eligible past day, gets the live close-loop's one offer. */
export function closedCarryOffers(
  chat: ChatMessage[],
  ctx: NudgeCtx,
  leftDay = ''
): NudgeInstance[] {
  const def = NUDGES.find((d) => d.id === 'close-loop')!
  const days = leftDay ? [leftDay] : [...new Set(ctx.blocks.map((b) => b.dayKey))].sort().reverse()
  for (const day of days) {
    if (day >= ctx.todayKey) continue
    const b = openItems(ctx.blocks, day).find((item) => !item.external)
    if (!b) continue
    if (chat.some((m) => m.nudgeType === 'close-loop' && m.payload?.blockId === b.id)) return []
    return [
      {
        type: def.id,
        label: def.label,
        ...closeLoopOffer(
          b,
          { toDayKey: ctx.todayKey, toStartMin: Math.max(ctx.nowMin + 15, 9 * 60) },
          ctx.todayKey,
          false
        ),
        key: b.dayKey,
      },
    ]
  }
  return []
}

export interface DayCtx {
  todayKey: string
  nowMin: number
  hours: PlannableHours
  /** the meal scaffold's plans; null when the owner switched meals off */
  meals: Record<ScaffoldMealId, ScaffoldMealPlan> | null
  learned?: LearnedRule[]
  bufferMin?: number
  /** a block's title in the proposal's lines, as written when absent. The model's
      read passes one that quotes a calendar's title (SEC 5, outsideText.ts). */
  title?: (b: Block) => string
}

const asWritten = (b: Block) => b.title

/** One piece of the proposed day. */
export interface DayPiece {
  title: string
  tag: Tag
  startMin: number
  endMin: number
  /** where it comes from: a planner rule, a budget's share of the day
      (task 102), or the meal scaffold */
  from: 'anchor' | 'flex' | 'float' | 'budget' | 'meal' | 'breather'
  range?: GhostBlock['range']
  float?: GhostBlock['float']
  /** the planner rule the piece stands for (anchor, flex, float); its ghost
      carries it, so a tap checks the day by the rule's own match (task 96) */
  match?: string
}

export interface DayOption {
  id: 'day-use' | 'day-min' | 'day-meals'
  label: string
  pieces: DayPiece[]
  preview: OptionPreview
}

export interface DayProposal {
  dayKey: string
  fit: FitReport
  /** the recommended day ("use this day") */
  recommended: DayOption
  /** up to two other days, each different from the recommended one */
  alternates: DayOption[]
  /** the rules the day has no room for, in owner words */
  waits: string[]
  /** the earliest anchor placed before the owner's day begins: one tap moves
      the day's start there (task 100) */
  dayStart?: number
  /** why each standing time in the recommended day is held ("fitness is in
      your priorities, so I hold 5:45 for it each day"); the store says each
      the first time */
  standing?: string[]
  /** an anchor the day holds something else on, at the nearest room for it:
      one tap places it there (round of #298, check 8) */
  rooms?: { piece: DayPiece; preview: OptionPreview }[]
}

type Rule = { p: PrefPayload; spec: PrefSpec; rank: number | null }
/** a budget's daily floor, on a day it stands (task 102) */
type Share = { match: string; dailyMin: number }

const titleOf = (match: string) => match.charAt(0).toUpperCase() + match.slice(1)

/** A rule's block tag: the area a priority gives it, else what the owner
    keeps apart from work takes (task 103: domain/lifeTag.ts), else its words. */
function tagOf(match: string, prefs: readonly PrefPayload[]): Tag {
  const named = prefs.find(
    (p) => p.spec?.t === 'priority' && p.spec.tag && matchesPref(match, p.match)
  )
  if (named?.spec?.t === 'priority' && named.spec.tag) return named.spec.tag
  if (mealClassOf(match)) return 'private'
  return lifeTag(match, prefs) ?? inferTag(match)
}

/** The span a block of `len` takes in the free air, starting between `lo` and
    `hi`, as near `want` as the air allows; null when none fits. */
function nearest(
  free: { startMin: number; endMin: number }[],
  len: number,
  lo: number,
  hi: number,
  want: number
): number | null {
  let best: number | null = null
  for (const w of free) {
    const a = Math.max(w.startMin, lo)
    const z = Math.min(w.endMin - len, hi)
    if (a > z) continue
    const s = Math.min(Math.max(want, a), z)
    if (best == null || Math.abs(s - want) < Math.abs(best - want)) best = s
  }
  return best
}

/** A flex piece's place: the earliest start in its window that holds it at
    `len`, else the start holding the most of it (at least `minMin`). */
function flexPlace(
  free: { startMin: number; endMin: number }[],
  spec: Extract<PrefSpec, { t: 'flex' }>,
  len: number,
  floor: number
): { startMin: number; len: number } | null {
  let most: { startMin: number; len: number } | null = null
  for (const w of free) {
    const s = Math.max(w.startMin, spec.earliestStartMin, floor)
    if (s > spec.latestStartMin || s >= w.endMin) continue
    const room = w.endMin - s
    if (room >= len) return { startMin: s, len }
    if (room >= spec.minMin && (!most || room > most.len)) most = { startMin: s, len: room }
  }
  return most
}

const asBlock = (dayKey: string, x: DayPiece, n: number): Block => ({
  id: `proposal-${n}`,
  title: x.title,
  tag: x.tag,
  dayKey,
  startMin: x.startMin,
  endMin: x.endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'mew',
})

/** Rules first in order: anchors (fixed points), floats, then flex pieces;
    inside each, the owner's first priority first, then the earlier window. */
const KIND_ORDER: Record<string, number> = { anchor: 0, float: 1, flex: 2 }
const startOf = (s: PrefSpec) =>
  s.t === 'anchor'
    ? s.atMin
    : s.t === 'float'
      ? s.startMin
      : s.t === 'flex'
        ? s.earliestStartMin
        : 0
const byRank = (a: number | null, b: number | null) =>
  a == null ? (b == null ? 0 : 1) : b == null ? -1 : a - b

/** The pieces of one option: the rules (each flex at `lengths`) then the
    meals over the day as it would be. */
function resolve(
  blocks: readonly Block[],
  dayKey: string,
  rules: Rule[],
  lengths: Map<PrefPayload, number>,
  ctx: DayCtx,
  prefs: readonly PrefPayload[],
  withMeals: boolean,
  shares: readonly Share[] = []
): { pieces: DayPiece[]; notes: PlacementNote[]; waits: string[]; rooms: DayPiece[] } {
  const today = dayKey === ctx.todayKey
  const floor = today ? Math.ceil(ctx.nowMin / 5) * 5 : 0
  const weekend = ['sat', 'sun'].includes(dowOf(dayKey))
  const named = ctx.title ?? asWritten
  const working: Block[] = [...blocks]
  const pieces: DayPiece[] = []
  const notes: PlacementNote[] = []
  const waits: string[] = []
  const rooms: DayPiece[] = []
  /* anchors the day has no room for near their time: said, with the nearest
     room over the whole shape, once the rest is placed */
  const held: { match: string; title: string; tag: Tag; atMin: number; len: number }[] = []
  const free = () => freeWindows(working, dayKey, floor, 24 * 60, ctx.bufferMin ?? 0)
  const add = (x: DayPiece) => {
    pieces.push(x)
    working.push(asBlock(dayKey, x, working.length))
  }
  for (const { p, spec } of rules) {
    const title = titleOf(p.match)
    const tag = tagOf(p.match, prefs)
    if (spec.t === 'anchor' && spec.durationMin) {
      const tol =
        weekend && spec.weekendToleranceMin != null ? spec.weekendToleranceMin : spec.toleranceMin
      const s = nearest(free(), spec.durationMin, spec.atMin - tol, spec.atMin + tol, spec.atMin)
      if (s == null) {
        held.push({ match: p.match, title, tag, atMin: spec.atMin, len: spec.durationMin })
        continue
      }
      add({ title, tag, startMin: s, endMin: s + spec.durationMin, from: 'anchor', match: p.match })
    } else if (spec.t === 'float') {
      const len = spec.endMin - spec.startMin
      const use = spec.useByDay?.[dowOf(dayKey)]
      const s = nearest(
        free(),
        len,
        Math.max(ctx.hours.startMin, floor),
        ctx.hours.endMin - len,
        spec.startMin
      )
      if (s == null) {
        waits.push(`${p.match} needs ${spanText(len)} inside your hours, and the day is full`)
        continue
      }
      const piece: DayPiece = use
        ? {
            title: titleOf(use),
            tag: tagOf(use, prefs),
            startMin: s,
            endMin: s + len,
            from: 'float',
            match: p.match,
          }
        : {
            title: spec.uses.length ? titleOf(spec.uses.join(' or ')) : title,
            tag,
            startMin: s,
            endMin: s + len,
            from: 'float',
            float: { uses: spec.uses },
            match: p.match,
          }
      if (s !== spec.startMin)
        notes.push({
          kind: 'window',
          text: `${piece.title} holds ${fmtTime(s)}–${fmtTime(s + len)}, the nearest room to your ${fmtTime(spec.startMin)}`,
        })
      add(piece)
    } else if (spec.t === 'flex') {
      const want = lengths.get(p) ?? spec.maxMin
      if (want <= 0) continue // skippable, and the day is shorter without it
      const at = flexPlace(free(), spec, want, floor)
      if (!at) {
        waits.push(
          `${p.match} needs ${spanText(spec.minMin)} starting ${fmtTime(spec.earliestStartMin)}–${fmtTime(spec.latestStartMin)}, and the day is full there`
        )
        continue
      }
      if (at.len < want)
        notes.push({
          kind: 'length',
          text: `${p.match} runs ${spanText(at.len)}, the room it has`,
          minutes: want - at.len,
        })
      add({
        title,
        tag,
        startMin: at.startMin,
        endMin: at.startMin + at.len,
        from: 'flex',
        match: p.match,
        range: {
          earliestStartMin: spec.earliestStartMin,
          latestStartMin: spec.latestStartMin,
          minMin: spec.minMin,
          maxMin: spec.maxMin,
        },
      })
    }
  }
  /* task 102 (review): a float is titled with its uses, and the ledger counts
     it toward each. A use whose session budget the float would take past its
     cap (the week as it stands, with this day's other pieces) leaves it, and
     the title follows: the float's own name once none is left */
  const capped = prefs.flatMap((b) => {
    const spec = budgetSpecOf(b) // its words when it has no spec (task 256)
    return spec?.unit === 'count' && spec.cap != null
      ? [{ match: b.match, spec, cap: spec.cap }]
      : []
  })
  const week = capped.length ? weekKeys(fromDayKey(dayKey)) : []
  const pastCap = (use: string, i: number) =>
    capped.some(({ match, spec, cap }) => {
      const counts = countsFor(match)
      if (!counts({ title: titleOf(use), tag: tagOf(use, prefs) })) return false
      const onDay = pieces.filter((y, j) => j !== i && counts(y)).length
      return ledgerLine(blocks, match, spec, week, dayKey).planned + onDay + 1 > cap
    })
  pieces.forEach((x, i) => {
    if (!capped.length || x.from !== 'float' || !x.match) return
    const spec = rules.find((r) => r.p.match === x.match)?.spec
    if (spec?.t !== 'float') return
    const given = spec.useByDay?.[dowOf(dayKey)]
    if (given ? !pastCap(given, i) : !x.float?.uses.some((u) => pastCap(u, i))) return
    const uses = spec.uses.filter((u) => !pastCap(u, i))
    const title = uses.length ? titleOf(uses.join(' or ')) : titleOf(x.match)
    pieces[i] = { ...x, title, tag: tagOf(x.match, prefs), float: { uses } }
    /* the day's working copy, and the line that names its room, follow */
    working[blocks.length + i] = { ...working[blocks.length + i], title }
    notes.forEach((n, k) => {
      if (n.text.startsWith(`${x.title} holds `))
        notes[k] = { ...n, text: title + n.text.slice(x.title.length) }
    })
  })
  if (withMeals && ctx.meals) {
    const meals = scaffoldDay(working, dayKey, {
      prefs: [...prefs],
      learned: ctx.learned,
      meals: ctx.meals,
      nowMin: today ? ctx.nowMin : 0,
      hours: ctx.hours,
    })
    for (const m of meals) {
      /* a meal time said once is the meal's time; elsewhere, the line says
         where it went and what holds the said time (task 100) */
      const cls = mealClassOf(m.title)
      const rule =
        cls && prefs.find((x) => x.kind === 'time-default' && mealClassOf(x.match) === cls)
      const at = rule ? parseTimeValue(rule.value) : null
      if (at != null && m.startMin !== at) {
        /* each holder of the said span, by its own span (round 2 of #298) */
        const by = working
          .filter(
            (b) =>
              b.dayKey === dayKey &&
              b.status !== 'rolled' &&
              !isAllDay(b) &&
              b.startMin < at + m.durationMin &&
              b.endMin > at
          )
          .sort((a, b) => a.startMin - b.startMin)
          .map((b) => `${named(b)} holds ${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`)
        notes.push({
          kind: 'window',
          text: `${m.title.toLowerCase()} sits at ${fmtTime(m.startMin)}, the nearest room to your ${fmtTime(at)}${by.length ? `; ${by.join(' and ')}` : ''}`,
        })
      }
      add({
        title: m.title,
        tag: m.tag,
        startMin: m.startMin,
        endMin: m.startMin + m.durationMin,
        from: m.tag === 'rest' ? 'breather' : 'meal',
      })
    }
  }
  /* task 102: each budget's share of the day, once the rules and meals
     stand: the daily floor less what the day holds for it and what these
     pieces give it (a float whose use is still open gives none) */
  for (const sh of shares) {
    const counts = countsFor(sh.match)
    const given =
      minutesOn(blocks, dayKey, sh.match) +
      pieces.filter((x) => !x.float && counts(x)).reduce((n, x) => n + x.endMin - x.startMin, 0)
    const owed = sh.dailyMin - given
    if (owed <= 0) continue
    const lo = Math.max(ctx.hours.startMin, floor)
    const room = free()
      .map((w) => ({ s: Math.max(w.startMin, lo), e: Math.min(w.endMin, ctx.hours.endMin) }))
      .filter((w) => w.e > w.s)
    const ws = room.filter((w) => w.e - w.s >= owed)
    const order = orderFor(sh.match, prefs)
    const y = order ? followedOn(working, dayKey, order) : null
    const after =
      y && order?.after != null ? ws.find((w) => w.e - Math.max(w.s, y.endMin) >= owed) : null
    const before =
      y && order?.before != null
        ? ws.filter((w) => Math.min(w.e, y.startMin) - w.s >= owed).at(-1)
        : null
    let s =
      after != null
        ? Math.max(after.s, y!.endMin)
        : before != null
          ? Math.min(before.e, y!.startMin) - owed
          : null
    if (s == null && y && order) {
      /* the order has no stretch that holds the share: the room nearest to
         it, and the line says so, as the float's and the meals' bends do */
      const isAfter = order.after != null
      const word = order.after ?? order.before
      s = nearest(free(), owed, lo, ctx.hours.endMin - owed, isAfter ? y.endMin : y.startMin - owed)
      const side = isAfter ? 'after' : 'before'
      const longest = Math.max(
        0,
        ...room.map((w) =>
          isAfter ? w.e - Math.max(w.s, y.endMin) : Math.min(w.e, y.startMin) - w.s
        )
      )
      /* why that side holds no room, as the meals' bend says it: the hours'
         edge only when the order's block meets it, else what holds the side
         (each by its own span), else the day's past */
      const [from, to] = isAfter
        ? [Math.max(y.endMin, lo), ctx.hours.endMin]
        : [lo, Math.min(y.startMin, ctx.hours.endMin)]
      const holders = working
        .filter(
          (b) =>
            b.dayKey === dayKey &&
            b.status !== 'rolled' &&
            !isAllDay(b) &&
            b.startMin < to &&
            b.endMin > from
        )
        .sort((a, b) => a.startMin - b.startMin)
        .map((b) => `${named(b)} holds ${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`)
      const why =
        longest > 0
          ? `the longest stretch ${side} ${word} is ${spanText(longest)}`
          : isAfter && y.endMin >= ctx.hours.endMin
            ? `${word} runs to the end of your hours`
            : !isAfter && y.startMin <= ctx.hours.startMin
              ? `${word} starts as your hours begin`
              : holders.length
                ? holders.join(' and ')
                : `the time ${side} ${word} is already past`
      if (s != null)
        notes.push({
          kind: 'window',
          text: `${sh.match} holds ${fmtTime(s)}–${fmtTime(s + owed)}, as near ${side} ${word} as the day allows; ${why}`,
        })
    } else if (s == null) s = ws[0]?.s ?? null
    if (s == null) {
      waits.push(`${sh.match} needs ${spanText(owed)} inside your hours, and the day is full`)
      continue
    }
    add({
      title: titleOf(sh.match),
      tag: tagOf(sh.match, prefs),
      startMin: s,
      endMin: s + owed,
      from: 'budget',
      match: sh.match,
    })
  }
  pieces.sort((a, b) => a.startMin - b.startMin)
  for (const h of held) {
    const by = working.find(
      (b) => b.dayKey === dayKey && b.startMin < h.atMin + h.len && b.endMin > h.atMin
    )
    const lo = Math.max(floor, Math.min(ctx.hours.startMin, h.atMin))
    const s = nearest(free(), h.len, lo, ctx.hours.endMin - h.len, h.atMin)
    const room = s == null ? null : { start: s, end: s + h.len }
    waits.push(
      `${h.match} needs ${spanText(h.len)} near ${fmtTime(h.atMin)}, and ${by ? `${named(by)} holds ${fmtTime(by.startMin)}–${fmtTime(by.endMin)}` : 'the day is full there'}${room ? `; ${fmtTime(room.start)}–${fmtTime(room.end)} is the nearest room, one tap away` : ''}`
    )
    if (room)
      rooms.push({
        title: h.title,
        tag: h.tag,
        startMin: room.start,
        endMin: room.end,
        from: 'anchor',
        match: h.match,
      })
  }
  return { pieces, notes, waits, rooms }
}

const ghostsOf = (dayKey: string, pieces: DayPiece[]): GhostBlock[] =>
  pieces.map((x) => ({
    ...addGhost(x.title, x.tag, { dayKey, startMin: x.startMin, endMin: x.endMin }),
    ...(x.range ? { range: x.range } : {}),
    ...(x.float ? { float: x.float } : {}),
    ...(x.match ? { match: x.match } : {}),
  }))

const sameDay = (a: DayPiece[], b: DayPiece[]) =>
  a.length === b.length &&
  a.every(
    (x, i) => x.title === b[i].title && x.startMin === b[i].startMin && x.endMin === b[i].endMin
  )

/** The proposal for a day, or null when there is nothing to add: the day
    already holds what the owner's rules and meals ask of it. */
export function proposeDay(
  blocks: readonly Block[],
  dayKey: string,
  stored: readonly PrefPayload[],
  ctx: DayCtx
): DayProposal | null {
  /* the owner's records as the planner reads them: a taught time with a
     length is an anchor on the days it stands (task 100) */
  const prefs = asPlannerPrefs(stored, { dayKey, blocks })
  const today = dayKey === ctx.todayKey
  const fit = fitCheck(blocks, dayKey, prefs, ctx.hours, today ? ctx.nowMin : undefined)
  /* the day as a tap checks it again (task 96): one predicate for both */
  const day = proposalDay(blocks, dayKey)
  /* the rules the fit check counts as still to come on this day */
  const open = new Set(fit.parts.map((x) => x.match))
  /* task 102: a session budget at its cap this week leaves out the pieces
     that would count for it */
  const week = weekKeys(fromDayKey(dayKey))
  const atCap = (match: string) =>
    prefs.some((b) => {
      const spec = budgetSpecOf(b) // its words when it has no spec (task 256)
      return (
        spec?.unit === 'count' &&
        spec.cap != null &&
        countsFor(b.match)({ title: titleOf(match), tag: tagOf(match, prefs) }) &&
        ledgerLine(blocks, b.match, spec, week, dayKey).planned >= spec.cap
      )
    })
  const rules: Rule[] = prefs
    .flatMap((p) =>
      p.spec &&
      (p.spec.t === 'anchor' || p.spec.t === 'flex' || p.spec.t === 'float') &&
      open.has(p.match) &&
      !heldOn(day, p.match) &&
      !atCap(p.match) &&
      /* task 255 (review F1): a meal's older rule is no piece; its taught rule is */
      !olderMealRule(p, prefs)
        ? [
            {
              p,
              spec: p.spec,
              rank: rankFor({ title: p.match, tag: tagOf(p.match, prefs) }, prefs),
            },
          ]
        : []
    )
    .sort(
      (a, b) =>
        KIND_ORDER[a.spec.t] - KIND_ORDER[b.spec.t] ||
        byRank(a.rank, b.rank) ||
        startOf(a.spec) - startOf(b.spec)
    )
  const flex = rules.filter((r) => r.spec.t === 'flex') as (Rule & {
    spec: Extract<PrefSpec, { t: 'flex' }>
  })[]

  /* the recommended day: each flex piece at its longest, shortened lowest
     priority first when the day runs over at the maximums */
  const longest = new Map(flex.map((r) => [r.p, r.spec.maxMin]))
  const shortened: PlacementNote[] = []
  let over = fit.overAtMaxMin
  for (const r of [...flex].reverse()) {
    if (over <= 0) break
    const floorLen = r.spec.skippable ? 0 : r.spec.minMin
    const cut = Math.min(over, r.spec.maxMin - floorLen)
    if (cut <= 0) continue
    longest.set(r.p, r.spec.maxMin - cut)
    over -= cut
    shortened.push({
      kind: 'length',
      text:
        r.spec.maxMin - cut === 0
          ? `${r.p.match} rests today so the day fits`
          : `${r.p.match} runs ${spanText(r.spec.maxMin - cut)} instead of ${spanText(r.spec.maxMin)} so the day fits`,
      minutes: cut,
    })
  }
  /* task 102: each minutes budget's share of the day, on its days, while
     the fit check still counts it to come (what the day and its own flex
     pieces cover is out already) */
  const shares: Share[] = prefs.flatMap((p) => {
    const spec = budgetSpecOf(p) // its words when it has no spec (task 256)
    return spec?.unit === 'min' &&
      spec.dailyFloorMin &&
      !budgetTag(p.match) &&
      fit.parts.some((x) => x.kind === 'budget' && x.match === p.match)
      ? [{ match: p.match, dailyMin: spec.dailyFloorMin }]
      : []
  })
  const withMeals = ctx.meals != null
  const rec = resolve(blocks, dayKey, rules, longest, ctx, prefs, true, shares)
  if (!rec.pieces.length) return null
  /* the time to spare is the shape's own: what it places is counted (meals
     and breathers too), what waits is left out (round of #298, check 7) */
  const shapeLine = (r: ReturnType<typeof resolve>, recommended: boolean) => {
    const taken = unionMin(
      [...day, ...r.pieces].map((x) => ({ s: x.startMin, e: x.endMin })),
      fit.fromMin,
      ctx.hours.endMin
    )
    /* time past the hours and time two blocks share are the day's bends:
       counted against it and said first (task 101 item 4) */
    const spare = fit.availableMin - taken - (fit.pastEndMin + fit.beforeStartMin + fit.sharedMin)
    if (fit.ended || spare < 0) return fit.line
    const left =
      spare > 0 ? `: ${aboutText(spare)} free around your blocks` : ', filling your hours exactly'
    return bentLine(
      fit,
      ctx.hours,
      fit.overAtMaxMin > 0
        ? `has room as shaped${left}; at your maximums it runs ${aboutText(fit.overAtMaxMin)} over`
        : recommended && fit.parts.length + fit.passed.length > 0
          ? `has room for your maximums${left}`
          : `has room${left}`
    )
  }
  const option = (
    id: DayOption['id'],
    label: string,
    r: ReturnType<typeof resolve>,
    extra: PlacementNote[] = []
  ): DayOption => ({
    id,
    label,
    pieces: r.pieces,
    preview: {
      ...previewOf(ctx.todayKey, ghostsOf(dayKey, r.pieces), [...extra, ...r.notes]),
      fit: {
        availableMin: fit.availableMin,
        minDemandMin: fit.minDemandMin,
        maxDemandMin: fit.maxDemandMin,
        slackAtMinMin: fit.slackAtMinMin,
        overAtMaxMin: fit.overAtMaxMin,
        line: shapeLine(r, id === 'day-use'),
      },
    },
  })
  /* an anchor before the owner's day begins is placed and said, and one tap
     moves the day's start to hold it (task 100) */
  const early = rec.pieces.filter((x) => x.from === 'anchor' && x.startMin < ctx.hours.startMin)
  const beforeDay: PlacementNote[] = early.map((x) => ({
    kind: 'window',
    text: `${x.title.toLowerCase()} ${fmtTime(x.startMin)}–${fmtTime(x.endMin)} starts before your day begins at ${fmtTime(ctx.hours.startMin)}`,
  }))
  /* a calendar event that runs past the owner's work stop is named once,
     with what waits for it */
  const stop = workStopMin(prefs)
  const pastStop: PlacementNote[] =
    stop == null
      ? []
      : day
          .filter((b) => b.external && b.startMin < stop && b.endMin > stop)
          .map((b) => {
            const after = rec.pieces.filter(
              (x) =>
                x.range &&
                x.range.earliestStartMin >= b.startMin &&
                x.range.earliestStartMin < b.endMin &&
                x.startMin >= b.endMin
            )
            return {
              kind: 'window',
              text: `${(ctx.title ?? asWritten)(b)} runs to ${fmtTime(b.endMin)}, ${spanText(b.endMin - stop)} past your ${fmtTime(stop)} stop${after.length ? `; ${after.map((x) => `${x.title.toLowerCase()} starts ${fmtTime(x.startMin)}`).join(', ')} after it` : ''}`,
            }
          })
  /* why a standing time is held, for the store to say the first time:
     only a taught time made one; a model-written anchor is
     the owner's own rule as written */
  const standing = rules.flatMap(({ p, spec }) => {
    if (p.kind !== 'time-default' || spec.t !== 'anchor') return []
    const w = weightOf(p.match, stored)
    return w && rec.pieces.some((x) => x.from === 'anchor' && x.title === titleOf(p.match))
      ? [standingLine(p.match, spec.atMin, w)]
      : []
  })
  const recommended = option('day-use', 'use this day', rec, [
    ...shortened,
    ...beforeDay,
    ...pastStop,
  ])

  const alternates: DayOption[] = []
  /* every flex piece at its shortest (a skippable one rests) */
  const shortest = new Map(flex.map((r) => [r.p, r.spec.skippable ? 0 : r.spec.minMin]))
  const min = resolve(blocks, dayKey, rules, shortest, ctx, prefs, true, shares)
  if (min.pieces.length && !sameDay(min.pieces, rec.pieces))
    alternates.push(option('day-min', 'at your minimums', min))
  /* the meals and breathers alone; a meal the owner gave a shape ("lunch
     between 11:00 and 13:30") keeps that shape here too, at its shortest */
  if (withMeals && rules.length) {
    const mealRules = rules.filter((r) => mealClassOf(r.p.match) != null)
    const meals = resolve(blocks, dayKey, mealRules, shortest, ctx, prefs, true)
    if (
      meals.pieces.length &&
      !sameDay(meals.pieces, rec.pieces) &&
      !sameDay(meals.pieces, min.pieces)
    )
      alternates.push(option('day-meals', 'meals only', meals))
  }
  return {
    dayKey,
    fit: { ...fit, line: recommended.preview.fit?.line ?? fit.line },
    recommended,
    alternates: alternates.slice(0, 2),
    waits: rec.waits,
    ...(early.length ? { dayStart: early[0].startMin } : {}),
    ...(standing.length ? { standing } : {}),
    ...(rec.rooms.length
      ? {
          rooms: rec.rooms.map((x) => ({
            piece: x,
            preview: previewOf(ctx.todayKey, ghostsOf(dayKey, [x]), []),
          })),
        }
      : {}),
  }
}

/** Task 84: a day already set holds the pieces a shape laid (`setBy`):
    open blocks on that day, still ahead, each named as a piece of a shape.
    The planner reads them as its own (movable): it names the pieces from a
    draw without them, then draws the shapes with only those pieces out, so
    every other block on the day stands in the draw. It gives the shapes
    other than the one those pieces make, with the pieces, which each shape
    takes back first. What the owner placed stays put, also a block of
    theirs that MEW rolled onto the day, and a piece carried or moved here
    from another day (it leaves the mark behind, week.onDay). Null when the
    day holds none of them, or no other shape. */
export function otherShapes(
  blocks: readonly Block[],
  dayKey: string,
  stored: readonly PrefPayload[],
  ctx: DayCtx
): { set: Block[]; shapes: DayOption[] } | null {
  const ahead = dayKey > ctx.todayKey ? 0 : ctx.nowMin
  const mine = blocks.filter(
    (b) =>
      b.dayKey === dayKey &&
      b.status === 'open' &&
      b.setBy === 'shape' &&
      !b.external &&
      b.startMin >= ahead
  )
  if (!mine.length) return null
  const without = (out: readonly Block[]) => {
    const ids = new Set(out.map((b) => b.id))
    return proposeDay(
      blocks.filter((b) => !ids.has(b.id)),
      dayKey,
      stored,
      ctx
    )
  }
  const first = without(mine)
  if (!first) return null
  const named = new Set(
    [first.recommended, ...first.alternates].flatMap((o) =>
      o.pieces.map((x) => x.title.toLowerCase())
    )
  )
  const set = mine.filter((b) => named.has(b.title.toLowerCase()))
  /* a laid block no shape names now (the owner renamed it) stays in the
     day's draw, so no shape lays a piece across it */
  const pr = set.length === mine.length ? first : without(set)
  if (!pr) return null
  const all = [pr.recommended, ...pr.alternates]
  const shape = (xs: readonly { title: string; startMin: number; endMin: number }[]) =>
    xs
      .map((x) => `${x.title.toLowerCase()} ${x.startMin} ${x.endMin}`)
      .sort()
      .join('|')
  const now = shape(set)
  const shapes = all.filter((o) => shape(o.pieces) !== now)
  return set.length && shapes.length ? { set, shapes } : null
}

/* the pieces' one line lives in plannerTerms, which the store reads without
   loading this module (it loads lazily: the morning pass and propose_day) */
export { piecesLine } from './plannerTerms'
/* the mover and its way back (task 105) ride this chunk: hydrate loads it, and
   the store reaches them through it alone */
export * from './mover'
export { habitFree, statedTimeTurns, usualStart } from './timeAsk'
/* the store reads these through the loaded planner, so they stay off main */
export { asPlannerPrefs, standingTimes, standingChange } from './standing'
/* task 132: a series' receipts and where it lands on another standing thing;
   task 186: the first fill's line and what its tap says */
export {
  breatherNotes,
  endFillLine,
  fillLine,
  followingLine,
  namedStill,
  oneOffLine,
  removedNames,
  restKeepsLine,
  scopeMoveLine,
  seriesDayLine,
  seriesDayOne,
  seriesMove,
  seriesOffer,
} from './seriesWords'
/* task 101: where an over-full day's ask lands, and whether an offer is real;
   task 173: the ghost that gives a trimmed piece its whole span back */
export {
  bendsFor,
  isReal,
  orderAsk,
  realOffers,
  foldGiven,
  regrowGhost,
  yieldBackOffer,
  backAgain,
} from './askOrder'
/* task 90: a block placed in a taught meal window says why the meal still fits */
export { mealRoomNotes } from './mealRoom'
export { weekFitReply } from './weekFit'
/* task 106: the blocks a changed rule leaves outside it, and the tap that fits them */
export { ruleFitMove, ruleFitOffer } from './ruleFit'

/** Task 102: the week a week ask places, from today to Sunday
    (domain/weekProposal.ts), each day shaped by this module's proposeDay. */
export function proposeWeek(
  blocks: readonly Block[],
  stored: readonly PrefPayload[],
  ctx: DayCtx,
  ask: WeekAsk
): WeekPlan {
  return weekPlan(blocks, stored, ctx, ask, { proposeDay, tagOf })
}
export type { WeekLine, WeekPiece, WeekPlan } from './weekProposal'
