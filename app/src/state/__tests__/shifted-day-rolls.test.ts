/* A session started on a shifted day (`?d=`, the way e2e, the proofs and the
   browser walks move days) starts its rollover from the day it shows, and
   rolls at that day's midnight (task 82). The day MEW starts from comes from
   the same clock its ticks read. The URL and the device clock are set before
   the store's import, since the clock's offset is read once, at load. */

import { afterAll, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  /* the device's day is Wed 2027-01-20; the URL shows Wed 2027-01-13 */
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2027, 0, 20, 10, 0))
  vi.stubGlobal('location', new URL('http://localhost/?d=2027-01-13'))
})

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

import { useMew } from '../store'
import type { Block } from '../../domain/types'

const pristine = useMew.getState()
const st = () => useMew.getState()

afterAll(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a session on a shifted day rolls at its own midnight', () => {
  it('starts from the day the URL shows, and logs that day’s rest when the next one comes', async () => {
    expect(pristine.lastTickDay).toBe('2027-01-13')

    const rest: Block = {
      id: 'rest',
      title: 'Evening off',
      tag: 'rest',
      dayKey: '2027-01-13',
      startMin: 19 * 60,
      endMin: 21 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    await freshStore(useMew, { at: new Date(2027, 0, 13, 10, 0), pristine, blocks: [rest] })
    /* the harness sets the day itself; this row starts from the product's own */
    useMew.setState({ lastTickDay: pristine.lastTickDay })

    /* the device clock moves a day on, so the shown day reaches Thu 2027-01-14 */
    vi.setSystemTime(new Date(2027, 0, 21, 8, 0))
    useMew.setState({ lastActivityMs: new Date(2027, 0, 14, 8, 0).getTime() })
    st().tick()

    const restEvents = st()
      .memory.filter((e) => e.kind === 'rest_kept' || e.kind === 'rest_skipped')
      .map((e) => [e.kind, e.dayKey])
    expect(restEvents).toEqual([['rest_kept', '2027-01-13']])
    expect(st().lastTickDay).toBe('2027-01-14')
  })
})
