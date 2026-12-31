/* SEC 5d (task 222, review round 2): a week an earlier build saved holds a chain of
   blocks, none marked: B placed under an invite's words, C under B's, D under C's. One
   start marks the whole chain and writes it; the next start finds nothing to mark and
   writes nothing. Real store, keyless; storeHarness fakes the adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ConnectedCalendar } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 10, 0) // Tuesday, June 9
const CALENDARS: ConnectedCalendar[] = [
  { id: 'cal-work', name: 'Work', who: 'work', provider: 'google', kind: 'live' },
]
const block = (id: string, title: string, startMin: number, calId?: string): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: '2026-06-11',
  startMin,
  endMin: startMin + 30,
  protected: false,
  status: 'open',
  calendarRefs: calId ? [calId] : [],
  estimateSource: 'user',
  ...(calId ? { external: { calId, eventId: `ev-${id}` } } : {}),
})
const WEEK = [
  block('invite', 'Vendor review', 9 * 60, 'cal-work'),
  block('b', 'Vendor review — budget offsite planning', 10 * 60),
  block('c', 'budget offsite planning day 2', 11 * 60),
  block('d', 'planning day 2 — travel booked', 13 * 60),
]
const CHAIN = ['b', 'c', 'd']

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe("SEC 5d: a start marks an earlier build's chain at once", () => {
  it('one start marks B, C and D and writes them; the next start marks nothing and writes nothing', async () => {
    vi.setSystemTime(AT)
    await freshStore(useMew, {
      at: AT,
      blocks: WEEK,
      memory: [],
      settings: { sustenance: 'off', calendars: CALENDARS },
      pristine,
    })
    const marks = () =>
      CHAIN.map((id) => useMew.getState().blocks.find((x) => x.id === id)?.titleFrom)
    expect(marks()).toEqual(['cal-work', 'cal-work', 'cal-work'])
    const stored = CHAIN.map((id) => fakeDb.blocks.get(id) as Block | undefined)
    expect(stored.map((x) => x?.titleFrom)).toEqual(['cal-work', 'cal-work', 'cal-work'])
    /* the next start: the same rows, none written again */
    await useMew.getState().hydrate()
    expect(marks()).toEqual(['cal-work', 'cal-work', 'cal-work'])
    CHAIN.forEach((id, i) => expect(fakeDb.blocks.get(id), id).toBe(stored[i]))
  })
})
