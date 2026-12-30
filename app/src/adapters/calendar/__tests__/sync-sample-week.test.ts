/* Task 233 (DATA SAFETY): the sample week stays on this device. A first run
   seeds a demo week so MEW has something to show. A first sync after the
   owner connected a calendar sent every demo block in the sync window to
   that calendar, as "Busy" under a new calendar's defaults, where the people
   who share it read them as the owner's time.

   The rule: a block is the sample's while it still reads as it was seeded.
   One the owner moved, resized, renamed or marked done is theirs and goes to
   the calendar, and so does any block they add. A sample block an older
   build already pushed keeps its event: nothing comes off a calendar by
   itself. The mark is the block's `sample` field (this change); a block
   without it, as every build before this one wrote it, is the owner's.

   The calendar is a fake that keeps what it is sent, as in
   sync-past-weeks.test.ts: a listing gives the events inside the asked
   range, each with the block id MEW pushed it with. */

import { describe, expect, it } from 'vitest'
import { runSync } from '../sync'
import { syncWindow } from '../merge'
import type { CalendarAccount, PushEventBody, RemoteEvent, SyncEntry } from '../types'
import { NEW_CALENDAR_DEFAULTS, project } from '../../../domain/project'
import { addDaysKey, dayKey } from '../../../domain/time'
import type { Block, ConnectedCalendar, RoutingMatrix } from '../../../domain/types'
import { seed } from '../../../state/seed'

/* the calendar as addGoogleCalendar adds it: two-way, every column busy */
const CAL: ConnectedCalendar = {
  id: 'owner@example.test',
  name: 'Google · owner@example.test (primary)',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const MATRIX: RoutingMatrix = { [CAL.id]: { ...NEW_CALENDAR_DEFAULTS } }
/* a first run on Wednesday 2026-06-10, 09:40; its window runs Mon 06-08 to 06-29 */
const NOW = new Date(2026, 5, 10, 9, 40)
const LATER = new Date(2026, 5, 10, 11, 0)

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
  /** the block ids the calendar holds an event for, sorted */
  const holds = () => [...events.values()].map((e) => e.mewBlockId!).sort()
  return { account, events, sent, holds }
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
        const rows = new Map(state.ledger.map((e) => [e.id, e]))
        for (const p of put) rows.set(p.id, p)
        for (const id of removeIds) rows.delete(id)
        state.ledger = [...rows.values()]
      },
    })
  /** an owner's edit, as the store makes it: the block spread, the change over it */
  const edit = (id: string, over: Partial<Block>) => {
    state.blocks = state.blocks.map((b) => (b.id === id ? { ...b, ...over } : b))
  }
  return { state, syncAt, edit }
}

/** the week as a build before this change wrote it: no block carries the mark */
function unmarked(blocks: Block[]): Block[] {
  return blocks.map((b) => {
    const { sample: _mark, ...rest } = b as Block & { sample?: unknown }
    return rest as Block
  })
}

/** how many of the week's blocks the calendar would be shown at all: a row
    that finds none sent is about a week the calendar could have been sent */
function shown(blocks: Block[], now: Date): number {
  const w = syncWindow(now)
  return project(blocks, MATRIX, CAL.id).filter(
    (e) => e.dayKey >= w.startKey && e.dayKey < w.endKey
  ).length
}

describe('task 233: the sample week stays on this device', () => {
  it('a first sync after a calendar is connected sends no block of the sample week (row 1)', async () => {
    const { blocks } = seed(NOW)
    expect(
      shown(blocks, NOW),
      'the sample week holds blocks the calendar is shown'
    ).toBeGreaterThan(5)
    const cal = fakeCalendar()
    await mew(cal, blocks).syncAt(NOW)
    expect(cal.sent.created, 'events created').toEqual([])
    expect(cal.holds(), 'blocks on the calendar').toEqual([])
  })

  it('a sample block the owner moved, resized, renamed or marked done is theirs, and goes (row 2)', async () => {
    const { blocks } = seed(NOW)
    const [moved, resized, renamed, done] = blocks.filter((b) => b.status === 'open')
    const cal = fakeCalendar()
    const m = mew(cal, blocks)
    m.edit(moved.id, { dayKey: addDaysKey(moved.dayKey, 1) })
    m.edit(resized.id, { endMin: resized.endMin + 30 })
    m.edit(renamed.id, { title: 'Contract review' })
    m.edit(done.id, { status: 'done', completedAt: NOW.getTime() })
    await m.syncAt(NOW)
    expect(cal.holds(), 'exactly the four the owner changed').toEqual(
      [moved.id, resized.id, renamed.id, done.id].sort()
    )
    expect(
      [...cal.events.values()].map((e) => e.title),
      'each as the new calendar shows it'
    ).toEqual(['Busy', 'Busy', 'Busy', 'Busy'])
  })

  it('a block the owner adds beside the sample goes (row 3)', async () => {
    const { blocks } = seed(NOW)
    const own: Block = {
      id: 'own-physio',
      title: 'Physio',
      tag: 'health',
      dayKey: dayKey(NOW),
      startMin: 17 * 60,
      endMin: 18 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    const cal = fakeCalendar()
    await mew(cal, [...blocks, own]).syncAt(NOW)
    expect(cal.holds(), 'the owner’s block alone').toEqual(['own-physio'])
    expect([...cal.events.values()][0]).toMatchObject({
      title: 'Busy',
      dayKey: dayKey(NOW),
      startMin: 17 * 60,
      endMin: 18 * 60,
    })
  })

  describe('a sample block an older build already pushed keeps its event (row 5)', () => {
    /* the older build seeded the week without the mark and pushed it; this
       build's start marks the same blocks (row 4, state/__tests__) */
    async function olderBuildPushed() {
      const { blocks } = seed(NOW)
      const cal = fakeCalendar()
      const m = mew(cal, unmarked(blocks))
      await m.syncAt(NOW)
      const pushed = cal.holds()
      expect(pushed.length, 'the older build pushed the sample').toBe(shown(blocks, NOW))
      m.state.blocks = blocks
      return { cal, m, pushed, sent: cal.sent.created.length }
    }

    it('the next sync sends no delete, no update and forgets no ledger row', async () => {
      const { cal, m, pushed, sent } = await olderBuildPushed()
      const ledger = m.state.ledger.map((e) => e.id).sort()
      await m.syncAt(LATER)
      expect(cal.sent.deleted, 'events deleted').toEqual([])
      expect(cal.sent.updated, 'events updated').toEqual([])
      expect(cal.sent.created.length, 'events created').toBe(sent)
      expect(cal.holds(), 'the calendar keeps every event').toEqual(pushed)
      expect(m.state.ledger.map((e) => e.id).sort(), 'the ledger keeps every row').toEqual(ledger)
    })

    it('with the ledger lost (a new device, a restored backup) the events are claimed, not doubled or taken off', async () => {
      const { cal, m, pushed, sent } = await olderBuildPushed()
      m.state.ledger = []
      await m.syncAt(LATER)
      expect(cal.sent.deleted, 'events deleted').toEqual([])
      expect(cal.sent.created.length, 'events created').toBe(sent)
      expect(cal.holds(), 'the calendar keeps every event').toEqual(pushed)
      expect(m.state.ledger.length, 'each event claimed').toBe(pushed.length)
    })

    it('one the owner took off the calendar themselves is not put back', async () => {
      const { cal, m, pushed, sent } = await olderBuildPushed()
      const [taken] = [...cal.events.values()]
      cal.events.delete(taken.eventId)
      await m.syncAt(LATER)
      expect(cal.sent.created.length, 'events created').toBe(sent)
      expect(cal.holds(), 'the rest stay, that one stays off').toEqual(
        pushed.filter((id) => id !== taken.mewBlockId)
      )
    })
  })
})
