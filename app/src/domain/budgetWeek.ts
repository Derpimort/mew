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
   already met, places nothing here: the store says its ledger line. */

import { ledgerLine, spanText, type BudgetSpec } from './ledger'
import type { PlanCtx } from './placement'
import { planAcross, type PlanItem } from './planAcross'
import { addGhost, ghostOf, previewFresh, previewOf, type OptionPreview } from './preview'
import { scoreSlots } from './scheduler'
import { fmtTime, fromDayKey, spell, weekKeys } from './time'
import type { Block, Tag } from './types'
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
  /** the line after plan's receipt: what the sessions reach */
  tail: string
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
/** a session runs at least this long, so a few minutes short is one short session */
const SHORTEST = 15
const roundUp5 = (n: number) => Math.ceil(n / 5) * 5
const sessions = (n: number) => `${n} session${n === 1 ? '' : 's'}`
const span = (s: { startMin: number; endMin: number }) =>
  `${fmtTime(s.startMin)}–${fmtTime(s.endMin)}`
const these = (n: number) => (n === 1 ? 'this one' : `these ${spell(n)}`)
const UNDO = '"undo that" takes all of it back.'

/** The sessions a budget's week still wants, placed across the days left in
    it. Null when the week wants none: a cap alone, or a floor (a target)
    already met. */
export function budgetWeek(
  blocks: readonly Block[],
  budget: { match: string; spec: BudgetSpec },
  title: string,
  tag: Tag,
  own: ItemSpec,
  ctx: PlanCtx
): BudgetWeek | null {
  const { match, spec } = budget
  const item: PlanItem = {
    title,
    tag,
    durationMin: own.durationMin ?? 60,
    ...(own.window != null ? { window: own.window, windowFirm: own.windowFirm } : {}),
  }
  const week = weekKeys(fromDayKey(ctx.todayKey))
  const line = ledgerLine(blocks, match, spec, week, ctx.todayKey)
  const goal = spec.floor ?? spec.target
  const missing = spec.floor != null ? line.toFloor : line.toTarget
  if (goal == null || missing <= 0) return null
  const left = week.filter((d) => d >= ctx.todayKey).length
  const count = spec.unit === 'count'
  const n = count ? missing : Math.min(left, Math.max(1, Math.round(missing / item.durationMin)))
  const len = count ? item.durationMin : Math.max(SHORTEST, roundUp5(missing / n))
  const { placed } = planAcross(blocks, [{ ...item, durationMin: len, count: n }], ctx, left - 1)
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
    just placed (`before` and `after` the week's placing). Null when today has
    no room left for it. */
export function budgetOneOffer(
  before: readonly Block[],
  after: readonly Block[],
  item: PlanItem,
  ctx: PlanCtx
): { body: string; choice: { label: string; reply: string; preview: OptionPreview } } | null {
  const was = new Set(before.map((b) => b.id))
  const placed = after.filter((b) => !was.has(b.id))
  const rest = after.filter((b) => was.has(b.id))
  if (!placed.length) return null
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
  return {
    body: `One block now is the other option: ${item.title} today ${span(slot)}, in place of ${these(placed.length)}.`,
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
  nowMin: number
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
  return {
    blocks: [...rest, made],
    gone,
    line: `${add.title.charAt(0).toUpperCase()}${add.title.slice(1)} is one block now, today ${span(add)}; the ${one ? 'block' : `${spell(gone.length)} blocks`} placed for the week ${one ? 'is' : 'are'} taken back, and "undo that" returns ${one ? 'it' : 'them'}.`,
  }
}
