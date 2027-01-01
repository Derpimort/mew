import { dayKey, minOfDay } from '../../domain/time'
import { onNoPage } from '../../domain/seedRow'
import type { Block, MemoryEvent } from '../../domain/types'
import { blockEventPage, type BlockEventKind } from './senses'
import type { BrainPage, BrainPort } from './types'

export async function sidecarHoldsBackfill(
  port: BrainPort,
  memory: MemoryEvent[],
  mark: number,
  since: number
): Promise<boolean> {
  const event = memory
    .filter(
      (e) =>
        !onNoPage(e) &&
        (e.kind === 'completed' || e.kind === 'rolled') &&
        e.ts > since &&
        e.ts <= mark &&
        e.title != null &&
        e.tag != null &&
        e.startMin != null
    )
    .sort((a, b) => a.ts - b.ts)
    .at(-1)
  if (!event) return false
  const page = await port.getPage(`week/${event.dayKey}`).catch(() => null)
  return page !== null
}

export async function replayBackfill(opts: {
  port: BrainPort
  events: MemoryEvent[]
  knownProjects: string[]
  live: () => boolean
  claim: (ts: number) => Promise<boolean>
  send: (page: BrainPage) => Promise<unknown>
}): Promise<void> {
  const { port, events, knownProjects, live, claim, send } = opts
  for (const ev of events) {
    if (!live()) return
    const b: Block = {
      id: ev.id,
      title: ev.title!,
      tag: ev.tag!,
      dayKey: ev.dayKey,
      startMin: ev.startMin!,
      endMin: ev.endMin ?? ev.startMin! + (ev.plannedMin ?? 30),
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    const kind: BlockEventKind = ev.kind === 'completed' ? 'completed' : 'rolled'
    const page = blockEventPage(
      b,
      kind,
      ev.dayKey,
      minOfDay(new Date(ev.ts)),
      knownProjects,
      dayKey(new Date(ev.ts))
    )
    if (!live() || !(await claim(ev.ts))) return
    await send(page)
  }
}
