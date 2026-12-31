/* Task 87 (the owner's decision): the first run is the owner's own week.
   However onboarding ends on a profile that still holds only the untouched
   seed, the demo week goes: its blocks, its three weeks of history and its
   lines. MEW says the week is the owner's and open, with one chip, "show a
   sample week". The sample comes back marked as one, only while the profile
   holds nothing of the owner's own, and "clear the sample" takes it away in
   one tap. A profile with anything of the owner's own keeps everything.

   Through the real store, keyless, on the web build (no desktop, so no
   backup offer). A fresh profile: the seed fills it, as at a first start.
   Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asDayDump } from '../../domain/parseWords'
import { isSeedRow } from '../../domain/seedRow'
import { isSampleBlock } from '../../domain/sampleMark'
import { untouchedSeed } from '../seedPrint'
import type { Block, PrefPayload } from '../../domain/types'
import { addDaysKey, dayKey, weekKey } from '../../domain/time'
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

import {
  SAMPLE_CLEARED_LINE,
  SAMPLE_KEPT_LINE,
  SAMPLE_NONE_LINE,
  SAMPLE_SHOWN_LINE,
  WEEK_OPEN_LINE,
  livedMemory,
  ownHistory,
  useMew,
} from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
/* ten weeks on, a Wednesday: every day of the seed's history lies past the
   56-day horizon the night's fold keeps raw rows for */
const TEN_WEEKS_ON = new Date(2026, 7, 19, 9, 40)
const st = () => useMew.getState()
const flush = async () => {
  for (let i = 0; i < 6; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}
const say = async (text: string) => {
  await st().speak(text)
  await flush()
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
/* the chip of the newest line that offers it */
async function tap(label: string) {
  const msg = st().chat.findLast((m) => m.choices?.some((c) => c.label === label))
  expect(msg, `a line offers "${label}"`).toBeDefined()
  const choice = msg!.choices!.find((c) => c.label === label)!
  await st().pickChoice(msg!.id, choice.id)
  await vi.dynamicImportSettled()
  await flush()
}
const bodies = () => st().chat.map((m) => m.body)
const chips = () =>
  st()
    .chat.at(-1)
    ?.choices?.map((c) => c.label)
/* what the seed's history has MEW say: a realistic best, a block that keeps
   rolling, a count of times seen (the e2e spec reads the same) */
const HISTORY = /realistic best|rolled forward|finished there|times? (now|running)|seen \d+ times/i
/* the seed's blocks still to come today, the owner's to move */
const ahead = (): Block[] =>
  st().blocks.filter((b) => b.dayKey === dayKey(WED) && b.status === 'open' && !b.placedBy)

/* the plan step's own braindump (OnboardingSteps.tsx), no title of the seed's */
const CANNED =
  'block the launch plan, block quarterly goals, block a coffee chat, block personal errands'
const FROM_DUMP = /launch plan|quarterly goals|coffee chat|personal errands/i
const RULE: PrefPayload = {
  kind: 'time-default',
  match: 'piano',
  value: 'starts 18:00',
  stated: 'piano is at 6pm',
}

/* every way onboarding ends without a braindump: each step's "later" to the
   last one's, and "Skip all" from the tour or a step (Esc calls the same) */
const ENDS: [string, () => void][] = [
  ['the last step’s "later — an empty week"', laterEmptyWeek],
  ['"Skip all" on the tour', () => st().dismissOnboarding()],
  [
    '"Skip all" on the calendar step',
    () => {
      st().advanceOnboarding()
      st().advanceOnboarding()
      st().dismissOnboarding()
    },
  ],
]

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

describe('task 87: however onboarding ends on the untouched seed, the week is the owner’s and open', () => {
  it.each(ENDS)(
    '%s: the demo goes, MEW says the week is open, and the next start keeps it so',
    async (_, end) => {
      await seeded()
      end()
      await flush()

      expect(st().blocks, 'no block of the demo').toEqual([])
      expect(st().memory, 'no row of its history').toEqual([])
      expect(bodies(), 'one line: the week is the owner’s and open').toEqual([WEEK_OPEN_LINE])
      expect(chips(), 'with one chip').toEqual(['show a sample week'])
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
      expect(
        st()
          .chat.slice(1)
          .map((m) => m.nudgeType),
        'then the morning brief, alone'
      ).toEqual(['morning-brief'])
      expect(bodies().join('\n'), 'no past claimed').not.toMatch(HISTORY)
    }
  )

  it('"plan my day →" places the braindump into an empty week', async () => {
    await seeded()
    for (let i = 0; i < 3; i++) st().advanceOnboarding() // → the plan step
    /* the plan step's tap: onboarding ends first, then the dump is a turn */
    st().advanceOnboarding()
    await say(asDayDump(CANNED))
    const picker = st().chat.find((m) => (m.scenarios?.length ?? 0) > 0)
    expect(picker, 'the ways the week could hold it').toBeDefined()
    st().pickScenario(picker!.id, picker!.scenarios![0].id)
    await flush()

    const placed = st().blocks.filter((b) => !b.placedBy)
    expect(placed.length, 'the braindump is placed').toBeGreaterThan(0)
    expect(
      placed.map((b) => b.title).filter((t) => !FROM_DUMP.test(t)),
      'and nothing else is in the week'
    ).toEqual([])
    expect(st().memory.filter(isSeedRow), 'no row of the demo’s history').toEqual([])
    expect(st().chat[0]?.body, 'MEW’s first line').toBe(WEEK_OPEN_LINE)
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
    'guard: with %s first, the end of onboarding keeps everything',
    async (_, own) => {
      await seeded()
      await own()
      await vi.dynamicImportSettled()
      await flush()
      const blocks = st().blocks.map((b) => b.id)
      const memory = st().memory.map((e) => e.id)
      st().dismissOnboarding()
      await flush()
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

describe('task 87: the sample week, a tap away and gone in one', () => {
  it('"show a sample week" brings it back marked, and "clear the sample" returns the same empty week, on disk too', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    const print = st().settings.seedPrint

    await tap('show a sample week')
    const sample = st().blocks
    expect(sample.length, 'the sample week').toBeGreaterThan(0)
    expect(
      sample.filter((b) => !isSampleBlock(b)),
      'each of its blocks marked as a sample'
    ).toEqual([])
    expect(st().memory.length, 'its history').toBeGreaterThan(0)
    expect(
      st().memory.filter((e) => !isSeedRow(e)),
      'all of it the sample’s'
    ).toEqual([])
    expect(st().chat.at(-1)?.body, 'MEW says what it is').toBe(SAMPLE_SHOWN_LINE)
    expect(chips(), 'with the way back').toEqual(['clear the sample'])
    expect(fakeDb.blocks.size, 'on disk').toBe(sample.length)
    expect(fakeDb.memory.size).toBe(st().memory.length)

    await tap('clear the sample')
    expect(st().blocks, 'no block').toEqual([])
    expect(st().memory, 'no row').toEqual([])
    expect(fakeDb.blocks.size, 'no block on disk').toBe(0)
    expect(fakeDb.memory.size, 'no row on disk').toBe(0)
    expect(st().settings.seedPrint, 'the empty week’s own print').toBe(print)
    expect(fakeDb.settings?.seedPrint).toBe(print)
    expect(
      fakeDb.chatAsc().filter((m) => m.sample),
      'no line said about the sample'
    ).toEqual([])
    expect(bodies(), 'the open week’s line, then the clear’s').toEqual([
      WEEK_OPEN_LINE,
      SAMPLE_CLEARED_LINE,
    ])
    expect(chips(), 'the sample a tap away again').toEqual(['show a sample week'])
  })

  it('"show a sample week" leaves a week with the owner’s own in it as it is', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    st().capture('Water the plants')
    await flush()

    await tap('show a sample week')
    expect(st().blocks, 'no sample block').toEqual([])
    expect(st().memory.filter(isSeedRow), 'no sample row').toEqual([])
    /* review B3: MEW names what the owner holds, an inbox item, not plans */
    expect(st().chat.at(-1)?.body).toBe(
      "You've made this week yours with an inbox item, so it stays just as it is."
    )
  })

  it('review B3: "clear the sample" once the owner has an inbox item alone says that everything of theirs stays, not their plans', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    st().capture('Water the plants')
    await flush()
    expect(
      st().blocks.filter((b) => !isSampleBlock(b)),
      '(premise) no plan of theirs'
    ).toEqual([])

    await tap('clear the sample')
    expect(st().blocks, 'the sample’s blocks go').toEqual([])
    expect(
      st().captures.map((c) => c.title),
      'their inbox item stays'
    ).toEqual(['Water the plants'])
    expect(st().chat.at(-1)?.body).toBe(
      'The sample is cleared, and everything of yours stays just as it is.'
    )
  })

  it('"clear the sample" in a week the owner has planned in takes the sample and keeps theirs', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    await say('block 1h for the dentist tomorrow at 15')
    const own = st().blocks.filter((b) => !isSampleBlock(b))
    expect(own.map((b) => b.title).join(), 'the owner’s block').toMatch(/dentist/i)

    await tap('clear the sample')
    expect(
      st().blocks.map((b) => b.id),
      'the owner’s block stays, alone'
    ).toEqual(own.map((b) => b.id))
    expect(st().memory.filter(isSeedRow), 'no sample row').toEqual([])
    expect(fakeDb.blocks.size, 'on disk too').toBe(own.length)
    expect([...fakeDb.memory.values()].filter((e) => isSeedRow(e as { id: string }))).toEqual([])
    expect(
      st().chat.some((m) => m.role === 'user'),
      'the owner’s words stay'
    ).toBe(true)
    expect(st().chat.at(-1)?.body).toBe(SAMPLE_KEPT_LINE)
  })

  /* words typed do what their chip does, with the chip on screen or not */
  it('typed with plans of the owner’s own, "show a sample week" is answered as its chip is: the week stays theirs', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await say('block 1h for the dentist tomorrow at 15')
    const own = st().blocks.map((b) => b.id)
    expect(own.length, 'the owner’s block').toBe(1)

    await say('show a sample week')
    expect(st().chat.at(-1)?.body, 'MEW answers as the chip does, naming their plan').toBe(
      "You've made this week yours with a plan, so it stays just as it is."
    )
    expect(
      st().blocks.map((b) => b.id),
      'no sample block'
    ).toEqual(own)
    expect(st().memory.filter(isSeedRow), 'no sample row').toEqual([])
    expect(
      st()
        .chat.filter((m) => m.role === 'user')
        .map((m) => m.body),
      'the owner’s words are theirs'
    ).toEqual(['block 1h for the dentist tomorrow at 15', 'show a sample week'])
  })

  it('typed on a week with nothing of the owner’s own, "clear the sample" acts as its tap: no line of theirs joins, and the week stays open', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    expect(st().blocks, 'the open week').toEqual([])

    await say('clear the sample')
    /* review B3: no sample was shown, so MEW says there is none to clear */
    expect(st().chat.at(-1)?.body, 'MEW answers as the chip does').toBe(SAMPLE_NONE_LINE)
    expect(chips(), 'the sample a tap away').toEqual(['show a sample week'])
    expect(
      st().chat.some((m) => m.role === 'user'),
      'no line of the owner’s, as after a tap'
    ).toBe(false)
    expect(st().blocks, 'the week stays open').toEqual([])
  })

  it('typed on a week with a plan of the owner’s and no sample, "clear the sample" says there is none, and the plan stays', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await say('block 1h for the dentist tomorrow at 15')
    const own = st().blocks.map((b) => b.id)
    expect(own.length, '(premise) the owner’s block, and no sample').toBe(1)

    await say('clear the sample')
    expect(st().chat.at(-1)?.body, 'nothing of a sample is here to clear').toBe(SAMPLE_NONE_LINE)
    expect(chips(), 'no chip: the sample is not shown over a week of theirs').toBeUndefined()
    expect(
      st().blocks.map((b) => b.id),
      'their plan stays'
    ).toEqual(own)
  })
})

describe('task 87: no line states the sample’s history as the owner’s', () => {
  it('while the sample week is shown and untouched, its history is read, and every line the next start says from it is marked', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    expect(
      ownHistory(st()).filter(isSeedRow).length,
      'the sample’s history is read while it is shown'
    ).toBeGreaterThan(0)
    expect(livedMemory(st()).some(isSeedRow), 'and lived through').toBe(true)

    const before = st().chat.length
    await relaunch()
    const said = st().chat.slice(before)
    expect(said.length, 'the next start says something (its brief)').toBeGreaterThan(0)
    expect(
      said.filter((m) => !m.sample).map((m) => m.body),
      'each line marked as the sample’s'
    ).toEqual([])
  })

  it('once the owner plans in the sample week, nothing MEW reads for a nudge, a brief or Settings draws on the sample’s history', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    await say('block 1h for the dentist tomorrow at 15')
    expect(
      st().blocks.some((b) => !isSampleBlock(b)),
      'the owner’s block is in'
    ).toBe(true)
    expect(st().memory.some(isSeedRow), 'the sample’s rows stay until it is cleared').toBe(true)

    expect(ownHistory(st()).filter(isSeedRow), 'none of them is read as history').toEqual([])
    expect(
      livedMemory(st()).filter(isSeedRow),
      'nor lived through, for the brief, the nudges and Settings'
    ).toEqual([])

    const before = st().chat.length
    await relaunch()
    expect(ownHistory(st()).filter(isSeedRow), 'the next start reads none of it either').toEqual([])
    expect(
      st()
        .chat.slice(before)
        .filter((m) => m.sample),
      'and marks nothing it says as the sample’s, since it draws on none'
    ).toEqual([])
  })

  it('while the sample week is shown, the day’s tick offers no rule from its history', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    const from = st().chat.length
    st().tick()
    await flush()
    expect(
      st()
        .chat.slice(from)
        .filter((m) => m.nudgeType === 'learn-offer')
        .map((m) => m.body),
      'no offer to keep a rule built from the sample’s history'
    ).toEqual([])
  })

  it('guard: the same weeks lived by the owner, the day’s tick offers a rule from them', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    /* the sample's weeks, as if the owner had lived them: their blocks, their rows */
    useMew.setState((s) => ({
      blocks: s.blocks.map(({ sample: _print, ...b }) => b),
      memory: s.memory.map((e) => ({ ...e, id: e.id.replace(/^seed-/, 'lived-') })),
    }))
    const from = st().chat.length
    st().tick()
    await flush()
    expect(
      st()
        .chat.slice(from)
        .filter((m) => m.nudgeType === 'learn-offer').length,
      'the history holds a rule to offer'
    ).toBeGreaterThan(0)
  })
})

/* The sample mark is the week's (task 87, part A's review): MEW's lines are
   marked as the sample's while the week is the untouched sample, so no
   digest carries them to the owner's brain. The sample's history can go
   while its week stays as shown: at a brain join (brain-migrate.test.ts holds
   that way) and at the 56-day horizon, here. */
describe('task 87: the sample mark is keyed on the week', () => {
  it('the horizon lets the sample’s history go while its week stays: what MEW says on it is still the sample’s', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    /* ten weeks on, the day's first tick folds the night: seed rows past the
       horizon go */
    vi.setSystemTime(TEN_WEEKS_ON)
    st().tick()
    await flush()
    expect(st().memory.some(isSeedRow), 'the horizon let the sample’s history go').toBe(false)
    expect(untouchedSeed(st().settings.seedPrint, st()), 'the sample week is as shown').toBe(true)
    expect(st().blocks.length, 'its blocks').toBeGreaterThan(0)
    expect(
      st().blocks.filter((b) => !isSampleBlock(b)),
      'each still the sample’s'
    ).toEqual([])

    const from = st().chat.length
    st().proposeScaffold() // "rough out next week": MEW answers on the sample week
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

/* a Friday evening, when the week's review is due */
const FRI_EVE = new Date(2026, 5, 12, 18, 15)
const reviewOffers = () => st().chat.filter((m) => m.nudgeType === 'weekly-review')

describe('task 87: the sample shown on a Friday evening offers its week’s review', () => {
  it('the review the start offered over the demo goes with it, and comes back with the sample, marked as the sample’s', async () => {
    vi.setSystemTime(FRI_EVE)
    await freshStore(useMew, { at: FRI_EVE, settings: { sustenance: 'off' }, pristine })
    await flush()
    expect(reviewOffers(), '(precondition) the start offers the review over the demo').toHaveLength(
      1
    )
    st().dismissOnboarding()
    await flush()
    expect(reviewOffers(), '(precondition) it goes with the demo').toEqual([])

    await tap('show a sample week')
    const offers = reviewOffers()
    expect(offers, 'the sample’s week offers its review').toHaveLength(1)
    expect(offers[0].sample, 'marked as the sample’s').toBe(true)
    const shown = st().chat.findIndex((m) => m.body === SAMPLE_SHOWN_LINE)
    expect(shown, 'MEW’s line on the sample').toBeGreaterThan(-1)
    expect(st().chat.indexOf(offers[0]), 'the review under it').toBeGreaterThan(shown)

    await tap('clear the sample')
    expect(reviewOffers(), 'it goes with the sample').toEqual([])
  })

  it('review B3: the sample’s review offer says whose week it is: the sample week’s, its blocks finished there', async () => {
    vi.setSystemTime(FRI_EVE)
    await freshStore(useMew, { at: FRI_EVE, settings: { sustenance: 'off' }, pristine })
    await flush()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    const offers = reviewOffers()
    expect(offers, '(premise) the sample’s week offers its review').toHaveLength(1)
    expect(offers[0].body, 'the sample week’s review').toMatch(
      /^friday — want the sample week's review\? \w+ blocks finished there/
    )
    expect(offers[0].body, 'no mew and no “your week”: neither is the owner’s').not.toMatch(
      /\bmews?\b|\byour\b/
    )
  })

  it('guard: on a Wednesday morning no review is due, and the sample offers none', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    expect(st().chat.at(-1)?.body, 'the sample is shown').toBe(SAMPLE_SHOWN_LINE)
    expect(reviewOffers()).toEqual([])
  })
})

/* Review B2: the week's review and the day's story are told from the week's
   blocks. Once the owner acts in the sample week, the sample's blocks stay on
   the week, marked, until "clear the sample", and none of them is told as the
   owner's: not in the review's offer, not in the day's story a brain keeps */
describe('task 87: once the owner acts, the review and the day’s story read their blocks alone', () => {
  /* the owner's one block today, 15:00 to 16:00 (free in the sample's
     Wednesday), done at 16:00 */
  async function ownDone() {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    await say('block 1h for the dentist today at 15:00')
    const own = st().blocks.filter((b) => !isSampleBlock(b))
    expect(
      own.map((b) => [b.title, b.dayKey]),
      '(premise) the owner’s block'
    ).toEqual([[expect.stringMatching(/dentist/i), dayKey(WED)]])
    vi.setSystemTime(new Date(2026, 5, 10, 16, 0))
    st().toggleComplete(own[0].id)
    await flush()
    expect(st().blocks.find((b) => b.id === own[0].id)?.status, '(premise) done').toBe('done')
    expect(
      st().blocks.filter(isSampleBlock).length,
      '(premise) the sample’s blocks stay, marked'
    ).toBeGreaterThan(0)
  }

  it('a Friday evening: the review counts the owner’s one finished block, and nothing of the sample', async () => {
    await ownDone()
    vi.setSystemTime(FRI_EVE)
    st().tick()
    await flush()
    expect(
      reviewOffers().map((m) => m.body),
      'one offer, of the owner’s week'
    ).toEqual(['friday — want your week in review? one mew to celebrate.'])
    const review = st().openWeeklyReview()
    expect(
      review.mews.map((b) => b.title),
      'the review celebrates their block'
    ).toEqual([expect.stringMatching(/dentist/i)])
    expect(review.carried, 'and carries nothing of the sample').toEqual([])
  })

  it('a Friday evening with nothing of the owner’s on the week (a capture alone): no review is offered', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    st().capture('Water the plants')
    await flush()
    expect(
      st().blocks.filter((b) => !isSampleBlock(b)),
      '(premise) no block of theirs'
    ).toEqual([])
    vi.setSystemTime(FRI_EVE)
    st().tick()
    await flush()
    expect(reviewOffers(), 'nothing to look back on that is theirs').toEqual([])
  })

  /* a tick at `d` with the owner just active, so drift does not take the
     wind-down's one nudge a tick */
  async function awake(d: Date) {
    vi.setSystemTime(d)
    useMew.setState({ lastActivityMs: d.getTime() })
    st().tick()
    await flush()
  }
  const debriefs = () => st().chat.filter((m) => m.nudgeType === 'debrief')

  it('with a brain on, the day’s story handed to it carries the owner’s day alone', async () => {
    await ownDone()
    expect(
      st().blocks.some((b) => isSampleBlock(b) && b.dayKey === '2026-06-11' && b.status === 'open'),
      '(premise) the sample holds blocks tomorrow'
    ).toBe(true)
    expect(
      st().blocks.some((b) => isSampleBlock(b) && b.dayKey === dayKey(WED) && b.tag === 'rest'),
      '(premise) and a rest this evening'
    ).toBe(true)
    st().updateSettings({ brainEnabled: true })
    /* the wind-down before quiet hours: the open thread gets its plan first,
       the story follows a tick later */
    for (let m = 15; m < 21 && !debriefs().length; m++) await awake(new Date(2026, 5, 10, 18, m))
    expect(debriefs().length, '(premise) the evening’s story is told').toBe(1)
    const owed = st().settings.brainDebriefOwed ?? []
    expect(
      owed.map((d) => d.day),
      '(premise) and kept for the brain’s day page'
    ).toEqual([dayKey(WED)])
    expect(debriefs()[0].body, 'their one finished block, and nothing of the sample').toBe('1 mew.')
    expect(owed[0].body, 'the same story is the one the brain keeps').toBe('1 mew.')
  })
})

/* Review m2 and n1: the sample's review carries forward as a tap does, and
   asking for the sample while it is shown is answered once */
describe('task 87: carrying from the sample, and asking for it twice', () => {
  it('review m2: a block carried forward from the sample’s review is the owner’s; "clear the sample" takes the original it left', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    const pick = st().openWeeklyReview().carried[0]
    expect(pick, '(premise) the sample’s review carries a block').toBeDefined()
    st().rollForward([pick.id], addDaysKey(weekKey(WED), 7))
    await flush()
    const original = st().blocks.find((b) => b.id === pick.id)
    expect(original?.status, '(premise) the original, rolled').toBe('rolled')
    const copy = st().blocks.find((b) => b.id === original?.rolledToId)
    expect(copy?.status, '(premise) its copy, next week').toBe('open')

    await tap('clear the sample')
    expect(
      st().blocks.map((b) => b.id),
      'the copy stays, the owner’s pick; the original goes with the sample'
    ).toEqual([copy!.id])
  })

  it('review n1: typed "show a sample week" while it is shown says it is here, once, and adds nothing', async () => {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    const blocks = st().blocks.map((b) => b.id)

    await say('show a sample week')
    expect(st().chat.at(-1)?.body, 'MEW says the sample is here').toBe(
      'The sample week is already here, marked as a sample.'
    )
    expect(
      st().chat.filter((m) => m.body === SAMPLE_SHOWN_LINE),
      'its line once, with its one way back'
    ).toHaveLength(1)
    expect(
      st().blocks.map((b) => b.id),
      'no block added'
    ).toEqual(blocks)
  })
})

/* Review M1 (round 8): once the owner acts, the sample's blocks stay on the
   week, marked, until "clear the sample". The budget math and the time
   answer count the owner's blocks alone; free time and the day's load keep
   reading the week on screen. The sample's Monday and Tuesday each hold a
   finished 3h "Feature work — deep work", and its days ahead hold more, so
   read raw, a 5h deep-work floor is covered by the sample alone. */
describe('task 87 (review M1): once the owner acts, the budgets and the time answer count their blocks alone', () => {
  const lastMew = () => st().chat.findLast((m) => m.role === 'mew')?.body ?? ''
  /* the sample shown, then the owner's first act: a 5h floor on what the
     sample holds finished. A work floor counts by tag, as the sample's work
     blocks carry it; "deep work" sits after the dash in the sample's titles,
     so a floor of that name counts by title and holds none of them. */
  async function sampleThenFloor(said: string, match: string, holds: (b: Block) => boolean) {
    await seeded()
    st().dismissOnboarding()
    await flush()
    await tap('show a sample week')
    expect(
      st().blocks.filter((b) => isSampleBlock(b) && b.status === 'done' && holds(b)).length,
      `(premise) the sample holds finished ${match}`
    ).toBeGreaterThan(0)
    await say(said)
    expect(
      st().memory.some(
        (e) => e.kind === 'preference' && e.pref?.kind === 'budget' && e.pref.match === match
      ),
      '(premise) the floor is kept'
    ).toBe(true)
    await vi.dynamicImportSettled()
    await flush()
  }

  it('(a) with nothing of the owner’s planned, the budgets reply and the week’s fit say the floor is still to plan', async () => {
    await sampleThenFloor('at least 5h of work a week', 'work', (b) => b.tag === 'work')
    await say('how are my budgets?')
    const budgets = lastMew()
    expect(budgets, 'CLAIM: the floor is the owner’s to plan').toContain(
      'work: ready to plan this week — 5h more reaches your 5h floor'
    )
    expect(budgets, 'CLAIM: no hour of the sample’s covers it').not.toMatch(
      /floor is covered|h done/
    )

    await say('does my week fit?')
    const week = lastMew()
    expect(week, 'CLAIM: the week’s fit names the floor still short').toContain(
      'Still short of their floor this week:\n• work: ready to plan this week'
    )
    expect(week, 'CLAIM: no floor is planned by the sample').not.toContain(
      'Every budget has its floor planned this week.'
    )
  })

  it('(b) the time answer counts the owner’s blocks alone: the sample’s deep work is none of theirs', async () => {
    await sampleThenFloor('at least 5h of deep work a week', 'deep work', (b) =>
      /deep work/i.test(b.title)
    )
    const answer = await st().queryBrain('how much time on deep work this week?')
    expect(answer, 'CLAIM: no hour of the sample’s is counted as theirs').toBe(
      "Deep work: I looked through this week's blocks, and they hold other things so far."
    )
  })
})
