/* Task 174 (B) and (C'), through the REAL store, keyless, on Wednesday
   2026-12-30 at 08:30 with the default hours (8:00–22:30).
   (B) After make, set, change or update, "to 9h30" (or "to 9:30", "to 9h")
   reads two ways: a length, or the time the block starts. Where both are
   possible for the block, nothing changes: both are chips, each with its
   preview, and a tap lands its reading. Where the block leaves one reading,
   MEW acts on it and says which and why: a length under the block's present
   span, or a time outside the owner's hours, reads as a length; a length
   that would run past midnight reads as a time. "shorten … to 1:30h" stays a
   length and "change … to 14h30" a time, as #326 reads them.
   (C') "change focus from 9h to 11h" gives Focus 9:00–11:00, as #326 reads
   a forward pair, and one chip holds the other reading, 11h long from where
   Focus starts, where that length fits the day. Focus already at 9:00 says
   the range: no chip. Focus 9h long now says the length as much as the
   range: nothing changes, and both are chips, as in (B). A pair whose range
   lies wholly outside the owner's hours ("make focus from 1h to 2h":
   1:00–2:00) leaves one reading, the length: MEW acts on it and says which
   and why. A range that runs into the hours ("from 7h to 9h") is the range,
   with the length chip. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDaysKey } from '../../domain/time'
import type { Block, ChatMessage } from '../../domain/types'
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

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const NOW = new Date(2026, 11, 30, 8, 30) // Wednesday, Dec 30
const TODAY = '2026-12-30'

const block = (id: string, title: string, start: number, end: number, more: Partial<Block> = {}) =>
  ({
    id,
    title,
    tag: 'work',
    dayKey: TODAY,
    startMin: start,
    endMin: end,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...more,
  }) as Block
const h = (hh: number, mm = 0) => hh * 60 + mm

let seen = 0
const boot = async (blocks: Block[]) => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, blocks, pristine })
  seen = useMew.getState().chat.length
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  seen = useMew.getState().chat.length
  await useMew.getState().speak(t)
  await flush()
}
/* what MEW said since the last line typed */
const since = () =>
  useMew
    .getState()
    .chat.slice(seen)
    .filter((m) => m.role === 'mew')
const chipsSince = (): ChatMessage | undefined => since().find((m) => m.choices?.length)
const spanOf = (id: string, from: readonly Block[] = useMew.getState().blocks) => {
  const b = from.find((x) => x.id === id)!
  return [b.startMin, b.endMin]
}
const stored = () => [...fakeDb.blocks.values()] as Block[]
const tap = async (msg: ChatMessage, label: string) => {
  const c = msg.choices!.find((x) => x.label === label)
  expect(
    c,
    `a chip "${label}" in ${JSON.stringify(msg.choices?.map((x) => x.label))}`
  ).toBeDefined()
  await useMew.getState().pickChoice(msg.id, c!.id)
  await flush()
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const standup = () => block('standup', 'Standup', h(10), h(10, 15))

describe('task 174 (B): both readings possible: nothing changes, both are chips', () => {
  it.each([
    [
      'update standup to 9h30',
      '9h 30m long',
      'from 9:30',
      [h(10), h(19, 30)],
      [h(9, 30), h(9, 45)],
    ],
    [
      'update standup to 9:30',
      '9h 30m long',
      'from 9:30',
      [h(10), h(19, 30)],
      [h(9, 30), h(9, 45)],
    ],
    ['set standup to 9h', '9h long', 'from 9:00', [h(10), h(19)], [h(9), h(9, 15)]],
  ] as [string, string, string, number[], number[]][])(
    '"%s": the week as it was, two chips with previews, and each tap lands its reading',
    async (line, length, clock, asLength, asClock) => {
      for (const [label, want] of [
        [length, asLength],
        [clock, asClock],
      ] as [string, number[]][]) {
        await boot([standup()])
        const before = useMew.getState().blocks
        await say(line)
        expect.soft(useMew.getState().blocks, 'CLAIM: nothing changes until a tap').toEqual(before)
        expect.soft(useMew.getState().captures, 'CLAIM: and nothing is captured').toEqual([])
        const m = chipsSince()
        expect
          .soft(
            m?.choices?.map((c) => c.label),
            'CLAIM: both readings are chips'
          )
          .toEqual([length, clock])
        expect
          .soft(
            m?.choices?.map((c) => c.preview?.ghosts.length ?? 0),
            'CLAIM: each with its preview'
          )
          .toEqual([1, 1])
        if (!m?.choices?.some((c) => c.label === label)) continue
        await tap(m, label)
        expect(spanOf('standup'), `CLAIM: "${label}" lands its reading`).toEqual(want)
        expect(spanOf('standup', stored()), 'and storage').toEqual(want)
        await say('undo that')
        expect(spanOf('standup'), 'one undo takes it back').toEqual([h(10), h(10, 15)])
      }
    }
  )

  it('a series: the chip’s reading asks the scope next, as a series asks', async () => {
    const gym = Array.from({ length: 4 }, (_, i) =>
      block(`gym-${i}`, 'Gym', h(10), h(11), {
        dayKey: addDaysKey(TODAY, i * 7),
        recurringBlockId: 'gym-s',
        rrule: { freq: 'WEEKLY', interval: 1, byday: ['WE'] },
      })
    )
    await boot(gym)
    const before = useMew.getState().blocks
    await say('update gym to 9h30')
    expect(useMew.getState().blocks, 'nothing changes until a tap').toEqual(before)
    const m = chipsSince()
    expect
      .soft(
        m?.choices?.map((c) => c.label),
        'CLAIM: both readings are chips'
      )
      .toEqual(['9h 30m long', 'from 9:30'])
    if (!m?.choices?.length) return
    await tap(m, '9h 30m long')
    expect(useMew.getState().blocks, 'the scope comes first').toEqual(before)
    expect(since().at(-1)?.body, 'CLAIM: it asks the scope').toBe(
      '"gym" repeats — which do you mean?'
    )
  })
})

describe('task 174 (B): one reading left: MEW acts on it and says which and why', () => {
  it.each([
    [
      'a length under its present span',
      'set work to 9h30',
      block('work', 'Work', h(8), h(18)),
      [h(8), h(17, 30)],
      '"9h30" reads as a length here, shorter than the 10h Work runs now.',
    ],
    [
      'a time outside the owner’s hours',
      'update standup to 7h30',
      standup(),
      [h(10), h(17, 30)],
      '"7h30" reads as a length here: 7:30 is outside your hours (8:00–22:30).',
    ],
    [
      'a length past midnight',
      'update review to 9h30',
      block('review', 'Review', h(18), h(18, 30)),
      [h(9, 30), h(10)],
      '"9h30" reads as a time here: 9h 30m from 18:00 runs past midnight.',
    ],
    [
      'the colon form, a time outside the owner’s hours',
      'change focus to 1:30',
      block('focus', 'Focus', h(13), h(14)),
      [h(13), h(14, 30)],
      '"1:30" reads as a length here: 1:30 is outside your hours (8:00–22:30).',
    ],
  ] as [string, string, Block, number[], string][])(
    '%s: "%s" acts, and the reply says why',
    async (_name, line, b, want, why) => {
      await boot([b])
      await say(line)
      expect.soft(spanOf(b.id), 'CLAIM: the one reading lands').toEqual(want)
      expect
        .soft(since()[0]?.body, 'CLAIM: the reply says which and why')
        .toMatch(new RegExp(`^${why.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
      expect.soft(useMew.getState().captures, 'nothing is captured').toEqual([])
    }
  )

  it.each([
    ['shorten standup to 1:30h', [h(10), h(11, 30)]],
    ['change standup to 14h30', [h(14, 30), h(14, 45)]],
  ] as [string, number[]][])('"%s" reads as #326 reads it, with no chips', async (line, want) => {
    await boot([standup()])
    await say(line)
    expect(spanOf('standup')).toEqual(want)
    expect(chipsSince()).toBeUndefined()
  })
})

describe('task 174 (C’): a forward pair of hours is the range, and the length is one chip', () => {
  it('"change focus from 9h to 11h": Focus runs 9:00–11:00, and one chip makes it 11h long from 13:00', async () => {
    await boot([block('focus', 'Focus', h(13), h(14))])
    await say('change focus from 9h to 11h')
    expect(spanOf('focus'), 'the range, as #326 reads it').toEqual([h(9), h(11)])
    const m = chipsSince()
    expect
      .soft(
        m?.choices?.map((c) => c.label),
        'CLAIM: one chip, the length'
      )
      .toEqual(['11h long'])
    expect
      .soft(m?.body, 'CLAIM: its line')
      .toBe('If you meant 11h long, one tap makes Focus 11h from 13:00.')
    expect.soft(m?.choices?.[0].preview?.ghosts.length, 'CLAIM: with its preview').toBe(1)
    if (!m?.choices?.length) return
    await tap(m, '11h long')
    expect(spanOf('focus'), 'CLAIM: the tap lands the length from where Focus started').toEqual([
      h(13),
      h(24),
    ])
  })

  it('Focus 9h long now: "change focus from 9h to 11h" changes nothing, and both readings are chips', async () => {
    for (const [label, want] of [
      ['9:00–11:00', [h(9), h(11)]],
      ['11h long', [h(10), h(21)]],
    ] as [string, number[]][]) {
      await boot([block('focus', 'Focus', h(10), h(19))])
      const before = useMew.getState().blocks
      await say('change focus from 9h to 11h')
      expect.soft(useMew.getState().blocks, 'CLAIM: nothing changes until a tap').toEqual(before)
      const m = chipsSince()
      expect
        .soft(
          m?.choices?.map((c) => c.label),
          'CLAIM: both readings are chips'
        )
        .toEqual(['9:00–11:00', '11h long'])
      expect
        .soft(
          m?.choices?.map((c) => c.preview?.ghosts.length ?? 0),
          'CLAIM: each with its preview'
        )
        .toEqual([1, 1])
      if (!m?.choices?.some((c) => c.label === label)) continue
      await tap(m, label)
      expect(spanOf('focus'), `CLAIM: "${label}" lands its reading`).toEqual(want)
    }
  })

  it.each([
    ['Focus 1h long', h(13), h(14)],
    ['Focus 3h long', h(13), h(16)],
  ] as [string, number, number][])(
    '%s: "make focus from 1h to 2h" is 1:00–2:00, outside the hours: MEW makes Focus 2h long and says why',
    async (_name, start, end) => {
      await boot([block('focus', 'Focus', start, end)])
      await say('make focus from 1h to 2h')
      expect
        .soft(spanOf('focus'), 'CLAIM: the length lands, from where Focus starts')
        .toEqual([h(13), h(15)])
      expect
        .soft(since()[0]?.body, 'CLAIM: the reply says which reading and why')
        .toMatch(
          /^"1h to 2h" reads as a length here: 1:00–2:00 is outside your hours \(8:00–22:30\)\./
        )
      expect.soft(chipsSince(), 'and no chip').toBeUndefined()
      expect(useMew.getState().captures, 'nothing is captured').toEqual([])
    }
  )

  /* round 3: a range that runs into the owner's hours from before them is
     an early start, not a length: 7:00–9:00 lands as asked, with the length
     as one chip, and the reply says nothing of the hours. The CONTROL,
     1:00–2:00, lies wholly outside them and stays the length */
  it('a range across the day’s start: "make focus from 7h to 9h" lands 7:00–9:00, with the "9h long" chip', async () => {
    await boot([block('focus', 'Focus', h(13), h(14))])
    await say('make focus from 7h to 9h')
    expect.soft(spanOf('focus'), 'CLAIM: the range lands as asked').toEqual([h(7), h(9)])
    expect
      .soft(
        since()
          .map((m) => m.body)
          .join(' '),
        'CLAIM: no word of the hours'
      )
      .not.toMatch(/outside your hours/)
    const m = chipsSince()
    expect
      .soft(
        m?.choices?.map((c) => c.label),
        'CLAIM: the length is one chip'
      )
      .toEqual(['9h long'])
    expect
      .soft(m?.body, 'CLAIM: its line')
      .toBe('If you meant 9h long, one tap makes Focus 9h from 13:00.')
    await boot([block('focus', 'Focus', h(13), h(14))])
    await say('make focus from 1h to 2h')
    expect(
      spanOf('focus'),
      'CONTROL: 1:00–2:00, wholly outside the hours, stays the length'
    ).toEqual([h(13), h(15)])
  })

  it.each([
    ['Focus already starts at 9:00', 'change focus from 9h to 11h', h(9)],
    ['13h does not fit as a length', 'change focus from 9h to 13h', h(13)],
    ['the colon form is a time', 'change focus from 9:30 to 11:30', h(13)],
  ] as [string, string, number][])(
    '%s: "%s" is the range, with no chip',
    async (_name, line, at) => {
      const b = block('focus', 'Focus', at, at + 60)
      await boot([b])
      await say(line)
      expect(chipsSince()).toBeUndefined()
    }
  )
})
