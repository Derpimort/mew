/* Task 251: the inbox's "place it" offer keeps a work stop taught in plain
   talk, as a typed ask keeps it. Through the real store, keyless.

   1. "I stop work at 16:45", said in chat, then a work capture: its offer
      ends by 16:45, and when today's free time runs past the stop it goes to
      the nearest day with room, with the line that says why.
   2. The same for "no work after 17:00".
   3. Guard: the work stop in its anchor form (the model's remember, or
      Settings) reads as it does.
   4. Guard: a capture no rule speaks for is offered what the floor offers
      with no rule at all.

   Neutral fixtures: Tuesday 2026-06-09 at 09:40. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, PrefPayload, Tag } from '../../domain/types'
import { dayKey } from '../../domain/time'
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

const AT = new Date(2026, 5, 9, 9, 40) // a Tuesday
const TODAY = dayKey(AT)

let n = 0
const block = (day: string, title: string, tag: Tag, startMin: number, min: number): Block => ({
  id: `b${n++}`,
  title,
  tag,
  dayKey: day,
  startMin,
  endMin: startMin + min,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
/** a workshop holds today to 16:00: an hour and a half after it runs past
    a 16:45 or a 17:00 stop */
const WORKSHOP = () => block(TODAY, 'workshop', 'work', 10 * 60, 6 * 60)
const WORK_STOP_ANCHOR: PrefPayload = {
  kind: 'anchor',
  match: 'work stop',
  value: 'starts 17:00',
  stated: 'work stop starts 17:00',
  source: 'stated',
  spec: { t: 'anchor', atMin: 17 * 60, toleranceMin: 0 },
} as PrefPayload

type StoreModule = Awaited<typeof import('../store')>
let useMew: StoreModule['useMew']
let store: StoreModule

async function boot(blocks: Block[] = [], rules: PrefPayload[] = []) {
  vi.resetModules()
  store = await import('../store')
  useMew = store.useMew
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks,
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
  /* the day planner's chunk, which a start loads: the typed ask reads the
     rules through it, and so does the offer */
  await store.loadDayPlanner()
  for (const r of rules) useMew.getState().saveStandingPref(r)
}
const st = () => useMew.getState()
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}
const say = async (line: string) => {
  await st().speak(line)
  await flush()
}
const report = () => st().capture('draft the report', { tag: 'work', durationMin: 90 }).item!
const offerFor = (itemId: string) =>
  st()
    .inboxOffers()
    .find((o) => o.itemId === itemId)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 251: a work stop taught in plain talk speaks for the inbox offer', () => {
  it.each([
    ['I stop work at 16:45', 16 * 60 + 45, '16:45'],
    ['no work after 17:00', 17 * 60, '17:00'],
  ] as const)(
    '"%s", then a work capture: the offer ends by the stop on the nearest day with room, and says why',
    async (said, stopMin, stop) => {
      await boot([WORKSHOP()])
      await say(said)
      /* the rule is kept as #406 keeps it: the plain time, no anchor */
      expect(
        store
          .activePrefsFrom(st().memory, null)
          .filter((p) => p.match === 'work stop')
          .map((p) => [p.kind, p.spec?.t])
      ).toEqual([['time-default', undefined]])
      const offer = offerFor(report().id)!
      expect(offer.dayKey > TODAY).toBe(true)
      expect(offer.startMin + offer.durationMin).toBeLessThanOrEqual(stopMin)
      expect(offer.reason).toContain(`the free time today runs past your ${stop} stop`)
    }
  )
})

describe('task 251 guards: what reads as before', () => {
  it('the work stop in its anchor form: the offer ends by the stop, and says why', async () => {
    await boot([WORKSHOP()], [WORK_STOP_ANCHOR])
    const offer = offerFor(report().id)!
    expect(offer.dayKey > TODAY).toBe(true)
    expect(offer.startMin + offer.durationMin).toBeLessThanOrEqual(17 * 60)
    expect(offer.reason).toContain('the free time today runs past your 17:00 stop')
  })

  it('a capture no rule speaks for is offered what the floor offers with no rule', async () => {
    await boot([WORKSHOP()])
    const plain = offerFor(st().capture('call mum', { tag: 'private' }).item!.id)!
    await boot([WORKSHOP()])
    await say('I stop work at 16:45')
    const ruled = offerFor(st().capture('call mum', { tag: 'private' }).item!.id)!
    const where = (o: typeof plain) => [o.dayKey, o.startMin, o.durationMin, o.reason]
    expect(where(ruled)).toEqual(where(plain))
  })
})
