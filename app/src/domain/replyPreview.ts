/* Reading a chip's reply into an OptionPreview (PLANNER slice 0).

   A chip's reply is plain chat, spoken when it is picked. This reads it the way
   the rules floor and the executors will, through chipReplyEffect (the
   pick-time resolver) and the placement readings the executors themselves use
   (week.clearSweep, week.copySlot, week.replanTarget, week.nextFreeStartMin,
   scheduler.oracleFloorMin, scenarios.planGoesToPicker), and draws what the
   pick would do. A store test picks every drawn option for real and checks it
   landed as drawn (state/__tests__/option-previews.test.ts).

   Loaded lazily: the store imports this module after first paint and fills a
   chip's preview from it; the contract itself lives in domain/preview.ts. */

import type {
  Block,
  ChatChoice,
  ClearScope,
  PlanMode,
  PlannableHours,
  PrefPayload,
  ScheduleIntent,
  Tag,
  TimeWindow,
} from './types'
import { DEFAULT_PLANNABLE_HOURS } from './types'
import { batchActsNow, planBatch, type BatchOp, type BatchScope, type BatchSelector } from './batch'
import { chipReplyEffect, type ChipEffect } from './chipEffect'
import { captureLeadIn, parseCommand } from './parse'
import { parseTimeValue } from './prefs'
import {
  addGhost,
  editedSpan,
  ghostOf,
  previewOf,
  type BlockTouch,
  type GhostBlock,
  type OptionPreview,
} from './preview'
import { expandRrule, RRULE_DEFAULT_WEEKS, type Rrule } from './recurrence'
import { planGoesToPicker } from './scenarios'
import { oracleFloorMin } from './scheduler'
import { nextPartTitle, splitGeometry } from './split'
import { placementLabel } from './placement'
import { addDaysKey, dayKey, dayWord, fmtTime, minOfDay } from './time'
import * as week from './week'

/** What the preview of a chip's reply reads besides the week: the owner's
    plannable hours, meeting buffer and plan-mode gear, the same the executor
    places by, and (when the store has them) the length a standing rule or the
    owner's history gives a task with none stated (execPlan's resolveTaskSpec). */
export interface ReplyPreviewCtx {
  todayKey?: string
  hours?: PlannableHours
  bufferMin?: number
  planMode?: PlanMode
  lengthOf?: (title: string, tag: Tag) => number | undefined
  /** the owner's active rules (which blocks hold a fixed time), as the
      executor reads them */
  prefs?: PrefPayload[]
}

/** The chip replies that leave the week as it is: an acknowledgment ("ok,
    keep it as it is", "ok, leave them as they are", "ok, keep it as planned",
    "ok, not now", "no thanks"). */
export const KEEP_REPLY =
  /^\s*(?:ok(?:ay)?,?\s+)?(?:(?:keep|leave)\s+(?:it|them|both|everything)\s+(?:as|where)\s+(?:(?:it|they)\s+)?(?:is|are|planned)|not now|no,? thanks)\s*[.!]?\s*$/i

/** The preview of a chip whose pick speaks `reply`, resolved at `now` the way
    the rules floor and the executors will. What the reader can work out it
    draws: ghosts for blocks added, moved, resized and removed, a `range` where
    the slot oracle picks the time, touches for a rename, a retag or a
    completion. A reply that changes the week in a way only the pick settles (a
    reply only the model reads, a block MEW asks about first) carries
    `unresolved`. What is left, `ghosts: []` with no mark, is a reply that
    leaves the week as it is: an acknowledgment, a capture, a stated
    preference, a view, the weekly ritual's picker. */
export function replyPreview(
  blocks: Block[],
  reply: string,
  now: Date,
  ctx: ReplyPreviewCtx = {}
): OptionPreview {
  const todayKey = ctx.todayKey ?? dayKey(now)
  const parts = replyParts(blocks, reply, now, todayKey, ctx)
  const touches = parts.touches ?? []
  /* the rule the contract keeps: a reply that changes the week carries a
     ghost, a touch or the unresolved mark */
  const unresolved =
    parts.unresolved || (!parts.leavesWeek && !parts.ghosts.length && !touches.length)
  return previewOf(todayKey, parts.ghosts, [], { touches, unresolved })
}

/** What one reply would do, before the contract's rule marks it. `leavesWeek`
    says the reader KNOWS the week stays as it is (an acknowledgment, a view,
    a sweep that finds nothing); without it, no ghost and no touch reads as
    "MEW works it out at the pick". */
interface ReplyParts {
  ghosts: GhostBlock[]
  touches?: BlockTouch[]
  unresolved?: boolean
  leavesWeek?: boolean
}

const drawn = (ghosts: GhostBlock[], touches: BlockTouch[] = []): ReplyParts => ({
  ghosts,
  touches,
})
const STAYS: ReplyParts = { ghosts: [], leavesWeek: true }
const AT_PICK: ReplyParts = { ghosts: [], unresolved: true }

type Scope = 'this' | 'following' | 'series' | undefined

/** The occurrences a scope word reaches from `b`: the block alone, it and the
    later open occurrences of its series, or the whole open series. Later reads
    the day first and the clock second, as a batch's scope does. */
function scoped(blocks: Block[], b: Block, scope: Scope): Block[] {
  if (!scope || scope === 'this' || !b.recurringBlockId) return [b]
  return week
    .seriesOf(blocks, b)
    .filter(
      (o) =>
        scope === 'series' ||
        o.id === b.id ||
        o.dayKey > b.dayKey ||
        (o.dayKey === b.dayKey && o.startMin > b.startMin)
    )
}

/** A start shifted within the day, kept whole inside it (the executor's clamp). */
const clampStart = (startMin: number, durMin: number) =>
  Math.max(0, Math.min(24 * 60 - durMin, startMin))

/** What a block keeps of an edit that a ghost cannot draw: the name, the tag,
    focus or background, a due time. */
function editLabel(patch: {
  title?: string
  tag?: Tag
  attention?: 'focus' | 'background'
  due?: number
}): string | null {
  const parts = [
    patch.title != null ? `renamed to ${patch.title}` : null,
    patch.tag != null ? `tagged ${patch.tag}` : null,
    patch.attention === 'background'
      ? 'runs in the background'
      : patch.attention === 'focus'
        ? 'holds your focus'
        : null,
    patch.due != null ? `due ${fmtTime(patch.due)}` : null,
  ].filter((x): x is string => !!x)
  return parts.length ? parts.join(', ') : null
}

/** An add the slot oracle places somewhere in `[earliest, latest + len]` on its
    day: drawn at the window's first start, hatched across the window. */
function rangeAdd(
  title: string,
  tag: Tag,
  key: string,
  earliest: number,
  latestEnd: number,
  len: number
): GhostBlock | null {
  const latest = latestEnd - len
  if (latest < earliest) return null
  return {
    ...addGhost(title, tag, { dayKey: key, startMin: earliest, endMin: earliest + len }),
    range: { earliestStartMin: earliest, latestStartMin: latest, minMin: len, maxMin: len },
  }
}

function replyParts(
  blocks: Block[],
  reply: string,
  now: Date,
  todayKey: string,
  ctx: ReplyPreviewCtx
): ReplyParts {
  const e = chipReplyEffect(blocks, reply, now, todayKey)
  if (!e) {
    /* the kinds that change nothing bound to a day. A recognised view, a
       stated preference and a capture said as one leave the week as it is; so
       does an acknowledgment. Any other conversation, and a bare phrase the
       floor would jot down, is read by the model at the pick: it may change
       the week, so MEW works it out then. */
    const ask = parseCommand(reply, now)
    if (ask.kind === 'remember' || ask.kind === 'insights' || ask.kind === 'list') return STAYS
    if (KEEP_REPLY.test(reply)) return STAYS
    if (ask.kind === 'capture' && captureLeadIn(reply)) return STAYS
    /* giveRoom: the pad offer posts its own exact preview (store); a bare "give
       room" reply grows whatever pad is pending at the pick */
    return AT_PICK
  }
  const byId = (id: unknown): Block | undefined =>
    typeof id === 'string' ? blocks.find((b) => b.id === id) : undefined
  const scope = (e.seriesScope ?? undefined) as Scope
  const hours = ctx.hours ?? DEFAULT_PLANNABLE_HOURS
  const bufferMin = ctx.bufferMin ?? 0
  const nowMin = minOfDay(now)
  const moveTo = (b: Block, key: string, startMin: number) =>
    ghostOf('move', b, { dayKey: key, startMin, endMin: startMin + week.duration(b) })
  /* #343: an edit that lands on a live series with no scope word asks "just
     this one or the series?" first, so the pick itself changes nothing yet */
  const asksScope = (b: Block) =>
    !scope && b.status === 'open' && (week.seriesMembership(blocks, b)?.count ?? 0) > 1

  switch (e.kind) {
    case 'ritual':
    case 'week':
      /* "plan my week" posts the scenario picker; each card carries its quote */
      return STAYS
    case 'remove': {
      const seen = new Set<string>()
      const hits = (e.remove as string[]).map(byId).filter((b): b is Block => !!b)
      /* #343: a drop that lands on one live series with no scope word (and no
         "all") asks this one / following / the series first */
      const sid = hits[0]?.recurringBlockId
      if (
        sid &&
        !parseCommand(reply, now).remove?.all &&
        hits.every((b) => b.recurringBlockId === sid) &&
        asksScope(hits[0])
      )
        return AT_PICK
      return drawn(
        hits
          .flatMap((b) => scoped(blocks, b, scope))
          .filter((b) => !seen.has(b.id) && !!seen.add(b.id))
          .map((b) => ghostOf('remove', b))
      )
    }
    case 'clear': {
      /* exactly the broom's reach: one rule with execClear (week.clearSweep).
         Done blocks stay; a sweep that finds nothing open leaves the week */
      const swept = week.clearSweep(blocks, e.scope as ClearScope | undefined, todayKey)
      return swept.length ? drawn(swept.map((b) => ghostOf('remove', b))) : STAYS
    }
    case 'complete': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      return b.status === 'done' ? STAYS : drawn([], [{ blockId: b.id, label: 'marked done' }])
    }
    case 'move': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      const toKey = (e.toKey as string | null) ?? b.dayKey
      const dur = week.duration(b)
      if (e.toStartMin != null) return drawn([moveTo(b, toKey, e.toStartMin as number)])
      if (e.relStartMin != null)
        return drawn([moveTo(b, toKey, clampStart(b.startMin + (e.relStartMin as number), dur))])
      if (e.toKey == null) return AT_PICK
      /* a day with no time: the slot oracle picks the start inside the owner's
         hours (from now, today), so the ghost holds the window and sits at the
         block's own clock within it. A day with no free stretch that long is
         settled at the pick. */
      const earliest = oracleFloorMin(toKey === todayKey, nowMin, hours.startMin)
      const others = blocks.filter((o) => o.id !== b.id)
      if (!week.findFreeSlot(others, toKey, dur, earliest, hours.endMin, bufferMin)) return AT_PICK
      const latest = Math.max(earliest, hours.endMin - dur)
      const at = Math.max(earliest, Math.min(latest, b.startMin))
      return drawn([
        {
          ...moveTo(b, toKey, at),
          range: { earliestStartMin: earliest, latestStartMin: latest, minMin: dur, maxMin: dur },
        },
      ])
    }
    case 'resize':
    case 'edit': {
      const b = byId(e.target)
      const patch = (e.kind === 'resize' ? e.resize : e.edit) as
        | {
            startMin?: number
            endMin?: number
            durationMin?: number
            relDurationMin?: number
            title?: string
            tag?: Tag
            attention?: 'focus' | 'background'
            due?: number
          }
        | undefined
      if (!b || !patch) return AT_PICK
      const timed =
        patch.startMin != null ||
        patch.endMin != null ||
        patch.durationMin != null ||
        patch.relDurationMin != null
      if (asksScope(b) && (timed || patch.title != null)) return AT_PICK
      const reach = scoped(blocks, b, scope)
      const label = editLabel(patch)
      const touches = label ? reach.map((o) => ({ blockId: o.id, label })) : []
      const ghosts = timed
        ? reach.map((o) => {
            const span = editedSpan(o, patch)
            const kind = span.startMin !== o.startMin ? 'move' : 'resize'
            return ghostOf(kind, o, { dayKey: o.dayKey, ...span })
          })
        : []
      return drawn(ghosts, touches)
    }
    case 'duplicate': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      const toKey = (e.toKey as string | undefined) ?? b.dayKey
      const dur = week.duration(b)
      const rrule = e.rrule as Rrule | undefined
      if (rrule) {
        /* the copy seeds a new series: execDuplicate's walk, one add per date */
        const anchor = (e.toStartMin as number | undefined) ?? b.startMin
        return drawn(
          expandRrule(
            rrule,
            toKey,
            anchor,
            dur,
            toKey,
            addDaysKey(toKey, RRULE_DEFAULT_WEEKS * 7)
          ).map((o) =>
            addGhost(b.title, b.tag, { dayKey: o.dayKey, startMin: o.startMin, endMin: o.endMin })
          )
        )
      }
      let startMin =
        (e.toStartMin as number | undefined) ?? (toKey !== b.dayKey ? b.startMin : undefined)
      if (startMin == null) {
        /* a copy on its own day with no time: execDuplicate's own reading */
        const slot = week.copySlot(blocks, toKey, dur, { todayKey, nowMin, hours, bufferMin })
        /* PLANNER slice 1: no clean slot, and the copy still lands at the best
           place the tiers find (past the usual hours, another day, shared
           time), which reads the owner's fixed times: settled at the pick */
        if (!slot) return AT_PICK
        startMin = slot.startMin
      }
      return drawn([addGhost(b.title, b.tag, { dayKey: toKey, startMin, endMin: startMin + dur })])
    }
    case 'relmove': {
      const b = byId(e.target)
      const rel = e.relmove as { direction: string; amountMin?: number } | undefined
      if (!b || !rel) return AT_PICK
      const dur = week.duration(b)
      if (rel.direction === 'earlier' || rel.direction === 'later') {
        const amt = rel.amountMin ?? 30
        return drawn([
          moveTo(
            b,
            b.dayKey,
            clampStart(b.startMin + (rel.direction === 'earlier' ? -amt : amt), dur)
          ),
        ])
      }
      if (rel.direction === 'next_day')
        return drawn([moveTo(b, addDaysKey(b.dayKey, 1), b.startMin)])
      /* next_free: the earliest clear slot from now, its own slot read as free */
      const slot = week.nextFreeSlot(
        blocks.filter((o) => o.id !== b.id),
        todayKey,
        week.nextFreeStartMin(nowMin),
        dur,
        13,
        bufferMin,
        hours
      )
      if (!slot) return AT_PICK // PLANNER slice 1: it still lands, through the tiers
      if (slot.dayKey === b.dayKey && slot.startMin === b.startMin) return STAYS // already there
      return drawn([moveTo(b, slot.dayKey, slot.startMin)])
    }
    case 'split': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      const around = e.around as { startMin: number; endMin: number } | string | null | undefined
      const gap =
        e.gapStartMin != null
          ? { startMin: e.gapStartMin as number, endMin: e.gapEndMin as number }
          : typeof around === 'string'
            ? byId(around)
            : (around ?? undefined)
      if (!gap || asksScope(b)) return AT_PICK // #343: a live series asks how far first
      const tailMin = (e.tailMin as number | null) ?? undefined
      /* a scope word splits every occurrence it reaches around the same clock gap */
      return drawn(
        scoped(blocks, b, scope).flatMap((o) => {
          const geo = splitGeometry(o, gap.startMin, gap.endMin, tailMin)
          if (!geo.ok) return []
          return [
            ghostOf('resize', o, { dayKey: o.dayKey, ...geo.head }),
            addGhost(nextPartTitle(o.title.split('—')[0].trim()), o.tag, {
              dayKey: o.dayKey,
              ...geo.tail,
            }),
          ]
        })
      )
    }
    case 'merge': {
      /* execMerge's resolution: the parts on one day, joined into the first
         over whatever holds time between them (PLANNER 1c), or nothing at all
         (MEW says what keeps them apart) */
      const ask = parseCommand(reply, now)
      const cands = week.mergeCandidates(blocks, ask.query ?? '', todayKey, {
        dayKey:
          ask.merge?.dayOffset != null ? addDaysKey(todayKey, ask.merge.dayOffset) : undefined,
        at: ask.at ? parseTimeValue(ask.at) : null,
      })
      if (cands.status !== 'ok') return cands.status === 'single' ? STAYS : AT_PICK
      const run = week.mergeRun(
        blocks,
        cands.parts.map((p) => p.id)
      )
      if (!run.ok) return STAYS
      const keep = run.keep
      return drawn([
        ghostOf(run.startMin !== keep.startMin ? 'move' : 'resize', keep, {
          dayKey: keep.dayKey,
          startMin: run.startMin,
          endMin: run.endMin,
        }),
        ...run.removeIds
          .map(byId)
          .filter((p): p is Block => !!p)
          .map((p) => ghostOf('remove', p)),
      ])
    }
    case 'batch': {
      /* the sweep the executor plans, read from the same parse it acts on */
      const bt = parseCommand(reply, now).batch
      if (!bt) return AT_PICK
      const sel: BatchSelector = {
        dayKey: addDaysKey(todayKey, bt.dayOffset ?? 0),
        afterMin: bt.afterMin != null && bt.afterMin > 0 ? bt.afterMin : undefined,
        beforeMin: bt.beforeMin != null && bt.beforeMin < 24 * 60 ? bt.beforeMin : undefined,
        tag: bt.tag,
        titleQuery: bt.titleQuery?.trim() || undefined,
      }
      if (bt.op === 'setTag' && !bt.toTag) return AT_PICK
      const op: BatchOp =
        bt.op === 'setTag'
          ? { kind: 'setTag', tag: bt.toTag! }
          : bt.op === 'shift'
            ? { kind: 'shift', deltaMin: bt.deltaMin ?? 0 }
            : { kind: 'moveToDay', toDayKey: addDaysKey(todayKey, bt.toDayOffset ?? 0) }
      if (op.kind === 'shift' && !op.deltaMin) return STAYS
      const plan = planBatch(blocks, sel, op, ctx.prefs ?? [], scope as BatchScope | undefined)
      const moves = plan.moves
      if (!moves.length) return STAYS // MEW names what stays put, and why
      /* a wide sweep offers its list first; its yes chip carries its own picture */
      if (!batchActsNow(plan, op, { count: bt.confirmCount, token: bt.confirmToken }))
        return AT_PICK
      /* a retag keeps every span: each block it reaches wears the new tag */
      if (op.kind === 'setTag')
        return drawn(
          [],
          moves.map((m) => ({ blockId: m.block.id, label: `tagged ${op.tag}` }))
        )
      return drawn(
        moves.map((m) =>
          ghostOf('move', m.block, { dayKey: m.dayKey, startMin: m.startMin, endMin: m.endMin })
        )
      )
    }
    case 'plan':
      return planParts(
        blocks,
        e,
        parseCommand(reply, now).places ?? [],
        todayKey,
        nowMin,
        hours,
        ctx
      )
    default:
      /* undo and any kind not modelled here: MEW works it out at the pick */
      return AT_PICK
  }
}

type PlanPlace = {
  title: string
  tag: Tag
  dayKey: string
  startMin?: number
  endMin?: number
  durationMin?: number
  attention?: 'focus' | 'background'
  rrule?: Rrule
  /** #117: "tonight" places from the classic day's end; task 93: "this
      afternoon" inside the afternoon */
  window?: TimeWindow
}

/** A plan reply's picture, as execPlan lands it: a place with a clock is an
    add there (or a move, when its block already lives on that day); one with
    no clock lands where the slot oracle scores best inside the owner's hours,
    drawn as a range (a day with no free stretch that long settles at the
    pick); a kept-free window is held as "Kept free". A braindump of
    un-pinned places that the floor turns into the scenario picker (plan-mode
    gear) is worked out at the pick, and its cards carry their own quotes. */
function planParts(
  blocks: Block[],
  e: ChipEffect,
  asked: NonNullable<ScheduleIntent['places']>,
  todayKey: string,
  nowMin: number,
  hours: PlannableHours,
  ctx: ReplyPreviewCtx
): ReplyParts {
  const places = (e.places ?? []) as PlanPlace[]
  const frees = (e.frees ?? []) as { dayKey?: string; startMin: number; endMin: number }[]
  /* the floor's picker gear, the rule rules.ts routes by, read off the places as asked */
  if (planGoesToPicker(asked, frees.length, ctx.planMode)) return AT_PICK
  if (places.some((p) => p.rrule)) return AT_PICK // a series: its dates and fits settle at the pick
  const ghosts: GhostBlock[] = []
  let atPick = false // a place whose day has no free stretch for it settles at the pick
  for (const p of places) {
    const stated =
      p.durationMin ?? (p.startMin != null && p.endMin != null ? p.endMin - p.startMin : undefined)
    const len = stated ?? ctx.lengthOf?.(p.title, p.tag) ?? 60
    /* #89: a place whose block already lives on that day moves it, keeping its
       own length unless one was stated */
    const existing = week.replanTarget(
      blocks,
      { title: p.title, tag: p.tag, background: p.attention === 'background' },
      p.dayKey
    )
    if (p.startMin != null) {
      if (existing) {
        ghosts.push(
          ghostOf('move', existing, {
            dayKey: p.dayKey,
            startMin: p.startMin,
            endMin: p.startMin + (stated ?? week.duration(existing)),
          })
        )
      } else
        ghosts.push(
          addGhost(p.title, p.tag, {
            dayKey: p.dayKey,
            startMin: p.startMin,
            endMin: p.startMin + len,
          })
        )
      continue
    }
    if (p.attention === 'background') {
      /* a background hold claims no slot: it starts now-ish today, or at the
         start of the owner's day */
      const at =
        p.dayKey === todayKey ? Math.max(hours.startMin, Math.ceil(nowMin / 5) * 5) : hours.startMin
      ghosts.push(addGhost(p.title, p.tag, { dayKey: p.dayKey, startMin: at, endMin: at + len }))
      continue
    }
    if (p.dayKey < todayKey) continue // a day already lived has no slot to find
    const span = p.window && p.window !== 'evening' ? week.PART_SPAN[p.window] : undefined
    const earliest = Math.max(
      oracleFloorMin(p.dayKey === todayKey, nowMin, hours.startMin),
      p.window === 'evening' ? week.DAY_END : (span?.from ?? 0)
    )
    const lastEnd = Math.min(hours.endMin, span?.until ?? hours.endMin)
    if (existing) {
      const dur = stated ?? week.duration(existing)
      const latest = Math.max(earliest, lastEnd - dur)
      const at = Math.max(earliest, Math.min(latest, existing.startMin))
      ghosts.push({
        ...ghostOf('move', existing, { dayKey: p.dayKey, startMin: at, endMin: at + dur }),
        range: { earliestStartMin: earliest, latestStartMin: latest, minMin: dur, maxMin: dur },
      })
      continue
    }
    const g = week.findFreeSlot(blocks, p.dayKey, len, earliest, lastEnd, ctx.bufferMin ?? 0)
      ? rangeAdd(p.title, p.tag, p.dayKey, earliest, lastEnd, len)
      : null
    if (g) ghosts.push(g)
    else atPick = true
  }
  for (const f of frees) {
    if (f.dayKey == null) continue
    ghosts.push(
      addGhost('Kept free', 'rest', { dayKey: f.dayKey, startMin: f.startMin, endMin: f.endMin })
    )
  }
  return { ghosts, unresolved: atPick }
}

/** "add" made a block beside one of the same name that day (task 73): the
    ask under the receipt. One tap takes the new block back and moves the one
    already there to its time; the other keeps both. It rides the reader chunk
    (the bundle rule, board 4486), so a plan made before the reader is in
    names the twin in its receipt and offers the tap from the next one on. */
export function twinOffer(
  made: Block,
  kept: Block,
  todayKey: string
): { body: string; choices: ChatChoice[] } | null {
  const to = dayWord(made.dayKey, todayKey)
  if (!to) return null
  const base = made.title.split('—')[0].trim()
  return {
    body: `The new ${base} is held ${placementLabel(made, todayKey)}, and the one already there sits ${placementLabel(kept, todayKey)}.`,
    choices: [
      {
        id: 'alt',
        label: 'move the existing one instead',
        reply: `move the ${base} at ${fmtTime(kept.startMin)} to ${to} at ${fmtTime(made.startMin)}`,
        preview: previewOf(todayKey, [
          ghostOf('remove', made),
          ghostOf('move', kept, {
            dayKey: made.dayKey,
            startMin: made.startMin,
            endMin: made.startMin + week.duration(kept),
          }),
        ]),
        appliesPreview: true,
      },
      { id: 'keep', label: 'keep both', reply: 'ok, keep both', preview: previewOf(todayKey, []) },
    ],
  }
}
