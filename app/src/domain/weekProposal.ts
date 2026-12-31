/* PLANNER (task 102): the week ask's engine. "plan my week: paperwork 4h,
   gaming 3 sessions, partner time long block, personal time 21h" places the
   amounts asked, and a bare "plan my week" what the budgets still ask, from
   now to Sunday:
   1. each day's rules as the day planner shapes the day (anchors, floats,
      flex pieces), every day on the week as it stands;
   2. a session budget kept: its pieces cut to what is asked, inside its cap,
      on the days with the most room after work (a skippable piece is the
      first to go);
   3. each item by the owner's rank: a long block on the weekend when asked,
      the daily floor on its days, a piece on each of its days that has none,
      the evening floats whose uses name it, then the days with the most room;
   4. what the week has no room for, named with how much it came to.
   Pure: the store posts the result as one offer, and the owner's tap places
   it. Lives in the day planner's chunk (dayProposal.ts binds it), so it
   reaches the day planner through that binding, never an import. */

import type { DayCtx, DayPiece, DayProposal } from './dayProposal'
import { budgetTag, countsFor, dowOf, spanText, type BudgetSpec } from './ledger'
import { budgetSpecOf } from './planPrefs'
import { followedOn, orderFor, rankFor } from './plannerTerms'
import { matchesPref } from './prefs'
import { asPlannerPrefs } from './standing'
import { fromDayKey, weekKeys } from './time'
import type { Block, Dow, PrefPayload, PrefSpec, Tag, WeekAsk, WeekItem } from './types'
import { freeWindows, isAllDay } from './week'

/** one longer block, when the ask says "long block" */
export const LONG_MIN = 180
/** the most one piece of a weekly amount takes in a day */
const CHUNK_MIN = 120
/** the least a piece of a weekly amount is worth placing */
const LEAST_MIN = 30
const WEEKDAYS: readonly Dow[] = ['mon', 'tue', 'wed', 'thu', 'fri']

export interface WeekPiece {
  dayKey: string
  title: string
  tag: Tag
  startMin: number
  endMin: number
}

/** What one item came to this week. */
export interface WeekLine {
  title: string
  unit: 'min' | 'count'
  /** the week's total once placed (what the week already held counts too) */
  got: number
  /** the days it is on, from today */
  days: string[]
  /** the longer weekend block, when asked */
  long?: WeekPiece
}

export interface WeekPlan {
  /** today to Sunday */
  days: string[]
  /** every piece: each day's rules and the items, by day and start */
  all: WeekPiece[]
  /** the items alone, with the day pieces that count for one */
  asked: WeekPiece[]
  lines: WeekLine[]
  /** what the week has no room for, one sentence each */
  short: string[]
}

export interface WeekTools {
  proposeDay: (
    blocks: readonly Block[],
    dayKey: string,
    stored: readonly PrefPayload[],
    ctx: DayCtx
  ) => DayProposal | null
  tagOf: (match: string, prefs: readonly PrefPayload[]) => Tag
}

type Budget = { match: string; spec: BudgetSpec }

interface Piece extends WeekPiece {
  block: Block
  /** a day rule's piece; absent on an item's own */
  from?: DayPiece['from']
  /** an evening float no use has taken yet: the uses it can hold */
  uses?: string[]
}

interface Need {
  item: WeekItem
  title: string
  tag: Tag
  /** what counts for it: its budget's match, else its own title */
  counts: (b: Pick<Block, 'title' | 'tag'>) => boolean
  budget?: Budget
  unit: 'min' | 'count' | 'once'
  goal: number
  /** the goal is the owner's word (else the budget's floor) */
  said: boolean
  /** the cap an ask over it keeps to */
  capped?: number
}

const titleOf = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const len = (x: { startMin: number; endMin: number }) => x.endMin - x.startMin
const holds = (b: Block) => b.status !== 'rolled' && !b.optional && !isAllDay(b)

/** The week a week ask places, from today to Sunday. */
export function weekPlan(
  blocks: readonly Block[],
  stored: readonly PrefPayload[],
  ctx: DayCtx,
  ask: WeekAsk,
  tools: WeekTools
): WeekPlan {
  const week = weekKeys(fromDayKey(ctx.todayKey))
  const days = week.filter((d) => d >= ctx.todayKey)
  const prefs = asPlannerPrefs(stored)
  const working: Block[] = [...blocks]
  const pieces: Piece[] = []
  let n = 0
  const add = (x: Omit<Piece, 'block'>): Piece => {
    const block: Block = {
      id: `week-${n++}`,
      title: x.title,
      tag: x.tag,
      dayKey: x.dayKey,
      startMin: x.startMin,
      endMin: x.endMin,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'mew',
    }
    const p: Piece = { ...x, block }
    working.push(block)
    pieces.push(p)
    return p
  }
  const drop = (p: Piece) => {
    working.splice(working.indexOf(p.block), 1)
    pieces.splice(pieces.indexOf(p), 1)
  }
  const retitle = (p: Piece, title: string, tag: Tag) => {
    const block = { ...p.block, title, tag }
    working[working.indexOf(p.block)] = block
    Object.assign(p, { title, tag, block, uses: undefined })
  }

  /* ── the day's own floor and its free air ── */
  const floorOf = (d: string) => (d === ctx.todayKey ? Math.ceil(ctx.nowMin / 5) * 5 : 0)
  const free = (d: string) =>
    freeWindows(
      working,
      d,
      Math.max(ctx.hours.startMin, floorOf(d)),
      ctx.hours.endMin,
      ctx.bufferMin ?? 0
    )
  const room = (d: string) => free(d).reduce((s, w) => s + len(w), 0)
  const largest = (d: string) => Math.max(0, ...free(d).map(len))
  /** the start for `min` on `d`: after (or before) what the owner's order
      names when it is on the day, else inside `within` when given, else the
      earliest room */
  const slotOn = (
    d: string,
    min: number,
    title: string,
    within?: { lo: number; hi: number }
  ): number | null => {
    const ws = free(d)
    const first = (lo: number, hi: number) => {
      for (const w of ws) {
        const s = Math.max(w.startMin, lo)
        if (Math.min(w.endMin, hi) - s >= min) return s
      }
      return null
    }
    const order = orderFor(title, prefs)
    const y = order ? followedOn(working, d, order) : null
    if (order && y) {
      if (order.after != null) {
        const s = first(y.endMin, 24 * 60)
        if (s != null) return s
      } else {
        for (const w of [...ws].reverse()) {
          const e = Math.min(w.endMin, y.startMin)
          if (e - w.startMin >= min) return e - min
        }
      }
    }
    if (within) {
      const s = first(within.lo, within.hi)
      if (s != null) return s
    }
    return first(0, 24 * 60)
  }

  /* ── 1. each day's rules, every day read on the week as it stands ── */
  for (const d of days) {
    for (const x of tools.proposeDay(blocks, d, stored, ctx)?.recommended.pieces ?? []) {
      /* an evening float no day has given a use: it holds its own name until
         an item takes it, so it counts for no budget meanwhile */
      const open = x.float && x.match
      add({
        dayKey: d,
        title: open ? titleOf(x.match!) : x.title,
        tag: x.tag,
        startMin: x.startMin,
        endMin: x.endMin,
        from: x.from,
        ...(open ? { uses: x.float!.uses } : {}),
      })
    }
  }

  /* ── what each item asks ── */
  /* a budget kept with words only asks by its words (task 256) */
  const budgets: Budget[] = prefs.flatMap((p) => {
    const spec = budgetSpecOf(p)
    return spec ? [{ match: p.match, spec }] : []
  })
  const items: WeekItem[] = ask.items.length
    ? ask.items
    : budgets.filter((b) => !budgetTag(b.match)).map((b) => ({ title: b.match }))
  const needs: Need[] = items.map((item) => {
    const tag = tools.tagOf(item.title, prefs)
    const q = { title: titleOf(item.title), tag }
    const budget =
      budgets.find((b) => !budgetTag(b.match) && countsFor(b.match)(q)) ??
      budgets.find((b) => countsFor(b.match)(q))
    const counts = budget
      ? countsFor(budget.match)
      : (b: Pick<Block, 'title'>) => matchesPref(b.title, item.title)
    const unit: Need['unit'] =
      item.sessions != null
        ? 'count'
        : item.minutes != null
          ? 'min'
          : budget
            ? budget.spec.unit
            : 'once'
    const cap = unit === 'count' && budget?.spec.unit === 'count' ? budget.spec.cap : undefined
    const wanted =
      unit === 'count'
        ? (item.sessions ?? budget?.spec.floor ?? budget?.spec.target ?? budget?.spec.cap ?? 1)
        : unit === 'min'
          ? (item.minutes ?? budget?.spec.floor ?? budget?.spec.target ?? 0)
          : 1
    const goal = cap != null ? Math.min(wanted, cap) : wanted
    return {
      item,
      title: item.title,
      tag,
      counts,
      ...(budget ? { budget } : {}),
      unit,
      goal,
      said: item.sessions != null || item.minutes != null,
      ...(cap != null && wanted > cap ? { capped: cap } : {}),
    }
  })

  const inWeek = (bs: readonly Block[], need: Need) =>
    bs.filter((b) => week.includes(b.dayKey) && holds(b) && need.counts(b))
  const have = (need: Need) => {
    const bs = inWeek(working, need)
    return need.unit === 'count' ? bs.length : bs.reduce((s, b) => s + len(b), 0)
  }
  const allowed = (need: Need) => {
    const on = need.budget?.spec.days
    return on?.length ? days.filter((d) => on.includes(dowOf(d))) : days
  }
  /** the days by most room, the earlier day first on a tie */
  const byRoom = (ds: string[], of: (d: string) => number = room) =>
    ds
      .map((d) => ({ d, r: of(d) }))
      .sort((a, b) => b.r - a.r || a.d.localeCompare(b.d))
      .map((x) => x.d)
  /** a piece of `need` on `d`, at most `most` long; null when no room */
  const place = (need: Need, d: string, most: number, exact = false): Piece | null => {
    let m = most
    let s = slotOn(d, m, need.title)
    if (s == null && !exact) {
      m = Math.min(most, Math.floor(largest(d) / 5) * 5)
      if (m < Math.min(LEAST_MIN, most)) return null
      s = slotOn(d, m, need.title)
    }
    if (s == null) return null
    return add({
      dayKey: d,
      title: titleOf(need.title),
      tag: need.tag,
      startMin: s,
      endMin: s + m,
    })
  }
  /** the next piece of `left`: at most CHUNK_MIN, and never so much that
      what remains is under LEAST_MIN */
  const chunkOf = (left: number) =>
    left <= CHUNK_MIN ? left : left - CHUNK_MIN < LEAST_MIN ? left - LEAST_MIN : CHUNK_MIN
  /** a remainder under LEAST_MIN: one of the ask's own pieces of `need`
      grows by it, later or earlier, as its room allows and within CHUNK_MIN */
  const grow = (need: Need, ds: string[], by: number): boolean => {
    for (const p of pieces.filter((p) => !p.from && ds.includes(p.dayKey) && need.counts(p))) {
      if (len(p) + by > CHUNK_MIN) continue
      const w = freeWindows(
        working.filter((b) => b !== p.block),
        p.dayKey,
        Math.max(ctx.hours.startMin, floorOf(p.dayKey)),
        ctx.hours.endMin,
        ctx.bufferMin ?? 0
      ).find((w) => w.startMin <= p.startMin && p.endMin <= w.endMin)
      if (!w) continue
      const span =
        w.endMin - p.endMin >= by
          ? { startMin: p.startMin, endMin: p.endMin + by }
          : p.startMin - w.startMin >= by
            ? { startMin: p.startMin - by, endMin: p.endMin }
            : null
      if (!span) continue
      const block = { ...p.block, ...span }
      working[working.indexOf(p.block)] = block
      Object.assign(p, { ...span, block })
      return true
    }
    return false
  }

  /* ── 2. a session budget kept: its pieces cut to what is asked, inside
     its cap, on the days with the most room after work ── */
  const afterWork = (d: string) => {
    const end = Math.max(
      ctx.hours.startMin,
      floorOf(d),
      ...blocks.filter((b) => b.dayKey === d && b.tag === 'work' && holds(b)).map((b) => b.endMin)
    )
    return free(d).reduce((s, w) => s + Math.max(0, w.endMin - Math.max(w.startMin, end)), 0)
  }
  for (const need of needs) {
    if (need.unit !== 'count' || (need.budget?.spec.cap == null && !need.said)) continue
    const own = pieces.filter((p) => p.from && need.counts(p))
    const keep = Math.max(0, need.goal - inWeek(blocks, need).length)
    if (own.length <= keep) continue
    const order = byRoom(days, afterWork)
    own
      .sort((a, b) => order.indexOf(a.dayKey) - order.indexOf(b.dayKey))
      .slice(keep)
      .forEach(drop)
  }

  /* ── 3. each item, by the owner's rank ── */
  const ranked = needs
    .map((need, i) => ({ need, i, r: rankFor({ title: need.title, tag: need.tag }, prefs) }))
    .sort((a, b) =>
      a.r == null ? (b.r == null ? a.i - b.i : 1) : b.r == null ? -1 : a.r - b.r || a.i - b.i
    )
    .map((x) => x.need)
  const short: string[] = []
  for (const need of ranked) {
    const ds = allowed(need)
    if (need.unit === 'once') {
      /* one block, unless the days' rules already hold it */
      if (!pieces.some((p) => p.from && need.counts(p)))
        for (const d of byRoom(ds)) if (place(need, d, need.item.lengthMin ?? 60, true)) break
      continue
    }
    if (need.unit === 'count') {
      const one = sessionMin(need, prefs) ?? need.item.lengthMin ?? 60
      const flex = flexOf(need, prefs)
      const within = flex ? { lo: flex.earliestStartMin, hi: flex.latestStartMin + one } : undefined
      for (let left = need.goal - have(need); left > 0; left--) {
        /* a day without a session first, then the days with the most room */
        const lacking = ds.filter((d) => !inWeek(working, need).some((b) => b.dayKey === d))
        const d = [...byRoom(lacking), ...byRoom(ds)].find(
          (d) => slotOn(d, one, need.title, within) != null
        )
        if (!d) break
        const s = slotOn(d, one, need.title, within)!
        add({ dayKey: d, title: titleOf(need.title), tag: need.tag, startMin: s, endMin: s + one })
      }
    } else {
      /* a long block first, on the weekend day with the most room */
      if (need.item.long) {
        const weekend = ds.filter((d) => ['sat', 'sun'].includes(dowOf(d)))
        for (const d of byRoom(weekend)) if (place(need, d, LONG_MIN, true)) break
      }
      /* the daily floor on its days */
      const daily = need.budget?.spec.dailyFloorMin
      if (daily != null) {
        const set = need.budget?.spec.days
        const on: readonly Dow[] = set?.length ? set : WEEKDAYS
        for (const d of ds.filter((d) => on.includes(dowOf(d)))) {
          const owed =
            daily -
            inWeek(working, need)
              .filter((b) => b.dayKey === d)
              .reduce((s, b) => s + len(b), 0)
          if (owed > 0) place(need, d, owed, true)
        }
      }
      /* a piece on each of its days that has none yet */
      const lacking = ds.filter((d) => !inWeek(working, need).some((b) => b.dayKey === d))
      for (const d of byRoom(lacking)) {
        const left = need.goal - have(need)
        if (left < LEAST_MIN) break
        place(need, d, chunkOf(left))
      }
      /* the evening floats whose uses name it */
      for (const p of pieces.filter((p) => p.uses && ds.includes(p.dayKey))) {
        if (need.goal - have(need) <= 0) break
        if (p.uses!.some((u) => matchesPref(need.title, u) || matchesPref(u, need.title)))
          retitle(p, titleOf(need.title), need.tag)
      }
      /* then the days with the most room */
      for (let guard = 0; guard < 4 * days.length; guard++) {
        const left = need.goal - have(need)
        if (left < LEAST_MIN) break
        const d = byRoom(ds).find((d) => largest(d) >= LEAST_MIN)
        if (!d || !place(need, d, chunkOf(left))) break
      }
      /* what is left under LEAST_MIN grows a piece already placed */
      const rest = need.goal - have(need)
      if (rest > 0 && rest < LEAST_MIN) grow(need, ds, rest)
    }
    const got = have(need)
    if (need.capped != null)
      short.push(`${titleOf(need.title)} keeps to ${need.capped} sessions, your cap.`)
    if (got < need.goal)
      short.push(
        `${titleOf(need.title)} comes to ${amount(need, got)} of the ${amount(need, need.goal)} ${need.said ? 'you asked' : 'your budget asks'}: ${
          need.unit === 'min' && need.goal - got < LEAST_MIN
            ? `the ${spanText(need.goal - got)} left is shorter than a block worth placing.`
            : 'that is all the room the week has.'
        }`
      )
  }

  /* a budget named by an area ("work", "rest") counts every block of that
     area, so no one title is its own: a bare ask names what it still asks,
     with the week's pieces in. Its goal is its floor, else its target ("rest
     3 times a week" writes a target alone), as the engine reads an item's */
  if (!ask.items.length)
    for (const b of budgets) {
      const tag = budgetTag(b.match)
      const goal = b.spec.floor ?? b.spec.target
      if (!tag || goal == null) continue
      const counted = working.filter((x) => week.includes(x.dayKey) && holds(x) && x.tag === tag)
      const got = b.spec.unit === 'count' ? counted.length : counted.reduce((s, x) => s + len(x), 0)
      const left = goal - got
      if (left > 0)
        short.push(
          `${titleOf(b.match)} still asks ${b.spec.unit === 'count' ? `${left} session${left === 1 ? '' : 's'}` : spanText(left)}: it counts every ${tag} block, so it is yours to fill by name.`
        )
    }

  const order = (a: WeekPiece, b: WeekPiece) =>
    a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin
  const out = (p: Piece): WeekPiece => ({
    dayKey: p.dayKey,
    title: p.title,
    tag: p.tag,
    startMin: p.startMin,
    endMin: p.endMin,
  })
  const asked = pieces.filter((p) => !p.from || needs.some((need) => need.counts(p)))
  const all = ask.only ? asked : pieces
  const lines = needs.map((need): WeekLine => {
    const mine = pieces.filter((p) => need.counts(p) && asked.includes(p))
    const long = need.item.long
      ? mine.find((p) => ['sat', 'sun'].includes(dowOf(p.dayKey)) && len(p) >= LONG_MIN)
      : undefined
    return {
      title: need.title,
      unit: need.unit === 'min' ? 'min' : 'count',
      got: need.unit === 'min' ? have(need) : inWeek(working, need).length,
      days: [...new Set(mine.map((p) => p.dayKey))].sort(),
      ...(long ? { long: out(long) } : {}),
    }
  })
  return {
    days,
    all: all.map(out).sort(order),
    asked: asked.map(out).sort(order),
    lines,
    short,
  }
}

/** a weekly amount as it was asked: "21h", "3 sessions" */
function amount(need: Need, n: number): string {
  return need.unit === 'count' ? `${n} session${n === 1 ? '' : 's'}` : spanText(n)
}

/** the owner's flex rule for an item, if one speaks for it */
function flexOf(need: Need, prefs: readonly PrefPayload[]) {
  const p = prefs.find((p) => p.spec?.t === 'flex' && matchesPref(need.title, p.match))
  return p?.spec?.t === 'flex' ? (p.spec as Extract<PrefSpec, { t: 'flex' }>) : null
}

/** a session's length from the owner's rules: the flex rule's longest, else
    the anchor's length */
function sessionMin(need: Need, prefs: readonly PrefPayload[]): number | null {
  const flex = flexOf(need, prefs)
  if (flex) return flex.maxMin
  const a = prefs.find((p) => p.spec?.t === 'anchor' && matchesPref(need.title, p.match))
  return a?.spec?.t === 'anchor' && a.spec.durationMin ? a.spec.durationMin : null
}
