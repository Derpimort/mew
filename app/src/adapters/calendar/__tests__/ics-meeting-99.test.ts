/* Task 99: one meeting in an imported .ics file and on another calendar is one
   block that names both, as #288 made it for two Google calendars. A file is
   merged alone (the import hands mergePull its one calendar), and a live pull
   merges only the live calendars, so a merge meets blocks that follow a
   calendar outside it. Pure: mergePull and carriedBy, no store, no network. */

import { describe, expect, it } from 'vitest'
import { mergePull } from '../merge'
import type { RemoteEvent } from '../types'
import type { Block, ConnectedCalendar } from '../../../domain/types'
import { carriedBy, linkKeys } from '../../../domain/calendarLinks'

const W = { startKey: '2026-06-08', endKey: '2026-06-29' }
const file = (name: string): ConnectedCalendar => ({
  id: `ics:${name}`,
  name: `ICS · ${name}`,
  who: 'imported · snapshot',
  provider: 'ics',
  kind: 'import',
  defaultTag: 'work',
  readOnly: true,
})
const WORK = file('Work')
const FAMILY = file('Family')
const GOOGLE: ConnectedCalendar = {
  id: 'me@acme',
  name: 'Google · me@acme (primary)',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}

/** the meeting as a calendar lists it: an .ics file's event id is its UID */
const sync = (calId: string, over: Partial<RemoteEvent> = {}): RemoteEvent => ({
  eventId: calId.startsWith('ics:') ? 'sync-1@acme' : 'g-77',
  calId,
  title: 'Team sync',
  dayKey: '2026-06-11',
  startMin: 10 * 60,
  endMin: 10 * 60 + 30,
  iCalUID: 'sync-1@acme',
  ...over,
})

/** the block a merge of `cals` alone makes from `events` */
const alone = (events: RemoteEvent[], cals: ConnectedCalendar[], blocks: Block[] = []) =>
  mergePull(blocks, events, cals, W)

describe('task 99 — a meeting a block of another calendar holds joins that block', () => {
  it('two .ics files with one UID: the second file joins the first file’s block, in either order', () => {
    for (const [first, second] of [
      [WORK, FAMILY],
      [FAMILY, WORK],
    ]) {
      const a = alone([sync(first.id)], [first])
      const b = alone([sync(second.id)], [second], a.blocks)
      expect(b.blocks).toHaveLength(1)
      expect(b.added).toBe(0)
      expect(b.blocks[0]).toMatchObject({
        id: a.blocks[0].id,
        calendarRefs: [first.id, second.id],
        external: {
          calId: first.id,
          eventId: 'sync-1@acme',
          alsoOn: [{ calId: second.id, eventId: 'sync-1@acme' }],
        },
      })
    }
  })

  it('the card names both files, as it names two Google calendars', () => {
    const a = alone([sync(WORK.id)], [WORK])
    const b = alone([sync(FAMILY.id)], [FAMILY], a.blocks)
    expect(carriedBy(b.blocks[0], [WORK, FAMILY])).toBe('on Work and Family')
  })

  it('without a UID, the same title, start and end is the same meeting', () => {
    const bare = (calId: string) => sync(calId, { eventId: '', iCalUID: undefined })
    const a = alone([bare(WORK.id)], [WORK])
    const b = alone([bare(FAMILY.id)], [FAMILY], a.blocks)
    expect(b.blocks).toHaveLength(1)
    expect(b.blocks[0].calendarRefs).toEqual([WORK.id, FAMILY.id])
  })

  it('an .ics file and a Google calendar with the same meeting are one block, in either order', () => {
    const icsFirst = alone([sync(GOOGLE.id)], [GOOGLE], alone([sync(WORK.id)], [WORK]).blocks)
    expect(icsFirst.blocks).toHaveLength(1)
    expect(icsFirst.blocks[0]).toMatchObject({
      calendarRefs: [WORK.id, GOOGLE.id],
      external: { calId: WORK.id, alsoOn: [{ calId: GOOGLE.id, eventId: 'g-77' }] },
    })
    const googleFirst = alone([sync(WORK.id)], [WORK], alone([sync(GOOGLE.id)], [GOOGLE]).blocks)
    expect(googleFirst.blocks).toHaveLength(1)
    expect(googleFirst.blocks[0]).toMatchObject({
      calendarRefs: [GOOGLE.id, WORK.id],
      external: { calId: GOOGLE.id, alsoOn: [{ calId: WORK.id, eventId: 'sync-1@acme' }] },
    })
  })

  it('the same UID with another title is still one meeting, when the block came from a file', () => {
    const a = alone([sync(WORK.id)], [WORK])
    const g = alone([sync(GOOGLE.id, { title: 'Weekly team sync' })], [GOOGLE], a.blocks)
    expect(g.blocks).toHaveLength(1)
    expect(linkKeys(g.blocks[0].external)).toEqual([`${WORK.id}:sync-1@acme`, `${GOOGLE.id}:g-77`])
  })

  it('the next merge of either calendar finds the block and changes nothing', () => {
    const a = alone([sync(WORK.id)], [WORK])
    const b = alone([sync(FAMILY.id)], [FAMILY], a.blocks)
    const g = alone([sync(GOOGLE.id)], [GOOGLE], b.blocks)
    for (const [events, cal] of [
      [[sync(WORK.id)], WORK],
      [[sync(FAMILY.id)], FAMILY],
      [[sync(GOOGLE.id)], GOOGLE],
    ] as const) {
      const again = alone([...events], [cal], g.blocks)
      expect(again).toMatchObject({ added: 0, updated: 0, removed: 0 })
      expect(again.blocks).toEqual(g.blocks)
    }
  })

  /* guards, written first: what was two meetings stays two */
  it('the same title at another time is two blocks, with one UID or none', () => {
    const a = alone([sync(WORK.id)], [WORK])
    const later = alone(
      [sync(FAMILY.id, { startMin: 15 * 60, endMin: 15 * 60 + 30 })],
      [FAMILY],
      a.blocks
    )
    expect(later.blocks).toHaveLength(2)
    const bare = alone(
      [
        sync(FAMILY.id, {
          eventId: '',
          iCalUID: undefined,
          startMin: 15 * 60,
          endMin: 15 * 60 + 30,
        }),
      ],
      [FAMILY],
      alone([sync(WORK.id, { eventId: '', iCalUID: undefined })], [WORK]).blocks
    )
    expect(bare.blocks).toHaveLength(2)
  })

  it('two UIDs at one time are two meetings, and so are two titles with no UID', () => {
    const a = alone([sync(WORK.id)], [WORK])
    expect(
      alone([sync(FAMILY.id, { eventId: 'other@home', iCalUID: 'other@home' })], [FAMILY], a.blocks)
        .blocks
    ).toHaveLength(2)
    const bare = alone([sync(WORK.id, { eventId: '', iCalUID: undefined })], [WORK])
    expect(
      alone(
        [sync(FAMILY.id, { eventId: '', iCalUID: undefined, title: 'School run' })],
        [FAMILY],
        bare.blocks
      ).blocks
    ).toHaveLength(2)
  })

  it("a block that already holds this calendar's copy takes no second one", () => {
    const a = alone([sync(WORK.id)], [WORK])
    const twice = alone(
      [sync(WORK.id), sync(WORK.id, { eventId: 'sync-2@acme', iCalUID: 'sync-2@acme' })],
      [WORK],
      a.blocks
    )
    expect(twice.blocks).toHaveLength(2)
  })
})

describe('task 99 — a block keeps the copies a merge does not list', () => {
  /** Team sync, on Work (followed) and Family */
  const joined = () =>
    alone([sync(FAMILY.id)], [FAMILY], alone([sync(WORK.id)], [WORK]).blocks).blocks

  it('a file re-imported without the meeting leaves the block on the other file', () => {
    const blocks = joined()
    const workless = alone([], [WORK], blocks)
    expect(workless.blocks).toHaveLength(1)
    expect(workless.blocks[0]).toMatchObject({
      id: blocks[0].id,
      calendarRefs: [FAMILY.id],
      external: { calId: FAMILY.id, eventId: 'sync-1@acme' },
    })
    expect(workless.blocks[0].external?.alsoOn).toBeUndefined()
    const familyless = alone([], [FAMILY], blocks)
    expect(familyless.blocks[0]).toMatchObject({
      calendarRefs: [WORK.id],
      external: { calId: WORK.id, eventId: 'sync-1@acme' },
    })
    expect(familyless.blocks[0].external?.alsoOn).toBeUndefined()
  })

  it('a Google calendar that drops the meeting leaves the block on the file', () => {
    const blocks = alone([sync(GOOGLE.id)], [GOOGLE], alone([sync(WORK.id)], [WORK]).blocks).blocks
    const dropped = alone([], [GOOGLE], blocks)
    expect(dropped.blocks).toHaveLength(1)
    expect(dropped.blocks[0]).toMatchObject({
      calendarRefs: [WORK.id],
      external: { calId: WORK.id, eventId: 'sync-1@acme' },
    })
    expect(dropped.blocks[0].external?.alsoOn).toBeUndefined()
  })

  it('a file whose copy moved: each copy is a block at its own time', () => {
    const blocks = joined()
    const at = (b: Block) => [b.startMin, b.calendarRefs]
    const moved = { startMin: 11 * 60, endMin: 11 * 60 + 30 }
    /* the followed copy moved: the block goes with it, the other copy stays */
    const work = alone([sync(WORK.id, moved)], [WORK], blocks)
    expect(work.blocks.map(at).sort()).toEqual([
      [600, [FAMILY.id]],
      [660, [WORK.id]],
    ])
    expect(work.blocks.find((b) => b.startMin === 660)?.id).toBe(blocks[0].id)
    /* the other copy moved: it leaves the block for one of its own */
    const family = alone([sync(FAMILY.id, moved)], [FAMILY], blocks)
    expect(family.blocks.map(at).sort()).toEqual([
      [600, [WORK.id]],
      [660, [FAMILY.id]],
    ])
    expect(family.blocks.find((b) => b.startMin === 600)?.id).toBe(blocks[0].id)
  })
})

describe('task 99, round 2 — two blocks for one meeting fold into one', () => {
  /** Team sync, on Work (followed) and Family */
  const joined = () =>
    alone([sync(FAMILY.id)], [FAMILY], alone([sync(WORK.id)], [WORK]).blocks).blocks
  /** the pair a week holds from before this rule: one block per file */
  const oldPair = (family: Partial<RemoteEvent> = {}) => [
    ...alone([sync(WORK.id)], [WORK]).blocks,
    ...alone([sync(FAMILY.id, family)], [FAMILY]).blocks,
  ]
  const both = [`${WORK.id}:sync-1@acme`, `${FAMILY.id}:sync-1@acme`]
  const moved = { startMin: 11 * 60, endMin: 11 * 60 + 30 }

  it('a meeting moved on both files is one block again once both say so, in either order', () => {
    for (const [first, second] of [
      [WORK, FAMILY],
      [FAMILY, WORK],
    ]) {
      const one = alone([sync(first.id, moved)], [first], joined())
      /* half way: each copy is a block at its own time */
      expect(one.blocks.map((b) => b.startMin).sort()).toEqual([600, 660])
      const caught = alone([sync(second.id, moved)], [second], one.blocks)
      expect(caught.blocks).toHaveLength(1)
      expect(caught.blocks[0]).toMatchObject({ startMin: 660, endMin: 690 })
      expect([...linkKeys(caught.blocks[0].external)].sort()).toEqual([...both].sort())
      expect([...caught.blocks[0].calendarRefs].sort()).toEqual([FAMILY.id, WORK.id])
      /* one event, and it joined */
      expect(caught).toMatchObject({ added: 0, removed: 0, joined: 1, updated: 1 })
    }
  })

  it('a pair made before this rule folds on the next import of either file', () => {
    for (const cal of [WORK, FAMILY]) {
      const again = alone([sync(cal.id)], [cal], oldPair())
      expect(again.blocks).toHaveLength(1)
      expect([...linkKeys(again.blocks[0].external)].sort()).toEqual([...both].sort())
      expect(carriedBy(again.blocks[0], [WORK, FAMILY])).toBe('on Work and Family')
      expect(again).toMatchObject({ added: 0, removed: 0, joined: 1, updated: 1 })
      /* and the next import of the other file finds it as it is */
      const other = cal === WORK ? FAMILY : WORK
      const next = alone([sync(other.id)], [other], again.blocks)
      expect(next).toMatchObject({ added: 0, updated: 0, removed: 0 })
      expect(next.blocks).toEqual(again.blocks)
    }
  })

  it('of the pair, the block marked done is the one kept, with both copies', () => {
    for (const done of [WORK, FAMILY])
      for (const cal of [WORK, FAMILY]) {
        const pair = oldPair().map((b) =>
          b.calendarRefs[0] === done.id ? { ...b, status: 'done' as const } : b
        )
        const kept = pair.find((b) => b.status === 'done')!
        const again = alone([sync(cal.id)], [cal], pair)
        expect(again.blocks).toHaveLength(1)
        expect(again.blocks[0]).toMatchObject({ id: kept.id, status: 'done' })
        expect([...linkKeys(again.blocks[0].external)].sort()).toEqual([...both].sort())
      }
  })

  /* guards: what is two meetings stays two */
  it('an old pair with two UIDs at one time stays two', () => {
    const other = { eventId: 'other@home', iCalUID: 'other@home' }
    const pair = oldPair(other)
    expect(alone([sync(WORK.id)], [WORK], pair).blocks).toHaveLength(2)
    expect(alone([sync(FAMILY.id, other)], [FAMILY], pair).blocks).toHaveLength(2)
  })

  it('a block at another time is a meeting of its own, whatever its UID', () => {
    const pair = oldPair(moved)
    expect(alone([sync(WORK.id)], [WORK], pair).blocks).toHaveLength(2)
    expect(alone([sync(FAMILY.id, moved)], [FAMILY], pair).blocks).toHaveLength(2)
  })

  /* the limit this row pinned, closed by task 263: a block from Google keeps
     its event's UID on its link, so a file's event meets it by UID. Two UIDs
     at one title and span stay two in either order and at the file's next
     import, and one UID joins under two titles with Google first too. A
     Google block pulled before that holds no UID and meets a file by title
     and span until its next pull (google-uid-263.test.ts) */
  it('the limit, closed: two UIDs stay two in either order, one UID joins under two titles', () => {
    const elsewhere = { iCalUID: 'other@home' }
    const g = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE])
    const gw = alone([sync(WORK.id)], [WORK], g.blocks)
    expect(gw.blocks).toHaveLength(2)
    const w = alone([sync(WORK.id)], [WORK])
    const wg = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE], w.blocks)
    expect(wg.blocks).toHaveLength(2)
    /* the file again, unchanged: the Google block's UID keeps them apart */
    for (const two of [gw, wg]) {
      const again = alone([sync(WORK.id)], [WORK], two.blocks)
      expect(again.blocks).toHaveLength(2)
      expect(again).toMatchObject({ added: 0, removed: 0, joined: 0 })
    }
    /* one UID under two titles, Google first: one meeting that names both */
    const renamed = alone([sync(GOOGLE.id, { title: 'Weekly team sync' })], [GOOGLE])
    const one = alone([sync(WORK.id)], [WORK], renamed.blocks)
    expect(one.blocks).toHaveLength(1)
    expect(linkKeys(one.blocks[0].external)).toEqual([
      `${GOOGLE.id}:g-77`,
      `${WORK.id}:sync-1@acme`,
    ])
  })
})
