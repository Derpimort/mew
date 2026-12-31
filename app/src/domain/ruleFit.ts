/* Task 106 (PLANNER): a rule the owner changes is about the week in front of
   them. The blocks it names that sit outside it, from now to the end of the
   week (or on one day), are counted and offered one tap: each is fitted on
   its own day, its start inside the rule's window and its length inside its
   range (a flex rule), or its start at the rule's time within its tolerance
   and its length the rule's when it names one (an anchor), nearest where the
   rule wants it; one whose day has no room
   there stays, and the line names it. The work stop is an anchor that pulls
   no block, so it names none. Pure: the store posts the offer and applies the
   tap as one undo step. Rides the planner chunk (re-exported by dayProposal). */

import { dowOf } from './ledger'
import { dayLabel } from './placement'
import { WORK_STOP_MATCH } from './plannerTerms'
import { specValueText } from './planPrefs'
import { matchesPref } from './prefs'
import { ghostOf, previewOf } from './preview'
import { mealClassOf, olderMealRule } from './sustenance'
import { fmtTime, fromDayKey, weekKeys } from './time'
import type { Block, ChatChoice, PrefPayload, PrefSpec } from './types'
import { freeWindows, isAllDay, isBackground, isFixedTime } from './week'

type FitSpec = Extract<PrefSpec, { t: 'flex' } | { t: 'anchor' }>

/** A block outside the rule that names it, and where the tap puts it (null:
    its day has no room inside the rule). */
export interface RuleMisfit {
  block: Block
  match: string
  spec: FitSpec
  to: { startMin: number; endMin: number } | null
}

/** What a rule asks of a block on a day: its start's window, its length's
    range, and the start it wants. */
interface Shape {
  earliestStartMin: number
  latestStartMin: number
  minMin: number
  maxMin: number
  at?: number
}
function shapeOf(spec: FitSpec, dayKey: string): Shape {
  if (spec.t === 'flex') return spec
  const tol =
    spec.weekendToleranceMin != null && ['sat', 'sun'].includes(dowOf(dayKey))
      ? spec.weekendToleranceMin
      : spec.toleranceMin
  return {
    earliestStartMin: spec.atMin - tol,
    latestStartMin: spec.atMin + tol,
    /* a length the rule names is the one it asks for (review M1) */
    minMin: spec.durationMin ?? 0,
    maxMin: spec.durationMin ?? DAY_END,
    at: spec.atMin,
  }
}

/** Where the check looks: today from `nowMin`, then one day (`dayKey`) or the
    rest of this week; `match` keeps it to one rule's blocks. */
export interface FitScope {
  todayKey: string
  nowMin: number
  dayKey?: string
  match?: string
}

const DAY_END = 24 * 60
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** A start and a length inside what a rule asks. */
const follows = (b: { startMin: number; endMin: number }, f: Shape): boolean =>
  b.startMin >= f.earliestStartMin &&
  b.startMin <= f.latestStartMin &&
  b.endMin - b.startMin >= f.minMin &&
  b.endMin - b.startMin <= f.maxMin

/** The start inside the rule nearest `target`, on the 5-minute grid, in the
    day's free time from `fromMin`; null when the window holds no room. */
function fitStart(
  blocks: Block[],
  dayKey: string,
  fromMin: number,
  len: number,
  f: Shape,
  target: number
): number | null {
  let best: number | null = null
  for (const w of freeWindows(blocks, dayKey, fromMin, DAY_END)) {
    const lo = Math.ceil(Math.max(w.startMin, f.earliestStartMin) / 5) * 5
    const hi = Math.floor(Math.min(w.endMin - len, f.latestStartMin) / 5) * 5
    if (lo > hi) continue
    const s = Math.round(clamp(target, lo, hi) / 5) * 5
    if (best == null || Math.abs(s - target) < Math.abs(best - target)) best = s
  }
  return best
}

/** The blocks outside the rule that names each, ahead of now inside the
    scope, with where the tap puts each. Read in day and time order, and each
    landing taken before the next is read, so two never share a slot. The
    owner's meetings and calendar events, background holds and all-day labels
    stay out of it. */
export function ruleMisfits(blocks: Block[], prefs: PrefPayload[], at: FitScope): RuleMisfit[] {
  /* the rulebook comes newest first: the newest flex rule for a name holds,
     and a meal's rule older than the one it was last taught holds nothing
     (task 255, review F1) */
  const rules = prefs.filter(
    (p): p is PrefPayload & { spec: FitSpec } =>
      (p.spec?.t === 'flex' ||
        (p.spec?.t === 'anchor' &&
          p.match.trim().toLowerCase().replace(/\s+/g, ' ') !== WORK_STOP_MATCH)) &&
      (at.match == null || p.match === at.match) &&
      !olderMealRule(p, prefs)
  )
  const days = new Set(
    at.dayKey != null
      ? [at.dayKey]
      : weekKeys(fromDayKey(at.todayKey)).filter((k) => k >= at.todayKey)
  )
  const out: RuleMisfit[] = []
  let working = blocks
  for (const b of [...blocks].sort(
    (x, y) => x.dayKey.localeCompare(y.dayKey) || x.startMin - y.startMin
  )) {
    if (
      !days.has(b.dayKey) ||
      b.status !== 'open' ||
      isAllDay(b) ||
      isBackground(b) ||
      isFixedTime(b, prefs) ||
      (b.dayKey === at.todayKey && b.startMin < at.nowMin)
    )
      continue
    const rule = rules.find((p) => matchesPref(b.title, p.match))
    const f = rule && shapeOf(rule.spec, b.dayKey)
    if (!rule || !f || follows(b, f)) continue
    const len = clamp(b.endMin - b.startMin, f.minMin, f.maxMin)
    const rest = working.filter((x) => x.id !== b.id)
    const s = fitStart(
      rest,
      b.dayKey,
      b.dayKey === at.todayKey ? at.nowMin : 0,
      len,
      f,
      f.at ?? clamp(b.startMin, f.earliestStartMin, f.latestStartMin)
    )
    const to = s == null ? null : { startMin: s, endMin: s + len }
    if (to) working = [...rest, { ...b, ...to }]
    out.push({ block: b, match: rule.match, spec: rule.spec, to })
  }
  return out
}

const nameOf = (m: RuleMisfit) => m.match.toLowerCase()
const plural = (w: string) => (/(s|x|z|ch|sh)$/.test(w) ? `${w}es` : `${w}s`)
/** "5 lunches" for a meal's one word; any other name may be a mass noun
    ("deep work"), so its blocks are counted: "3 deep work blocks" */
const counted = (n: number, w: string) =>
  mealClassOf(w) && !w.includes(' ')
    ? `${n} ${n === 1 ? w : plural(w)}`
    : `${n} ${w} block${n === 1 ? '' : 's'}`
const spanOf = (b: { startMin: number; endMin: number }) =>
  `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The offer, as the store posts it: the line, the tap (id `chipId`) with
    its preview, and "leave them". Null when every block keeps its rule.
    With a `dayKey`, the line names that day and the rule's own words. */
export function ruleFitOffer(
  blocks: Block[],
  prefs: PrefPayload[],
  at: FitScope,
  chipId: string
): { body: string; choices: ChatChoice[] } | null {
  const all = ruleMisfits(blocks, prefs, at)
  if (!all.length) return null
  const n = all.length
  const one = n === 1
  const names = [...new Set(all.map(nameOf))]
  const it = one ? 'it' : 'them'
  const they = one ? 'it' : 'they'
  const body =
    at.dayKey != null
      ? `${cap(dayLabel(at.dayKey, at.todayKey))}'s ${names.join(' and ')} ${one ? 'sits' : 'sit'} outside your ${
          names.length === 1 ? `rule for ${it} (${specValueText(all[0].spec)})` : 'rules for them'
        }.`
      : `${counted(n, names[0])} this week ${one ? 'sits' : 'sit'} outside that.`
  const moves = all.filter((m) => m.to)
  if (!moves.length)
    return {
      body: `${body} ${one ? 'Its day is' : 'Their days are'} full inside the rule, so ${they} ${one ? 'stays' : 'stay'} as ${they} ${one ? 'is' : 'are'}.`,
      choices: [],
    }
  return {
    body,
    choices: [
      {
        id: chipId,
        label: one
          ? 'fit it to the rule'
          : `fit them to ${names.length === 1 ? 'it' : 'your rules'}`,
        reply: `fit ${names.join(' and ')} to ${names.length === 1 ? 'its rule' : 'their rules'}`,
        preview: previewOf(
          at.todayKey,
          moves
            .slice(0, 7)
            .map((m) => ghostOf('move', m.block, { dayKey: m.block.dayKey, ...m.to! }))
        ),
      },
      {
        id: 'keep',
        label: `leave ${it}`,
        reply: 'ok, keep it as it is',
        preview: previewOf(at.todayKey, []),
      },
    ],
  }
}

/** The tap: the blocks read as they are now and fitted; `blocks` is null when
    nothing changes. The line names each landing and each block that stays. */
export function ruleFitMove(
  blocks: Block[],
  prefs: PrefPayload[],
  at: FitScope
): { name: string; blocks: Block[] | null; line: string } {
  const all = ruleMisfits(blocks, prefs, at)
  const moves = all.filter((m) => m.to)
  const stays = all.filter((m) => !m.to)
  const name = all.length ? nameOf(all[0]) : ''
  const kept = stays.length
    ? ` ${stays
        .map(
          (m) =>
            `${cap(dayLabel(m.block.dayKey, at.todayKey))}'s ${nameOf(m)} stays at ${spanOf(m.block)}`
        )
        .join(
          ', and '
        )}, since ${stays.length === 1 ? 'its day is' : 'their days are'} full inside the rule.`
    : ''
  if (!moves.length)
    return {
      name,
      blocks: null,
      line: all.length
        ? kept.trim()
        : 'Those blocks keep your rules now, so everything stays as it is.',
    }
  const to = new Map(moves.map((m) => [m.block.id, m.to!]))
  const oneName = new Set(moves.map(nameOf)).size === 1
  const what = oneName
    ? `${moves.length === 1 ? nameOf(moves[0]) : counted(moves.length, nameOf(moves[0]))} inside your rule`
    : 'inside your rules'
  return {
    name,
    blocks: blocks.map((b) => (to.has(b.id) ? { ...b, ...to.get(b.id)! } : b)),
    line: `Moved — ${what}: ${moves
      .map(
        (m) =>
          `${oneName ? '' : `${nameOf(m)} `}${dayLabel(m.block.dayKey, at.todayKey)} ${spanOf(m.to!)}`
      )
      .join(', ')}.${kept}`,
  }
}
