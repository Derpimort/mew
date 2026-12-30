/* One writer per profile (task 77; data-safety audit DS-2, M7, M8, M9),
   through two REAL stores: two module instances, as two tabs have, over one
   IndexedDB (fake-indexeddb, the real Dexie storage) and one lock manager.

   Before, nothing coordinated two tabs: a stale tab's next write put its
   whole block table and settings back over the other's, both ran the
   once-a-day passes, and both pushed the calendar. Now a tab that finds the
   profile open follows: it writes nothing and runs no pass, sync or backup,
   until "use MEW here" makes it the writer and the other follows.

   The lock manager is a fake with the Web Locks semantics the store relies
   on (ifAvailable, a queued wait with a signal, steal), and `crash()` frees
   the lock as a browser does for a page that died. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, Settings } from '../../domain/types'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { mealClassOf } from '../../domain/sustenance'
import { aiAdapterMock, brainMock, desktopMock, notifyMock } from './storeHarness'

const cal = vi.hoisted(() => ({ created: 0, deleted: [] as string[], listed: 0 }))
/** hold the next storage read's answer until this settles (a slow disk) */
const slow = vi.hoisted(() => ({ next: null as Promise<void> | null }))

/* the real Dexie storage, whose next read can be held */
vi.mock('../../adapters/storage', async (real) => {
  const mod = await real<typeof import('../../adapters/storage')>()
  return {
    ...mod,
    createDexieStorage: () => {
      const port = mod.createDexieStorage()
      return {
        ...port,
        load: async () => {
          const held = slow.next
          slow.next = null
          const loaded = await port.load()
          if (held) await held
          return loaded
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async () => {
      cal.listed++
      return []
    },
    createEvent: async () => `evt-${++cal.created}`,
    updateEvent: async () => {},
    deleteEvent: async (_calId: string, eventId: string) => {
      cal.deleted.push(eventId)
    },
  }),
}))

/* ── the lock manager two tabs of one browser share ─────────────────── */

type Grant = (lock: Lock | null) => unknown
interface Entry {
  cb: Grant
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}
function fakeLocks() {
  let holder: Entry | null = null
  const queue: Entry[] = []
  const aborted = () => new DOMException('The lock request was aborted', 'AbortError')
  const next = () => {
    const e = queue.shift()
    if (e) grant(e)
  }
  const grant = (e: Entry) => {
    holder = e
    Promise.resolve(e.cb({ name: 'mew-writer:mew', mode: 'exclusive' } as Lock)).then(
      (v) => {
        if (holder === e) {
          holder = null
          next()
        }
        e.resolve(v)
      },
      (err: unknown) => {
        if (holder === e) {
          holder = null
          next()
        }
        e.reject(err)
      }
    )
  }
  return {
    request(_name: string, a: LockOptions | Grant, b?: Grant) {
      const opts: LockOptions = typeof a === 'function' ? {} : a
      const cb = (typeof a === 'function' ? a : b)!
      return new Promise((resolve, reject) => {
        const e: Entry = { cb, resolve, reject }
        if (opts.steal) {
          holder?.reject(aborted())
          grant(e)
        } else if (holder) {
          if (opts.ifAvailable) Promise.resolve(cb(null)).then(resolve, reject)
          else {
            queue.push(e)
            opts.signal?.addEventListener('abort', () => {
              const i = queue.indexOf(e)
              if (i < 0) return
              queue.splice(i, 1)
              reject(aborted())
            })
          }
        } else grant(e)
      })
    },
    async query() {
      return { held: [], pending: [] }
    },
    /** the page holding the lock closed or crashed: the browser frees it */
    crash() {
      holder = null
      next()
    },
  }
}

/* ── the profile and its tabs ───────────────────────────────────────── */

const DAY = '2026-06-10' // a Wednesday
const at = (h: number, m = 0) => new Date(2026, 5, 10, h, m)
const CAL = 'work@example.test'

const block = (id: string, title: string, startMin: number, extra: Partial<Block> = {}): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: DAY,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...extra,
})
const WEEK = [
  block('report', 'Write report', 10 * 60),
  block('gym', 'Gym', 18 * 60, { tag: 'health' }),
  block('review', 'Weekly review', 15 * 60),
]

type Store = (typeof import('../store'))['useMew']
let locks: ReturnType<typeof fakeLocks>
let tabs: Store[] = []

async function storage() {
  const { createDexieStorage } = await import('../../adapters/storage')
  return createDexieStorage()
}
/** the profile as it stands before any tab opens */
async function profile(settings: Partial<Settings> = {}, blocks: Block[] = WEEK) {
  await (
    await storage()
  ).importJson(
    JSON.stringify({
      blocks,
      captures: [],
      chat: [],
      memory: [],
      settings: { ...DEFAULT_SETTINGS, sustenance: 'off', ...settings },
    })
  )
}
const stored = async () => (await storage()).load()
/** a tab opens: its own module instance of the store, over the same storage */
async function openTab(): Promise<Store> {
  vi.resetModules()
  const { useMew } = await import('../store')
  await useMew.getState().startProfile()
  tabs.push(useMew)
  return useMew
}
/** what the stores hand to storage has landed */
const landed = () => new Promise((r) => setTimeout(r, 30))
async function waitFor(ok: () => boolean) {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
}
async function until(ok: () => boolean, what: string) {
  await waitFor(ok)
  expect(ok(), what).toBe(true)
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at(7))
  locks = fakeLocks()
  vi.stubGlobal('navigator', { ...globalThis.navigator, locks })
  cal.created = 0
  cal.deleted = []
  cal.listed = 0
  tabs = []
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('two-tabs: one writer per profile', () => {
  it('a second tab opens as a follower and shows the week as storage holds it', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    expect(a.getState().writerSeat).toBe('writer')
    expect(b.getState().writerSeat).toBe('follower')
    expect(b.getState().hydrated).toBe(true)
    expect(
      b
        .getState()
        .blocks.map((x) => x.id)
        .sort()
    ).toEqual(['gym', 'report', 'review'])
  })

  it("two-tabs: a stale tab's write keeps another tab's edits and deletions", async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    await b.getState().takeOverHere()
    await waitFor(() => a.getState().writerSeat === 'follower')
    /* in B: the report moves to the afternoon, and the gym goes */
    b.getState().dragMove('report', DAY, 16 * 60)
    b.getState().removeBlock('gym')
    /* A still holds the week from before: a tap and a tick there */
    a.getState().toggleComplete('review')
    a.getState().tick()
    await landed()
    const rows = (await stored()).blocks
    expect(rows.map((x) => x.id).sort()).toEqual(['report', 'review'])
    expect(rows.find((x) => x.id === 'report')).toMatchObject({ startMin: 16 * 60 })
    expect(rows.find((x) => x.id === 'review')?.status).toBe('open')
  })

  it('two-tabs: a nudge fired in a stale tab keeps dismissedEvents, calendars and keys set elsewhere', async () => {
    /* the brief and the meals are due at 9:00; each burns its key in settings */
    await profile({ briefMin: 8 * 60 + 30, sustenance: 'on' })
    const a = await openTab()
    const b = await openTab()
    await b.getState().takeOverHere()
    await waitFor(() => a.getState().writerSeat === 'follower')
    const settings = b.getState().settings
    b.getState().updateSettings({
      anthropicKey: 'sk-test-key',
      dismissedEvents: [`${CAL}:evt-9`],
      calendars: [
        ...settings.calendars,
        { id: CAL, name: 'Work', who: 'me', provider: 'ics', kind: 'import', defaultTag: 'work' },
      ],
    })
    await landed()
    /* the morning brief is due; A's tick is where it would fire */
    vi.setSystemTime(at(9))
    a.getState().tick()
    await landed()
    const kept = (await stored()).settings!
    expect(kept.anthropicKey).toBe('sk-test-key')
    expect(kept.dismissedEvents).toEqual([`${CAL}:evt-9`])
    expect(kept.calendars.map((c) => c.id)).toContain(CAL)
  })

  it('two-tabs: sustenance places meals once per day', async () => {
    /* the meals come in the morning's one day proposal (PLANNER 6), placed
       on a tap: both tabs pass the brief's time, and only one proposes */
    await profile({ sustenance: 'on' })
    const a = await openTab()
    const b = await openTab()
    vi.setSystemTime(at(9))
    for (let i = 0; i < 3; i++) {
      a.getState().tick()
      b.getState().tick()
      await landed()
    }
    const proposal = (m: ChatMessage) => m.choices?.some((c) => c.id === 'day-use') ?? false
    const chat = (await stored()).chat
    expect(chat.filter((m) => m.nudgeType === 'morning-brief')).toHaveLength(1)
    expect(chat.filter(proposal)).toHaveLength(1)
    /* a tap on it in each tab: the follower's lands nowhere */
    const msg = chat.find(proposal)!
    await a.getState().pickChoice(msg.id, 'day-use')
    await waitFor(() => b.getState().chat.some((m) => m.id === msg.id))
    await b.getState().pickChoice(msg.id, 'day-use')
    await landed()
    const meals = (await stored()).blocks.filter(
      (x) => x.dayKey === DAY && mealClassOf(x.title) != null
    )
    const byClass = new Map<string, number>()
    for (const m of meals)
      byClass.set(mealClassOf(m.title)!, (byClass.get(mealClassOf(m.title)!) ?? 0) + 1)
    expect(meals.length).toBeGreaterThan(0)
    expect([...byClass.values()].every((n) => n === 1)).toBe(true)
  })

  it('two-tabs: a sync never deletes an event pushed for a block this tab has not loaded', async () => {
    await profile({
      googleClientId: 'client-test',
      calendars: [
        { id: CAL, name: 'Work', who: 'me', provider: 'google', kind: 'live', defaultTag: 'work' },
      ],
      matrix: { [CAL]: { work: 'details', private: 'hidden', health: 'hidden' } },
    })
    const a = await openTab()
    const b = await openTab()
    /* A makes a block after B read the week, and pushes it */
    await a.getState().speak('block 1h for taxes at 2pm today')
    expect(a.getState().blocks.some((x) => /taxes/i.test(x.title))).toBe(true)
    await a.getState().syncNow()
    await landed()
    const pushed = cal.created
    expect(pushed).toBeGreaterThan(0)
    /* B, which has not loaded what A pushed, syncs */
    const listed = cal.listed
    await b.getState().syncNow()
    await landed()
    expect(cal.deleted).toEqual([])
    expect(cal.listed).toBe(listed)
    expect(cal.created).toBe(pushed)
  })

  it('take over: the follower becomes the writer and the old writer re-reads storage', async () => {
    await profile()
    const a = await openTab()
    a.getState().toggleComplete('review')
    await landed()
    const b = await openTab()
    expect(b.getState().blocks.find((x) => x.id === 'review')?.status).toBe('done')

    await b.getState().takeOverHere()
    expect(b.getState().writerSeat).toBe('writer')
    await until(() => a.getState().writerSeat === 'follower', 'the old writer follows')
    /* B writes; A reads what B wrote */
    b.getState().dragMove('gym', DAY, 19 * 60)
    await until(
      () => a.getState().blocks.find((x) => x.id === 'gym')?.startMin === 19 * 60,
      "the follower shows the writer's change"
    )
    /* A's own write goes nowhere now */
    a.getState().removeBlock('report')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).toContain('report')
  })

  it('a writer that closes or crashes frees the lock and the follower can take it', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    expect(b.getState().writerSeat).toBe('follower')
    locks.crash() // A's page is gone
    await until(() => b.getState().writerSeat === 'writer', 'the follower writes')
    b.getState().removeBlock('gym')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).not.toContain('gym')
    expect(a.getState().writerSeat).toBe('writer') // the dead page never heard
  })

  it('a tab that gets the lock while it reads as a follower keeps what it loaded as the writer', async () => {
    await profile()
    const a = await openTab()
    /* B opens as a follower, and its read of the week is slow to come back */
    let answer = () => {}
    slow.next = new Promise<void>((r) => (answer = r))
    vi.resetModules()
    const { useMew: b } = await import('../store')
    const opening = b.getState().startProfile()
    await until(() => b.getState().writerSeat === 'follower', 'B follows')
    /* meanwhile A takes the gym off the week, and then its page dies */
    a.getState().removeBlock('gym')
    await landed()
    locks.crash()
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await until(() => b.getState().hydrated, 'B loaded the week as the writer')
    /* the read from before lands now: it must not take B back to the old week */
    answer()
    await opening
    await landed()
    expect(b.getState().blocks.map((x) => x.id)).not.toContain('gym')
    b.getState().toggleComplete('review')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).not.toContain('gym')
  })
})
