/* What MEW queued inside quiet hours, checked again when they end. A MEW left
   open overnight queues what it makes from 18:30 and posts it at 08:30; each
   line it posts then has to be true THAT morning:
   · a line about a day that has ended stays with that day: the brief, the
     wrap, the debrief, the Sunday shaping invite, a moment's nudge (drift, a
     heads-up …) and the day's proposal made on an earlier day;
   · an offer is made again from the week as it is now: the carry-over
     (close-loop) names today in today's words, keeps its slot while it is
     still free and finds the next free span when it is taken; the right-size
     and the starter offers are built afresh. One whose subject has gone (the
     block done, the day no longer heavy) is let go;
   · one offer of a kind per subject: the later one stands;
   · a moment's line (a heads-up, a start-by, a just-wrapped, a drift or guard
     check-in, a rest asked about) is true for its moment alone: made earlier
     the same morning, it posts only while that moment still holds at the
     flush, in now's words (a meeting at 8:00 has its heads-up at 7:50, and
     at 8:30 that line has gone by).
   Pure: the store hands it the queue and the tick's context. */

import type { Block, ChatMessage, NudgeId } from '../types'
import { findFreeSlot } from '../week'
import { addDaysKey, dayKey } from '../time'
import { closeLoopOffer, NUDGES, type NudgeCtx, type NudgeInstance } from './library'

/* true for the moment they were made in */
const MOMENT: ReadonlySet<string> = new Set<NudgeId>([
  'drift',
  'guard',
  'start-by',
  'heads-up',
  'post-buffer',
  'protect-rest',
])
/* true for the day they were made on */
const DAY_BOUND: ReadonlySet<string> = new Set<NudgeId>([
  ...(MOMENT as Set<NudgeId>),
  'debrief',
  'evening-wrap',
  'morning-brief',
  'weekly-ritual',
  'fresh-start',
])

/** The queue as it should post now, in the order it was made. */
export function settleQueued(queued: ChatMessage[], ctx: NudgeCtx): ChatMessage[] {
  const made = queued.flatMap((m) => {
    const ended = dayKey(new Date(m.ts)) < ctx.todayKey
    if (ended && DAY_BOUND.has(m.nudgeType ?? '')) return []
    if (MOMENT.has(m.nudgeType ?? '')) {
      const now = stillNow(m, ctx)
      return now ? [now] : []
    }
    if (!ended) return [m]
    const again = remade(m, ctx)
    return again === undefined ? [m] : again ? [again] : []
  })
  /* one per kind and subject, the latest standing */
  const seen = new Set<string>()
  return made
    .reverse()
    .filter((m) => {
      const id = `${m.role}:${m.nudgeType ?? ''}:${subject(m)}`
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    .reverse()
}

function subject(m: ChatMessage): string {
  const p = m.payload ?? {}
  if (m.nudgeType === 'right-size') return String(p.dayKey)
  if (m.nudgeType === 'close-loop' || m.nudgeType === 'break-smaller') return String(p.blockId)
  return m.body
}

/** the message made again at the flush, in the words just built */
const again = (
  m: ChatMessage,
  ctx: NudgeCtx,
  built: Omit<NudgeInstance, 'type' | 'label'>
): ChatMessage => ({
  ...m,
  ts: ctx.nowMs,
  body: built.body,
  actions: built.actions,
  payload: built.payload,
})

/** A moment's line made earlier this morning, at the flush: as made while its
    moment still holds (the drift check-in counts its minutes again), else
    null. Each reads the block it names in the week as it is now. */
function stillNow(m: ChatMessage, ctx: NudgeCtx): ChatMessage | null {
  const p = m.payload ?? {}
  const find = (id: unknown) =>
    ctx.blocks.find((b) => b.id === id && b.status === 'open' && b.dayKey === ctx.todayKey)
  const current = ctx.live.current?.id === p.blockId
  switch (m.nudgeType) {
    case 'heads-up': {
      /* "Standup at 8:00 — …": until the meeting starts */
      const b = find(p.blockId)
      return b && b.startMin > ctx.nowMin ? m : null
    }
    case 'start-by': {
      /* "start Report by 8:10 …": until that latest start */
      const b = find(p.blockId)
      return b &&
        b.startedAt == null &&
        b.due != null &&
        ctx.nowMin <= b.due - (b.endMin - b.startMin)
        ? m
        : null
    }
    case 'post-buffer': {
      /* "Standup just wrapped": the minutes after it, as its trigger reads them */
      const b = ctx.blocks.find((x) => x.id === p.blockId && x.dayKey === ctx.todayKey)
      return b && b.endMin <= ctx.nowMin && ctx.nowMin - b.endMin <= 12 ? m : null
    }
    case 'drift': {
      /* the queued card is that block's one ask, so its trigger reads as unasked */
      const def = NUDGES.find((d) => d.id === 'drift')!
      return current && def.trigger({ ...ctx, lastDriftBlockId: null })
        ? again(m, ctx, def.build(ctx))
        : null
    }
    case 'guard': {
      const def = NUDGES.find((d) => d.id === 'guard')!
      return current && def.trigger(ctx) ? m : null
    }
    case 'protect-rest': {
      /* two forms, both while the rest is still ahead: "Deck is set to run
         over your walk" ({ restId, intruderId }) while the work is still on
         it, and "Rest has slipped two days running …" ({ restId }) */
      const rest = find(p.restId)
      if (!rest || rest.startMin <= ctx.nowMin) return null
      if (p.intruderId == null) return m
      const work = find(p.intruderId)
      return work && work.startMin < rest.endMin && rest.startMin < work.endMin ? m : null
    }
    default:
      return null
  }
}

/** An offer made on an earlier day, made again now: the new message, null
    when its subject has gone, undefined for a kind that keeps its words. */
function remade(m: ChatMessage, ctx: NudgeCtx): ChatMessage | null | undefined {
  const p = m.payload ?? {}
  if (m.nudgeType === 'close-loop') {
    const b = ctx.blocks.find((x) => x.id === p.blockId)
    /* done, gone, or moved to a day still ahead: the loop has closed */
    if (!b || b.status !== 'open' || b.external || b.dayKey >= ctx.todayKey) return null
    const slot = carrySlot(
      ctx.blocks,
      ctx.todayKey,
      ctx.nowMin,
      ctx.eodMin,
      b,
      String(p.toDayKey),
      Number(p.toStartMin)
    )
    return slot ? again(m, ctx, closeLoopOffer(b, slot, ctx.todayKey, ctx.pastDayEnd)) : null
  }
  if (m.nudgeType === 'right-size' || m.nudgeType === 'break-smaller') {
    const def = NUDGES.find((d) => d.id === m.nudgeType)!
    if (!def.trigger(ctx)) return null
    const built = def.build(ctx)
    const same =
      m.nudgeType === 'right-size'
        ? built.payload.dayKey === p.dayKey
        : built.payload.blockId === p.blockId
    return same ? again(m, ctx, built) : null
  }
  return undefined
}

/** The slot an open block was offered, while it is ahead and still free; else
    the next free span: today from a quarter hour on, while the owner's day is
    on (`eodMin`, engine.ts dayEndOf), then the next three days from 9:00, as
    the evening's offer searched. The morning's settle and the chip's tap both
    read it (a tap on "Today at 16:00" after 16:00 has gone, or been taken,
    finds the next one). */
export function carrySlot(
  blocks: Block[],
  todayKey: string,
  nowMin: number,
  eodMin: number,
  b: Block,
  toDayKey: string,
  toStartMin: number
): { toDayKey: string; toStartMin: number } | null {
  const dur = b.endMin - b.startMin
  const ahead = toDayKey > todayKey || (toDayKey === todayKey && toStartMin >= nowMin)
  if (ahead && findFreeSlot(blocks, toDayKey, dur, toStartMin, toStartMin + dur))
    return { toDayKey, toStartMin }
  /* past the day's end the search starts tomorrow, as the evening's offer did */
  if (nowMin < eodMin) {
    const today = findFreeSlot(blocks, todayKey, dur, Math.max(nowMin + 15, 9 * 60), eodMin)
    if (today) return { toDayKey: todayKey, toStartMin: today.startMin }
  }
  for (let i = 1; i <= 3; i++) {
    const key = addDaysKey(todayKey, i)
    const slot = findFreeSlot(blocks, key, dur, 9 * 60)
    if (slot) return { toDayKey: key, toStartMin: slot.startMin }
  }
  return null
}
