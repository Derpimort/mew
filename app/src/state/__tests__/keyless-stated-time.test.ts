/* A time the owner states lands where it says, keyless (task 71): the browser
   check of #270 saw "block 14:00 to 15:00 today for paperwork" land at 9:00.
   Real store, keyless floor, an empty week on Tuesday, June 9. */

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
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m)
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'

const boot = async (at: Date) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory: [], blocks: [], pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const chat = () => useMew.getState().chat
const mewSaid = () => chat().filter((m) => m.role === 'mew')
const week = () => JSON.stringify(useMew.getState().blocks)
/* the owner's own blocks the ask added (MEW's breathers and meals aside) */
const added = (before: Set<string>) =>
  useMew
    .getState()
    .blocks.filter((b) => !before.has(b.id) && !b.placedBy)
    .map((b) => [b.title, b.dayKey, b.startMin, b.endMin].join(' '))
    .sort()

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('keyless: a stated time lands where it says', () => {
  it('"block 14:00 to 15:00 today for paperwork" holds 14:00-15:00, says so, and one undo removes it', async () => {
    await boot(TUE(8))
    const before = week()
    const ids = new Set(useMew.getState().blocks.map((b) => b.id))
    await say('block 14:00 to 15:00 today for paperwork')
    expect(added(ids)).toEqual([`paperwork ${TODAY} 840 900`])
    expect(mewSaid().at(-1)!.body).toMatch(/^Done — today 14:00–15:00 is held for paperwork/)
    await say('undo that')
    expect(week()).toBe(before)
  })

  it('a stated time already passed today lands as asked, named, with tomorrow one tap away', async () => {
    await boot(TUE(16))
    const ids = new Set(useMew.getState().blocks.map((b) => b.id))
    await say('block 14:00 to 15:00 today for paperwork')
    expect(added(ids)).toEqual([`paperwork ${TODAY} 840 900`])
    const reply = mewSaid().find((m) => m.body.startsWith('Done — '))!
    expect(reply.body).toMatch(
      /^Done — today 14:00–15:00 is held for paperwork — 14:00 has already passed today; the other option is one tap away on screen/
    )
    /* the tap on tomorrow moves the block there */
    const offer = chat()
      .filter((m) => m.choices?.length)
      .at(-1)!
    const tomorrow = offer.choices!.find((c) => /tomorrow/i.test(c.label))!
    await useMew.getState().pickChoice(offer.id, tomorrow.id)
    await flush()
    expect(added(ids)).toEqual([`paperwork ${TOMORROW} 840 900`])
  })

  it('a range past midnight holds both days, and one undo takes both back', async () => {
    await boot(TUE(8))
    const before = week()
    const ids = new Set(useMew.getState().blocks.map((b) => b.id))
    await say('block 23:00 to 01:00 today for deploy')
    expect(added(ids)).toEqual([`deploy ${TODAY} 1380 1440`, `deploy ${TOMORROW} 0 60`])
    /* the first piece runs to midnight, so the two meet; the bend is said
       once, on the first piece (task 101) */
    expect(mewSaid().find((m) => m.body.startsWith('Done — '))!.body).toMatch(
      /^Done — today 23:00–0:00 is held for deploy — past your usual 22:30, Wednesday 0:00–1:00 is held for deploy\./
    )
    await say('undo that')
    expect(week()).toBe(before)
  })

  it('an end before the start is asked about in one line, and the week stays as it is', async () => {
    await boot(TUE(8))
    const before = week()
    await say('block 15:00 to 14:00 today for paperwork')
    expect(mewSaid().at(-1)!.body).toBe(
      '"15:00 to 14:00" ends before it starts. Did you mean 14:00–15:00? "block 14:00 to 15:00 for paperwork" puts it there.'
    )
    expect(week()).toBe(before)
  })
})
