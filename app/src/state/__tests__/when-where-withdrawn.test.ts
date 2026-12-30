/* A when-&-where offer whose capture is gone is withdrawn (the #270 browser
   re-check, N1): "undo that" takes a capture back out of the inbox, and the
   offer to place it settles with it, so no chip offers to place what is gone.
   Real store, keyless floor, an empty Tuesday, June 9, 10:00. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 10, 0)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('when & where: an offer whose capture is gone', () => {
  it('"undo that" takes the capture back and withdraws its offer', async () => {
    vi.setSystemTime(AT)
    await freshStore(useMew, { at: AT, memory: [], blocks: [], pristine })
    const say = async (t: string) => {
      await useMew.getState().speak(t)
      await settle((ms) => vi.advanceTimersByTime(ms))
    }
    await say('remind me to call the bank')
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['call the bank'])
    const offer = () => useMew.getState().chat.find((m) => m.nudgeType === 'when-where')!
    expect(offer().resolved).toBeUndefined()
    expect(offer().actions!.map((a) => a.id)).toContain('placecap')

    await say('undo that')
    expect(useMew.getState().captures).toEqual([])
    expect(offer().resolved).toBe('taken back with the undo')
  })
})
