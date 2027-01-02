/* PLANNER slice 1b, through the REAL store (owner answers Q1-Q3, "land it,
   note it"): a time the owner names lands even over a fixed meeting, a
   calendar event or protected rest. The reply names what it shares time with,
   as PlacementNote data on the chips; a new block gets the nearest clean time
   as its one-tap alternative, a moved block gets "put it back". MEW's own
   choices keep going around all of these. Keyless; storeHarness fakes the
   adapters. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload } from '../../domain/types'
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

import { dragRulebook, useMew } from '../store'
import { dropNoted, dropOffWindow, startDrag, startResize } from '../../ui/components/dragGeometry'
import { fmtTime } from '../../domain/time'

const pristine = useMew.getState()
const TUE = new Date(2026, 5, 9, 9, 0) // Tuesday, June 9, 09:00
const TODAY = '2026-06-09'

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Paperwork',
    tag: 'private',
    dayKey: TODAY,
    startMin: 10 * 60,
    endMin: 11 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
const call = () => block({ id: 'call', title: 'Client call', startMin: 14 * 60, endMin: 15 * 60 })
const review = () =>
  block({
    id: 'rev',
    title: 'Team review',
    startMin: 14 * 60,
    endMin: 15 * 60,
    external: { calId: 'work', eventId: 'r1' },
  })

/** a rule the owner stated, as the memory event the rulebook reads */
const said = (pref: PrefPayload): MemoryEvent => ({
  id: `said-${pref.match}`,
  ts: 1,
  kind: 'preference',
  dayKey: '2026-06-01',
  pref,
})

const boot = async (blocks: Block[], memory: MemoryEvent[] = []) => {
  vi.setSystemTime(TUE)
  await freshStore(useMew, {
    at: TUE,
    blocks,
    memory,
    /* a connected calendar, so the event stays the calendar's through hydrate */
    settings: {
      sustenance: 'off',
      calendars: [
        { id: 'work', name: 'Work', who: 'me', provider: 'google', kind: 'import', readOnly: true },
      ],
    },
    pristine,
  })
}
const say = (t: string) => useMew.getState().speak(t)
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const chat = () => useMew.getState().chat
const byId = (id: string) => useMew.getState().blocks.find((b) => b.id === id)!
const lastChips = () =>
  chat()
    .filter((m) => m.choices?.length)
    .at(-1)!
const replyLine = () =>
  chat()
    .filter((m) => m.role === 'mew' && /^(Done|Moved) — /.test(m.body))
    .at(-1)!.body

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 1b — a named time lands, noted, with a way back', () => {
  it('a typed move onto a fixed call lands; "put it back" returns the same block; one undo restores', async () => {
    await boot([block({ id: 'paper' }), call()])
    await say('move paperwork to 14:00')
    await tick()
    expect(byId('paper')).toMatchObject({ startMin: 14 * 60, endMin: 15 * 60 })
    expect(byId('call')).toMatchObject({ startMin: 14 * 60, endMin: 15 * 60 }) // stays put
    expect(replyLine()).toContain('Putting it back at 10:00 is one tap away on screen.')
    /* one sentence closes before the way back, with no stray period inside */
    expect(replyLine()).toMatch(
      /^Moved — Paperwork now lives today at 14:00 — note: [^.]*\. Putting/
    )

    const offer = lastChips()
    expect(offer.body).toBe(
      'Paperwork sits today 14:00–15:00, as you asked: it shares 14:00–15:00 with Client call, a fixed time. It stood today 10:00–11:00 before.'
    )
    const [back, keep] = offer.choices!
    expect(keep.preview!.notes).toEqual([
      {
        kind: 'overlaps',
        text: 'shares 14:00–15:00 with Client call, a fixed time',
        blockId: 'call',
        minutes: 60,
      },
    ])
    expect(back.appliesPreview).toBe(true)
    await useMew.getState().pickChoice(offer.id, back.id)
    await tick()
    expect(byId('paper')).toMatchObject({ startMin: 10 * 60, endMin: 11 * 60 })

    await say('undo that')
    await tick()
    expect(byId('paper')).toMatchObject({ startMin: 14 * 60 }) // one step: the put-back alone
  })

  it('a new block at a named time over a calendar event lands, with the nearest clean hour one tap away (13:00 ties 15:00; the earlier wins)', async () => {
    await boot([review()])
    await say('block 1h for paperwork today at 14:00')
    await tick()
    const placed = useMew.getState().blocks.find((b) => b.title === 'paperwork')!
    expect(placed).toMatchObject({ startMin: 14 * 60, endMin: 15 * 60 })
    expect(byId('rev')).toMatchObject({
      startMin: 14 * 60,
      external: { calId: 'work', eventId: 'r1' },
    })
    expect(replyLine()).toMatch(
      /^Done — today 14:00–15:00 is held for paperwork — note: it overlaps Team review 14:00–15:00 .*; the other option is one tap away on screen\./
    )
    expect(lastChips().body).toMatch(/, and today 13:00–14:00 is the other option/)
    const [alt] = lastChips().choices!
    expect(alt.label).toBe('today 13:00 instead')
    await useMew.getState().pickChoice(lastChips().id, alt.id)
    await tick()
    expect(useMew.getState().blocks.find((b) => b.id === placed.id)).toMatchObject({
      startMin: 13 * 60,
    })
  })

  it('"put it back" on a dragged calendar event brings back the event, as undo does: its link returns and a later calendar change reaches it', async () => {
    await boot([{ ...review(), startMin: 16 * 60, endMin: 17 * 60 }, call()])
    const before = { ...byId('rev') }
    expect(useMew.getState().dragMove('rev', TODAY, 14 * 60)).toBe('moved')
    expect(byId('rev').external).toBeUndefined() // MEW's own copy while it sits there
    expect(useMew.getState().settings.dismissedEvents).toContain('work:r1')
    await tick()

    const offer = lastChips()
    const [back] = offer.choices!
    expect(back.label).toBe('put it back')
    expect(back.preview!.ghosts[0]).toMatchObject({
      kind: 'move',
      blockId: 'rev',
      startMin: 16 * 60,
      relinks: { calId: 'work', eventId: 'r1' },
    })
    await useMew.getState().pickChoice(offer.id, back.id)
    await tick()
    expect(byId('rev')).toEqual(before) // the end state undo restores
    expect(useMew.getState().settings.dismissedEvents ?? []).not.toContain('work:r1')
    expect(chat().at(-1)!.body).toBe(
      'Back as it was — Team review runs 16:00–17:00 again, as your calendar has it, and its changes there reach MEW again.'
    )

    /* the organizer moves it in the calendar: the next sync reaches the block */
    useMew
      .getState()
      .simulatePull([
        { calId: 'work', eventId: 'r1', title: 'Team review', startMin: 17 * 60, endMin: 18 * 60 },
      ])
    expect(byId('rev')).toMatchObject({ startMin: 17 * 60, endMin: 18 * 60 })
  })

  it('"put it back" on a resized calendar event returns its length and its link', async () => {
    await boot([{ ...review(), startMin: 13 * 60, endMin: 14 * 60 }, call()])
    const before = { ...byId('rev') }
    expect(useMew.getState().dragMove('rev', TODAY, 13 * 60, 120)).toBe('resized')
    expect(byId('rev')).toMatchObject({ startMin: 13 * 60, endMin: 15 * 60, external: undefined })
    await tick()

    const offer = lastChips()
    const [back] = offer.choices!
    expect(back.preview!.ghosts[0]).toMatchObject({
      kind: 'resize',
      relinks: { calId: 'work', eventId: 'r1' },
    })
    await useMew.getState().pickChoice(offer.id, back.id)
    await tick()
    expect(byId('rev')).toEqual(before)
    expect(useMew.getState().settings.dismissedEvents ?? []).not.toContain('work:r1')
  })

  it('the drag glow marks what the drop lands beside, the blocks its reply names; nothing bounces (#249)', async () => {
    const reading = block({ id: 'read', title: 'Reading', startMin: 13 * 60, endMin: 14 * 60 })
    await boot([block({ id: 'paper' }), reading, call()])
    /* a move to 13:30 overlaps Reading (own flexible) and the fixed call */
    const move = { ...startDrag(byId('paper'), 0), toStartMin: 13 * 60 + 30 }
    expect(dropNoted(useMew.getState().blocks, move).map((b) => b.id)).toEqual(['call'])
    /* a resize moves nothing out of the way: every overlap is noted */
    const grow = { ...startResize(byId('read'), 'bottom'), durationMin: 90 }
    expect(dropNoted(useMew.getState().blocks, grow).map((b) => b.id)).toEqual(['call'])
    const wide = { ...startResize(byId('paper'), 'bottom'), durationMin: 270 }
    expect(dropNoted(useMew.getState().blocks, wide).map((b) => b.id)).toEqual(['read', 'call'])

    expect(useMew.getState().dragMove('paper', TODAY, 13 * 60 + 30)).toBe('moved')
    await tick()
    expect(byId('paper')).toMatchObject({ startMin: 13 * 60 + 30 })
    const [, keep] = lastChips().choices!
    expect(keep.preview!.notes.map((n) => n.blockId)).toEqual(['call'])
  })

  it('a work block dropped on a protected block lands where it fell; the protected block stays, named, with the way back (browser 4a)', async () => {
    const walk = block({
      id: 'walk',
      title: 'Walk',
      startMin: 14 * 60,
      endMin: 14 * 60 + 45,
      protected: true,
    })
    const reading = block({
      id: 'read',
      title: 'Reading',
      startMin: 14 * 60 + 45,
      endMin: 15 * 60 + 15,
    })
    await boot([block({ id: 'deck', title: 'Deck', tag: 'work' }), walk, reading])
    const move = { ...startDrag(byId('deck'), 0), toStartMin: 14 * 60 }
    expect(dropNoted(useMew.getState().blocks, move).map((b) => b.id)).toEqual(['walk'])

    expect(useMew.getState().dragMove('deck', TODAY, 14 * 60)).toBe('moved')
    await tick()
    expect(byId('deck')).toMatchObject({ startMin: 14 * 60, endMin: 15 * 60 })
    expect(byId('walk')).toMatchObject({ startMin: 14 * 60, endMin: 14 * 60 + 45 }) // held
    expect(byId('read').startMin).toBeGreaterThanOrEqual(15 * 60) // own flexible work drifts (#324)
    expect(replyLine()).toBe(
      `Moved — Deck now lives today at 14:00 — moved Reading to ${fmtTime(byId('read').startMin)} to clear Deck — it shares 14:00–14:45 with Walk, a protected block. Putting it back at 10:00 is one tap away on screen.`
    )
    /* task 105 (round 1): one drag, one message: the receipt carries the
       one row, and its "put it back" takes back the whole act */
    const offer = lastChips()
    expect(offer.body).toBe(replyLine())
    expect(chat().filter((m) => m.choices?.length)).toHaveLength(1)
    const [back, keep] = offer.choices!
    expect([back.label, keep.label]).toEqual(['put it back', 'keep it here'])
    expect(keep.preview!.notes.map((n) => n.blockId)).toEqual(['walk'])
    await useMew.getState().pickChoice(offer.id, back.id)
    await tick()
    expect(byId('deck')).toMatchObject({ startMin: 10 * 60, endMin: 11 * 60 })
    expect(byId('read')).toMatchObject({ startMin: 14 * 60 + 45, endMin: 15 * 60 + 15 })
    expect(byId('walk')).toMatchObject({ startMin: 14 * 60 })
  })

  it('a drop reply names every overlap in owner words, in time order (browser 8)', async () => {
    await boot([
      block({ id: 'paper' }),
      block({ id: 'read', title: 'Reading', startMin: 20 * 60 + 50, endMin: 21 * 60 + 40 }),
      block({
        id: 'walk',
        title: 'Walk',
        startMin: 21 * 60 + 30,
        endMin: 22 * 60 + 15,
        protected: true,
      }),
      block({ id: 'call', title: 'Client call', startMin: 22 * 60, endMin: 23 * 60 }),
    ])
    expect(useMew.getState().dragMove('paper', TODAY, 21 * 60 + 20)).toBe('moved')
    await tick()
    expect(replyLine()).toBe(
      'Moved — Paperwork now lives today at 21:20 — it shares 21:20–21:40 with Reading; shares 21:30–22:15 with Walk, a protected block; shares 22:00–22:20 with Client call, a fixed time. Putting it back at 10:00 is one tap away on screen.'
    )
  })

  it.each([
    ['typed', async () => say('move lunch to 16:05')],
    ['dragged', async () => void useMew.getState().dragMove('lunch', TODAY, 16 * 60 + 5)],
  ])(
    'a meal %s outside its window lands, named with the window, and put-back waits (browser 4d)',
    async (how, act) => {
      await boot([
        block({ id: 'lunch', title: 'Lunch', startMin: 12 * 60 + 30, endMin: 13 * 60 + 15 }),
      ])
      await act()
      await tick()
      expect(byId('lunch')).toMatchObject({ startMin: 16 * 60 + 5, endMin: 16 * 60 + 50 })
      expect(replyLine()).toBe(
        "Moved — Lunch now lives today at 16:05 — it sits outside lunch's usual window, 12:00–14:00. Putting it back at 12:30 is one tap away on screen."
      )
      const offer = lastChips()
      /* a typed move's way back has its own line; a drag's rides its receipt
         (task 105 round 1: one drag, one message) */
      expect(offer.body).toBe(
        how === 'typed'
          ? "Lunch sits today 16:05–16:50, as you asked: it sits outside lunch's usual window, 12:00–14:00. It stood today 12:30–13:15 before."
          : replyLine()
      )
      const [back] = offer.choices!
      await useMew.getState().pickChoice(offer.id, back.id)
      await tick()
      expect(byId('lunch')).toMatchObject({ startMin: 12 * 60 + 30, endMin: 13 * 60 + 15 })
    }
  )

  it('a resize drop speaks in owner words too: one sentence, then the way back (browser run 2)', async () => {
    await boot([block({ id: 'paper' }), call()])
    expect(useMew.getState().dragMove('paper', TODAY, 10 * 60, 270)).toBe('resized')
    await tick()
    expect(
      chat()
        .filter((m) => m.role === 'mew' && /^Resized — /.test(m.body))
        .at(-1)!.body
    ).toBe(
      'Resized — Paperwork now runs 10:00–14:30 (270 min) — it shares 14:00–14:30 with Client call, a fixed time. Putting it back is one tap away on screen.'
    )
  })

  it('a meal held outside its window wears the cue mid-drag, as its drop replies with a note (browser 4d)', async () => {
    await boot([
      block({ id: 'lunch', title: 'Lunch', startMin: 12 * 60 + 30, endMin: 13 * 60 + 15 }),
    ])
    const lunch = startDrag(byId('lunch'), 0)
    expect(dropOffWindow(useMew.getState().blocks, { ...lunch, toStartMin: 16 * 60 + 5 })).toBe(
      true
    )
    expect(dropOffWindow(useMew.getState().blocks, { ...lunch, toStartMin: 12 * 60 })).toBe(false)
    const paper = startDrag(block({ id: 'paper' }), 0)
    expect(dropOffWindow([block({ id: 'paper' })], { ...paper, toStartMin: 22 * 60 })).toBe(false)
    /* a resize reply names no window: the cue rides moves */
    const grow = { ...startResize(byId('lunch'), 'bottom'), durationMin: 240 }
    expect(dropOffWindow(useMew.getState().blocks, grow)).toBe(false)
  })

  it("a lunch rule moves the cue with the reply: the window is the owner's, both ways (#249 review)", async () => {
    /* the owner's lunch starts 15:00, so its window is 14:00–16:00 (sustenance.test) */
    const rule = said({
      kind: 'time-default',
      match: 'lunch',
      value: 'starts 15:00',
      stated: 'lunch is at 3pm',
    })
    await boot(
      [block({ id: 'lunch', title: 'Lunch', startMin: 15 * 60, endMin: 15 * 60 + 45 })],
      [rule]
    )
    const prefs = dragRulebook()
    const lunch = startDrag(byId('lunch'), 0)
    /* 12:00 sits outside the owner's window: the cue shows, and the drop says so */
    expect(dropOffWindow(useMew.getState().blocks, { ...lunch, toStartMin: 12 * 60 }, prefs)).toBe(
      true
    )
    expect(useMew.getState().dragMove('lunch', TODAY, 12 * 60)).toBe('moved')
    await tick()
    expect(replyLine()).toBe(
      "Moved — Lunch now lives today at 12:00 — it sits outside lunch's usual window, 14:00–16:00. Putting it back at 15:00 is one tap away on screen."
    )
    /* 14:15 sits inside it: no cue, and the drop lands quietly */
    const again = startDrag(byId('lunch'), 0)
    expect(
      dropOffWindow(useMew.getState().blocks, { ...again, toStartMin: 14 * 60 + 15 }, prefs)
    ).toBe(false)
    expect(useMew.getState().dragMove('lunch', TODAY, 14 * 60 + 15)).toBe('moved')
    await tick()
    expect(replyLine()).toBe('Moved — Lunch now lives today at 14:15.')
  })

  it("a 'syncs are movable' rule: the cue leaves the sync unmarked, as the drop names no fixed time (#249 review)", async () => {
    const sync = () => block({ id: 'sync', title: 'Team sync', startMin: 14 * 60, endMin: 15 * 60 })
    /* with no rule, a sync reads as fixed time: marked, and named as one */
    await boot([block({ id: 'paper' }), sync()])
    const move = { ...startDrag(byId('paper'), 0), toStartMin: 14 * 60 }
    expect(dropNoted(useMew.getState().blocks, move, dragRulebook()).map((b) => b.id)).toEqual([
      'sync',
    ])
    /* the owner's rule makes it movable: unmarked, and the reply calls nothing fixed */
    const rule = said({
      kind: 'flexibility',
      match: 'sync',
      value: 'movable',
      stated: 'my syncs are movable',
    })
    await boot([block({ id: 'paper' }), sync()], [rule])
    expect(dropNoted(useMew.getState().blocks, move, dragRulebook())).toEqual([])
    expect(useMew.getState().dragMove('paper', TODAY, 14 * 60)).toBe('moved')
    await tick()
    expect(replyLine()).not.toContain('a fixed time')
  })

  it('a meal moved inside its window lands quietly, with nothing to put back', async () => {
    await boot([block({ id: 'lunch', title: 'Lunch', startMin: 12 * 60, endMin: 12 * 60 + 45 })])
    await say('move lunch to 13:00')
    await tick()
    expect(replyLine()).toBe('Moved — Lunch now lives today at 13:00.')
    expect(chat().some((m) => m.choices?.some((c) => c.id === 'back'))).toBe(false)
  })

  it("MEW's own choice still goes around: a move with no time stays clear of the call", async () => {
    await boot([block({ id: 'paper', dayKey: '2026-06-10' }), call()])
    await say('move paperwork to today')
    await tick()
    const p = byId('paper')
    expect(p.dayKey).toBe(TODAY)
    expect(p.startMin >= 15 * 60 || p.endMin <= 14 * 60).toBe(true)
    expect(chat().some((m) => m.choices?.some((c) => c.id === 'back'))).toBe(false)
  })
})
