/* PLANNER slice 1, through the REAL store: an ask lands instead of bouncing.

   Late in the evening, with the owner's hours nearly spent and a fixed call
   ahead, "an hour on prod release tonight" used to come back as "no room" with
   nothing placed. Now it lands at the best place still ahead (tonight, past the
   usual end, before the call), says what that costs as PlacementNote data, and
   posts the other option (tomorrow morning) as a chip. The chip's pick applies
   its own preview: the same block moves, and one undo puts it back. The two
   read-only tools name a placement the same way.

   Keyless throughout; adapters faked at their seams (storeHarness). Fixtures
   use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runTool } from '../../adapters/model/tools'
import { applyGhosts } from '../../domain/preview'
import { addDaysKey } from '../../domain/time'
import type { Block, ChatMessage } from '../../domain/types'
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

import { makeExecutor, useMew } from '../store'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const WED = '2026-06-10'
/** the owner's hours in this file: 9:00–22:30, so tomorrow opens at 9:00 */
const HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Paperwork',
    tag: 'private',
    dayKey: TODAY,
    startMin: 14 * 60,
    endMin: 15 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
/** a call is fixed-time by its name: MEW's own choices go around it */
const homeCall = () =>
  block({ id: 'call', title: 'Home call', startMin: 23 * 60 + 15, endMin: 24 * 60 })

const boot = async (at: Date, blocks: Block[], hours = HOURS) => {
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks,
    settings: { sustenance: 'off', plannableHours: hours },
    pristine,
  })
}
const say = (t: string) => useMew.getState().speak(t)
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const chat = () => useMew.getState().chat
const blocks = () => useMew.getState().blocks
const chipMsgs = () => chat().filter((m) => m.choices?.length)
const titled = (t: string) => blocks().filter((b) => b.title === t)
const span = (b: Block) => [b.id, b.dayKey, b.startMin, b.endMin]
const mewLines = (msgs: ChatMessage[]) =>
  msgs.filter((m) => m.role === 'mew' && m.body.trim()).map((m) => m.body)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 1 — an ask lands, the other option one tap away', () => {
  it('21:50, fixed 23:15 call, an hour on prod release tonight lands 22:00-23:00 with a past-hours note and a tomorrow 9:00 instead chip', async () => {
    await boot(TUE(21, 50), [homeCall()])
    await say('block 1h for prod release tonight')
    await tick()

    const [release] = titled('prod release')
    expect(span(release).slice(1)).toEqual([TODAY, 22 * 60, 23 * 60])
    expect(span(blocks().find((b) => b.id === 'call')!)).toEqual([
      'call',
      TODAY,
      23 * 60 + 15,
      24 * 60,
    ])

    /* the reply says what happened and what the other option is */
    expect(
      mewLines(chat()).some((l) =>
        l.includes(
          'today 22:00–23:00 is held for prod release — runs 30 min past your usual 22:30; the other option is tomorrow 9:00–10:00, one tap away on screen'
        )
      )
    ).toBe(true)

    const offer = chipMsgs().at(-1)!
    expect(offer.body).toBe(
      'prod release is held today 22:00–23:00 (runs 30 min past your usual 22:30), and tomorrow 9:00–10:00 is the other option (the nearest day with room).'
    )
    const [alt, keep] = offer.choices!
    expect([alt.label, keep.label]).toEqual(['tomorrow 9:00 instead', 'keep 22:00'])
    expect(alt.appliesPreview).toBe(true)
    /* the notes are data: what each option costs */
    expect(keep.preview!.ghosts).toEqual([])
    expect(keep.preview!.notes).toEqual([
      { kind: 'past-hours', text: 'runs 30 min past your usual 22:30', minutes: 30 },
    ])
    expect(alt.preview!.notes).toEqual([{ kind: 'other-day', text: 'the nearest day with room' }])
    expect(alt.preview!.ghosts).toEqual([
      expect.objectContaining({
        kind: 'move',
        blockId: release.id,
        dayKey: WED,
        startMin: 9 * 60,
        endMin: 10 * 60,
        from: { dayKey: TODAY, startMin: 22 * 60, endMin: 23 * 60 },
      }),
    ])
  })

  it('the chip moves the same block id, one undo restores', async () => {
    await boot(TUE(21, 50), [homeCall()])
    await say('block 1h for prod release tonight')
    await tick()
    const [release] = titled('prod release')
    const offer = chipMsgs().at(-1)!
    const alt = offer.choices!.find((c) => c.id === 'alt')!
    const predicted = applyGhosts(blocks(), alt.preview!)
    const count = blocks().length

    await useMew.getState().pickChoice(offer.id, alt.id)
    await tick()
    /* the same block, where the preview pictured it; nothing added */
    expect(titled('prod release').map(span)).toEqual([[release.id, WED, 9 * 60, 10 * 60]])
    expect(span(blocks().find((b) => b.id === release.id)!)).toEqual(
      span(predicted.find((b) => b.id === release.id)!)
    )
    expect(blocks()).toHaveLength(count)
    expect(mewLines(chat()).at(-1)).toMatch(/^Moved — prod release now lives Wednesday at 9:00/)

    await say('undo that')
    await tick()
    expect(titled('prod release').map(span)).toEqual([[release.id, TODAY, 22 * 60, 23 * 60]])
  })

  it('a picked chip whose block moved since reads its reply instead of a stale preview', async () => {
    await boot(TUE(21, 50), [homeCall()])
    await say('block 1h for prod release tonight')
    await tick()
    const [release] = titled('prod release')
    const offer = chipMsgs().at(-1)!
    /* the owner drags it to 22:15 first: the preview no longer matches the week */
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) =>
        b.id === release.id ? { ...b, startMin: 22 * 60 + 15, endMin: 23 * 60 + 15 } : b
      ),
    }))
    await useMew.getState().pickChoice(offer.id, 'alt')
    await tick()
    /* the reply is a plain move ask the rules floor reads: still the same block */
    expect(titled('prod release').map(span)).toEqual([[release.id, WED, 9 * 60, 10 * 60]])
  })

  it('keyless: "block 1h for taxes today" at 22:00 yields a placed block plus an alternative chip', async () => {
    /* the default hours (8:00–22:30); one block tomorrow evening, so the week
       is lived in and the first-run sample week stays out */
    await boot(
      TUE(22, 0),
      [
        block({
          id: 'partner',
          title: 'Partner time',
          dayKey: WED,
          startMin: 19 * 60,
          endMin: 20 * 60,
        }),
      ],
      { startMin: 8 * 60, endMin: 22 * 60 + 30 }
    )
    const from = chat().length
    await say('block 1h for taxes today')
    await tick()
    /* task 101: tonight's 30 min hold no hour, so it lands on the nearest day
       with room, and tonight past 22:30 is the one tap */
    expect(titled('taxes').map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [WED, 8 * 60, 9 * 60],
    ])
    /* the whole exchange, as the owner reads it */
    const transcript = chat()
      .slice(from)
      .filter((m) => m.body.trim())
      .map((m) => [
        m.role,
        m.body,
        ...(m.choices ?? []).map(
          (c) => `[${c.label}]${c.appliesPreview ? ' (applies preview)' : ''}`
        ),
      ])
    expect(transcript).toEqual([
      ['user', 'block 1h for taxes today'],
      [
        'mew',
        "Done — Wednesday 8:00–9:00 is held for taxes — the nearest day with room; the other option is today 22:00–23:00, one tap away on screen. That's your 1st hour-plus work block this week.",
      ],
      [
        'mew',
        'taxes is held tomorrow 8:00–9:00 (the nearest day with room), and today 22:00–23:00 is the other option (runs 30 min past your usual 22:30).',
        '[today 22:00 instead] (applies preview)',
        '[keep 8:00]',
      ],
    ])
  })

  it('the inbox: a held week still places the capture, saying what it costs, the other option one tap away', async () => {
    /* the inbox looks from 9:00 for seven days; each is held 9:00–22:30, so
       only the owner's 8:00 hour and tonight past their usual end are left */
    const held = [1, 2, 3, 4, 5, 6].map((i) =>
      block({
        id: `w${i}`,
        title: 'Workshop',
        tag: 'work',
        dayKey: addDaysKey(TODAY, i),
        startMin: 9 * 60,
        endMin: 22 * 60 + 30,
      })
    )
    await boot(TUE(22, 10), held, { startMin: 8 * 60, endMin: 22 * 60 + 30 })
    const added = useMew.getState().capture('call the bank')
    if (!added.item) throw new Error('capture did not open')
    const from = chat().length
    useMew.getState().placeCapture(added.item.id)
    await tick()
    /* task 101: the nearest day with room, and tonight past the usual end
       one tap away */
    expect(titled('call the bank').map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [WED, 8 * 60, 8 * 60 + 30],
    ])
    expect(mewLines(chat().slice(from))).toContain(
      'Placed — "call the bank" lives Wednesday at 8:00 — the nearest day with room. The other option is today 22:30–23:00, one tap away on screen.'
    )
    const offer = chipMsgs().at(-1)!
    expect(offer.choices!.map((c) => [c.label, c.appliesPreview ?? false])).toEqual([
      ['today 22:30 instead', true],
      ['keep 8:00', false],
    ])
  })

  it('the next free slot: two held weeks still move it, saying what it costs, the other option one tap away', async () => {
    /* thirteen days of held hours: next-free finds no clean slot, so the tiers
       place it, past the usual end tonight, and sharing time is the other option */
    const held = Array.from({ length: 15 }, (_, i) =>
      block({
        id: `w${i}`,
        title: 'Workshop',
        tag: 'work',
        dayKey: addDaysKey(TODAY, i),
        startMin: 9 * 60,
        endMin: 22 * 60 + 30,
      })
    )
    await boot(TUE(14, 0), [...held, block({ id: 'paper', startMin: 7 * 60, endMin: 8 * 60 })])
    const from = chat().length
    await say('move the paperwork to the next free slot')
    await tick()
    const paper = blocks().find((b) => b.id === 'paper')!
    expect([paper.dayKey, paper.startMin, paper.endMin]).toEqual([
      TODAY,
      22 * 60 + 30,
      23 * 60 + 30,
    ])
    const said = mewLines(chat().slice(from)).join(' | ')
    expect(said).toMatch(/Paperwork now lives today at 22:30 — past your usual 22:30\./)
    expect(said).toMatch(/The other option is today \d+:\d+–\d+:\d+, one tap away on screen\./)
    const offer = chipMsgs().at(-1)!
    expect(offer.body).toMatch(/\(shares \d+:\d+–\d+:\d+ with Workshop\)\.$/)
    expect(offer.choices![0]).toMatchObject({ appliesPreview: true })
  })

  it('find_slot and suggest_slots always name a placement', async () => {
    const cases: { name: string; at: Date; blocks: Block[] }[] = [
      { name: 'late, before a fixed call', at: TUE(21, 50), blocks: [homeCall()] },
      {
        name: 'a day of own work wall to wall',
        at: TUE(10, 0),
        blocks: [block({ id: 'wall', title: 'Offsite prep', startMin: 9 * 60, endMin: 24 * 60 })],
      },
      {
        name: 'the hours held by a fixed meeting, the evening by own work',
        at: TUE(9, 0),
        blocks: [
          block({ id: 'mtg', title: 'Planning meeting', startMin: 9 * 60, endMin: 22 * 60 + 30 }),
          block({ id: 'eve', title: 'Paperwork', startMin: 22 * 60 + 30, endMin: 24 * 60 }),
        ],
      },
    ]
    const placement = /(today|tomorrow|[A-Z][a-z]+day) \d+:\d\d–(\d+:\d\d|midnight)/
    for (const c of cases) {
      await boot(c.at, c.blocks)
      const exec = makeExecutor()
      const found = await runTool('find_slot', { durationMin: 60, dayOffset: 0 }, exec)
      const suggested = await runTool(
        'suggest_slots',
        { title: 'paperwork', tag: 'private', durationMin: 60 },
        exec
      )
      for (const out of [found, suggested]) {
        expect(out, `${c.name}: ${out}`).toMatch(placement)
        expect(out, c.name).not.toMatch(/name a time/)
      }
      /* read-only: the week is as it was */
      expect(
        blocks().map((b) => span(b)),
        c.name
      ).toEqual(c.blocks.map(span))
    }
  })
})
