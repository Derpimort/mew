/* Task 106, the browser lane's read of review M2: the rule-fit offer waits
   for the planner chunk under one key while the chunk is out. The chat's
   offer (the owner taught the rule in chat) and the count in place (a meal
   row's tap in Settings) are two answers to two changes, and both arrive
   once the chunk is in, whichever came second.

   Through the real store, keyless. The planner chunk's first load fails, so
   the start ends with it out; the next load waits until the row lets it in.
   Neutral fixtures, as rule-fit-106.test.ts: a lunch every day of the week,
   an hour each, under "lunch between 12:00 and 16:00 for 60 min";
   Wednesday 2026-12-30 at 09:40. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { taughtMeal, taughtMealNext } from '../../domain/mealRule'
import type { Block, MemoryEvent } from '../../domain/types'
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

const AT = new Date(2026, 11, 30, 9, 40)
const DAYS = [
  '2026-12-28',
  '2026-12-29',
  '2026-12-30',
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-01-03',
]
const lunch = (dayKey: string): Block => ({
  id: `lunch-${dayKey}`,
  title: 'Lunch',
  tag: 'private',
  dayKey,
  startMin: 12 * 60,
  endMin: 13 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const WIDE: MemoryEvent = {
  id: 'pref-lunch',
  ts: AT.getTime() - 86_400_000,
  kind: 'preference',
  dayKey: '2026-12-29',
  pref: {
    kind: 'flex',
    match: 'lunch',
    value: '1h, starting between 12:00 and 16:00',
    stated: 'lunch between 12:00 and 16:00 for 60 min',
    spec: { t: 'flex', minMin: 60, maxMin: 60, earliestStartMin: 12 * 60, latestStartMin: 16 * 60 },
    source: 'stated',
  },
}

type Store = Awaited<typeof import('../store')>
let store: Store
const st = () => store.useMew.getState()
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}
/** the chat's fit offers */
const offers = () =>
  st().chat.filter((m) => m.choices?.some((c) => c.id.startsWith(store.RULE_FIT)))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.doUnmock('../../domain/dayProposal')
  vi.useRealTimers()
})

describe('task 106: the chat offer and the count in place both arrive once the planner is in', () => {
  it('the rule taught in chat, then the meal row tapped, while the planner chunk is out', async () => {
    let asks = 0
    let open: () => void = () => {}
    const gate = new Promise<void>((done) => (open = done))
    /* the start's load fails; the next one waits for open() */
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (++asks === 1) throw new Error('chunk load failed')
      await gate
      return importOriginal()
    })
    vi.resetModules()
    store = await import('../store')
    vi.setSystemTime(AT)
    await freshStore(store.useMew, {
      at: AT,
      blocks: DAYS.map(lunch),
      memory: [WIDE],
      settings: { sustenance: 'off' },
      pristine: st(),
    })
    await flush()

    await st().speak('remember that lunch between 12:00 and 13:00 for 30 min')
    await flush()
    /* the teach is kept while the planner is out: its receipt is in the chat,
       and the lunch rule the meal row reads is the one taught */
    expect(
      st().chat.some((m) => m.role === 'mew' && /^Remembered — lunch\b/.test(m.body)),
      'the teach’s receipt'
    ).toBe(true)
    const taught = taughtMeal(store.standingRulebook(st()).prefs, 'lunch')!
    expect(taught.spec, 'the rule taught in chat').toMatchObject({
      earliestStartMin: 12 * 60,
      latestStartMin: 13 * 60,
      minMin: 30,
      maxMin: 30,
    })
    const shorter = taughtMealNext(taught, 'lunch', 'length')
    await st().saveStandingPref(shorter, 'meal')
    await flush()
    await vi.waitFor(() => expect(asks, 'the planner asked for again').toBe(2))
    expect(offers(), 'nothing offered while the planner is out').toEqual([])

    open()
    await vi.dynamicImportSettled()
    /* the chunk lands in its own time: the row reads once it is in */
    await vi.waitFor(() => expect(store.dayPlanner, 'the planner is in').not.toBeNull(), {
      timeout: 5_000,
    })
    await flush()

    expect(st().ruleFitHere?.place, 'the count, under the meal row').toBe('meal')
    expect(offers(), 'the chat’s offer, under its receipt').toHaveLength(1)
  })
})
