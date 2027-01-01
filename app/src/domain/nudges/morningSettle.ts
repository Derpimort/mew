/* What MEW queued inside quiet hours, checked again when they end. The store
   loads this on the first flush; a failed load leaves the queue intact. Pure. */

import type { ChatMessage, NudgeId } from '../types'
import { dayKey } from '../time'
import { closeLoopOffer, NUDGES, type NudgeCtx, type NudgeInstance } from './library'
import { carrySlot, starterSlot } from './morning'

const MOMENT: ReadonlySet<string> = new Set<NudgeId>([
  'drift',
  'guard',
  'start-by',
  'heads-up',
  'post-buffer',
  'protect-rest',
])
const DAY_BOUND: ReadonlySet<string> = new Set<NudgeId>([
  ...(MOMENT as Set<NudgeId>),
  'debrief',
  'evening-wrap',
  'morning-brief',
  'weekly-ritual',
  'fresh-start',
])
const MADE_AGAIN_SAME_DAY: ReadonlySet<string> = new Set<NudgeId>([
  'break-smaller',
  'morning-brief',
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
    if (!ended && !MADE_AGAIN_SAME_DAY.has(m.nudgeType ?? '')) return [m]
    const again = remade(m, ctx)
    return again === undefined ? [m] : again ? [again] : []
  })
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

const again = (
  m: ChatMessage,
  ctx: NudgeCtx,
  built: Pick<NudgeInstance, 'body' | 'actions' | 'payload'>
): ChatMessage => ({
  ...m,
  ts: ctx.nowMs,
  body: built.body,
  actions: built.actions,
  payload: built.payload,
})

function stillNow(m: ChatMessage, ctx: NudgeCtx): ChatMessage | null {
  const p = m.payload ?? {}
  const find = (id: unknown) =>
    ctx.blocks.find((b) => b.id === id && b.status === 'open' && b.dayKey === ctx.todayKey)
  const current = ctx.live.current?.id === p.blockId
  switch (m.nudgeType) {
    case 'heads-up': {
      const b = find(p.blockId)
      return b && b.startMin > ctx.nowMin ? m : null
    }
    case 'start-by': {
      const b = find(p.blockId)
      return b &&
        b.startedAt == null &&
        b.due != null &&
        ctx.nowMin <= b.due - (b.endMin - b.startMin)
        ? m
        : null
    }
    case 'post-buffer': {
      const b = ctx.blocks.find((x) => x.id === p.blockId && x.dayKey === ctx.todayKey)
      return b && b.endMin <= ctx.nowMin && ctx.nowMin - b.endMin <= 12 ? m : null
    }
    case 'drift': {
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

function remade(m: ChatMessage, ctx: NudgeCtx): ChatMessage | null | undefined {
  const p = m.payload ?? {}
  if (m.nudgeType === 'morning-brief') {
    const def = NUDGES.find((d) => d.id === 'morning-brief')!
    return ctx.morningBrief ? again(m, ctx, def.build(ctx)) : null
  }
  if (m.nudgeType === 'break-smaller') {
    const s = ctx.stalled
    if (!s || s.blockId !== p.blockId) return null
    const offered =
      p.startMin != null ? { dayKey: String(p.dayKey), startMin: Number(p.startMin) } : undefined
    const slot = starterSlot(ctx.blocks, ctx.todayKey, ctx.nowMin, offered)
    const def = NUDGES.find((d) => d.id === 'break-smaller')!
    return again(m, ctx, def.build({ ...ctx, stalled: { ...s, proposal: slot } }))
  }
  if (m.nudgeType === 'close-loop') {
    const b = ctx.blocks.find((x) => x.id === p.blockId)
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
  if (m.nudgeType === 'right-size') {
    const def = NUDGES.find((d) => d.id === 'right-size')!
    if (!def.trigger(ctx)) return null
    const built = def.build(ctx)
    return built.payload.dayKey === p.dayKey ? again(m, ctx, built) : null
  }
  return undefined
}
