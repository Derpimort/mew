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
   · one offer of a kind per subject: the later one stands.
   Pure: the store hands it the queue and the tick's context. */

import type { Block, ChatMessage, NudgeId } from '../types'
import { findFreeSlot } from '../week'
import { addDaysKey, dayKey } from '../time'
import { closeLoopOffer, NUDGES, type NudgeCtx, type NudgeInstance } from './library'

/* true for the day (or the moment) they were made on */
const DAY_BOUND: ReadonlySet<string> = new Set<NudgeId>([
  'drift',
  'guard',
  'start-by',
  'heads-up',
  'post-buffer',
  'debrief',
  'evening-wrap',
  'protect-rest',
  'morning-brief',
  'weekly-ritual',
  'fresh-start',
])

/** The queue as it should post now, in the order it was made. */
export function settleQueued(queued: ChatMessage[], ctx: NudgeCtx): ChatMessage[] {
  const made = queued.flatMap((m) => {
    const ended = dayKey(new Date(m.ts)) < ctx.todayKey
    /* the day's proposal is the one queued line that is no nudge */
    if (ended && (m.role !== 'nudge' || DAY_BOUND.has(m.nudgeType ?? ''))) return []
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

/** An offer made on an earlier day, made again now: the new message, null
    when its subject has gone, undefined for a kind that keeps its words. */
function remade(m: ChatMessage, ctx: NudgeCtx): ChatMessage | null | undefined {
  const p = m.payload ?? {}
  const again = (built: Omit<NudgeInstance, 'type' | 'label'>): ChatMessage => ({
    ...m,
    ts: ctx.nowMs,
    body: built.body,
    actions: built.actions,
    payload: built.payload,
  })
  if (m.nudgeType === 'close-loop') {
    const b = ctx.blocks.find((x) => x.id === p.blockId)
    /* done, gone, or moved to a day still ahead: the loop has closed */
    if (!b || b.status !== 'open' || b.external || b.dayKey >= ctx.todayKey) return null
    const slot = slotFor(ctx, b, String(p.toDayKey), Number(p.toStartMin))
    return slot ? again(closeLoopOffer(b, slot, ctx.todayKey, ctx.nowMin >= 12 * 60)) : null
  }
  if (m.nudgeType === 'right-size' || m.nudgeType === 'break-smaller') {
    const def = NUDGES.find((d) => d.id === m.nudgeType)!
    if (!def.trigger(ctx)) return null
    const built = def.build(ctx)
    const same =
      m.nudgeType === 'right-size'
        ? built.payload.dayKey === p.dayKey
        : built.payload.blockId === p.blockId
    return same ? again(built) : null
  }
  return undefined
}

/** The slot an open block was offered, while it is ahead and still free; else
    the next free span: today from a quarter hour on, then the next three
    days from 9:00, as the evening's offer searched. */
function slotFor(
  ctx: NudgeCtx,
  b: Block,
  toDayKey: string,
  toStartMin: number
): { toDayKey: string; toStartMin: number } | null {
  const dur = b.endMin - b.startMin
  const ahead = toDayKey > ctx.todayKey || (toDayKey === ctx.todayKey && toStartMin >= ctx.nowMin)
  if (ahead && findFreeSlot(ctx.blocks, toDayKey, dur, toStartMin, toStartMin + dur))
    return { toDayKey, toStartMin }
  const today = findFreeSlot(ctx.blocks, ctx.todayKey, dur, Math.max(ctx.nowMin + 15, 9 * 60))
  if (today) return { toDayKey: ctx.todayKey, toStartMin: today.startMin }
  for (let i = 1; i <= 3; i++) {
    const key = addDaysKey(ctx.todayKey, i)
    const slot = findFreeSlot(ctx.blocks, key, dur, 9 * 60)
    if (slot) return { toDayKey: key, toStartMin: slot.startMin }
  }
  return null
}
