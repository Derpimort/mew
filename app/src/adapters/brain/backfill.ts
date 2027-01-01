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
  const timelines = new Map<string, Set<string> | null>()
  const keyOf = (entry: { date: string; summary: string }) => `${entry.date}\0${entry.summary}`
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
    const entry = page.timeline![0]
    let seen = timelines.get(entry.slug)
    if (seen === undefined) {
      const entries = port.getTimeline ? await port.getTimeline(entry.slug).catch(() => null) : null
      seen = entries === null ? null : new Set(entries.map(keyOf))
      timelines.set(entry.slug, seen)
    }
    const duplicate = seen?.has(keyOf(entry)) ?? false
    if (!live() || !(await claim(ev.ts))) return
    await send(duplicate ? { ...page, timeline: [] } : page)
  }
}
