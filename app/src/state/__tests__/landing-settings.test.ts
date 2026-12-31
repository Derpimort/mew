/* Task 171 (C) and (A1): a write while a restore's import lands.
   The import replaces the tables inside its own transaction (storage.ts
   importJson); putSettings is a whole-row put; the landing's hydrate reads
   the tables after it. A write made from the store's state of before the
   restore, between the import's commit and that read (or while the import's
   transaction runs), would put the old settings back over the restored ones,
   and a calendar pull would write its rows into the restored week. These run
   the real store over the real Dexie on fake-indexeddb; a start is a fresh
   copy of the app's modules over the same database. Fixtures are neutral. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteEvent } from '../../adapters/calendar/types'
import { fillSeries } from '../../domain/seriesFill'
import {
  DEFAULT_SETTINGS,
  type Block,
  type Capture,
  type ConnectedCalendar,
  type Settings,
} from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import { aiAdapterMock, brainMock, desktopMock, notifyMock } from './storeHarness'

/* the desktop side's answer to the way back's write: null in a plain
   browser (the store keeps the copy), false for a disk that took none */
const disk = vi.hoisted(() => ({ wrote: null as boolean | null }))
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  writeRestoreSnapshot: async () => disk.wrote,
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the remote calendar: what each calendar lists, the listings asked for, the
   titles sent to it, and one listing held open until the test lets it go */
const remote = vi.hoisted(() => ({
  events: [] as RemoteEvent[],
  listed: [] as string[],
  created: [] as string[],
  hold: null as Promise<void> | null,
  asked: null as (() => void) | null,
}))
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async (calId: string) => {
      remote.listed.push(calId)
      remote.asked?.()
      const hold = remote.hold
      remote.hold = null
      if (hold) await hold
      return remote.events.filter((e) => e.calId === calId)
    },
    createEvent: async (_calId: string, body: { title: string }) => {
      remote.created.push(body.title)
      return `pushed-${remote.listed.length}`
    },
    updateEvent: async () => {},
    deleteEvent: async () => {},
  }),
}))

const TODAY = dayKey(new Date())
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
const inbound = (id: string, title: string, calId: string, startMin: number): Block => ({
  ...block(id, title, startMin),
  external: { calId, eventId: id },
})
const calendar = (id: string, kind: 'live' | 'import'): ConnectedCalendar => ({
  id,
  name: id,
  who: 'me',
  provider: kind === 'live' ? 'google' : 'ics',
  kind,
  defaultTag: 'work',
})
const SHOWN = { work: 'details', private: 'hidden', health: 'hidden' } as const
const HIDDEN = { work: 'hidden', private: 'hidden', health: 'hidden' } as const

const HERE: Settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie', briefMin: 10 }
const BACKUP_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  mewName: 'Mochi',
  briefMin: 25,
  quietHours: { startMin: 20 * 60, endMin: 7 * 60 },
}

type Week = { settings?: Partial<Settings>; blocks?: Block[] }
/** The owner's week on this device, as the app reads it. */
async function device({ settings = {}, blocks = [block('own-1', 'Spec review', 10 * 60)] }: Week) {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: { ...HERE, ...settings } })
  await db.blocks.bulkPut(blocks)
  db.close()
}
/** A backup taken earlier, of another week. */
const backup = ({ settings = {}, blocks = [block('kept-1', 'Plan the quarter', 9 * 60)] }: Week) =>
  JSON.stringify({
    blocks,
    captures: [],
    chat: [],
    memory: [],
    settings: { ...BACKUP_SETTINGS, ...settings },
  })
const BACKUP = backup({})

/** when, in an import, the hook runs: while its transaction is under way,
    or after it has committed and before the store has read it; or, once,
    when the way back's copy has been read and before the import (`copy`) */
const hook = vi.hoisted(() => ({
  at: null as 'during' | 'after' | 'copy' | null,
  run: null as (() => unknown) | null,
}))

/** A start: the app's modules, fresh, over the same database, with the
    import's hook in its storage. */
async function launch() {
  const mine = testNo
  vi.resetModules()
  vi.doMock('../../adapters/storage', async (real) => {
    const mod = await real<typeof import('../../adapters/storage')>()
    return {
      ...mod,
      createDexieStorage: () => {
        const port = mod.createDexieStorage()
        return {
          ...port,
          /* the database each test deletes is the harness's, never a copy
             cleared under a running app (M6): a start left from an earlier
             test puts nothing back */
          onLost: (handler: () => void) => port.onLost?.(() => mine === testNo && handler()),
          exportJson: async () => {
            const out = await port.exportJson()
            /* the way back's copy is read (a restore's, or a put-back's of
               now): a write made now comes before the import */
            if (hook.at === 'copy') {
              hook.at = null
              await hook.run?.()
            }
            return out
          },
          importJson: async (...a: Parameters<typeof port.importJson>) => {
            const landing = port.importJson(...a)
            /* the import's transaction is asked for: a write made now
               queues behind it (one store, kv, in both) */
            if (hook.at === 'during') await Promise.resolve().then(() => hook.run?.())
            const out = await landing
            if (hook.at === 'after') await hook.run?.()
            return out
          },
        }
      },
    }
  })
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}

/** the settings row and the blocks table, as storage holds them */
async function stored(): Promise<{ settings: Settings; blocks: Block[] }> {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  const settings = (await db.kv.get('settings'))?.value as Settings
  const blocks = await db.blocks.toArray()
  db.close()
  return { settings, blocks }
}
const ids = (blocks: Block[]) => blocks.map((b) => b.id).sort()

/** the test under way: a start answers the copy's loss only in its own */
let testNo = 0

beforeEach(async () => {
  testNo++
  disk.wrote = null
  hook.at = null
  hook.run = null
  remote.events = []
  remote.listed = []
  remote.created = []
  remote.hold = null
  remote.asked = null
  /* TRACE (scratch, not for merge): a blocked delete, and when it lands */
  const name = expect.getState().currentTestName
  const t0 = Date.now()
  let blocked = false
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onblocked = () => {
      blocked = true
      console.log(`TRACE474 delete blocked: ${name}`)
      done()
    }
    req.onsuccess = () => {
      if (blocked) console.log(`TRACE474 blocked delete landed after ${Date.now() - t0} ms: ${name}`)
      done()
    }
    req.onerror = () => {
      console.log(`TRACE474 delete error: ${name}`)
      done()
    }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

for (let round = 1; round <= 30; round++)
  describe(`round ${round}`, () => {
describe('task 171 (C): a settings write while a restore lands', () => {
  it('with nothing written meanwhile, the restored settings stand (the control)', async () => {
    await device({})
    const { useMew, writesSettled } = await launch()
    expect(await useMew.getState().importData(BACKUP)).toBe('restored')
    await writesSettled()
    expect(useMew.getState().settings.mewName).toBe('Mochi')
    expect((await stored()).settings.mewName).toBe('Mochi')
  })

  it.each(['after', 'during'] as const)(
    'a Settings change made %s the import: the restored settings stand, with the change on them',
    async (at) => {
      await device({})
      const { useMew, writesSettled } = await launch()
      hook.at = at
      /* the default and the backup's are both on: the change is one
         neither row holds, so only a change laid on the row reads off */
      hook.run = () => useMew.getState().updateSettings({ browserMirror: false })
      expect(await useMew.getState().importData(BACKUP)).toBe('restored')
      await writesSettled()

      const shown = useMew.getState().settings
      const kept = (await stored()).settings
      for (const s of [shown, kept]) {
        expect(s.mewName, 'the backup’s name').toBe('Mochi')
        expect(s.briefMin).toBe(25)
        expect(s.quietHours).toEqual({ startMin: 20 * 60, endMin: 7 * 60 })
        expect(s.browserMirror, 'the change made during the landing').toBe(false)
      }
      /* and the next start reads the same */
      const next = await launch()
      expect(next.useMew.getState().settings.mewName).toBe('Mochi')
    }
  )

  it.each(['after', 'during'] as const)(
    'a calendar disconnected %s the import: the restored settings stand less that calendar, and the restored week less its events',
    async (at) => {
      const TEAM = 'team.ics'
      const FAMILY = 'family.ics'
      await device({
        settings: { calendars: [calendar(TEAM, 'import')], matrix: { [TEAM]: SHOWN } },
      })
      const { useMew, writesSettled } = await launch()
      /* the chunk is in: a tap acts in the turn it is made */
      await useMew.getState().warmCalendar()
      let tapped: Promise<void> | undefined
      hook.at = at
      hook.run = () => {
        tapped = useMew.getState().disconnectCalendar(TEAM)
      }
      const restored = backup({
        settings: {
          calendars: [calendar(TEAM, 'import'), calendar(FAMILY, 'import')],
          matrix: { [TEAM]: SHOWN, [FAMILY]: SHOWN },
        },
        blocks: [
          block('kept-1', 'Plan the quarter', 9 * 60),
          inbound('team-1', 'Team sync', TEAM, 11 * 60),
          inbound('family-1', 'School run', FAMILY, 15 * 60),
        ],
      })
      expect(await useMew.getState().importData(restored)).toBe('restored')
      await tapped
      await writesSettled()

      const kept = await stored()
      for (const s of [useMew.getState().settings, kept.settings]) {
        expect(s.mewName, 'the backup’s name').toBe('Mochi')
        expect(s.briefMin).toBe(25)
        expect(s.calendars.map((c) => c.id)).toEqual([FAMILY])
        expect(Object.keys(s.matrix)).toEqual([FAMILY])
      }
      for (const blocks of [useMew.getState().blocks, kept.blocks])
        expect(ids(blocks), 'the restored week less the team calendar’s event').toEqual([
          'family-1',
          'kept-1',
        ])
    }
  )

  it.each(['after', 'during'] as const)(
    'a nudge the tick fires %s the import: the restored settings stand, with the marks of what fired',
    async (at) => {
      /* the brief is due once the clock passes briefMin: at 00:05 it is not
         yet, at noon it is (this device's at 00:10, the backup's at 00:25) */
      vi.useFakeTimers({ toFake: ['Date'] })
      const early = new Date()
      early.setHours(0, 5, 0, 0)
      const noon = new Date()
      noon.setHours(12, 0, 0, 0)
      vi.setSystemTime(early)
      await device({})
      const { useMew, writesSettled } = await launch()
      hook.at = at
      hook.run = () => {
        vi.setSystemTime(noon)
        useMew.getState().tick()
      }
      expect(await useMew.getState().importData(BACKUP)).toBe('restored')
      await writesSettled()

      const kept = (await stored()).settings
      for (const s of [useMew.getState().settings, kept]) {
        expect(s.mewName, 'the backup’s name').toBe('Mochi')
        expect(s.briefMin).toBe(25)
        expect(s.quietHours).toEqual({ startMin: 20 * 60, endMin: 7 * 60 })
      }
      /* what fired is marked, on screen and on disk alike */
      expect(kept.nudgeLastFired).toEqual(useMew.getState().engine.lastFired)
      expect(kept.nudgeLastFired?.['morning-brief']?.key).toBe(dayKey(noon))
    }
  )

  it.each(['after', 'during'] as const)(
    "the day turns %s the import of an older backup: the series fill refills the days between the backup's mark and this device's",
    async (at) => {
      const S = 'series-standup'
      vi.useFakeTimers({ toFake: ['Date'] })
      const lateYesterday = new Date()
      lateYesterday.setDate(lateYesterday.getDate() - 1)
      lateYesterday.setHours(23, 50, 0, 0)
      const earlyToday = new Date()
      earlyToday.setHours(0, 10, 0, 0)
      const today = dayKey(earlyToday)
      const yesterday = dayKey(lateYesterday)
      const from = addDaysKey(today, -21)
      const first: Block = {
        ...block(`${S}-${from}`, 'Standup', 8 * 60),
        dayKey: from,
        recurringBlockId: S,
        rrule: { freq: 'DAILY', interval: 1 },
      }
      /* the backup was taken three weeks ago, filled 52 weeks ahead of then;
         this device has filled on to yesterday's 52 weeks. The series is one
         this MEW made, so it carries its mark from its first day (one with no
         mark reads as an older MEW's, already filled from its first day,
         task 186) */
      const then = fillSeries([first], { [S]: { from, through: from } }, from)
      const here = fillSeries(then.blocks, then.fill, yesterday)
      expect(here.fill[S].through > then.fill[S].through).toBe(true)
      vi.setSystemTime(lateYesterday)
      await device({ settings: { seriesFill: here.fill }, blocks: here.blocks })
      const { useMew, writesSettled } = await launch()
      hook.at = at
      hook.run = () => {
        vi.setSystemTime(earlyToday)
        useMew.getState().tick()
      }
      const restored = backup({ settings: { seriesFill: then.fill }, blocks: then.blocks })
      expect(await useMew.getState().importData(restored)).toBe('restored')
      await writesSettled()

      const want = fillSeries(then.blocks, then.fill, today)
      const days = (blocks: Block[]) =>
        blocks
          .filter((b) => b.recurringBlockId === S)
          .map((b) => b.dayKey)
          .sort()
      const kept = await stored()
      expect(days(useMew.getState().blocks)).toEqual(days(want.blocks))
      expect(days(kept.blocks), 'every day up to 52 weeks ahead of today').toEqual(
        days(want.blocks)
      )
      expect(kept.settings.seriesFill?.[S]).toEqual(want.fill[S])
      expect(kept.settings.mewName).toBe('Mochi')
    }
  )
})

/** the owner taps "put it back" on the restore's line */
function tapPutBack(useMew: Awaited<ReturnType<typeof launch>>['useMew']) {
  const msg = useMew
    .getState()
    .chat.filter((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
    .at(-1)!
  const chip = msg.choices!.find((c) => c.id.startsWith('put-back-'))!
  return useMew.getState().pickChoice(msg.id, chip.id)
}

describe('task 171 (m1): a settings write while the way back is kept', () => {
  /* the window opens before the way back's copy is taken: a change made
     once the copy is read and before the import lands is laid on the row
     the import lands, as one made while it lands is */
  it('a restore: a Settings change made once its way back is copied is on the restored row', async () => {
    await device({})
    const { useMew, writesSettled } = await launch()
    hook.at = 'copy'
    hook.run = () => useMew.getState().updateSettings({ wrapMin: 18 * 60 })
    expect(await useMew.getState().importData(BACKUP)).toBe('restored')
    await writesSettled()
    expect(hook.at, 'the change was made once the copy was read').toBeNull()

    for (const s of [useMew.getState().settings, (await stored()).settings]) {
      expect(s.mewName, 'the backup’s name').toBe('Mochi')
      expect(s.briefMin).toBe(25)
      expect(s.wrapMin, 'the change made while the way back was kept').toBe(18 * 60)
    }
  })

  it('a put-back: a Settings change made once its copy of now is taken is on the row it puts back', async () => {
    await device({})
    const { useMew, writesSettled } = await launch()
    expect(await useMew.getState().importData(BACKUP)).toBe('restored')
    await writesSettled()
    expect(useMew.getState().settings.mewName).toBe('Mochi')
    hook.at = 'copy'
    hook.run = () => useMew.getState().updateSettings({ wrapMin: 18 * 60 })
    await tapPutBack(useMew)
    await writesSettled()
    expect(hook.at, 'the change was made once the copy was read').toBeNull()

    for (const s of [useMew.getState().settings, (await stored()).settings]) {
      expect(s.mewName, 'this device’s name, put back').toBe('Pixie')
      expect(s.briefMin).toBe(10)
      expect(s.wrapMin, 'the change made while the put-back kept its copy').toBe(18 * 60)
    }
  })

  /* each exit before the import closes the window it opened (holdLetGo):
     a change made after it is written at once, as with no restore at all */
  async function writesAtOnce({ useMew, writesSettled }: Awaited<ReturnType<typeof launch>>) {
    useMew.getState().updateSettings({ wrapMin: 18 * 60 })
    await writesSettled()
    expect((await stored()).settings.wrapMin, 'a change made after it is written').toBe(18 * 60)
  }
  const copyFails = () => {
    hook.at = 'copy'
    hook.run = () => {
      throw new Error('the disk did not answer')
    }
  }

  it('a restore whose copy fails: the window closes', async () => {
    await device({})
    const app = await launch()
    copyFails()
    await expect(app.useMew.getState().importData(BACKUP)).rejects.toThrow(
      'the disk did not answer'
    )
    expect((await stored()).settings.mewName, 'nothing was restored').toBe('Pixie')
    await writesAtOnce(app)
  })

  it('a restore whose way back the disk did not take (copy-waits): the window closes', async () => {
    await device({})
    const app = await launch()
    disk.wrote = false
    expect(await app.useMew.getState().importData(BACKUP)).toBe('copy-waits')
    expect((await stored()).settings.mewName, 'nothing was restored').toBe('Pixie')
    await writesAtOnce(app)
  })

  it('a put-back whose copy of now fails: the window closes', async () => {
    await device({})
    const app = await launch()
    expect(await app.useMew.getState().importData(BACKUP)).toBe('restored')
    await app.writesSettled()
    copyFails()
    await tapPutBack(app.useMew).catch(() => {})
    await app.writesSettled()
    expect(hook.at, 'the copy was read, and failed').toBeNull()
    expect((await stored()).settings.mewName, 'nothing was put back').toBe('Mochi')
    await writesAtOnce(app)
  })
})

describe('task 171 (A1): a calendar sync while a restore lands', () => {
  it.each([
    ['during the import', 'during'],
    ['after the import', 'after'],
    ['once the import is on screen', null],
  ] as const)(
    'a pull that lands %s: the restored week stands, and one sync runs after it, on the restored calendars',
    async (_, at) => {
      const WORK = 'work@example.com'
      const HOME = 'home@example.com'
      await device({
        settings: {
          googleClientId: 'client-id',
          calendars: [calendar(WORK, 'live')],
          matrix: { [WORK]: HIDDEN },
        },
      })
      const { useMew, writesSettled } = await launch()
      await useMew.getState().warmCalendar()
      /* the last sync ran a minute ago, so the five-minute one waits */
      const synced = Date.now() - 60_000
      useMew.setState({ lastSyncAt: synced })
      /* a sync starts, and its listing is out while the restore begins */
      remote.events = [
        {
          eventId: 'w1',
          calId: WORK,
          title: 'Team standup',
          dayKey: TODAY,
          startMin: 11 * 60,
          endMin: 11 * 60 + 15,
        },
      ]
      let letGo!: () => void
      remote.hold = new Promise<void>((done) => (letGo = done))
      const asked = new Promise<void>((done) => (remote.asked = done))
      const syncing = useMew.getState().syncNow()
      await asked
      remote.asked = null
      /* the listing comes back in the window (or once the import is
         on screen), and the sync runs on */
      const listingBack = async () => {
        letGo()
        await syncing
      }
      hook.at = at
      hook.run = listingBack
      const restored = backup({
        settings: {
          googleClientId: 'client-id',
          calendars: [calendar(HOME, 'live')],
          matrix: { [HOME]: HIDDEN },
        },
      })
      expect(await useMew.getState().importData(restored)).toBe('restored')
      if (!at) await listingBack()
      await writesSettled()
      const kept = await stored()
      for (const blocks of [useMew.getState().blocks, kept.blocks])
        expect(ids(blocks), 'the restored week, with nothing of the earlier pull').toEqual([
          'kept-1',
        ])
      expect(kept.settings.calendars.map((c) => c.id)).toEqual([HOME])
      /* one sync after the landing, on the restored profile's calendar */
      await vi.waitFor(() => {
        expect(useMew.getState().lastSyncAt).toBeGreaterThan(synced)
        expect(useMew.getState().syncing).toBe(false)
      })
      await writesSettled()
      expect(remote.listed, 'the earlier listing, then one on the restored calendar').toEqual([
        WORK,
        HOME,
      ])
      expect(ids((await stored()).blocks)).toEqual(['kept-1'])
    }
  )
})

/* Task 199: a backup with no blocks and no memory is a profile like any
   other. A restore or a put-back of it lands as that profile: no sample week
   over it, and the inbox on screen is the one storage holds. Only a start
   reads empty tables as a first run, and its inbox shows with the sample
   week. */
describe('task 199: an empty profile, restored or put back, lands as it is', () => {
  const note = (id: string, title: string): Capture => ({
    id,
    title,
    createdAt: Date.now(),
    status: 'open',
  })
  /** inbox items on this device's disk */
  async function inbox(...items: Capture[]) {
    const { MewDb } = await import('../../adapters/storage')
    const db = new MewDb()
    await db.captures.bulkPut(items)
    db.close()
  }
  /** the week's ids, the memory's size and the inbox's ids: on screen, and on disk */
  type Seen = { blocks: string[]; memory: number; captures: string[] }
  const shown = ({ useMew }: Awaited<ReturnType<typeof launch>>): Seen => ({
    blocks: ids(useMew.getState().blocks),
    memory: useMew.getState().memory.length,
    captures: useMew
      .getState()
      .captures.map((c) => c.id)
      .sort(),
  })
  async function held(): Promise<Seen> {
    const { MewDb } = await import('../../adapters/storage')
    const db = new MewDb()
    const out = {
      blocks: ids(await db.blocks.toArray()),
      memory: await db.memory.count(),
      captures: (await db.captures.toArray()).map((c) => c.id).sort(),
    }
    db.close()
    return out
  }
  const EMPTY = JSON.stringify({
    blocks: [],
    captures: [note('kept-note', 'Call the plumber')],
    chat: [],
    memory: [],
    settings: BACKUP_SETTINGS,
  })

  it("a restore of a backup with no blocks and no memory: no sample week, and the inbox on screen is storage's", async () => {
    await device({})
    await inbox(note('here-note', 'Water the plants'))
    const app = await launch()
    expect(shown(app).captures).toEqual(['here-note'])
    expect(await app.useMew.getState().importData(EMPTY)).toBe('restored')
    await app.writesSettled()
    const want: Seen = { blocks: [], memory: 0, captures: ['kept-note'] }
    expect(shown(app), 'on screen').toEqual(want)
    expect(await held(), 'on disk').toEqual(want)
  })

  it("a put-back to a week left empty: no sample week, and the inbox on screen is storage's", async () => {
    await device({})
    await inbox(note('here-note', 'Water the plants'))
    const app = await launch()
    /* the owner takes their one block off: the week is empty, the inbox holds a note */
    app.useMew.getState().removeBlock('own-1')
    await app.writesSettled()
    const empty: Seen = { blocks: [], memory: 0, captures: ['here-note'] }
    expect(shown(app), 'before the restore').toEqual(empty)
    expect(await app.useMew.getState().importData(BACKUP)).toBe('restored')
    await app.writesSettled()
    expect(shown(app).blocks, 'the restored week').toEqual(['kept-1'])
    await tapPutBack(app.useMew)
    await app.writesSettled()
    expect(shown(app), 'on screen').toEqual(empty)
    expect(await held(), 'on disk').toEqual(empty)
  })

  it('a start on a profile with an inbox and nothing else: the sample week comes, and the inbox shows', async () => {
    await device({ blocks: [] })
    await inbox(note('here-note', 'Water the plants'))
    const app = await launch()
    expect(app.useMew.getState().blocks.length, 'the sample week').toBeGreaterThan(0)
    expect(shown(app).captures).toEqual(['here-note'])
    expect((await held()).captures).toEqual(['here-note'])
  })

  /* A profile that has brought something in (a restore, a put-back, the
     start-up offer's accept) is the owner's, empty or not: the next start
     keeps it as it is, and its first sync sends the calendar nothing of a
     sample week. A start on a profile that never has still seeds. */
  const HOME = 'home@example.com'
  const EMPTY_LIVE = JSON.stringify({
    blocks: [],
    captures: [note('kept-note', 'Call the plumber')],
    chat: [],
    memory: [],
    settings: {
      ...BACKUP_SETTINGS,
      googleClientId: 'client-id',
      calendars: [calendar(HOME, 'live')],
      matrix: { [HOME]: SHOWN },
    },
  })

  it('an empty restore, then a restart: still empty on screen and on disk, and its syncs send nothing', async () => {
    await device({})
    const app = await launch()
    expect(await app.useMew.getState().importData(EMPTY_LIVE)).toBe('restored')
    /* the restore's own tick syncs the live calendar it brought */
    await vi.waitFor(() => {
      expect(app.useMew.getState().lastSyncAt).toBeGreaterThan(0)
      expect(app.useMew.getState().syncing).toBe(false)
    })
    await app.writesSettled()
    const want: Seen = { blocks: [], memory: 0, captures: ['kept-note'] }
    expect(await held(), 'the restore landed empty').toEqual(want)
    expect(remote.listed, 'the restore’s sync, on the restored calendar').toEqual([HOME])

    const next = await launch()
    /* and so does the start's first tick */
    await next.useMew.getState().warmCalendar()
    await next.useMew.getState().syncNow()
    await next.writesSettled()
    expect(remote.listed, 'the start’s sync, on the same calendar').toEqual([HOME, HOME])
    expect.soft(shown(next), 'on screen').toEqual(want)
    expect.soft(await held(), 'on disk').toEqual(want)
    expect.soft(remote.created, 'sent to the calendar').toEqual([])

    /* the route is open: a block on the week goes out on the next sync */
    const sent = remote.created.length
    next.useMew.setState({ blocks: [block('own-2', 'Write the brief', 14 * 60)] })
    await next.useMew.getState().syncNow()
    expect(remote.created.slice(sent), 'a block on the week is sent').toEqual(['Write the brief'])
  })

  it('a put-back to a week left empty, then a restart: still empty on screen and on disk', async () => {
    await device({})
    await inbox(note('here-note', 'Water the plants'))
    const app = await launch()
    app.useMew.getState().removeBlock('own-1')
    await app.writesSettled()
    expect(await app.useMew.getState().importData(BACKUP)).toBe('restored')
    await app.writesSettled()
    expect(shown(app).blocks, 'the restored week').toEqual(['kept-1'])
    await tapPutBack(app.useMew)
    await app.writesSettled()
    const empty: Seen = { blocks: [], memory: 0, captures: ['here-note'] }
    expect(await held(), 'the put-back landed empty').toEqual(empty)

    const next = await launch()
    await next.writesSettled()
    expect.soft(shown(next), 'on screen').toEqual(empty)
    expect.soft(await held(), 'on disk').toEqual(empty)
  })

  it('a first start on a profile that has brought nothing in: the sample week comes, on screen and on disk', async () => {
    const app = await launch()
    await app.writesSettled()
    const week = shown(app).blocks
    expect(week.length, 'the sample week').toBeGreaterThan(0)
    const onDisk = (await held()).blocks
    if (JSON.stringify(onDisk) !== JSON.stringify(week)) {
      const raw = (await stored()).blocks
      const extras = raw.filter((b) => !week.includes(b.id))
      const byTitle: Record<string, number> = {}
      for (const b of extras) byTitle[`${b.id.includes('-') ? b.id : '*'}|${b.title}`] = (byTitle[`${b.id.includes('-') ? b.id : '*'}|${b.title}`] ?? 0) + 1
      console.log(
        `TRACE474 round ${round} first start: disk ${onDisk.length}, screen ${week.length}, extras ${extras.length}, screen rows missing on disk ${week.filter((id) => !onDisk.includes(id)).length}`,
        JSON.stringify(byTitle)
      )
    } else console.log(`TRACE474 round ${round} first start: green (${week.length})`)
    expect(onDisk).toEqual(week)
  })
})
  })
