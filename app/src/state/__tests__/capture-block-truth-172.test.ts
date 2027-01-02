/* Task 172: quick capture and keyless blocks keep what the owner typed.
   Through the real store; storeHarness fakes the adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCommand } from '../../domain/parse'
import { fmtTime } from '../../domain/time'
import type { Block, MemoryEvent, Tag } from '../../domain/types'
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
const NOW = new Date(2026, 5, 9, 9, 40)
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'
const EXISTING_GYM: Block = {
  id: 'gym-existing',
  title: 'gym',
  tag: 'health',
  dayKey: TOMORROW,
  startMin: 420,
  endMin: 480,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const TEAM_RULE: MemoryEvent = {
  id: 'team-review-rule',
  ts: NOW.getTime() - 86_400_000,
  kind: 'preference',
  dayKey: '2026-06-08',
  pref: {
    kind: 'priority',
    match: 'Team review',
    value: 'Team review is private',
    stated: 'Team review is private',
    spec: { t: 'priority', rank: 1, tag: 'private' },
  },
}

async function boot(memory: MemoryEvent[] = [], blocks: Block[] = []) {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, blocks, settings: { sustenance: 'off' }, pristine })
  for (let i = 0; i < 3; i++) useMew.getState().advanceOnboarding()
  useMew.getState().endOnboardingEmpty()
  for (const event of memory) await useMew.getState().saveStandingPref(event.pref!)
}

async function say(text: string) {
  await useMew.getState().speak(text)
  await settle((ms) => vi.advanceTimersByTime(ms))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('quick capture takes the tag its words and rules give', () => {
  it.each<[string, Tag, MemoryEvent[]?]>([
    ['Football training', 'health'],
    ['Morning run', 'health'],
    ['Workout - legs', 'health'],
    ['Exercise the dog', 'health'],
    ['Security training', 'work'],
    ['Exercise the release checklist', 'work'],
    ['Team review', 'private', [TEAM_RULE]],
  ])('%s keeps its tag, and the Placed line keeps its words', async (title, tag, memory) => {
    await boot(memory)
    const result = useMew.getState().quickCapture(title, true)
    const placed = useMew.getState().blocks.find((b) => b.title === title)
    expect(placed?.tag).toBe(tag)
    expect(placed).toBeDefined()
    expect(result).toEqual({
      kind: 'placed',
      message: `Placed: ${title} ${fmtTime(placed!.startMin)}–${fmtTime(placed!.endMin)} today`,
    })
  })
})

describe('a keyless block keeps its title as typed', () => {
  it.each<[string, string, Tag, number, number, boolean?]>([
    [
      'block Training plan for new hires at 10:00 tomorrow',
      'Training plan for new hires',
      'work',
      600,
      660,
    ],
    ['block Morning run at 7:00 tomorrow', 'Morning run', 'health', 420, 480],
    ['add Evening walk at 18:00 tomorrow', 'Evening walk', 'private', 1080, 1140],
    ['add Weekly plan review at 11:00 tomorrow', 'Weekly plan review', 'work', 660, 720],
    ['block "Morning run" at 7:00 tomorrow', 'Morning run', 'health', 420, 480],
    ['block "Morning run" at 7 tomorrow', 'Morning run', 'health', 420, 480],
    ['add “Evening walk” at 18:00 tomorrow', 'Evening walk', 'private', 1080, 1140],
    ['block reading tomorrow morning', 'reading', 'private', 540, 720],
    ['block 1h for "Morning run" tomorrow at 7:00', 'Morning run', 'health', 420, 480],
    ['block 1h for "Morning run" tomorrow at 7', 'Morning run', 'health', 420, 480],
    ['block 1h for “Evening walk” tomorrow at 18:00', 'Evening walk', 'private', 1080, 1140],
    ['block tomorrow "Morning run" at 7:00', 'Morning run', 'health', 420, 480],
    ['block tomorrow "Morning run" at 7', 'Morning run', 'health', 420, 480],
    ['block tomorrow “Evening walk” at 18:00', 'Evening walk', 'private', 1080, 1140],
    ['block some time for taxes tomorrow at 9', 'taxes', 'work', 540, 600],
    ['block time for reading tomorrow at 9', 'reading', 'private', 540, 600],
    ['block two hours for reading tomorrow', 'reading', 'private', 480, 600],
    ['block my morning for writing tomorrow', 'writing', 'work', 540, 720, true],
    ['block "The Deck" tomorrow at 9', 'The Deck', 'work', 540, 600],
    ['block "For Mom" tomorrow at 9', 'For Mom', 'work', 540, 600],
    [
      'block Read "Atomic Habits" ch 3 tomorrow at 9',
      'Read "Atomic Habits" ch 3',
      'private',
      540,
      600,
    ],
    ['block 1h for review of "Q3 plan" tomorrow', 'review of "Q3 plan"', 'work', 480, 540],
  ])('%s', async (text, title, tag, startMin, endMin, breather) => {
    await boot()
    await say(text)
    const placed = useMew.getState().blocks.map((b) => ({
      title: b.title,
      tag: b.tag,
      dayKey: b.dayKey,
      startMin: b.startMin,
      endMin: b.endMin,
    }))
    expect(placed).toEqual([
      { title, tag, dayKey: TOMORROW, startMin, endMin },
      ...(breather
        ? [{ title: 'Breather', tag: 'rest', dayKey: TOMORROW, startMin: 720, endMin: 735 }]
        : []),
    ])
    const receipt = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew')
      .find((m) => m.body.startsWith('Done —'))
    expect(receipt?.body).toContain(`held for ${title}`)
  })
})

describe('scheduling prefixes never become the title', () => {
  it.each([
    ['block a couple of hours for reading tomorrow', 'reading'],
    ['block a few hours for taxes tomorrow', 'taxes'],
    ['block the whole morning for writing tomorrow', 'writing'],
    ['block the rest of the afternoon for email', 'email'],
  ])('%s', (text, title) => {
    expect(parseCommand(text, NOW).places?.map((p) => p.title)).toEqual([title])
  })
})

describe('word lengths leave only the title', () => {
  it.each([
    ['block two hours for "Deck review" tomorrow', 'Deck review', 120],
    ['block a couple of hours for "Deck review" tomorrow', 'Deck review', 120],
    ['block "Deck review" for a couple of hours tomorrow', 'Deck review', 120],
    ['block "Deck review" for two hours tomorrow', 'Deck review', 120],
    ['block Deck review for two hours tomorrow', 'Deck review', 120],
  ])('%s', (text, title, durationMin) => {
    expect(
      parseCommand(text, NOW).places?.map((p) => ({
        title: p.title,
        dayOffset: p.dayOffset ?? null,
        durationMin: p.durationMin ?? null,
      }))
    ).toEqual([{ title, dayOffset: 1, durationMin }])
  })

  it('strips word lengths from each item of a list', () => {
    expect(
      parseCommand('I need to do gym two hours and reading ten minutes', NOW).places?.map((p) => ({
        title: p.title,
        durationMin: p.durationMin ?? null,
      }))
    ).toEqual([
      { title: 'gym', durationMin: 120 },
      { title: 'reading', durationMin: 10 },
    ])
  })
})

describe('quoted title words do not schedule the block', () => {
  it.each([
    [
      'block "Friday review" at 10',
      { title: 'Friday review', dayOffset: null, startMin: 600, endMin: null, durationMin: null },
    ],
    [
      'block "Morning pages" at 3 tomorrow',
      { title: 'Morning pages', dayOffset: 1, startMin: 900, endMin: null, durationMin: null },
    ],
    [
      'block "Afternoon tea" tomorrow',
      { title: 'Afternoon tea', dayOffset: 1, startMin: null, endMin: null, durationMin: null },
    ],
  ])('%s', (text, expected) => {
    expect(
      parseCommand(text, NOW).places?.map((p) => ({
        title: p.title,
        dayOffset: p.dayOffset ?? null,
        startMin: p.startMin ?? null,
        endMin: p.endMin ?? null,
        durationMin: p.durationMin ?? null,
      }))
    ).toEqual([expected])
  })

  it('a quote that is the whole title loses only its quote marks', () => {
    expect(
      parseCommand('block "Morning run" for 1h tomorrow', NOW).places?.map((p) => p.title)
    ).toEqual(['Morning run'])
  })

  it('a repeat outside a partial quote is cut at its own span', () => {
    expect(
      parseCommand('block Prep "Every Monday sync" every monday at 9', NOW).places?.map(
        (p) => p.title
      )
    ).toEqual(['Prep "Every Monday sync"'])
  })
})

describe('the verb keeps its meaning in either case', () => {
  it.each(['add', 'Add'])('%s gym makes a second block beside the existing one', async (verb) => {
    await boot([], [EXISTING_GYM])
    await say(`${verb} gym at 18:00 tomorrow`)
    expect(useMew.getState().blocks.filter((b) => b.title === 'gym')).toHaveLength(2)
    expect(useMew.getState().blocks.find((b) => b.id === 'gym-existing')).toMatchObject({
      dayKey: TOMORROW,
      startMin: 420,
      endMin: 480,
    })
    const receipt = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew')
      .find((m) => m.body.startsWith('Done —'))
    expect(receipt?.body).toContain('gym already sits tomorrow 7:00–8:00')
  })

  it.each(['add', 'Add'])('%s paperwork this afternoon keeps its usual length', async (verb) => {
    await boot()
    await say(`${verb} paperwork this afternoon`)
    expect(
      useMew.getState().blocks.map((b) => ({
        title: b.title,
        dayKey: b.dayKey,
        startMin: b.startMin,
        endMin: b.endMin,
      }))
    ).toEqual([{ title: 'paperwork', dayKey: TODAY, startMin: 780, endMin: 840 }])
  })
})

describe('a part of the day without a title places no block', () => {
  it('block morning tomorrow reads as the release did', async () => {
    await boot()
    await say('block morning tomorrow')
    expect(useMew.getState().blocks).toEqual([])
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['block morning tomorrow'])
  })

  it('a trailing please does not make morning a title', async () => {
    await boot()
    await say('block morning tomorrow please')
    expect(useMew.getState().blocks).toEqual([])
    expect(useMew.getState().captures.map((c) => c.title)).toEqual([
      'block morning tomorrow please',
    ])
  })

  it('the second clause is left, not made into a block called morning', () => {
    const out = parseCommand('block gym at 7 tomorrow, block morning tomorrow', NOW)
    expect(out.places?.map((p) => p.title)).toEqual(['gym'])
    expect(out.left?.map((p) => p.said)).toEqual(['block morning tomorrow'])
  })
})
