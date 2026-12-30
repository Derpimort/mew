/* Task 198 (DATA SAFETY): MEW's own events stay on the owner's calendar after
   their week has passed. The push plan wants only blocks inside the 3-week
   window, and its sweep sent a DELETE for every ledger row it did not want, so
   each pushed event left the calendar once its week was behind the window
   (the backup round-trip sweep, in passing). The ruling (decision 59, the
   protective side): a block that still exists keeps its event; leaving the
   window forgets the ledger row and deletes nothing; a block the owner
   removed still takes its event with it. Ruled on the PR: "keeps its event"
   is for a block that stayed where its event is. One moved from inside the
   window to outside it takes its event off (an event where nothing is
   planned is a false entry), and its new day gets one when it enters the
   window.

   The calendar here is a fake that keeps MEW's events as the provider does: a
   DELETE takes the event off it, and a listing gives the events inside the
   asked range, each with the block id MEW pushed it with. */

import { describe, expect, it } from 'vitest'
import { planPush, runSync } from '../sync'
import type { CalendarAccount, PushEventBody, RemoteEvent, SyncEntry } from '../types'
import type { Block, ConnectedCalendar, RoutingMatrix } from '../../../domain/types'

const CAL: ConnectedCalendar = {
  id: 'work@acme',
  name: 'Google · Work',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const MATRIX: RoutingMatrix = {
  'work@acme': { work: 'details', private: 'busy', health: 'hidden' },
}
/* week 0 is the week of Mon 2026-06-08 (its window runs to 06-29); four weeks
   on, the window starts Mon 2026-07-06 */
const WEEK_0 = new Date(2026, 5, 9, 12, 0)
const WEEK_4 = new Date(2026, 6, 7, 12, 0)

function mk(over: Partial<Block>): Block {
  return {
    id: 'b1',
    title: 'Q3 deck',
    tag: 'work',
    dayKey: '2026-06-10',
    startMin: 540,
    endMin: 600,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

/** the local day of an ISO instant, as a dayKey */
function keyOf(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** a calendar that keeps what it is sent, and says what it was sent */
function fakeCalendar() {
  const events = new Map<string, RemoteEvent>()
  const sent = { created: [] as string[], updated: [] as string[], deleted: [] as string[] }
  let n = 0
  const put = (calId: string, eventId: string, body: PushEventBody) =>
    events.set(eventId, {
      eventId,
      calId,
      title: body.title,
      dayKey: body.dayKey,
      startMin: body.startMin,
      endMin: body.endMin,
      mewBlockId: body.mewBlockId,
    })
  const account: CalendarAccount = {
    async authorize() {},
    async listCalendars() {
      return []
    },
    async listEvents(calId, timeMin, timeMax) {
      const from = keyOf(timeMin)
      const to = keyOf(timeMax)
      return [...events.values()].filter(
        (e) => e.calId === calId && e.dayKey >= from && e.dayKey < to
      )
    },
    async createEvent(calId, body) {
      const eventId = `g${++n}`
      put(calId, eventId, body)
      sent.created.push(eventId)
      return eventId
    },
    async updateEvent(calId, eventId, body) {
      if (!events.has(eventId)) throw new Error('google 404')
      put(calId, eventId, body)
      sent.updated.push(eventId)
    },
    async deleteEvent(_calId, eventId) {
      events.delete(eventId)
      sent.deleted.push(eventId)
    },
  }
  return { account, events, sent }
}

/** MEW's side: its week and its push ledger, synced at a given time */
function mew(cal: ReturnType<typeof fakeCalendar>, blocks: Block[]) {
  const state = { blocks, ledger: [] as SyncEntry[] }
  const syncAt = (now: Date) =>
    runSync({
      account: cal.account,
      calendars: [CAL],
      matrix: MATRIX,
      now,
      getBlocks: () => state.blocks,
      setBlocks: (b) => {
        state.blocks = b
      },
      loadSyncMap: async () => state.ledger,
      saveSyncMap: async (put, removeIds) => {
        /* as storage does: a bulk put by id (a later row of the same id
           replaces an earlier one), then the removals */
        const rows = new Map(state.ledger.map((e) => [e.id, e]))
        for (const p of put) rows.set(p.id, p)
        for (const id of removeIds) rows.delete(id)
        state.ledger = [...rows.values()]
      },
    })
  const move = (id: string, over: Partial<Block>) => {
    state.blocks = state.blocks.map((b) => (b.id === id ? { ...b, ...over } : b))
  }
  const remove = (id: string) => {
    state.blocks = state.blocks.filter((b) => b.id !== id)
  }
  return { state, syncAt, move, remove }
}

/** where an event sits on the calendar: day and times */
const at = (e: RemoteEvent | undefined) => e && `${e.dayKey} ${e.startMin}-${e.endMin}`

describe("task 198: MEW's own events stay on the owner's calendar after their week has passed", () => {
  it('a block pushed in its week keeps its event once that week has passed: the sync four weeks on sends no DELETE, and the ledger forgets the row', async () => {
    const cal = fakeCalendar()
    const m = mew(cal, [mk({})])
    await m.syncAt(WEEK_0)
    expect(cal.sent.created).toEqual(['g1'])
    expect(m.state.ledger.map((s) => s.id)).toEqual(['b1:work@acme'])

    const report = await m.syncAt(WEEK_4)
    expect(cal.sent.deleted, 'no DELETE for a block that still exists').toEqual([])
    expect(report.pushed).toEqual({ created: 0, updated: 0, deleted: 0 })
    expect(at(cal.events.get('g1')), 'the event is on the calendar as pushed').toBe(
      '2026-06-10 540-600'
    )
    expect(m.state.ledger, 'leaving the window forgets the row').toEqual([])

    /* and the next run after that is as quiet */
    await m.syncAt(WEEK_4)
    expect(cal.sent).toEqual({ created: ['g1'], updated: [], deleted: [] })
  })

  it('a block the owner removed takes its event with it, in its week and after it', async () => {
    const cal = fakeCalendar()
    const m = mew(cal, [mk({ id: 'now' }), mk({ id: 'later', dayKey: '2026-06-11' })])
    await m.syncAt(WEEK_0)
    expect(cal.sent.created).toEqual(['g1', 'g2'])

    /* removed inside its week, synced inside it */
    m.remove('now')
    await m.syncAt(WEEK_0)
    expect(cal.sent.deleted).toEqual(['g1'])

    /* removed inside its week, and the next sync only four weeks on: the row
       is still there, and the owner's removal still takes the event */
    m.remove('later')
    await m.syncAt(WEEK_4)
    expect(cal.sent.deleted).toEqual(['g1', 'g2'])
    expect([...cal.events.keys()]).toEqual([])
    expect(m.state.ledger).toEqual([])
  })

  it('a block moved from inside the window to outside it takes its event off, and its new day gets one when it enters the window: one event', async () => {
    const cal = fakeCalendar()
    const m = mew(cal, [mk({ dayKey: '2026-06-11' })])
    await m.syncAt(WEEK_0)
    expect(cal.sent.created).toEqual(['g1'])

    m.move('b1', { dayKey: '2026-08-06' }) // weeks past the window's end
    await m.syncAt(WEEK_0)
    expect(cal.sent.deleted, 'an event where nothing is planned is a false entry').toEqual(['g1'])
    expect([...cal.events.keys()]).toEqual([])
    expect(m.state.ledger).toEqual([])

    /* the block's new day enters the window */
    await m.syncAt(new Date(2026, 7, 4, 12, 0))
    expect(cal.sent.created).toEqual(['g1', 'g2'])
    expect([...cal.events.values()].map(at)).toEqual(['2026-08-06 540-600'])
    expect(m.state.ledger.map((s) => `${s.id} ${s.eventId}`)).toEqual(['b1:work@acme g2'])
  })

  it('a block brought back into the window while its event is listed is updated: the claim by mewBlockId, one event', async () => {
    const cal = fakeCalendar()
    const m = mew(cal, [mk({})])
    await m.syncAt(WEEK_0)
    await m.syncAt(WEEK_4) // its week has passed: the row is forgotten, the event stays
    expect(m.state.ledger).toEqual([])

    /* the device's clock set back to week 0, and the block moved a day on
       inside it: g1 is listed and names the block */
    m.move('b1', { dayKey: '2026-06-11' })
    await m.syncAt(WEEK_0)
    expect(cal.sent).toEqual({ created: ['g1'], updated: ['g1'], deleted: [] })
    expect(at(cal.events.get('g1'))).toBe('2026-06-11 540-600')
    expect(m.state.ledger.map((s) => `${s.id} ${s.eventId}`)).toEqual(['b1:work@acme g1'])
  })

  it('a block moved while outside the window, after its week has passed: its event is left as it is', async () => {
    const cal = fakeCalendar()
    const m = mew(cal, [mk({})])
    await m.syncAt(WEEK_0)
    await m.syncAt(WEEK_4)
    expect(cal.sent.deleted).toEqual([])

    m.move('b1', { dayKey: '2026-06-11', startMin: 600, endMin: 660 }) // still weeks behind
    await m.syncAt(WEEK_4)
    expect(cal.sent).toEqual({ created: ['g1'], updated: [], deleted: [] })
    expect(at(cal.events.get('g1')), 'the event stays where it was pushed').toBe(
      '2026-06-10 540-600'
    )
    expect(m.state.ledger).toEqual([])
  })

  it('no second copy when an old block’s row is gone: with its event listed again, the claim by mewBlockId takes it back', async () => {
    const cal = fakeCalendar()
    const m = mew(cal, [mk({})])
    await m.syncAt(WEEK_0)
    await m.syncAt(WEEK_4) // the row is forgotten, the event stays
    expect(m.state.ledger).toEqual([])

    /* the device's clock set back to week 0: the block and its event are
       inside the window again */
    const report = await m.syncAt(WEEK_0)
    expect(report.pushed).toEqual({ created: 0, updated: 0, deleted: 0 })
    expect(cal.sent).toEqual({ created: ['g1'], updated: [], deleted: [] })
    expect(m.state.ledger.map((s) => `${s.id} ${s.eventId}`)).toEqual(['b1:work@acme g1'])
  })

  it('planPush: a row whose block stayed where its event is, outside the window, plans nothing (a new title too); a moved, removed or hidden one plans its DELETE', () => {
    const W = { startKey: '2026-07-06', endKey: '2026-07-27' }
    const row = (blockId: string, eventId: string, hash: string): SyncEntry => ({
      id: `${blockId}:work@acme`,
      blockId,
      calId: 'work@acme',
      eventId,
      hash,
    })
    const ledger = [
      row('past', 'g1', 'Q3 deck|2026-06-10|540|600'),
      row('gone', 'g3', 'Q3 deck|2026-07-08|540|600'),
      row('hidden', 'g4', 'Dentist|2026-07-08|720|780'),
      row('renamed', 'g5', 'Q3 deck|2026-06-10|540|600'),
      row('moved', 'g6', 'Q3 deck|2026-07-08|540|600'),
    ]
    const blocks = [
      mk({ id: 'past' }),
      mk({ id: 'hidden', tag: 'health', title: 'Dentist', dayKey: '2026-07-08' }),
      mk({ id: 'renamed', title: 'Q3 deck, final' }), // still where its event is
      mk({ id: 'moved', dayKey: '2026-08-12' }), // moved out from where its event is
    ]
    const { ops } = planPush(blocks, MATRIX, [CAL], W, ledger)
    expect(ops.map((o) => `${o.kind} ${o.blockId}`).sort()).toEqual([
      'delete gone',
      'delete hidden',
      'delete moved',
    ])
  })
})
