/* Task 83 (PLANNER follow-up), through the real store, keyless.

   1. The inbox's "place it" offer places through the typed ask's own path
      when a planner rule speaks for the capture: it keeps the owner's order
      ("X after Y", "X before Y"), an anchor and a flex window, and its line
      says why. It offers a clean placement only: one that runs past the
      owner's hours or shares their time waits for the owner to ask (the
      manager's ruling). With no rule for the capture, the offer is the one
      MEW makes today (the digest rows).
   2. "X before Y" when MEW plans: X ends as Y starts and the receipt says why;
      a time the owner names holds, with the slot before Y one tap away; a day
      without Y places X as usual; with no room before Y, the line says so.
      On a day whose Y started earlier, the line says when Y is, and the next
      day's slot before Y is one tap away (review M1). With Y at the start of
      the owner's hours, the line says Y opens them, on both paths (review
      round 2, M1).
   3. A work stop alone speaks for every work capture: its offer ends by the
      stop, and when the free time today runs past it, the line says so
      (review m1).

   Neutral fixtures: Tuesday 2026-06-09 at 09:40. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, PrefPayload, Tag } from '../../domain/types'
import { fitOffers } from '../../domain/inbox'
import { addDaysKey, dayKey } from '../../domain/time'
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
const WED = addDaysKey(TODAY, 1)
const SAT = addDaysKey(TODAY, 4)
const SUN = addDaysKey(TODAY, 5)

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
const stated = (kind: PrefPayload['kind'], match: string, value: string, extra = {}) =>
  ({ kind, match, value, stated: `${match} ${value}`, source: 'stated', ...extra }) as PrefPayload

const PAPERWORK_AFTER = stated('ordering', 'paperwork', 'after partner time')
const STRETCH_BEFORE = stated('ordering', 'stretch', 'before run')
const CALL_AT_FIVE = stated('anchor', 'call mum', 'starts 17:00', {
  spec: { t: 'anchor', atMin: 17 * 60, toleranceMin: 30 },
})
const WORK_STOP = stated('anchor', 'work stop', 'starts 17:00', {
  spec: { t: 'anchor', atMin: 17 * 60, toleranceMin: 0 },
})
const READING_EVENINGS = stated('flex', 'reading', 'starts 19:00 to 21:00', {
  spec: { t: 'flex', minMin: 30, maxMin: 60, earliestStartMin: 19 * 60, latestStartMin: 21 * 60 },
})

type Store = Awaited<typeof import('../store')>['useMew']
let useMew: Store

async function boot(blocks: Block[] = [], rules: PrefPayload[] = []) {
  vi.resetModules()
  ;({ useMew } = await import('../store'))
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks,
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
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
const capture = (title: string, tag?: Tag) => st().capture(title, tag ? { tag } : undefined).item!
const offerFor = (itemId: string) =>
  st()
    .inboxOffers()
    .find((o) => o.itemId === itemId)
const on = (day: string, title: string) =>
  st().blocks.find((b) => b.dayKey === day && b.title === title)
const mewBodies = () =>
  st()
    .chat.filter((m) => m.role === 'mew')
    .map((m) => m.body)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 83: the inbox offer keeps the planner rules', () => {
  it('"place it" on a capture lands after Y when the owner prefers X after Y, and the offer says why', async () => {
    await boot([block(TODAY, 'partner time', 'private', 18 * 60, 60)], [PAPERWORK_AFTER])
    const item = capture('paperwork')
    expect(offerFor(item.id)).toMatchObject({
      dayKey: TODAY,
      startMin: 19 * 60,
      durationMin: 30,
      reason: 'after partner time, as you prefer',
    })
    /* the proactive offer, and its "place it" */
    st().offerNextInboxPlacement()
    const nudge = st().chat.findLast((m) => m.nudgeType === 'inbox-offer')!
    expect(nudge.body).toBe(
      'Free 30 min at 19:00 today — after partner time, as you prefer. Drop “paperwork” in?'
    )
    st().nudgeAction(nudge.id, 'place')
    await flush()
    expect(on(TODAY, 'paperwork')).toMatchObject({ startMin: 19 * 60, endMin: 19 * 60 + 30 })
  })

  it('"X before Y": the offer ends as Y starts, and says why', async () => {
    await boot([block(TODAY, 'run', 'health', 18 * 60, 60)], [STRETCH_BEFORE])
    const item = capture('stretch', 'health')
    expect(offerFor(item.id)).toMatchObject({
      dayKey: TODAY,
      startMin: 17 * 60 + 30,
      reason: 'before run, as you prefer',
    })
  })

  it('"X before Y" on a day whose Y started earlier: the offer is made, and its line says when Y is', async () => {
    /* asked at 9:40; today's run started at 9:00 */
    await boot([block(TODAY, 'run', 'health', 9 * 60, 60)], [STRETCH_BEFORE])
    const offer = offerFor(capture('stretch', 'health').id)!
    expect(offer.dayKey).toBe(TODAY)
    expect(offer.startMin).toBeGreaterThanOrEqual(10 * 60)
    expect(offer.reason).toBe('after run, since run is at 9:00 today')
  })

  it('a work stop alone: a work capture’s offer ends by the stop, and its line says why', async () => {
    /* a workshop holds today to 16:00; an hour and a half after it runs
       past the 17:00 stop */
    await boot([block(TODAY, 'workshop', 'work', 10 * 60, 6 * 60)], [WORK_STOP])
    const item = st().capture('draft the report', { tag: 'work', durationMin: 90 }).item!
    const offer = offerFor(item.id)!
    expect(offer.dayKey > TODAY).toBe(true)
    expect(offer.startMin + offer.durationMin).toBeLessThanOrEqual(17 * 60)
    expect(offer.reason).toContain('the free time today runs past your 17:00 stop')
  })

  it('honours an anchor: the offer lands inside its tolerance', async () => {
    await boot([], [CALL_AT_FIVE])
    const ruled = offerFor(capture('call mum', 'private').id)!
    expect(ruled.dayKey).toBe(TODAY)
    expect(Math.abs(ruled.startMin - 17 * 60)).toBeLessThanOrEqual(30)
    /* with no rule the same capture is offered the soonest clear slot, away
       from the anchor */
    await boot()
    const plain = offerFor(capture('call mum', 'private').id)!
    expect(Math.abs(plain.startMin - 17 * 60)).toBeGreaterThan(30)
  })

  it('honours a flex window: the offer starts inside it', async () => {
    await boot([], [READING_EVENINGS])
    const ruled = offerFor(capture('reading', 'private').id)!
    expect(ruled.dayKey).toBe(TODAY)
    expect(ruled.startMin).toBeGreaterThanOrEqual(19 * 60)
    expect(ruled.startMin).toBeLessThanOrEqual(21 * 60)
  })

  it('when the order gives way, the offer is still made, and its line says so', async () => {
    /* partner time at 18:00, and a film holds the rest of the owner's hours
       after it: no room after it today */
    await boot(
      [
        block(TODAY, 'partner time', 'private', 18 * 60, 60),
        block(TODAY, 'film', 'private', 19 * 60, 3 * 60 + 30),
      ],
      [PAPERWORK_AFTER]
    )
    const offer = offerFor(capture('paperwork').id)!
    expect(offer.dayKey).toBe(TODAY)
    expect(offer.startMin).toBeLessThan(18 * 60)
    expect(offer.reason).toContain('before partner time, since your hours after it are full')
  })

  it('"X before Y" with Y at the start of the owner’s hours: the offer is made, and its line says Y opens them', async () => {
    /* today's run at 8:00, as the owner's hours start */
    await boot([block(TODAY, 'run', 'health', 8 * 60, 60)], [STRETCH_BEFORE])
    const offer = offerFor(capture('stretch', 'health').id)!
    expect(offer.dayKey).toBe(TODAY)
    expect(offer.reason).toBe('after run, since run opens your hours')
  })

  it('a clean placement only: with the owner’s hours full all week, the capture waits for the owner to ask', () => {
    /* pure: eight days held from 08:00 to 22:30, free air past the hours */
    const now = new Date(2026, 5, 9, 9, 40)
    const full = Array.from({ length: 14 }, (_, d) =>
      block(addDaysKey(TODAY, d), 'held', 'work', 8 * 60, 14 * 60 + 30)
    )
    const item = {
      id: 'c1',
      title: 'paperwork',
      status: 'open' as const,
      createdAt: now.getTime(),
    }
    const opts = { prefs: [PAPERWORK_AFTER] } as Parameters<typeof fitOffers>[4]
    expect(fitOffers([item], full, [], now, opts)).toEqual([])
  })
})

describe('task 83: with no rule for a capture, the offer is the one MEW makes today (digest)', () => {
  const week = () => [
    block(TODAY, 'standup', 'work', 10 * 60, 30),
    block(TODAY, 'lunch', 'private', 12 * 60 + 30, 45),
    block(addDaysKey(TODAY, 1), 'deep work', 'work', 9 * 60, 120),
  ]
  const captured = () => {
    capture('call the bank')
    capture('water the plants', 'private')
    st().capture('draft the report', { tag: 'work', durationMin: 90 })
  }
  const byTitle = () =>
    st()
      .inboxOffers()
      .map((o) => ({ ...o, itemId: st().captures.find((c) => c.id === o.itemId)!.title }))
      /* offers at one time sort by id, which each boot mints afresh */
      .sort((a, b) => a.itemId.localeCompare(b.itemId))

  it('with no planner rules, the store offers what the floor offers', async () => {
    await boot(week())
    captured()
    const s = st()
    const { livedMemory } = await import('../store')
    /* the floor as it reads today: no rulebook in its options */
    const floor = fitOffers(
      s.captures.filter((c) => c.status === 'open'),
      s.blocks,
      livedMemory(s),
      new Date(s.nowMs),
      { energyFit: true }
    )
    expect(s.inboxOffers()).toEqual(floor)
    /* a fresh history: each is the soonest clear slot, said as such */
    expect(floor.map((o) => o.reason).sort()).toEqual([
      'the soonest clear 1h 30m',
      'the soonest clear 30 min',
      'the soonest clear 30 min',
    ])
  })

  it('rules that speak for other items leave the offers as they are', async () => {
    await boot(week())
    captured()
    const plain = byTitle()
    await boot(week(), [
      CALL_AT_FIVE,
      READING_EVENINGS,
      stated('ordering', 'gym', 'after work'),
      stated('ordering', 'admin', 'batch'),
    ])
    captured()
    expect(byTitle()).toEqual(plain)
  })
})

describe('task 83: "X before Y" when MEW plans, keyless', () => {
  it('X ends as Y starts, and the receipt says why', async () => {
    await boot([block(SUN, 'run', 'health', 18 * 60, 60)], [STRETCH_BEFORE])
    await say('plan stretch on sunday')
    /* a typed ask's own length, an hour, ending as the run starts */
    expect(on(SUN, 'stretch')).toMatchObject({ startMin: 17 * 60, endMin: 18 * 60 })
    expect(mewBodies().at(-1)).toContain('— before run, as you prefer')
    /* the run keeps its time */
    expect(on(SUN, 'run')).toMatchObject({ startMin: 18 * 60, endMin: 19 * 60 })
  })

  it('a move MEW places keeps the order too, and its receipt says why', async () => {
    await boot(
      [block(SAT, 'stretch', 'health', 10 * 60, 60), block(SUN, 'run', 'health', 18 * 60, 60)],
      [STRETCH_BEFORE]
    )
    /* a day and no time: MEW picks the slot */
    await say('move stretch to sunday')
    expect(on(SUN, 'stretch')).toMatchObject({ startMin: 17 * 60, endMin: 18 * 60 })
    expect(mewBodies().find((m) => m.startsWith('Moved — stretch'))).toContain(
      '— before run, as you prefer'
    )
  })

  it('a time the owner names past Y holds; the line says so and the slot before Y is one tap away', async () => {
    await boot([block(SUN, 'run', 'health', 18 * 60, 60)], [STRETCH_BEFORE])
    await say('plan stretch on sunday at 19:30')
    expect(on(SUN, 'stretch')).toMatchObject({ startMin: 19 * 60 + 30 })
    expect(mewBodies().at(-2)).toContain('— after run, and you like stretch before it')
    const offer = st().chat.at(-1)!
    expect(offer.body).toMatch(/Sunday 17:00–18:00 is the other option\.$/)
    await st().pickChoice(offer.id, offer.choices!.find((c) => c.id === 'alt')!.id)
    await flush()
    expect(on(SUN, 'stretch')).toMatchObject({ startMin: 17 * 60, endMin: 18 * 60 })
  })

  it('a day without Y places X as usual', async () => {
    const plan = async (rules: PrefPayload[]) => {
      await boot([block(SUN, 'run', 'health', 18 * 60, 60)], rules)
      await say('plan stretch on saturday')
      return { at: on(SAT, 'stretch')!.startMin, line: mewBodies().at(-1) }
    }
    const usual = await plan([])
    expect(await plan([STRETCH_BEFORE])).toEqual(usual)
  })

  it('on a day whose Y started earlier, the line says when Y is, and the next day’s slot before Y is one tap away', async () => {
    /* asked at 9:40; today's run started at 9:00, and tomorrow's is at 9:00 too */
    await boot(
      [block(TODAY, 'run', 'health', 9 * 60, 60), block(WED, 'run', 'health', 9 * 60, 60)],
      [STRETCH_BEFORE]
    )
    await say('plan stretch today')
    expect(on(TODAY, 'stretch')!.startMin).toBeGreaterThanOrEqual(10 * 60)
    expect(mewBodies().some((m) => m.includes('after run, since run is at 9:00 today'))).toBe(true)
    expect(mewBodies().some((m) => m.includes('are full'))).toBe(false)
    /* act, then offer the other: tomorrow's slot before the run */
    const offer = st().chat.at(-1)!
    await st().pickChoice(offer.id, offer.choices!.find((c) => c.id === 'alt')!.id)
    await flush()
    expect(on(WED, 'stretch')).toMatchObject({ startMin: 8 * 60, endMin: 9 * 60 })
  })

  it('with no room before Y inside the owner’s hours, X goes where it fits and the line says so', async () => {
    /* a call holds Sunday from the owner's 8:00 start to an 11:00 run */
    await boot(
      [block(SUN, 'call', 'work', 8 * 60, 3 * 60), block(SUN, 'run', 'health', 11 * 60, 60)],
      [STRETCH_BEFORE]
    )
    await say('plan stretch on sunday')
    expect(on(SUN, 'stretch')!.startMin).toBeGreaterThanOrEqual(12 * 60)
    expect(mewBodies().find((m) => m.startsWith('Done — Sunday'))).toContain(
      '— after run, since your hours before it are full'
    )
  })

  it('with Y at the start of the owner’s hours, X goes after it and the line says Y opens them', async () => {
    await boot([block(SUN, 'run', 'health', 8 * 60, 60)], [STRETCH_BEFORE])
    await say('plan stretch on sunday')
    expect(on(SUN, 'stretch')!.startMin).toBeGreaterThanOrEqual(9 * 60)
    const done = mewBodies().find((m) => m.startsWith('Done — Sunday'))
    expect(done).toContain('— after run, since run opens your hours')
    expect(done).not.toContain('are full')
  })
})

/* Task 237: the mirror of round 2's M1 for "X after Y". With Y ending as the
   owner's hours end there are no hours after it, and both paths say so: the
   inbox's "place it" offer and a typed ask. A day whose hours after Y are held
   keeps the "full" words (the order-gives-way offer above). */
describe('task 237: "X after Y" with Y at the end of the owner’s hours, keyless', () => {
  it('the inbox offer is made, and its line says Y closes the owner’s hours', async () => {
    /* today's partner time at 21:30, to the owner's 22:30 end */
    await boot([block(TODAY, 'partner time', 'private', 21 * 60 + 30, 60)], [PAPERWORK_AFTER])
    const offer = offerFor(capture('paperwork').id)!
    expect(offer.dayKey, '(precondition) the offer is today').toBe(TODAY)
    expect(offer.startMin + offer.durationMin).toBeLessThanOrEqual(21 * 60 + 30)
    expect(offer.reason, 'the offer’s line says partner time closes the hours').toBe(
      'before partner time, since partner time closes your hours'
    )
  })

  it('a typed ask: X goes where it fits, and the line says Y closes the owner’s hours', async () => {
    await boot([block(SUN, 'partner time', 'private', 21 * 60 + 30, 60)], [PAPERWORK_AFTER])
    await say('plan paperwork on sunday')
    expect(on(SUN, 'paperwork')!.endMin).toBeLessThanOrEqual(21 * 60 + 30)
    const done = mewBodies().find((m) => m.startsWith('Done — Sunday'))
    expect(done, 'the receipt says partner time closes the hours').toContain(
      '— before partner time, since partner time closes your hours'
    )
    expect(done).not.toContain('are full')
  })
})
