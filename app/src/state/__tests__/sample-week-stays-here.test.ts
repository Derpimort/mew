/* Task 233 (DATA SAFETY), through the REAL store: the sample week stays on
   this device. The week a first run's start seeds sends nothing; a week an
   earlier MEW seeded, which carries no mark, sends nothing after this
   build's start either, except what the owner changed; and connecting a
   calendar while the sample stands says, in one line, what stays here and
   what goes there.

   Each week is read through the push plan a sync runs (planPush), for a
   Google calendar just connected (NEW_CALENDAR_DEFAULTS, every column busy),
   with no ledger yet: what a first sync would send. The pure rows, with a
   calendar that keeps what it is sent, are in
   adapters/calendar/__tests__/sync-sample-week.test.ts. Neutral fixtures;
   nothing touches the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncWindow } from '../../adapters/calendar/merge'
import { planPush } from '../../adapters/calendar/sync'
import { NEW_CALENDAR_DEFAULTS } from '../../domain/project'
import { dayKey } from '../../domain/time'
import type { Block, ConnectedCalendar, RoutingMatrix } from '../../domain/types'
import { seed } from '../seed'
import { seed as seed2026_9 } from '../../domain/__tests__/seed2026_9'
import { printWeek, untouchedSeed } from '../seedPrint'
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
const WED = new Date(2026, 5, 10, 9, 40)
const REMOTE = {
  id: 'owner@example.test',
  summary: 'owner@example.test',
  primary: true,
  readOnly: false,
}
/* the calendar as addGoogleCalendar adds it */
const CAL: ConnectedCalendar = {
  id: REMOTE.id,
  name: 'Google · owner@example.test (primary)',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const MATRIX: RoutingMatrix = { [CAL.id]: { ...NEW_CALENDAR_DEFAULTS } }

/** the titles of the blocks a first sync would send to the calendar just
    connected, sorted: what a red names */
const sentFrom = (blocks: Block[]): string[] => {
  const titleOf = new Map(blocks.map((b) => [b.id, b.title]))
  return planPush(blocks, MATRIX, [CAL], syncWindow(WED), [])
    .ops.map((op) => titleOf.get(op.blockId) ?? op.blockId)
    .sort()
}
/** the week as the next start reads it (the harness keeps rows untyped) */
const onDisk = () => [...fakeDb.blocks.values()] as Block[]
/** a row that finds none sent is about a week that holds blocks to send */
const live = (blocks: Block[]) => blocks.filter((b) => b.status !== 'rolled').length

/** the week as a build before this change wrote it: no block carries the mark */
function unmarked(blocks: Block[]): Block[] {
  return blocks.map((b) => {
    const { sample: _mark, ...rest } = b as Block & { sample?: unknown }
    return rest as Block
  })
}

const run = () => settle((ms) => vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 233: the sample week stays on this device', () => {
  it('a first run: the week its start seeds sends nothing to a calendar connected after it (row 1)', async () => {
    await freshStore(useMew, { at: WED, settings: { sustenance: 'off' } as never, pristine })
    await run()
    const { blocks, settings } = useMew.getState()
    expect(settings.seedPrint, 'the start seeded the week').toBeTruthy()
    expect(live(blocks), 'the sample week holds blocks').toBeGreaterThan(5)
    expect(sentFrom(blocks), 'titles sent from the week').toEqual([])
    expect(sentFrom(onDisk()), 'titles sent from the week on disk').toEqual([])
  })

  it('a profile this RC seeded before the mark, its week still the untouched sample: after its next start it sends nothing (row 4)', async () => {
    const s = seed(WED)
    const older = unmarked(s.blocks)
    const print = printWeek(older)
    await freshStore(useMew, {
      at: WED,
      blocks: older,
      memory: s.memory,
      settings: { sustenance: 'off', seedPrint: print } as never,
      pristine,
    })
    await run()
    const st = useMew.getState()
    expect(
      st.blocks
        .filter((b) => !b.placedBy)
        .map((b) => b.id)
        .sort(),
      'the same week'
    ).toEqual(older.map((b) => b.id).sort())
    expect(live(st.blocks), 'the sample week holds blocks').toBeGreaterThan(5)
    expect(sentFrom(st.blocks), 'titles sent from the week').toEqual([])
    expect(sentFrom(onDisk()), 'titles sent from the week on disk').toEqual([])
    /* the week still reads as the untouched sample, so the backup hold and
       the brain's gate stand */
    expect(st.settings.seedPrint, 'the seed’s print').toBe(print)
    expect(untouchedSeed(st.settings.seedPrint, st), 'still the untouched sample').toBe(true)
  })

  it('a profile 2026.9.0 seeded, the owner having moved one of its blocks: after this build’s start only that block goes (row 4)', async () => {
    const s = seed2026_9(WED)
    const [moved] = s.blocks.filter((b) => b.status === 'open')
    const blocks = s.blocks.map((b) =>
      b.id === moved.id ? { ...b, startMin: b.startMin + 60, endMin: b.endMin + 60 } : b
    )
    await freshStore(useMew, {
      at: WED,
      blocks,
      memory: s.memory,
      settings: { sustenance: 'off' } as never,
      pristine,
    })
    await run()
    const st = useMew.getState()
    expect(live(st.blocks), 'the sample week holds blocks').toBeGreaterThan(5)
    expect(sentFrom(st.blocks), 'titles sent from the week').toEqual([moved.title])
    expect(sentFrom(onDisk()), 'titles sent from the week on disk').toEqual([moved.title])
  })

  describe('connecting a calendar (row 6)', () => {
    /** MEW's lines from the add of the calendar on */
    async function connect(): Promise<string[]> {
      const before = new Set(useMew.getState().chat.map((m) => m.id))
      await useMew.getState().addGoogleCalendar(REMOTE)
      await run()
      const st = useMew.getState()
      expect(
        st.settings.calendars.map((c) => c.id),
        'the calendar is added'
      ).toContain(CAL.id)
      return st.chat.filter((m) => !before.has(m.id) && m.role === 'mew').map((m) => m.body)
    }

    it('while the sample stands, one line says it stays on this device, and what goes there', async () => {
      await freshStore(useMew, { at: WED, settings: { sustenance: 'off' } as never, pristine })
      await run()
      const said = (await connect()).filter((b) => /sample/i.test(b))
      expect(said, 'one line of the sample').toHaveLength(1)
      expect(said[0], 'what is true first').toMatch(/the sample week stays on this device/i)
      expect(said[0], 'what goes there second').toMatch(
        /each work, private or health block you add goes there/i
      )
      /* nothing is held back unsaid: a sample block the owner changes goes */
      expect(said[0], 'and a changed sample block').toMatch(/a sample block once you change it/i)
    })

    it('with no sample block in the week, no such line', async () => {
      const own: Block = {
        id: 'own-physio',
        title: 'Physio',
        tag: 'health',
        dayKey: dayKey(WED),
        startMin: 17 * 60,
        endMin: 18 * 60,
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      }
      await freshStore(useMew, {
        at: WED,
        blocks: [own],
        settings: { sustenance: 'off' } as never,
        pristine,
      })
      await run()
      const said = await connect()
      expect(
        said.filter((b) => /sample/i.test(b)),
        'a line about a sample'
      ).toEqual([])
    })
  })
})
