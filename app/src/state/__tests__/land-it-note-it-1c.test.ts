/* PLANNER 1c, through the REAL store ("land it, note it" for the multi-block
   asks): a merge across a fixed call, a split of a calendar event and a batch
   move onto a fixed call all land as the owner asked. Each reply names what the
   block shares time with, a calendar event the change touches becomes MEW's
   own copy, and "put it back" waits on screen: its preview draws the week as it
   stood, and with nothing changed since the pick restores exactly that week,
   calendar links included (task 170: what the owner changed since stays). One
   undo covers the whole gesture. Keyless; storeHarness fakes the adapters.
   Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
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
import { runTool } from '../../adapters/model/tools'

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
/** a fixed-time call the owner placed */
const call = (startMin: number, endMin: number) =>
  block({ id: 'call', title: 'Client call', tag: 'work', startMin, endMin })
/** an event from the connected calendar */
const event = (id: string, title: string, startMin: number, endMin: number) =>
  block({ id, title, startMin, endMin, external: { calId: 'work', eventId: `${id}-ev` } })

const boot = async (blocks: Block[]) => {
  vi.setSystemTime(TUE)
  await freshStore(useMew, {
    at: TUE,
    blocks,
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
const byId = (id: string) => useMew.getState().blocks.find((b) => b.id === id)
const lastChips = () =>
  chat()
    .filter((m) => m.choices?.length)
    .at(-1)!
/** the reply itself: the way back posts after it as its own chip row */
const replyLine = () =>
  chat()
    .filter((m) => m.role === 'mew' && !m.choices?.length)
    .at(-1)!.body
/** the whole week, every field, in id order */
const week = () =>
  [...useMew.getState().blocks]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((b) => JSON.parse(JSON.stringify(b)) as Block)
const dismissed = () => useMew.getState().settings.dismissedEvents ?? []
const pickBack = async () => {
  const offer = lastChips()
  const back = offer.choices!.find((c) => c.label === 'put it back')!
  await useMew.getState().pickChoice(offer.id, back.id)
  await tick()
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER 1c — a merge, split or batch the owner asks for lands, noted, with a way back', () => {
  it('merge: across a fixed call, with a calendar part, it lands; the note names the call; "put it back" restores the exact week; one undo covers the merge', async () => {
    const parts = () => [
      block({ id: 'p1', startMin: 10 * 60, endMin: 11 * 60 }),
      call(11 * 60, 11 * 60 + 30),
      event('p2', 'Paperwork', 12 * 60, 13 * 60),
    ]
    await boot(parts())
    const before = week()

    await say('merge my two paperwork blocks')
    await tick()
    /* the result lands as asked: one block across the call, the calendar part
       joined as MEW's own copy; the call stays where it is */
    expect(byId('p1')).toMatchObject({ startMin: 10 * 60, endMin: 13 * 60 })
    expect(byId('p1')!.external).toBeUndefined()
    expect(byId('p2')).toBeUndefined()
    expect(byId('call')).toMatchObject({ startMin: 11 * 60, endMin: 11 * 60 + 30 })
    expect(dismissed()).toContain('work:p2-ev')
    /* the note names the overlap */
    expect(replyLine()).toBe(
      'Merged — Paperwork now runs today 10:00–13:00 as one block (2 joined) — it shares 11:00–11:30 with Client call, a fixed time. It is your own copy now; your calendar keeps the original. Putting it back is one tap away on screen.'
    )
    const offer = lastChips()
    expect(offer.body).toBe(
      'Paperwork runs today 10:00–13:00 as one block, as you asked: it shares 11:00–11:30 with Client call, a fixed time. It is your own copy now; your calendar keeps the original. The parts stood 10:00–11:00 and 12:00–13:00 before.'
    )
    const [back, keep] = offer.choices!
    expect([back.label, keep.label]).toEqual(['put it back', 'keep it here'])
    expect(keep.preview!.notes).toEqual([
      {
        kind: 'overlaps',
        text: 'shares 11:00–11:30 with Client call, a fixed time',
        blockId: 'call',
        minutes: 30,
      },
    ])
    /* the preview draws the way back: the merged block shrinks, the part returns */
    expect(back.appliesPreview).toBe(true)
    expect(
      back.preview!.ghosts.map((g) => [g.kind, g.blockId ?? g.restores?.id, g.startMin])
    ).toEqual([
      ['resize', 'p1', 10 * 60],
      ['add', 'p2', 12 * 60],
    ])

    /* the put-back restores the exact prior state, the calendar link with it */
    await pickBack()
    expect(week()).toEqual(before)
    expect(dismissed()).not.toContain('work:p2-ev')
    expect(chat().at(-1)!.body).toBe(
      'Back as it was — Paperwork 10:00–11:00 and Paperwork 12:00–13:00, your calendar events linked to your calendar again.'
    )

    /* one undo covers the merge */
    await boot(parts())
    await say('merge my two paperwork blocks')
    await tick()
    await say('undo that')
    await tick()
    expect(week()).toEqual(before)
    expect(dismissed()).not.toContain('work:p2-ev')
  })

  it('split: a calendar event splits as MEW\'s own copy, part 2 lands over a protected block and names it; "put it back" restores the exact week; one undo covers the split', async () => {
    const day = () => [
      event('plan', 'Planning session', 14 * 60, 16 * 60),
      block({ id: 'paper', startMin: 16 * 60, endMin: 17 * 60, protected: true }),
    ]
    await boot(day())
    const before = week()

    await say('split the planning session around 15:00-15:30')
    await tick()
    expect(byId('plan')).toMatchObject({ startMin: 14 * 60, endMin: 15 * 60 })
    expect(byId('plan')!.external).toBeUndefined()
    const part2 = useMew.getState().blocks.find((b) => b.title === 'Planning session (part 2)')!
    expect(part2).toMatchObject({ startMin: 15 * 60 + 30, endMin: 16 * 60 + 30 })
    expect(byId('paper')).toMatchObject({ startMin: 16 * 60, endMin: 17 * 60 }) // stays
    expect(dismissed()).toContain('work:plan-ev')
    expect(replyLine()).toBe(
      'Split — Planning session now runs 14:00–15:00, and Planning session (part 2) picks up 15:30–16:30, leaving 15:00–15:30 free — Planning session (part 2) shares 16:00–16:30 with Paperwork, a protected block. It is your own copy now; your calendar keeps the original. Putting it back is one tap away on screen.'
    )
    const offer = lastChips()
    expect(offer.body).toBe(
      'Planning session splits around 15:00–15:30, as you asked: Planning session (part 2) shares 16:00–16:30 with Paperwork, a protected block. It is your own copy now; your calendar keeps the original. Planning session stood 14:00–16:00 before.'
    )
    const [back, keep] = offer.choices!
    expect(keep.preview!.notes).toEqual([
      {
        kind: 'overlaps',
        text: 'shares 16:00–16:30 with Paperwork, a protected block',
        blockId: 'paper',
        minutes: 30,
      },
    ])
    expect(back.preview!.ghosts.map((g) => [g.kind, g.blockId, g.startMin, g.endMin])).toEqual([
      ['resize', 'plan', 14 * 60, 16 * 60],
      ['remove', part2.id, 15 * 60 + 30, 16 * 60 + 30],
    ])

    await pickBack()
    expect(week()).toEqual(before)
    expect(dismissed()).not.toContain('work:plan-ev')

    await boot(day())
    await say('split the planning session around 15:00-15:30')
    await tick()
    await say('undo that')
    await tick()
    expect(week()).toEqual(before)
    expect(dismissed()).not.toContain('work:plan-ev')
  })

  it('batch: a move onto a fixed call lands and names it, a calendar event moves as MEW\'s own copy; "put it back" restores the exact week; one undo covers the batch', async () => {
    const day = () => [
      block({ id: 'paper', startMin: 15 * 60, endMin: 16 * 60 }),
      call(16 * 60, 16 * 60 + 30),
      event('partner', 'Partner time', 18 * 60, 19 * 60),
    ]
    await boot(day())
    const before = week()

    await say('push all private after 3pm back an hour')
    await tick()
    expect(byId('paper')).toMatchObject({ startMin: 16 * 60, endMin: 17 * 60 })
    expect(byId('partner')).toMatchObject({ startMin: 19 * 60, endMin: 20 * 60 })
    expect(byId('partner')!.external).toBeUndefined()
    expect(byId('call')).toMatchObject({ startMin: 16 * 60, endMin: 16 * 60 + 30 }) // stays
    expect(dismissed()).toContain('work:partner-ev')
    expect(replyLine()).toBe(
      'Moved 2 blocks 60 min later today — Paperwork 15:00→16:00 · Partner time 18:00→19:00. Paperwork shares 16:00–16:30 with Client call, a fixed time. Partner time is your own copy now; your calendar keeps the original. Putting them back is one tap away on screen.'
    )
    const offer = lastChips()
    expect(offer.body).toBe(
      'All 2 moved 60 min later today, as you asked. Paperwork shares 16:00–16:30 with Client call, a fixed time. Partner time is your own copy now; your calendar keeps the original. Paperwork stood at 15:00 and Partner time stood at 18:00 before.'
    )
    const [back, keep] = offer.choices!
    expect(keep.preview!.notes).toEqual([
      {
        kind: 'overlaps',
        text: 'shares 16:00–16:30 with Client call, a fixed time',
        blockId: 'call',
        minutes: 30,
      },
    ])
    expect(back.preview!.ghosts.map((g) => [g.kind, g.blockId, g.startMin])).toEqual([
      ['move', 'paper', 15 * 60],
      ['move', 'partner', 18 * 60],
    ])

    await pickBack()
    expect(week()).toEqual(before)
    expect(dismissed()).not.toContain('work:partner-ev')

    await boot(day())
    await say('push all private after 3pm back an hour')
    await tick()
    await say('undo that')
    await tick()
    expect(week()).toEqual(before)
    expect(dismissed()).not.toContain('work:partner-ev')
  })

  it('a way back for a week that has changed since leaves the week as it is, and names undo while undo would act', async () => {
    await boot([
      block({ id: 'p1', startMin: 10 * 60, endMin: 11 * 60 }),
      call(11 * 60, 11 * 60 + 30),
      block({ id: 'p2', startMin: 12 * 60, endMin: 13 * 60 }),
    ])
    await say('merge my two paperwork blocks')
    await tick()
    const offer = lastChips()
    const merged = week()
    expect(useMew.getState().dragMove('p1', TODAY, 14 * 60)).toBe('moved')
    await tick()
    const now = week()
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await tick()
    expect(week()).toEqual(now)
    expect(chat().at(-1)!.body).toBe(
      'That way back was for the week as it stood then, and those blocks have changed since, so everything stays as it is. "undo that" takes back the newest change; for anything older, name what to put back and I\'ll move it directly.'
    )
    /* the line is true: undo takes back the drag, the newest change */
    await say('undo that')
    await tick()
    expect(week()).toEqual(merged)
  })

  it('when undo would decline, the way back for a changed week offers the direct move alone', async () => {
    await boot([
      block({ id: 'p1', startMin: 10 * 60, endMin: 11 * 60 }),
      call(11 * 60, 11 * 60 + 30),
      block({ id: 'p2', startMin: 12 * 60, endMin: 13 * 60 }),
    ])
    await say('merge my two paperwork blocks')
    await tick()
    const offer = lastChips()
    expect(useMew.getState().dragMove('p1', TODAY, 14 * 60)).toBe('moved')
    await tick()
    /* an inbox capture since the drag: undo restores whole, so it would
       decline now, and the line offers the direct move alone */
    expect(useMew.getState().quickCapture('call the bank', false).kind).toBe('open')
    await tick()
    const now = week()
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await tick()
    expect(week()).toEqual(now)
    expect(chat().at(-1)!.body).toBe(
      "That way back was for the week as it stood then, and those blocks have changed since, so everything stays as it is. Name what to put back and I'll move it directly."
    )
    expect(chat().at(-1)!.body).not.toMatch(/undo/)
  })

  it('a merge, split or batch over free time lands quietly, with nothing to put back', async () => {
    await boot([
      block({ id: 'p1', startMin: 10 * 60, endMin: 11 * 60 }),
      block({ id: 'p2', startMin: 11 * 60, endMin: 12 * 60 }),
      block({ id: 'walk', title: 'Partner time', startMin: 18 * 60, endMin: 19 * 60 }),
    ])
    const backs = () => chat().filter((m) => m.choices?.some((c) => c.label === 'put it back'))
    await say('merge my two paperwork blocks')
    await tick()
    expect(replyLine()).toBe(
      'Merged — Paperwork now runs today 10:00–12:00 as one block (2 joined).'
    )
    await say('split paperwork around 10:30-11:00')
    await tick()
    expect(replyLine()).toBe(
      'Split — Paperwork now runs 10:00–10:30, and Paperwork (part 2) picks up 11:00–12:30, leaving 10:30–11:00 free.'
    )
    await say('push all private after 5pm back an hour')
    await tick()
    expect(replyLine()).toBe('Moved 1 block 60 min later today — Partner time 18:00→19:00.')
    expect(backs()).toEqual([])
  })
})

describe('task 170 — the way back takes back what the change did; what the owner changed since stays', () => {
  const edit = async (args: Record<string, unknown>) => {
    await runTool('edit_block', args, await makeExecutor())
    await tick()
  }
  /** the week before the change, with `id`'s fields as the owner set them since */
  const withEdit = (was: Block[], id: string, edit: Partial<Block>) =>
    was.map((b) => (b.id === id ? { ...b, ...edit } : b))
  /** the receipt: back in place, and what the owner changed since stays */
  const kept = (words: string) =>
    expect(chat().at(-1)!.body).toMatch(
      new RegExp(`^Back where it was — .*\\. Your changes since stay: ${words}\\.`)
    )
  const STALE =
    'That way back was for the week as it stood then, and those blocks have changed since, so everything stays as it is.'

  it('merge: protected, set on the merged block since, stays; the parts and the calendar link come back', async () => {
    await boot([
      block({ id: 'p1', startMin: 10 * 60, endMin: 11 * 60 }),
      call(11 * 60, 11 * 60 + 30),
      event('p2', 'Paperwork', 12 * 60, 13 * 60),
    ])
    const before = week()
    await say('merge my two paperwork blocks')
    await tick()
    useMew.getState().toggleProtected('p1')
    await tick()
    expect(byId('p1')!.protected).toBe(true)
    await pickBack()
    expect(week()).toEqual(withEdit(before, 'p1', { protected: true }))
    expect(dismissed()).not.toContain('work:p2-ev')
    kept('its protection')
  })

  /** parts that differ in what a merge sets on the part it keeps */
  const FRI = new Date(2026, 5, 12, 17, 0).getTime()
  const unlike = () => [
    block({
      id: 'p1',
      startMin: 10 * 60,
      endMin: 11 * 60,
      optional: true,
      attention: 'background',
    }),
    call(11 * 60, 11 * 60 + 30),
    block({ id: 'p2', startMin: 12 * 60, endMin: 13 * 60, protected: true, due: FRI }),
  ]

  it('merge of parts that differ, tapped with nothing changed since: the week is the week before, and the receipt says so', async () => {
    await boot(unlike())
    const before = week()
    await say('merge my two paperwork blocks')
    await tick()
    /* what the merge set on the part it kept (week.ts mergeRun) */
    expect(byId('p1')).toMatchObject({ protected: true, due: FRI })
    expect(byId('p1')!.optional).toBeUndefined()
    expect(byId('p1')!.attention).toBeUndefined()
    await pickBack()
    expect(week()).toEqual(before)
    expect(chat().at(-1)!.body).toBe(
      'Back as it was — Paperwork 10:00–11:00 and Paperwork 12:00–13:00.'
    )
  })

  it('merge of parts that differ, renamed since: the name stays, and what the merge set goes back', async () => {
    await boot(unlike())
    const before = week()
    await say('merge my two paperwork blocks')
    await tick()
    await edit({ query: 'paperwork', at: '10:00', title: 'Tax paperwork' })
    expect(byId('p1')!.title).toBe('Tax paperwork')
    await pickBack()
    expect(week().map(({ tagBy: _by, ...b }) => b)).toEqual(
      withEdit(before, 'p1', { title: 'Tax paperwork' }).map(({ tagBy: _by, ...b }) => b)
    )
    expect(chat().at(-1)!.body).toBe(
      'Back where it was — Tax paperwork 10:00–11:00 and Paperwork 12:00–13:00. Your changes since stay: its new name.'
    )
  })

  it('merge of parts that differ, with the protection it set turned off since: the week is the week before, and nothing is named', async () => {
    await boot(unlike())
    const before = week()
    await say('merge my two paperwork blocks')
    await tick()
    useMew.getState().toggleProtected('p1')
    await tick()
    expect(byId('p1')!.protected).toBe(false)
    await pickBack()
    expect(week()).toEqual(before)
    expect(chat().at(-1)!.body).toBe(
      'Back as it was — Paperwork 10:00–11:00 and Paperwork 12:00–13:00.'
    )
  })

  it('merge: "undo that" after the tap returns to just before it, the edit included', async () => {
    await boot([
      block({ id: 'p1', startMin: 10 * 60, endMin: 11 * 60 }),
      call(11 * 60, 11 * 60 + 30),
      block({ id: 'p2', startMin: 12 * 60, endMin: 13 * 60 }),
    ])
    await say('merge my two paperwork blocks')
    await tick()
    useMew.getState().toggleProtected('p1')
    await tick()
    const edited = week()
    await pickBack()
    await say('undo that')
    await tick()
    expect(week()).toEqual(edited)
  })

  it("split: a rename of the first piece since stays, so that copy stays MEW's own; the second piece goes", async () => {
    await boot([
      event('plan', 'Planning session', 14 * 60, 16 * 60),
      block({ id: 'paper', startMin: 16 * 60, endMin: 17 * 60, protected: true }),
    ])
    const before = week()
    await say('split the planning session around 15:00-15:30')
    await tick()
    await edit({ query: 'planning session', at: '14:00', title: 'Roadmap session' })
    expect(byId('plan')!.title).toBe('Roadmap session')
    await pickBack()
    /* B2 (#342 review): linked again, the next sync would write the event's
       name over the owner's (calendar-sync-edges runs that sync) */
    const back = withEdit(before, 'plan', { title: 'Roadmap session', external: undefined })
    expect(week().map(({ tagBy: _by, ...b }) => b)).toEqual(
      back.map((b) => JSON.parse(JSON.stringify(b)) as Block)
    )
    expect(dismissed()).toContain('work:plan-ev')
    expect(chat().at(-1)!.body).toBe(
      "Back where it was — Roadmap session 14:00–16:00. Your changes since stay: its new name. Roadmap session stays MEW's own copy with your edits, and your calendar keeps the original."
    )
  })

  it('split: a second piece edited since cannot go without losing the edit: the way back counts as stale and says so', async () => {
    await boot([
      event('plan', 'Planning session', 14 * 60, 16 * 60),
      block({ id: 'paper', startMin: 16 * 60, endMin: 17 * 60, protected: true }),
    ])
    await say('split the planning session around 15:00-15:30')
    await tick()
    const offer = lastChips()
    await edit({ query: 'part 2', at: '15:30', title: 'Roadmap review' })
    expect(useMew.getState().blocks.some((b) => b.title === 'Roadmap review')).toBe(true)
    const now = week()
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await tick()
    expect(week()).toEqual(now)
    expect(chat().at(-1)!.body.startsWith(STALE)).toBe(true)
  })

  it('batch: a rename of a moved block since stays; the slots and the calendar link come back', async () => {
    await boot([
      block({ id: 'paper', startMin: 15 * 60, endMin: 16 * 60 }),
      call(16 * 60, 16 * 60 + 30),
      event('partner', 'Partner time', 18 * 60, 19 * 60),
    ])
    const before = week()
    await say('push all private after 3pm back an hour')
    await tick()
    await edit({ query: 'paperwork', at: '16:00', title: 'Tax paperwork' })
    expect(byId('paper')!.title).toBe('Tax paperwork')
    await pickBack()
    expect(week().map(({ tagBy: _by, ...b }) => b)).toEqual(
      withEdit(before, 'paper', { title: 'Tax paperwork' })
    )
    expect(dismissed()).not.toContain('work:partner-ev')
    kept('its new name')
  })
})
