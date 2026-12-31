/* Task 233 (DATA SAFETY): the sample week stays on this device. A first run
   seeds a demo week so MEW has something to show. A first sync after the
   owner connected a calendar sent every demo block in the sync window to
   that calendar, as "Busy" under a new calendar's defaults, where the people
   who share it read them as the owner's time.

   The rule: a block is the sample's while it still reads as it was seeded.
   One the owner moved, resized, renamed or marked done is theirs and goes to
   the calendar, and so does any block they add. A sample block an earlier
   build already pushed keeps its event: nothing comes off a calendar by
   itself.

   A week an earlier MEW seeded carries no mark: 2026.9.0 and 2026.12.0 wrote
   plain ids and no print. Their seed's blocks are the same code as this
   one's, so the rows run 2026.9.0's own seed (domain/__tests__/seed2026_9.ts)
   at its first run: what those releases wrote, not a copy of a shape.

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
import { seed as seed2026_9 } from '../../../domain/__tests__/seed2026_9'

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
  /** the titles of the blocks it holds an event for, sorted: what a red names */
  const titles = (blocks: Block[]) => {
    const titleOf = new Map(blocks.map((b) => [b.id, b.title]))
    return holds()
      .map((id) => titleOf.get(id) ?? id)
      .sort()
  }
  return { account, events, sent, holds, titles }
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

/** the push an earlier build made of `blocks`: each event as its
    createEvent made it, each ledger row as its plan wrote it (the hash is
    title|day|start|end, sync.ts hashOf) */
async function olderPush(cal: ReturnType<typeof fakeCalendar>, blocks: Block[], now: Date) {
  const w = syncWindow(now)
  const ledger: SyncEntry[] = []
  for (const e of project(blocks, MATRIX, CAL.id)) {
    if (e.dayKey < w.startKey || e.dayKey >= w.endKey) continue
    const body = { ...e, mewBlockId: e.blockId }
    const eventId = await cal.account.createEvent(CAL.id, body)
    ledger.push({
      id: `${e.blockId}:${CAL.id}`,
      blockId: e.blockId,
      calId: CAL.id,
      eventId,
      hash: `${e.title}|${e.dayKey}|${e.startMin}|${e.endMin}`,
    })
  }
  return ledger
}

/** how many of the week's blocks the calendar would be shown at all: a row
    that finds none sent is about a week the calendar could have been sent */
function shown(blocks: Block[], now: Date): number {
  const w = syncWindow(now)
  return project(blocks, MATRIX, CAL.id).filter(
    (e) => e.dayKey >= w.startKey && e.dayKey < w.endKey
  ).length
}

/** a block of the owner's own, on the Wednesday of the week of NOW */
const own = (id: string, over: Partial<Block>): Block => ({
  id,
  title: '',
  tag: 'private',
  dayKey: dayKey(NOW),
  startMin: 0,
  endMin: 0,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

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
    expect(cal.titles(blocks), 'sample titles sent to the calendar').toEqual([])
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

  describe('a week an earlier MEW seeded, with no mark (row 4)', () => {
    /* first runs across the week and the day: which of the first day's
       blocks the seed wrote as done depends on the hour */
    it.each([
      ['a Monday at 08:00', new Date(2026, 5, 8, 8, 0)],
      ['a Wednesday at 09:40', new Date(2026, 5, 10, 9, 40)],
      ['a Wednesday at 14:50', new Date(2026, 5, 10, 14, 50)],
      ['a Sunday at 22:00', new Date(2026, 5, 14, 22, 0)],
    ])('first run on %s: a sync later that day sends none of it', async (_, first) => {
      const { blocks } = seed2026_9(first)
      expect(
        shown(blocks, first),
        'the sample week holds blocks the calendar is shown'
      ).toBeGreaterThan(2)
      const cal = fakeCalendar()
      await mew(cal, blocks).syncAt(new Date(first.getTime() + 30 * 60_000))
      expect(cal.titles(blocks), 'sample titles sent to the calendar').toEqual([])
    })

    it('the owner touched it: what they moved, renamed or marked done goes, the rest stays', async () => {
      const { blocks } = seed2026_9(NOW)
      const [moved, renamed, done] = blocks.filter((b) => b.status === 'open')
      const cal = fakeCalendar()
      const m = mew(cal, blocks)
      m.edit(moved.id, { startMin: moved.startMin + 60, endMin: moved.endMin + 60 })
      m.edit(renamed.id, { title: 'Contract review' })
      m.edit(done.id, { status: 'done', completedAt: LATER.getTime() })
      await m.syncAt(LATER)
      expect(cal.holds(), 'exactly the three the owner changed').toEqual(
        [moved.id, renamed.id, done.id].sort()
      )
    })
  })

  describe('what the tell holds back, pinned (row 4)', () => {
    /* Why three: one or two blocks exactly like the sample's can be the
       owner's own routine (a walk at 16:00, the gym at 17:00). Three that
       are exactly what one first-run day's seed wrote (title, tag, day,
       minute, hold and status) are the sample. An untouched sample week
       holds more than twenty such blocks, and a seeded week the owner has
       reworked keeps its untouched rest held down to three. */
    /* the Monday seed's Wednesday, and the Tuesday seed's, to the minute */
    const mondaySeeds = [
      own('like-roadmap', {
        title: 'Roadmap draft — deep work',
        tag: 'work',
        startMin: 9 * 60,
        endMin: 12 * 60,
        protected: true,
      }),
      own('like-dana', {
        title: '1:1 with Dana',
        tag: 'work',
        startMin: 13 * 60,
        endMin: 13 * 60 + 30,
      }),
      own('like-gym', { title: 'Gym', startMin: 17 * 60, endMin: 18 * 60 + 30, protected: true }),
    ]
    const tuesdaySeeds = [
      own('like-spec', {
        title: 'Spec review — deep work',
        tag: 'work',
        startMin: 8 * 60,
        endMin: 12 * 60,
        protected: true,
      }),
      own('like-deck', {
        title: 'Q3 deck v2 — deep work',
        tag: 'work',
        startMin: 13 * 60,
        endMin: 17 * 60,
        protected: true,
      }),
      own('like-stretch', { title: 'Stretch', startMin: 17 * 60 + 30, endMin: 18 * 60 }),
    ]
    const dentist = own('own-dentist', { title: 'Dentist', startMin: 15 * 60, endMin: 16 * 60 })

    it('at two: an owner’s week holding two blocks shaped like one first-run day’s sends them both', async () => {
      /* the Monday seed's Wednesday gym and Thursday inbox sweep */
      const week = [
        mondaySeeds[2],
        own('like-inbox', {
          title: 'Inbox sweep',
          tag: 'work',
          dayKey: addDaysKey(dayKey(NOW), 1),
          startMin: 9 * 60,
          endMin: 10 * 60,
        }),
        dentist,
      ]
      const cal = fakeCalendar()
      await mew(cal, week).syncAt(NOW)
      expect(cal.titles(week), 'titles sent to the calendar').toEqual([
        'Dentist',
        'Gym',
        'Inbox sweep',
      ])
    })

    it('at three: three blocks shaped like one first-run day’s stay, as the sample’s; the block beside them goes', async () => {
      const week = [...mondaySeeds, dentist]
      const cal = fakeCalendar()
      await mew(cal, week).syncAt(NOW)
      expect(cal.titles(week), 'titles sent to the calendar').toEqual(['Dentist'])
    })

    it('two first-run days tie at three each: the blocks of both stay', async () => {
      /* "the first-run day that explains the most" names no one day here;
         either could be the seed, so neither day's blocks leave */
      const week = [...mondaySeeds, ...tuesdaySeeds, dentist]
      const cal = fakeCalendar()
      await mew(cal, week).syncAt(NOW)
      expect(cal.titles(week), 'titles sent to the calendar').toEqual(['Dentist'])
    })

    it.each<[string, Partial<Block>]>([
      ['a five-minute move', { startMin: 17 * 60 + 5, endMin: 18 * 60 + 35 }],
      ['a new title', { title: 'Gym, legs day' }],
      ['its hold let go', { protected: false }],
    ])(
      'the wrong way: a block the owner keeps exactly as the sample’s stays with it; %s sends it',
      async (_, change) => {
        /* an earlier MEW's week, whose Friday gym is the owner's own too */
        const { blocks } = seed2026_9(NOW)
        const gym = blocks.find((b) => b.title === 'Gym')!
        const cal = fakeCalendar()
        const m = mew(cal, blocks)
        await m.syncAt(NOW)
        expect(cal.titles(blocks), 'held with the sample').toEqual([])
        m.edit(gym.id, change)
        await m.syncAt(LATER)
        expect(cal.holds(), 'the changed block, alone').toEqual([gym.id])
      }
    )
  })

  describe('a sample block an earlier build already pushed keeps its event (row 5)', () => {
    /* 2026.9.0 seeded the week and pushed it to the calendar the owner
       connected; this build syncs next */
    async function olderBuildPushed() {
      const { blocks } = seed2026_9(NOW)
      const cal = fakeCalendar()
      const m = mew(cal, blocks)
      m.state.ledger = await olderPush(cal, blocks, NOW)
      const pushed = cal.holds()
      expect(pushed.length, 'the earlier build pushed the sample').toBe(shown(blocks, NOW))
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

    it('a sample block the owner changed and then changed back: its event follows it back', async () => {
      const { blocks } = seed(NOW)
      const [b] = blocks.filter((x) => x.status === 'open')
      const cal = fakeCalendar()
      const m = mew(cal, blocks)
      m.edit(b.id, { startMin: b.startMin + 60, endMin: b.endMin + 60 })
      await m.syncAt(NOW)
      expect(cal.holds(), 'the changed block went').toEqual([b.id])
      m.edit(b.id, { startMin: b.startMin, endMin: b.endMin })
      await m.syncAt(LATER)
      expect(cal.sent.deleted, 'events deleted').toEqual([])
      expect([...cal.events.values()], 'its event, where the block is again').toMatchObject([
        { mewBlockId: b.id, dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin },
      ])
    })
  })
})
