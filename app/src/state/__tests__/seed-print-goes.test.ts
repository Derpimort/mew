/* Task 147 (F5), through the REAL store: the seed's print goes the moment
   the profile is the owner's, on the web too. DS-1 let it go only in the
   desktop's backup, so on the web every later change printed the whole week
   for the brain's gate (task 108), and with no brain on, the store's
   subscription printed it on every change all the same.

   untouchedSeed is counted each time it is handed a print: handed none, it
   answers before printWeek runs (seedPrint.ts), so a count of 0 is a week
   that was not printed. The web build: no desktop, no backup offer.
   Neutral fixtures; nothing touches the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({ printed: 0 }))

vi.mock('../seedPrint', async (importOriginal) => {
  const real = await importOriginal<typeof import('../seedPrint')>()
  return {
    ...real,
    untouchedSeed: (...a: Parameters<typeof real.untouchedSeed>) => {
      if (a[0]) h.printed++
      return real.untouchedSeed(...a)
    },
  }
})
vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const BRAIN = { brainEnabled: true, brainUrl: 'http://brain.example.test:3131' }

/* a fresh web profile: the seed fills it */
const seededBoot = async (brain: boolean) => {
  await freshStore(useMew, {
    at: WED,
    settings: { sustenance: 'off', ...(brain ? BRAIN : {}) } as never,
    pristine,
  })
  await settle((ms) => vi.advanceTimersByTime(ms))
  expect(useMew.getState().settings.seedPrint).toBeTruthy()
}
/* changes that leave the week as it is: the subscription runs on each */
const idleChanges = () => {
  for (let i = 1; i <= 5; i++) useMew.setState({ lastActivityMs: WED.getTime() + i * 1000 })
}
/* the sample week's blocks still to come today, the owner's to move */
const ahead = (): Block[] =>
  useMew
    .getState()
    .blocks.filter((b) => b.dayKey === dayKey(WED) && b.status === 'open' && !b.placedBy)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.printed = 0
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe("task 147: the seed's print goes once the week is the owner's", () => {
  it('with no brain on, the subscription asks nothing of the print', async () => {
    await seededBoot(false)
    h.printed = 0
    idleChanges()
    expect(h.printed).toBe(0)
  })

  /* the control: with a brain on, the gate asks on each change while the
     seed is untouched, and the count sees it */
  it('with a brain on, the gate asks while the seed is untouched', async () => {
    await seededBoot(true)
    h.printed = 0
    idleChanges()
    expect(h.printed).toBeGreaterThanOrEqual(5)
  })

  it.each([
    ['no brain', false],
    ['a brain on', true],
  ])(
    '%s: one block moved, the print is gone, and the next change prints nothing',
    async (_, brain) => {
      await seededBoot(brain)
      const [first, second] = ahead()
      expect(useMew.getState().dragMove(first.id, first.dayKey, first.startMin + 30)).toBe('moved')
      await settle((ms) => vi.advanceTimersByTime(ms))
      expect(useMew.getState().settings.seedPrint).toBeUndefined()
      expect(fakeDb.settings?.seedPrint).toBeUndefined()

      h.printed = 0
      expect(useMew.getState().dragMove(second.id, second.dayKey, second.startMin + 30)).toBe(
        'moved'
      )
      idleChanges()
      await settle((ms) => vi.advanceTimersByTime(ms))
      expect(h.printed).toBe(0)
    }
  )
})
