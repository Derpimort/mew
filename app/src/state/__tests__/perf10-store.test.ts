/* PERF 10 (task 123), through the REAL store: what it now makes once and
   keeps (the Inbox's offers, per minute; the aggregates of memory, per day)
   is never an answer the store has moved past. After each change of what
   they read, they are what a fresh read gives. storeHarness fakes the
   adapters; keyless. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, Capture, MemoryEvent } from '../../domain/types'
import { fitOffers } from '../../domain/inbox'
import { plannableOf } from '../../domain/plannable'
import { addDaysKey, dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const NOW = new Date(2026, 5, 9, 9, 0) // a Tuesday, 09:00
const TODAY = dayKey(NOW)

const block = (id: string, startMin: number, endMin: number, day = TODAY): Block => ({
  id,
  title: `Focus ${id}`,
  tag: 'work',
  dayKey: day,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const capture = (id: string, durationMin: number): Capture => ({
  id,
  title: `Item ${id}`,
  createdAt: NOW.getTime() - 3_600_000,
  status: 'open',
  durationMin,
})
/** a day of deep work done `back` days ago */
const deep = (back: number, hours: number): MemoryEvent => ({
  id: `deep-${back}-${hours}`,
  ts: NOW.getTime() - back * 86_400_000,
  kind: 'completed',
  dayKey: addDaysKey(TODAY, -back),
  title: 'Focus',
  tag: 'work',
  deep: true,
  plannedMin: hours * 60,
})

const boot = async (memory: MemoryEvent[] = []) => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, {
    at: NOW,
    blocks: [block('a', 9 * 60, 13 * 60), block('b', 14 * 60, 15 * 60)],
    memory,
    settings: { sustenance: 'off' },
    pristine,
  })
}
/** the offers a fresh search gives on the store as it stands */
const fresh = () => {
  const s = useMew.getState()
  return fitOffers(
    s.captures.filter((c) => c.status === 'open'),
    s.blocks,
    s.memory,
    new Date(s.nowMs),
    { energyFit: s.settings.energyFit !== 'off', hours: plannableOf(s.settings) }
  )
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 10: what the store keeps is what a fresh read gives', () => {
  it('the Inbox offers are made once a minute, and again after any change of what they read', async () => {
    await boot()
    useMew.setState({ captures: [capture('one', 30), capture('two', 60)] })
    const first = useMew.getState().inboxOffers()
    expect(first.length).toBe(2)
    expect(first).toEqual(fresh())
    /* the same minute, nothing changed: the list is kept, not searched again */
    useMew.setState({ nowMs: NOW.getTime() + 59_000 })
    expect(useMew.getState().inboxOffers()).toBe(first)

    const changes: [string, () => void][] = [
      [
        'an item',
        () => useMew.setState((s) => ({ captures: [...s.captures, capture('three', 45)] })),
      ],
      [
        'the week',
        () => useMew.setState((s) => ({ blocks: [...s.blocks, block('c', 15 * 60, 18 * 60)] })),
      ],
      ['memory', () => useMew.setState((s) => ({ memory: [...s.memory, deep(1, 2)] }))],
      [
        'settings',
        () =>
          useMew.setState((s) => ({
            settings: { ...s.settings, plannableHours: { startMin: 10 * 60, endMin: 16 * 60 } },
          })),
      ],
      ['the minute', () => useMew.setState({ nowMs: NOW.getTime() + 2 * 3_600_000 })],
    ]
    for (const [what, change] of changes) {
      const before = useMew.getState().inboxOffers()
      change()
      const after = useMew.getState().inboxOffers()
      expect(after, what).not.toBe(before)
      expect(after, what).toEqual(fresh())
    }
  })

  it("the realistic best a reply reads follows memory and the day, the day's own", async () => {
    /* three days of 2h deep work in the last fortnight: a realistic best of 2h,
       and today plans 4h of deep work */
    await boot([deep(1, 2), deep(2, 2), deep(3, 2)])
    const analyze = () => runTool('analyze_day', { dayOffset: 0 }, makeExecutor())
    expect(await analyze()).toContain('realistic best ~2h')
    /* the owner's week grows: three more days of 3h */
    useMew.setState((s) => ({ memory: [...s.memory, deep(4, 3), deep(5, 3), deep(6, 3)] }))
    expect(await analyze()).toContain('vs realistic best ~2.5h')
    /* sixteen days on, the fortnight holds none of it */
    useMew.setState({ nowMs: NOW.getTime() + 16 * 86_400_000 })
    useMew.setState((s) => ({
      blocks: [...s.blocks, block('far', 9 * 60, 14 * 60, dayKey(new Date(s.nowMs)))],
    }))
    expect(await analyze()).not.toContain('realistic best')
  })
})
