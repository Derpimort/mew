/* Task 169: "plan paperwork this week" is the budget's own ask (the
   manager's overnight ruling from the owner's standing rule: act, then offer
   the alternative). Pure; it rides the day planner's chunk with its words.

   A floor (or, with none, a target) still short: the missing time is cut into
   sessions of the item's own length, a day each while the week has days left
   (fewer, longer sessions when it has fewer days), and planAcross places them
   on the days left in this week, so the owner's windows, anchors, work stop
   and caps weigh each slot. One block now, of the item's own length at
   today's best free span, is the other option: its tap takes the week's
   sessions back and lands that one block, one undo step. A cap, or a floor
   already met, places nothing here: the store says its ledger line, and one
   block now is one tap away beside it (round 2, the manager's ruling (b)).
   At the end of the week, what the sessions leave short goes into the free
   spans left, more than one a day if need be (round 2, B2). */

import { budgetFor, budgetTag, countsFor, ledgerLine, spanText, type BudgetSpec } from './ledger'
import type { PlanCtx } from './placement'
import { planAcross, type PlanItem } from './planAcross'
import { addGhost, ghostOf, previewFresh, previewOf, type OptionPreview } from './preview'
import { scoreSlots } from './scheduler'
import { fmtTime, fromDayKey, spell, weekKeys } from './time'
import type { Block, PrefPayload, Tag } from './types'
import { freeWindows, place } from './week'

/** What a budget's week places: plan's own places, a day and a time each */
export interface BudgetWeek {
  places: {
    title: string
    tag: Tag
    dayOffset: number
    startMin: number
    durationMin: number
    /** a new block each, beside one of that name already on its day */
    fresh: true
  }[]
  /** the line after plan's receipt: what the sessions reach; null when the
      week wants none (a cap alone, or a floor already met) */
  tail: string | null
  /** the item as the week read it, for one block now beside it */
  item: PlanItem
}

/** What the planner knows of an item's own length and window (the store's
    resolveTaskSpec reads the owner's rules and history) */
export interface ItemSpec {
  durationMin?: number
  window?: PlanItem['window']
  windowFirm?: boolean
}

const DAY_MS = 86_400_000
/** a session placed in this read, as the week the next one reads holds it */
const phantom = (
  p: { title: string; tag: Tag; dayKey: string; startMin: number; endMin: number },
  i: number
): Block => ({
  id: `budget-week-${i}`,
  title: p.title,
  tag: p.tag,
  dayKey: p.dayKey,
  startMin: p.startMin,
  endMin: p.endMin,
  protected: true,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'mew',
})
/** a session runs at least this long, so a few minutes short is one short session */
const SHORTEST = 15
const roundUp5 = (n: number) => Math.ceil(n / 5) * 5
const sessions = (n: number) => `${n} session${n === 1 ? '' : 's'}`
const span = (s: { startMin: number; endMin: number }) =>
  `${fmtTime(s.startMin)}–${fmtTime(s.endMin)}`
const these = (n: number) => (n === 1 ? 'this one' : `these ${spell(n)}`)
const UNDO = '"undo that" takes all of it back.'
const Cap = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`

/** The sessions a budget's week still wants, placed across the days left in
    it. A null tail when the week wants none: a cap alone, or a floor (a
    target) already met. */
export function budgetWeek(
  blocks: readonly Block[],
  budget: { match: string; spec: BudgetSpec },
  title: string,
  tag: Tag,
  own: ItemSpec,
  ctx: PlanCtx
): BudgetWeek {
  const { match, spec } = budget
  /* round 4 (R2): a block counts toward the budget it is placed for. The
     owner's words title it when the budget's ledger counts them, else the
     budget's own phrase does, so a floor met in blocks is met in the ledger
     and the same ask again finds it met */
  const ownTag = budgetTag(match) ?? tag
  const item: PlanItem = {
    title: countsFor(match)({ title, tag: ownTag }) ? title : match,
    tag: ownTag,
    durationMin: own.durationMin ?? 60,
    ...(own.window != null ? { window: own.window, windowFirm: own.windowFirm } : {}),
  }
  const week = weekKeys(fromDayKey(ctx.todayKey))
  const line = ledgerLine(blocks, match, spec, week, ctx.todayKey)
  const goal = spec.floor ?? spec.target
  const missing = spec.floor != null ? line.toFloor : line.toTarget
  if (goal == null || missing <= 0) return { places: [], tail: null, item }
  const days = week.filter((d) => d >= ctx.todayKey)
  const left = days.length
  const count = spec.unit === 'count'
  const n = count ? missing : Math.min(left, Math.max(1, Math.round(missing / item.durationMin)))
  const len = count ? item.durationMin : Math.max(SHORTEST, roundUp5(missing / n))
  const { placed } = planAcross(blocks, [{ ...item, durationMin: len, count: n }], ctx, left - 1)
  /* B2: what the sessions leave short goes into the free spans left, as long
     as the longest one (or the rest) and at least SHORTEST, more than one a
     day if need be; the scorer has the last word on each */
  let rest = count ? 0 : missing - placed.reduce((sum, p) => sum + p.endMin - p.startMin, 0)
  while (rest > 0) {
    const pool = [...blocks, ...placed.map((p, i) => phantom(p, i))]
    const room = Math.max(
      0,
      ...days.flatMap((d) =>
        freeWindows(
          pool,
          d,
          Math.max(ctx.hours.startMin, d === ctx.todayKey ? ctx.nowMin : 0),
          ctx.hours.endMin
        ).map((w) => w.endMin - w.startMin)
      )
    )
    let size = Math.max(SHORTEST, Math.min(roundUp5(rest), room - (room % 5)))
    let got: (typeof placed)[number] | undefined
    while (size >= SHORTEST && !got) {
      got = planAcross(pool, [{ ...item, durationMin: size, count: 1 }], ctx, left - 1).placed[0]
      size -= SHORTEST
    }
    if (!got) break
    placed.push(got)
    rest -= got.endMin - got.startMin
  }
  const places = placed.map((p) => ({
    title: item.title,
    tag: item.tag,
    dayOffset: Math.round(
      (fromDayKey(p.dayKey).getTime() - fromDayKey(ctx.todayKey).getTime()) / DAY_MS
    ),
    startMin: p.startMin,
    durationMin: p.endMin - p.startMin,
    fresh: true as const,
  }))
  const amount = count ? sessions : spanText
  const got = count ? places.length : places.reduce((sum, p) => sum + p.durationMin, 0)
  const yours = `your ${amount(goal)} ${spec.floor != null ? 'floor' : 'target'}`
  if (!places.length)
    return {
      places,
      item,
      tail: `The rest of this week is full: ${match} is ${amount(missing)} from ${yours}, and the week stays as it is.`,
    }
  return {
    places,
    item,
    tail:
      got >= missing
        ? `With ${these(places.length)}, ${match} reaches ${yours} this week. ${UNDO}`
        : `With ${these(places.length)}, ${match} is ${amount(missing - got)} from ${yours} this week, and the rest of the week is full. ${UNDO}`,
  }
}

/** One block now, the other option beside a budget's week: the item's own
    length at today's best free span, read on the week without the sessions
    just placed (`before` and `after` the week's placing; the same week when
    none were). Null when today has no room left for it. */
export function budgetOneOffer(
  before: readonly Block[],
  after: readonly Block[],
  item: PlanItem,
  ctx: PlanCtx
): { body: string; choice: { label: string; reply: string; preview: OptionPreview } } | null {
  const was = new Set(before.map((b) => b.id))
  const placed = after.filter((b) => !was.has(b.id))
  const rest = after.filter((b) => was.has(b.id))
  const [slot] = scoreSlots(
    rest,
    {
      title: item.title,
      tag: item.tag,
      durationMin: item.durationMin,
      ...(item.window ? { window: item.window, windowFirm: item.windowFirm } : {}),
    },
    ctx.todayKey,
    ctx.nowMin,
    ctx.prefs ?? [],
    undefined,
    0,
    undefined,
    ctx.bufferMin ?? 0,
    ctx.hours
  )
  if (!slot) return null
  /* past a cap, the offer says so, as a placement's receipt does (#334) */
  const cost = slot.notes?.find((x) => x.kind === 'budget')
  const at = `${item.title} today ${span(slot)}${cost ? ` (${cost.text})` : ''}`
  return {
    body: placed.length
      ? `One block now is the other option: ${at}, in place of ${these(placed.length)}.`
      : `One block now is one tap away: ${at}.`,
    choice: {
      label: 'one block now',
      reply: `add ${item.title} today`,
      preview: previewOf(ctx.todayKey, [
        ...placed.map((b) => ghostOf('remove', b)),
        addGhost(item.title, item.tag, slot),
      ]),
    },
  }
}

/** The tap on one block now: while the week's sessions stand where they were
    placed, open, and today's span is still free and ahead, they go and the
    one block lands; otherwise the week stays as it is. */
export function budgetOne(
  blocks: readonly Block[],
  p: OptionPreview | undefined,
  todayKey: string,
  nowMin: number,
  prefs: readonly PrefPayload[]
): { blocks?: Block[]; gone?: string[]; line: string } {
  const add = p?.ghosts.find((g) => g.kind === 'add')
  const gone = (p?.ghosts ?? []).flatMap((g) =>
    g.kind === 'remove' && g.blockId ? [g.blockId] : []
  )
  const rest = blocks.filter((b) => !gone.includes(b.id))
  const air = add ? freeWindows([...rest], add.dayKey, add.startMin, add.endMin) : []
  const made =
    p &&
    add &&
    previewFresh([...blocks], p, todayKey) &&
    add.startMin >= nowMin &&
    air.length === 1 &&
    air[0].startMin === add.startMin &&
    air[0].endMin === add.endMin
      ? place([...rest], {
          title: add.title,
          tag: add.tag,
          dayKey: add.dayKey,
          startMin: add.startMin,
          endMin: add.endMin,
          protected: false,
          estimateSource: 'mew',
        })
      : null
  if (!add || !made)
    return {
      line: `The week has changed since that offer, so everything stays as it is; "plan ${add?.title ?? 'it'} this week" reads it again.`,
    }
  const one = gone.length === 1
  const after = [...rest, made]
  /* where the budget stands after the tap (Y3): past its cap, as a
     placement's receipt says it (#334); a floor or a target, its ledger line */
  const b = budgetFor(prefs, add.title)
  const now = b && ledgerLine(after, b.match, b.spec, weekKeys(fromDayKey(todayKey)), todayKey)
  const cap = b?.spec.cap
  const past =
    b && now?.overCap && cap != null
      ? ` (takes ${b.match} past your ${b.spec.unit === 'count' ? sessions(cap) : spanText(cap)} a week)`
      : ''
  const stands =
    b && now && (b.spec.floor != null || b.spec.target != null) ? ` ${Cap(now.line)}.` : ''
  return {
    blocks: after,
    gone,
    line: `${Cap(add.title)} ${
      gone.length
        ? `is one block now, today ${span(add)}${past}; the ${one ? 'block' : `${spell(gone.length)} blocks`} placed for the week ${one ? 'is' : 'are'} taken back, and "undo that" returns ${one ? 'it' : 'them'}.`
        : `is held today ${span(add)}${past}; "undo that" takes it back.`
    }${stands}`,
  }
}
