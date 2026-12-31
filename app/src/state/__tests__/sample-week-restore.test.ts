/* Task 233 (DATA SAFETY), the restore route: an empty restore of a backup
   that brought a live Google calendar. The read-back of a profile with no
   blocks and no memory takes the first start's branch and seeds the sample
   week, and the restore's own tick syncs the calendar the backup brought:
   the sample's blocks went to the owner's real calendar. Whether a restore
   seeds or not (task 199 stops it from seeding), nothing of a sample week
   is sent, and the route stays open for the owner's own blocks.

   The real store over the real Dexie on fake-indexeddb, as
   landing-settings.test.ts runs it; the Google calendar is a stand-in that
   keeps the titles sent to it. Fixtures are neutral; nothing touches the
   network. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SETTINGS,
  type Block,
  type ConnectedCalendar,
  type Settings,
} from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fencePerTest,
  fenceStorage,
  notifyMock,
  suiteClockPerTest,
} from './storeHarness'
import { TEST_NOW } from './testClock'

vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the remote calendar: the listings asked for, and the titles sent to it */
const remote = vi.hoisted(() => ({ listed: [] as string[], created: [] as string[] }))
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async (calId: string) => {
      remote.listed.push(calId)
      return []
    },
    createEvent: async (_calId: string, body: { title: string }) => {
      remote.created.push(body.title)
      return `pushed-${remote.created.length}`
    },
    updateEvent: async () => {},
    deleteEvent: async () => {},
  }),
}))

const TODAY = dayKey(TEST_NOW)
const block = (id: string, title: string, startMin: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: TODAY,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const HOME = 'home@example.com'
const LIVE: ConnectedCalendar = {
  id: HOME,
  name: HOME,
  who: 'me',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
/* every column shown with its titles, so a red names what was sent */
const SHOWN = { work: 'details', private: 'details', health: 'details' } as const
const HERE: Settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }

/** A backup with no blocks and no memory, of a profile with a live calendar. */
const EMPTY_LIVE = JSON.stringify({
  blocks: [],
  captures: [],
  chat: [],
  memory: [],
  settings: {
    ...DEFAULT_SETTINGS,
    mewName: 'Mochi',
    googleClientId: 'client-id',
    calendars: [LIVE],
    matrix: { [HOME]: SHOWN },
  },
})

/** The owner's week on this device, as the app reads it. */
async function device() {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: HERE })
  await db.blocks.bulkPut([block('own-1', 'Spec review', 10 * 60)])
  db.close()
}

/** A start: the app's modules, fresh, over the same database. */
async function launch() {
  vi.resetModules()
  fenceStorage()
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}

fencePerTest()
/* task 134: real timers and the real database, Date from the suite clock */
suiteClockPerTest()
beforeEach(async () => {
  remote.listed = []
  remote.created = []
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('task 233: the sample week stays on this device, through a restore', () => {
  it('an empty restore of a backup with a live Google calendar: its syncs send the calendar nothing of a sample week', async () => {
    await device()
    const app = await launch()
    await app.useMew.getState().warmCalendar()
    expect(await app.useMew.getState().importData(EMPTY_LIVE)).toBe('restored')
    /* the restore's own sync, if its tick runs one, then one more */
    await vi.waitFor(() => expect(app.useMew.getState().syncing).toBe(false))
    await app.useMew.getState().syncNow()
    await app.writesSettled()
    expect(remote.listed, 'a sync ran on the restored calendar').toContain(HOME)
    expect(remote.created, 'sample titles sent to the calendar').toEqual([])

    /* the route is open: a block of the owner's goes out on the next sync */
    app.useMew.setState({
      blocks: [...app.useMew.getState().blocks, block('own-2', 'Write the brief', 14 * 60)],
    })
    await app.useMew.getState().syncNow()
    expect(remote.created, 'a block of the owner’s is sent').toEqual(['Write the brief'])
  })
})
