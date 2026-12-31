/* PERF 1, the seed chunk's cold path (lazy-load-rule.md §5 and §7). A fresh
   profile's sample week (state/seed.ts) loads in hydrate's first-run branch,
   which awaits it. Each test starts with a fresh module registry, so the chunk
   is cold. Only hydrate asks for the seed, once per start: nothing else can
   ask while it loads (the store is not hydrated yet), so the rule's "an ask
   before the load" has no trigger here; the calendar chunk carries it
   (lazy-calendar.test.ts). A seed that does not arrive leaves an empty week
   and a line with the reload chip; while the week stays empty, the next start
   (the reload) seeds it and keeps what the owner chose meanwhile. Every case
   awaits hydrate; none waits by time. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline. Registered per test (doMock,
   after resetModules), so each test's first import runs it afresh. */
const chunk = { loads: 0, failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

import { NOT_LOADED, SEED_LANDED } from '../firstUse'
import { writesSettled } from '../pendingWrites'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
import { dayKey } from '../../domain/time'

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()

const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9

beforeEach(async () => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../seed', countedChunk)
  fakeDb.reset()
  chunk.loads = 0
  chunk.failNext = false
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 1 — the seed chunk, cold', () => {
  it('a fresh profile seeds its first week', async () => {
    expect(chunk.loads).toBe(0)
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    expect(st().hydrated).toBe(true)
    expect(st().blocks.filter((b) => b.dayKey === dayKey(AT)).length).toBeGreaterThan(0)
    expect(st().memory.length).toBeGreaterThan(0)
    expect(st().chat.length).toBeGreaterThan(0)
    /* and it is stored, so the next start is a returning one */
    expect(fakeDb.blocks.size).toBe(st().blocks.length)
    expect(fakeDb.memory.size).toBe(st().memory.length)
  })

  it('a seed that does not arrive starts an empty week, and says a reload brings it', async () => {
    chunk.failNext = true
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    expect(st().hydrated).toBe(true)
    expect(st().blocks).toEqual([])
    expect(st().memory).toEqual([])
    const offer = st().chat.find((m) => m.body === NOT_LOADED.seed)!
    expect(offer).toMatchObject({ role: 'nudge', nudgeType: 'reload' })
    expect(offer.actions?.map((a) => a.label)).toEqual(['reload MEW'])
    expect(offer.body).toMatch(/one reload away while the page stays empty/)
    expect(offer.body).not.toMatch(NEGATION)
  })

  it('a first start at 23:00 without the seed: the next start seeds it and keeps the setting changed meanwhile', async () => {
    vi.setSystemTime(new Date(2026, 5, 9, 23, 0))
    chunk.failNext = true
    await st().hydrate()
    expect(st().blocks).toEqual([])
    /* the owner chooses something on that first start */
    st().updateSettings({ themeMode: 'white', hasSeenOnboarding: true })
    await writesSettled()
    expect(fakeDb.settings).toMatchObject({ themeMode: 'white', hasSeenOnboarding: true })

    /* the next start (the reload), online: the sample week arrives and the
       owner's choices stay */
    vi.setSystemTime(new Date(2026, 5, 10, 8, 0))
    vi.resetModules()
    vi.doMock('../seed', countedChunk)
    ;({ useMew } = await import('../store'))
    await st().hydrate()
    expect(chunk.loads).toBe(2)
    expect(st().blocks.length).toBeGreaterThan(0)
    expect(st().settings).toMatchObject({ themeMode: 'white', hasSeenOnboarding: true })
    expect(fakeDb.settings).toMatchObject({ themeMode: 'white', hasSeenOnboarding: true })
    /* the first start's line stays in the chat, ahead of the sample week's,
       and is settled: the sample week it offered is here, so no chip is left */
    const offer = st().chat.find((m) => m.body === NOT_LOADED.seed)
    expect(st().chat.indexOf(offer!)).toBe(0)
    expect(offer).toMatchObject({ nudgeType: 'reload', resolved: SEED_LANDED })
    await writesSettled()
    expect(fakeDb.chat.get(offer!.id)).toMatchObject({ resolved: SEED_LANDED })
  })

  it('a week the owner has started is theirs: a later start never seeds over it', async () => {
    chunk.failNext = true
    await st().hydrate()
    expect(st().quickCapture('Plan the move', true).kind).toBe('placed')
    await writesSettled()
    vi.resetModules()
    vi.doMock('../seed', countedChunk)
    ;({ useMew } = await import('../store'))
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    expect(st().blocks.map((b) => b.title)).toEqual(['Plan the move'])
  })
})

/* Task 87 (review m1): onboarding ended on a profile the seed never reached
   (its chunk was out at the first start) opens the same empty week as
   everywhere else, with the sample a tap away: no later start seeds it
   unasked, over the owner's inbox, their words, or nothing at all. A start
   while onboarding is still open seeds as before (the 23:00 row above, and
   task 199's inbox row in landing-settings.test.ts). */
describe('task 87: once onboarding ends, a late seed never lands unasked', () => {
  async function nextStart() {
    await writesSettled()
    vi.resetModules()
    vi.doMock('../seed', countedChunk)
    ;({ useMew } = await import('../store'))
    await st().hydrate()
  }
  const sampleSaid = () => st().chat.filter((m) => /^Here.s a sample week/.test(m.body))
  const chips = () => st().chat.flatMap((m) => (m.choices ?? []).map((c) => c.label))

  it('onboarding ended with nothing else: the next start keeps the open week, and the sample is a tap away', async () => {
    chunk.failNext = true
    await st().hydrate()
    expect(
      st().chat.filter((m) => m.body === NOT_LOADED.seed),
      '(premise) the reload line'
    ).toHaveLength(1)
    st().dismissOnboarding()
    await nextStart()
    expect(st().blocks, 'no sample block').toEqual([])
    expect(sampleSaid(), 'no sample line').toEqual([])
    expect(chips(), 'the sample, a tap away').toContain('show a sample week')
    expect(
      st().chat.filter((m) => m.body === NOT_LOADED.seed),
      'no reload line promising the sample'
    ).toEqual([])
  })

  it('an inbox item kept while the seed was away: the next start brings no sample over it', async () => {
    chunk.failNext = true
    await st().hydrate()
    st().dismissOnboarding()
    st().capture('Water the plants')
    await writesSettled()
    expect(fakeDb.memory.size, '(premise) no row of theirs').toBe(0)
    expect(fakeDb.blocks.size, '(premise) no block of theirs').toBe(0)
    await nextStart()
    expect(st().blocks, 'no sample block').toEqual([])
    expect(
      st().captures.map((c) => c.title),
      'the inbox item stays'
    ).toEqual(['Water the plants'])
    expect(sampleSaid(), 'no sample line').toEqual([])
  })

  it('a line of the owner’s said while the seed was away: the next start brings no sample over it', async () => {
    chunk.failNext = true
    await st().hydrate()
    st().dismissOnboarding()
    await st().speak('hello there')
    await writesSettled()
    expect(fakeDb.memory.size, '(premise) no row of theirs').toBe(0)
    expect(fakeDb.blocks.size, '(premise) no block of theirs').toBe(0)
    await nextStart()
    expect(st().blocks, 'no sample block').toEqual([])
    expect(sampleSaid(), 'no sample line').toEqual([])
  })
})
