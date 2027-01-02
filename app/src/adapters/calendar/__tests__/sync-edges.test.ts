/* #80: the calendar sync edges that left duplicates (data-safety audit m10,
   m12; m11 is the store's, in state/__tests__/calendar-sync-edges.test.ts).
   A fake calendar keeps its events in memory, the way Google does: what MEW
   creates is listed back with its mewBlockId on the next pull. No network. */

import { describe, expect, it } from 'vitest'
import { adoptOrphanedExternals, dropCalendar, mergePull } from '../merge'
import { adoptRemoteLedger, runSync, twinEvents } from '../sync'
import type { CalendarAccount, PushEventBody, RemoteEvent, SyncEntry } from '../types'
import type { Block, ConnectedCalendar, RoutingMatrix } from '../../../domain/types'
import { carriedBy } from '../../../domain/calendarLinks'

const W = { startKey: '2026-06-08', endKey: '2026-06-29' }
const NOW = new Date(2026, 5, 9, 12, 0)
const WORK: ConnectedCalendar = {
  id: 'work@acme',
  name: 'Google · Work (primary)',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const FAMILY: ConnectedCalendar = {
  id: 'family@home',
  name: 'Google · Family',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'private',
}
const MATRIX: RoutingMatrix = {
  [WORK.id]: { work: 'details', private: 'busy', health: 'busy' },
}

function mk(over: Partial<Block>): Block {
  return {
    id: over.id ?? 'w1',
    title: 'Q3 deck',
    tag: 'work',
    dayKey: '2026-06-09',
    startMin: 540,
    endMin: 690,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

function remote(over: Partial<RemoteEvent>): RemoteEvent {
  return {
    eventId: 'ev1',
    calId: WORK.id,
    title: 'Design review',
    dayKey: '2026-06-10',
    startMin: 600,
    endMin: 660,
    ...over,
  }
}

/* a calendar that remembers: created events are listed back, deletes stick */
function fakeCalendar() {
  const events = new Map<string, RemoteEvent>()
  const created: PushEventBody[] = []
  let n = 0
  const account: CalendarAccount = {
    async authorize() {},
    async listCalendars() {
      return []
    },
    async listEvents(calId) {
      return [...events.values()].filter((e) => e.calId === calId)
    },
    async createEvent(calId, body) {
      const eventId = `g-${++n}`
      created.push(body)
      events.set(eventId, { eventId, calId, ...body })
      return eventId
    },
    async updateEvent(calId, eventId, body) {
      if (!events.has(eventId)) throw new Error('google 404: not found')
      events.set(eventId, { eventId, calId, ...body })
    },
    async deleteEvent(_calId, eventId) {
      events.delete(eventId)
    },
  }
  return { events, created, account }
}

/* the ledger table: bulkPut upserts by id, then the removals */
function ledger(initial: SyncEntry[]) {
  let rows = initial
  let crashes = 0
  return {
    rows: () => rows,
    crashNextWrite() {
      crashes = 1
    },
    load: async () => rows,
    save: async (put: SyncEntry[], removeIds: string[]) => {
      if (crashes-- > 0) throw new Error('the app closed before the ledger was written')
      const putIds = new Set(put.map((p) => p.id))
      rows = rows.filter((r) => !putIds.has(r.id) && !removeIds.includes(r.id)).concat(put)
    },
  }
}

describe('m10 — an aborted run leaves one event, never two', () => {
  const block = mk({ id: 'w1', title: 'dev work' })
  const hash = `${block.title}|${block.dayKey}|${block.startMin}|${block.endMin}`

  it('a run aborted after create and before the ledger write leaves no second event on the next run', async () => {
    const cal = fakeCalendar()
    /* the ledger names an event the owner deleted on the calendar itself */
    const map = ledger([
      { id: 'w1:work@acme', blockId: 'w1', calId: WORK.id, eventId: 'ev-dead', hash },
    ])
    const deps = {
      account: cal.account,
      calendars: [WORK],
      matrix: MATRIX,
      now: NOW,
      getBlocks: () => [block],
      setBlocks: () => {},
      loadSyncMap: map.load,
      saveSyncMap: map.save,
    }

    map.crashNextWrite()
    await expect(runSync(deps)).rejects.toThrow(/app closed/)
    expect([...cal.events.keys()]).toEqual(['g-1']) // the create landed
    expect(map.rows()[0].eventId).toBe('ev-dead') // the ledger never heard

    const report = await runSync(deps)
    expect(report.pushed.created).toBe(0)
    expect(cal.created).toHaveLength(1)
    expect([...cal.events.values()].filter((e) => e.mewBlockId === 'w1')).toHaveLength(1)
    expect(map.rows()).toEqual([expect.objectContaining({ blockId: 'w1', eventId: 'g-1' })])
  })

  it('a slot whose event is gone is claimed by the listed event that names the block', () => {
    const slot: SyncEntry = {
      id: 'w1:work@acme',
      blockId: 'w1',
      calId: WORK.id,
      eventId: 'ev-dead',
      hash,
    }
    const listed = remote({ eventId: 'g-1', title: 'dev work', mewBlockId: 'w1' })
    expect(adoptRemoteLedger([slot], [listed], [block])).toEqual([
      expect.objectContaining({ id: 'w1:work@acme', eventId: 'g-1' }),
    ])
  })

  it('a slot whose event is still listed keeps it', () => {
    const slot: SyncEntry = {
      id: 'w1:work@acme',
      blockId: 'w1',
      calId: WORK.id,
      eventId: 'g-1',
      hash,
    }
    const own = remote({ eventId: 'g-1', title: 'dev work', mewBlockId: 'w1' })
    const stray = remote({ eventId: 'g-2', title: 'dev work', mewBlockId: 'w1' })
    expect(adoptRemoteLedger([slot], [own, stray], [block])).toEqual([])
  })
})

describe('task 77 — a push made twice is one event', () => {
  const block = mk({ id: 'w1', title: 'dev work' })
  const hash = `${block.title}|${block.dayKey}|${block.startMin}|${block.endMin}`

  it('an event created twice for one block (a tab whose seat moved, and the writer) is one after the next run', async () => {
    const cal = fakeCalendar()
    const map = ledger([])
    const deps = {
      account: cal.account,
      calendars: [WORK],
      matrix: MATRIX,
      now: NOW,
      getBlocks: () => [block],
      setBlocks: () => {},
      loadSyncMap: map.load,
      saveSyncMap: map.save,
    }
    await runSync(deps)
    /* the other tab's create landed too; its ledger write was refused */
    await cal.account.createEvent(WORK.id, cal.created[0])
    expect([...cal.events.values()].filter((e) => e.mewBlockId === 'w1')).toHaveLength(2)

    const report = await runSync(deps)
    expect(report.pushed).toEqual({ created: 0, updated: 0, deleted: 1 })
    expect([...cal.events.keys()]).toEqual(['g-1'])
    expect(map.rows()).toEqual([expect.objectContaining({ blockId: 'w1', eventId: 'g-1' })])
    /* and the run after changes nothing */
    expect((await runSync(deps)).pushed).toEqual({ created: 0, updated: 0, deleted: 0 })
  })

  it("only a second copy of the slot's own listed event is one; a slot whose event is gone is claimed instead", () => {
    const slot = (eventId: string): SyncEntry => ({
      id: 'w1:work@acme',
      blockId: 'w1',
      calId: WORK.id,
      eventId,
      hash,
    })
    const own = remote({ eventId: 'g-1', title: 'dev work', mewBlockId: 'w1' })
    const copy = remote({ eventId: 'g-2', title: 'dev work', mewBlockId: 'w1' })
    const meeting = remote({ eventId: 'm-1' })
    const external = remote({ eventId: 'g-3', mewBlockId: 'not-in-the-week' })
    expect(twinEvents([slot('g-1')], [own, copy, meeting, external], [block])).toEqual([
      { calId: WORK.id, eventId: 'g-2' },
    ])
    expect(twinEvents([slot('ev-dead')], [own, copy], [block])).toEqual([])
    expect(twinEvents([], [own, copy], [block])).toEqual([])
  })
})

describe('m12 — one meeting on two calendars is one block', () => {
  const both = [WORK, FAMILY]

  it('one meeting on two calendars is one block that names both', () => {
    const r = mergePull(
      [],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
      ],
      both,
      W
    )
    expect(r.added).toBe(1)
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0]).toMatchObject({
      title: 'Design review',
      tag: 'work',
      calendarRefs: [WORK.id, FAMILY.id],
      external: { calId: WORK.id, eventId: 'a1', alsoOn: [{ calId: FAMILY.id, eventId: 'b1' }] },
    })
    expect(carriedBy(r.blocks[0], both)).toBe('on Work and Family')
  })

  it('without an iCalUID, the same start, end and title is the same meeting', () => {
    const r = mergePull(
      [],
      [
        remote({ eventId: 'a1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, title: ' design Review ' }),
      ],
      both,
      W
    )
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0].calendarRefs).toEqual([WORK.id, FAMILY.id])
  })

  it('two different meetings at the same time stay two', () => {
    const titled = mergePull(
      [],
      [remote({ eventId: 'a1' }), remote({ eventId: 'b1', calId: FAMILY.id, title: 'School run' })],
      both,
      W
    )
    expect(titled.blocks).toHaveLength(2)
    const uids = mergePull(
      [],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-2' }),
      ],
      both,
      W
    )
    expect(uids.blocks).toHaveLength(2)
    /* two events on ONE calendar are two meetings, whatever they share */
    const one = mergePull([], [remote({ eventId: 'a1' }), remote({ eventId: 'a2' })], both, W)
    expect(one.blocks).toHaveLength(2)
    expect(one.blocks.every((b) => carriedBy(b, both) == null)).toBe(true)
  })

  it('the same event listed twice is one block', () => {
    const r = mergePull([], [remote({ eventId: 'a1' }), remote({ eventId: 'a1' })], both, W)
    expect(r.blocks).toHaveLength(1)
  })

  it('the next pull finds the same block and changes nothing', () => {
    const events = [
      remote({ eventId: 'a1', iCalUID: 'meet-1' }),
      remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
    ]
    const first = mergePull([], events, both, W)
    const again = mergePull(first.blocks, events, both, W)
    expect(again).toMatchObject({ added: 0, updated: 0, removed: 0 })
    expect(again.blocks).toEqual(first.blocks)
  })

  it('two blocks an earlier pull made for one meeting become one', () => {
    const a = mk({
      id: 'x1',
      title: 'Design review',
      dayKey: '2026-06-10',
      startMin: 600,
      endMin: 660,
      protected: false,
      calendarRefs: [WORK.id],
      external: { calId: WORK.id, eventId: 'a1' },
    })
    const b = {
      ...a,
      id: 'x2',
      tag: 'private' as const,
      calendarRefs: [FAMILY.id],
      external: { calId: FAMILY.id, eventId: 'b1' },
    }
    const r = mergePull(
      [a, b],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
      ],
      both,
      W
    )
    expect(r.blocks.map((x) => x.id)).toEqual(['x1'])
    expect(r.removed).toBe(1)
    expect(r.blocks[0].external?.alsoOn).toEqual([
      { calId: FAMILY.id, eventId: 'b1', iCalUID: 'meet-1' },
    ])
  })

  it('the fold keeps the block the owner marked done', () => {
    const open = mk({
      id: 'x1',
      title: 'Design review',
      dayKey: '2026-06-10',
      startMin: 600,
      endMin: 660,
      protected: false,
      calendarRefs: [WORK.id],
      external: { calId: WORK.id, eventId: 'a1' },
    })
    const done = {
      ...open,
      id: 'x2',
      status: 'done' as const,
      calendarRefs: [FAMILY.id],
      external: { calId: FAMILY.id, eventId: 'b1' },
    }
    const r = mergePull(
      [open, done],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
      ],
      both,
      W
    )
    expect(r.blocks.map((x) => [x.id, x.status])).toEqual([['x2', 'done']])
    expect(r.blocks[0].calendarRefs).toEqual([WORK.id, FAMILY.id])
  })

  it('when the followed copy leaves, the block follows the copy that stays', () => {
    const merged = mergePull(
      [],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
      ],
      both,
      W
    ).blocks
    const r = mergePull(
      merged,
      [remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' })],
      both,
      W
    )
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0].id).toBe(merged[0].id)
    expect(r.blocks[0].external).toEqual({ calId: FAMILY.id, eventId: 'b1', iCalUID: 'meet-1' })
    expect(r.blocks[0].calendarRefs).toEqual([FAMILY.id])
  })

  it('a meeting taken over (every copy tombstoned) stays out', () => {
    const r = mergePull(
      [],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
      ],
      both,
      W,
      new Set([`${WORK.id}:a1`, `${FAMILY.id}:b1`])
    )
    expect(r.blocks).toEqual([])
  })

  it('a calendar disconnected under a shared meeting leaves the block on the other one', () => {
    const merged = mergePull(
      [],
      [
        remote({ eventId: 'a1', iCalUID: 'meet-1' }),
        remote({ eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' }),
      ],
      both,
      W
    ).blocks
    const work = dropCalendar(merged, WORK.id)
    expect(work.removedIds).toEqual([])
    expect(work.blocks[0]).toMatchObject({
      external: { calId: FAMILY.id, eventId: 'b1' },
      calendarRefs: [FAMILY.id],
    })
    const family = dropCalendar(merged, FAMILY.id)
    expect(family.blocks[0].external).toEqual({ calId: WORK.id, eventId: 'a1', iCalUID: 'meet-1' })
    /* a block on that calendar alone leaves with it, as before */
    const solo = mk({
      id: 's1',
      external: { calId: WORK.id, eventId: 'z' },
      calendarRefs: [WORK.id],
    })
    expect(dropCalendar([solo], WORK.id)).toEqual({ blocks: [], removedIds: ['s1'] })
  })

  it('a block whose followed calendar vanished follows a live copy instead of turning native', () => {
    const merged = mk({
      id: 'x1',
      calendarRefs: [WORK.id, FAMILY.id],
      external: { calId: WORK.id, eventId: 'a1', alsoOn: [{ calId: FAMILY.id, eventId: 'b1' }] },
    })
    const r = adoptOrphanedExternals([merged], [FAMILY])
    expect(r.adopted).toBe(0)
    expect(r.blocks[0]).toMatchObject({
      external: { calId: FAMILY.id, eventId: 'b1' },
      calendarRefs: [FAMILY.id],
    })
  })
})
