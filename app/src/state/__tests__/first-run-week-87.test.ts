/* Task 87 (the owner's decision), its first part: "later — an empty week"
   gives one. When the plan step's "later" ends onboarding on a profile that
   still holds only the untouched seed, the demo week goes: its blocks, its
   three weeks of history, its lines and the cards built from them. MEW says
   the week is the owner's and open, and the next start keeps it so. A
   profile with anything of the owner's own keeps everything.

   Through the real store, keyless, on the web build (no desktop, so no
   backup offer). A fresh profile: the seed fills it behind onboarding, as at
   a first start. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isSeedRow } from '../../domain/seedRow'
import { untouchedSeed } from '../seedPrint'
import type { Block, PrefPayload } from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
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

import { WEEK_OPEN_LINE, useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
/* ten weeks on, a Wednesday: every day of the seed's history lies past the
   56-day horizon the night's fold keeps raw rows for */
const TEN_WEEKS_ON = new Date(2026, 7, 19, 9, 40)
const st = () => useMew.getState()
const flush = async () => {
  for (let i = 0; i < 6; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}

/* a fresh web profile: the seed fills it, behind onboarding */
async function seeded() {
  await freshStore(useMew, { at: WED, settings: { sustenance: 'off' }, pristine })
  await flush()
  expect(st().settings.seedPrint, 'the seed is in').toBeTruthy()
  expect(st().blocks.length, 'its week').toBeGreaterThan(0)
  expect(st().memory.some(isSeedRow), 'its history').toBe(true)
  expect(st().chat.length, 'its line').toBeGreaterThan(0)
  expect(st().settings.hasSeenOnboarding, 'onboarding is open').toBe(false)
}
/* the next start, over the same storage */
async function relaunch() {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await st().hydrate()
  await flush()
}
/* the tour and the two steps' "later", then the plan step's
   "later — an empty week" */
function laterEmptyWeek() {
  for (let i = 0; i < 3; i++) st().advanceOnboarding()
  expect(st().onboardingStep, 'the plan step').toBe('plan')
  st().endOnboardingEmpty()
}
const bodies = () => st().chat.map((m) => m.body)
/* what the seed's history has MEW say: a realistic best, a block that keeps
   rolling, a count of times seen (the e2e spec reads the same) */
const HISTORY = /realistic best|rolled forward|finished there|times? (now|running)|seen \d+ times/i
/* the seed's blocks still to come today, the owner's to move */
const ahead = (): Block[] =>
  st().blocks.filter((b) => b.dayKey === dayKey(WED) && b.status === 'open' && !b.placedBy)

const RULE: PrefPayload = {
  kind: 'time-default',
  match: 'piano',
  value: 'starts 18:00',
  stated: 'piano is at 6pm',
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 87: "later — an empty week" gives one', () => {
  it('on the untouched seed: the demo goes, MEW says the week is open, and the next start keeps it so', async () => {
    await seeded()
    laterEmptyWeek()
    await flush()

    expect(st().settings.hasSeenOnboarding, 'onboarding is done').toBe(true)
    expect(st().blocks, 'no block of the demo').toEqual([])
    expect(st().memory, 'no row of its history').toEqual([])
    expect(bodies(), 'one line: the week is the owner’s and open').toEqual([WEEK_OPEN_LINE])
    expect(fakeDb.blocks.size, 'no block on disk').toBe(0)
    expect(fakeDb.memory.size, 'no row on disk').toBe(0)
    expect(
      fakeDb.chatAsc().map((m) => m.body),
      'the one line on disk'
    ).toEqual([WEEK_OPEN_LINE])

    await relaunch()
    expect(st().blocks, 'the seed does not come back at the next start').toEqual([])
    expect(st().memory).toEqual([])
    expect(bodies()[0], 'the open week’s line stays first').toBe(WEEK_OPEN_LINE)
    /* the next start's morning brief reads the empty week: what follows the
       line is the brief, and none of it is the sample's or claims a past */
    expect(
      st()
        .chat.slice(1)
        .map((m) => m.nudgeType),
      'then the morning brief, alone'
    ).toEqual(['morning-brief'])
    expect(
      st().chat.filter((m) => m.sample),
      'no line of the sample’s'
    ).toEqual([])
    expect(bodies().join('\n'), 'no past claimed').not.toMatch(HISTORY)
  })

  it.each([
    [
      'a block of the seed moved',
      async () => {
        const [first] = ahead()
        expect(st().dragMove(first.id, first.dayKey, first.startMin + 30)).toBe('moved')
      },
    ],
    ['an inbox item', async () => void st().capture('Water the plants')],
    ['a rule saved in Settings', async () => void (await st().saveStandingPref(RULE))],
  ] as [string, () => Promise<void>][])(
    'guard: with %s first, "later — an empty week" keeps everything',
    async (_, own) => {
      await seeded()
      await own()
      await vi.dynamicImportSettled()
      await flush()
      const blocks = st().blocks.map((b) => b.id)
      const memory = st().memory.map((e) => e.id)
      laterEmptyWeek()
      await flush()
      expect(st().settings.hasSeenOnboarding, 'onboarding is done').toBe(true)
      expect(
        st().blocks.map((b) => b.id),
        'every block stays'
      ).toEqual(blocks)
      expect(
        st().memory.map((e) => e.id),
        'every row stays'
      ).toEqual(memory)
      expect(bodies(), 'MEW says nothing about an open week').not.toContain(WEEK_OPEN_LINE)
    }
  )
})

/* The sample mark is the week's (task 87, part A's review): MEW's lines are
   marked as the sample's while the week is the untouched sample, so no
   digest carries them to the owner's brain. The demo's history can go while
   its week stays as seeded: at a brain join (brain-migrate.test.ts holds that
   way) and at the 56-day horizon, here. */
describe('task 87: the sample mark is keyed on the week', () => {
  it('the horizon lets the demo history go while the demo week stays: what MEW says on it is still the sample’s', async () => {
    await seeded()
    st().dismissOnboarding() // "Skip all": the demo week stays
    await flush()
    /* ten weeks on, the day's first tick folds the night: seed rows past the
       horizon go */
    vi.setSystemTime(TEN_WEEKS_ON)
    st().tick()
    await flush()
    expect(st().memory.some(isSeedRow), 'the horizon let the demo history go').toBe(false)
    expect(untouchedSeed(st().settings.seedPrint, st()), 'the demo week is as seeded').toBe(true)

    const from = st().chat.length
    st().proposeScaffold() // "rough out next week": MEW answers on the demo week
    await flush()
    const said = st().chat.slice(from)
    expect(said.length, 'MEW answers').toBeGreaterThan(0)
    expect(
      said.filter((m) => !m.sample),
      'every line it says there is the sample’s'
    ).toEqual([])
    expect(
      fakeDb.chatAsc().filter((m) => said.some((x) => x.id === m.id) && !m.sample),
      'and so on disk, where the digest for the brain reads'
    ).toEqual([])
  })
})
