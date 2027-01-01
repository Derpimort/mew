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
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord } from '../../adapters/brain/recordRender'
import type { OutboxLedger } from '../../adapters/brain/syncStore'
import { RECONCILE_EVERY_MS, STATE_DEBOUNCE_MS } from '../../domain/memorySync'
import type { Block, ChatMessage, MemoryEvent, Settings } from '../../domain/types'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { SCHEMA_VERSION } from '../../adapters/storage-port'
import { mealClassOf } from '../../domain/sustenance'
import { effectiveBrainKey } from '../../adapters/brain/sidecar'
import { aiAdapterMock, brainMock, desktopMock, fenceLost, fencePerTest } from './storeHarness'
import { memStorage } from './memStorage'

const cal = vi.hoisted(() => ({ created: 0, deleted: [] as string[], listed: 0 }))
/** hold the next storage read's answer until this settles (a slow disk);
    with `tab` set, the next read of that tab only. `importing`: hold the
    next import before it reaches storage, and say when it got there */
const slow = vi.hoisted(() => ({
  next: null as Promise<void> | null,
  tab: null as number | null,
  /** hold the next import until `until`: before it reaches storage, or
      (`after`) once it has landed there and before it answers the tab */
  importing: null as { until: Promise<void>; reached: boolean; after?: boolean } | null,
  /** hold every write of tab `tab` before it reaches storage until `until` */
  writes: null as { tab: number; until: Promise<void>; reached: boolean } | null,
  /** hold tab `tab`'s next export (the copy a put-back takes) until `until` */
  exporting: null as { tab: number; until: Promise<void>; reached: boolean } | null,
  /** the next launch read of tab `tab` fails */
  failRead: null as number | null,
  /** the next import of tab `tab` fails before it reaches storage */
  failImport: null as number | null,
  /** the next read of tab `tab`'s seat row fails (review n2r) */
  failSeatRead: null as number | null,
  /** tab `tab`'s next put-back mark removal (#303's last step) waits for
      `until`, when given, then fails as a disk that did not answer */
  failSaid: null as { tab: number; until?: Promise<void>; reached: boolean } | null,
  /** the tabs that read the put-back mark, a read each (only a put-back
      and its resume read it) */
  markReads: [] as number[],
  /** the tabs that counted their chat, a count each (PERF 10: a load says
      whether older chat waits, so neither a start nor a follower's read
      counts it) */
  chatCounts: [] as number[],
  /** the tabs whose put-back mark removal went through, one entry each */
  saids: [] as number[],
  /** after tab `tab`'s next `key` write that `when` picks has landed, and
      before the write answers the store: `run` (F3, the seat moves between
      a write landing and its answer) */
  afterWrite: null as {
    tab: number
    key: string
    when: (args: unknown[]) => boolean
    run: () => Promise<void>
  } | null,
  /** tab `tab` asks storage whether it holds the seat only once `until`
      settles (a disk slow to answer) */
  seatHolds: null as { tab: number; until: Promise<void> } | null,
  /** runs once before this tab's next write that `when` picks */
  beforeWrite: null as {
    tab: number
    key: string
    when: (args: unknown[]) => boolean
    run: () => Promise<void>
  } | null,
  /** this tab's writes fail at the disk (#291 M5: the write keeper holds them) */
  failWrites: null as number | null,
}))
/* the brain both tabs reach, and what each tab asked of it and wrote to its
   outbox ledger. A tab's ports are made as its store module loads, so they
   carry the tab's number; a ledger opens later, so each has its own count,
   in the order the tabs opened them. */
const br = vi.hoisted(() => ({
  /** the tab whose store module is loading */
  tab: 0,
  pages: new Map<string, { body: string; updatedAt: number }>(),
  stamp: 0,
  calls: [] as { tab: number; call: string }[],
  ledgers: [] as { writes: number }[],
  /** the test running now: a ledger a tab of an earlier test opens late
      (its outbox chunk lands after that test ended) is not this test's */
  test: 0,
  /** what the brain's health check answers */
  healthy: false,
  /** hold this tab's next brain call (or its next that starts with `call`)
      until `until` settles */
  hold: null as { tab: number; call?: string; until: Promise<void> } | null,
  /** hold the next read of a ledger's marks (a memory save's last step
      before its write) until `until` settles (task 111) */
  marksHold: null as { until: Promise<void>; reached: boolean } | null,
  /** the brain's clock: never twice the same instant */
  now(): number {
    return (this.stamp = Math.max(Date.now(), this.stamp + 1))
  },
}))

/* The real Dexie storage, whose next read can be held, and the outbox's own
   ledger (its own connection to the same database) with each write counted.
   Each tab has its own instances of both, as each page has: the writer seat a
   page holds lives in its storage module. A hoisted vi.mock's module outlives
   vi.resetModules, so every tab would share one; `ownStorage` registers them
   again after each reset instead. */
function ownStorage() {
  const test = br.test
  /* A tab left from an earlier test is closed in all but name: Dexie opens
     a connection the delete closed again at its next step, so it would read
     and write this test's database. Each step of its storage and its writer
     seat waits instead, as its ledger's do (below); `keep` names the ones
     that answer at once. Its seat matters most: its lock manager is the
     earlier test's, so once that test's writer finds this test's seat in the
     row and lets go of its lock, the earlier tab queued on that lock claims
     the next seat here, and this test's writer loses it mid-row (task 236) */
  const fenced = <T extends object>(steps: T, keep: string[]): T => {
    const out: Record<string, unknown> = Object.fromEntries(Object.entries(steps))
    for (const [key, step] of Object.entries(out))
      if (typeof step === 'function' && !keep.includes(key))
        out[key] = (...a: unknown[]) =>
          test === br.test ? (step as (...x: unknown[]) => unknown)(...a) : new Promise(() => {})
    return out as T
  }
  vi.doMock('../../adapters/storage', async (real) => {
    const mod = await real<typeof import('../../adapters/storage')>()
    return {
      ...mod,
      createDexieStorage: () => {
        const tab = br.tab
        /* a tab left from an earlier test puts nothing back into this
           test's database (#291 M6): the harness fences its onLost */
        const port = fenceLost(mod.createDexieStorage())
        const own = {
          ...port,
          ...Object.fromEntries(
            (
              [
                'putBlocks',
                'deleteBlocks',
                'putChat',
                'deleteChat',
                'putSettings',
                'putMemory',
                'deleteMemory',
              ] as const
            ).map((key) => [
              key,
              async (...a: unknown[]) => {
                const held = slow.writes?.tab === tab ? slow.writes : null
                if (held) {
                  held.reached = true
                  await held.until
                }
                const before = slow.beforeWrite
                if (before?.tab === tab && before.key === key && before.when(a)) {
                  slow.beforeWrite = null
                  await before.run()
                }
                if (slow.failWrites === tab) throw new Error('the disk is full')
                const out = await (port[key] as (...x: unknown[]) => Promise<unknown>)(...a)
                const after = slow.afterWrite
                if (after?.tab === tab && after.key === key && after.when(a)) {
                  slow.afterWrite = null
                  await after.run()
                }
                return out
              },
            ])
          ),
          load: async () => {
            if (slow.failRead === tab) {
              slow.failRead = null
              throw new Error('the disk did not answer')
            }
            const held = slow.tab === null || slow.tab === tab ? slow.next : null
            if (held) slow.next = slow.tab = null
            const loaded = await port.load()
            if (held) await held
            return loaded
          },
          countChat: async () => {
            slow.chatCounts.push(tab)
            return port.countChat()
          },
          putBackLanded: async () => {
            slow.markReads.push(tab)
            return port.putBackLanded?.() ?? null
          },
          putBackSaid: async (id: string) => {
            const fail = slow.failSaid?.tab === tab ? slow.failSaid : null
            if (fail) {
              slow.failSaid = null
              fail.reached = true
              if (fail.until) await fail.until
              throw new Error('the disk did not answer')
            }
            const out = await port.putBackSaid?.(id)
            slow.saids.push(tab)
            return out
          },
          exportJson: async () => {
            const held = slow.exporting?.tab === tab ? slow.exporting : null
            if (held && !held.reached) {
              held.reached = true
              await held.until
            }
            return port.exportJson()
          },
          importJson: async (...a: Parameters<typeof port.importJson>) => {
            if (slow.failImport === tab) {
              slow.failImport = null
              throw new Error('the disk did not take it')
            }
            const held = slow.importing
            if (held && !held.reached && !held.after) {
              held.reached = true
              await held.until
            }
            const out = await port.importJson(...a)
            if (held && !held.reached && held.after) {
              held.reached = true
              await held.until
            }
            return out
          },
        }
        return fenced(own, ['onLost'])
      },
      createSeatStore: () => {
        const tab = br.tab
        const seats = mod.createSeatStore()
        const own = {
          ...seats,
          read: async () => {
            if (slow.failSeatRead === tab) {
              slow.failSeatRead = null
              throw new Error('the disk did not answer')
            }
            return seats.read()
          },
          holds: async () => {
            const wait = slow.seatHolds?.tab === tab ? slow.seatHolds.until : null
            if (wait) await wait
            return seats.holds()
          },
        }
        return fenced(own, ['drop'])
      },
    }
  })
  vi.doMock('../../adapters/brain/syncStore', async (real) => {
    const mod = await real<typeof import('../../adapters/brain/syncStore')>()
    const writes = [
      'putRemoteLogs',
      'putMemory',
      'deleteMemory',
      'foldMemory',
      'mark',
      'settle',
      'retry',
      'takeDeviceId',
      'restored',
      'adopt',
      'reseed',
      'setSyncState',
      'setPutBack',
      'applyPutBack',
    ] as const
    return {
      ...mod,
      createDexieOutboxLedger: (): OutboxLedger => {
        const ledger = mod.createDexieOutboxLedger()
        const count = { writes: 0 }
        if (test === br.test) br.ledgers.push(count)
        const out: Record<string, unknown> = { ...ledger }
        for (const key of writes) {
          const write = ledger[key] as (...a: unknown[]) => Promise<void>
          out[key] = (...a: unknown[]) => {
            count.writes++
            return write.apply(ledger, a)
          }
        }
        const marks = ledger.eventMarks
        out.eventMarks = async () => {
          const hold = br.marksHold
          if (hold && !hold.reached) {
            hold.reached = true
            await hold.until
          }
          return marks.apply(ledger)
        }
        /* a tab left from an earlier test, closed in all but name, reaches
           this test's database no more: Dexie opens a connection the delete
           closed again at its next step, and a ledger row put then would
           tell this test's outbox a page already landed. Its steps wait */
        for (const [key, step] of Object.entries(out))
          if (typeof step === 'function')
            out[key] = (...a: unknown[]) =>
              test === br.test
                ? (step as (...x: unknown[]) => unknown).apply(ledger, a)
                : new Promise(() => {})
        return out as unknown as OutboxLedger
      },
    }
  })
}
/* the copies kept on the desktop's disk, a file every window reads: which
   kind each write was (a plain browser keeps them in memory, so null) */
const copies = vi.hoisted(() => [] as string[])
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  writeRestoreSnapshot: async (_json: string, which = 'restore') => {
    copies.push(which)
    return null
  },
}))
/* the toasts each tab shows: a tab's notifier is made as its store loads */
const toasts = vi.hoisted(() => [] as { tab: number; title: string }[])
vi.mock('../../adapters/notify', () => {
  const notifier = () => {
    const tab = br.tab
    return { mirror: (o: { title: string }) => toasts.push({ tab, title: o.title }) }
  }
  return { createNotifier: notifier, createBrowserNotifier: notifier }
})
/* gbrain as the pinned server keeps pages: an identical put moves nothing,
   and the feed looks a minute behind its cursor */
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: (cfg: { enabled: () => boolean }) => {
    const tab = br.tab
    const iso = (ms: number) => new Date(ms).toISOString()
    const ask = async (call: string) => {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      br.calls.push({ tab, call })
      const hold = br.hold
      if (hold?.tab !== tab || !call.startsWith(hold.call ?? '')) return
      br.hold = null
      await hold.until
    }
    return {
      ...brainMock().createGbrainHttp(),
      async putRecord(page: BrainRecordPage) {
        await ask(`put ${page.slug}`)
        if (br.pages.get(page.slug)?.body === page.body) return
        br.pages.set(page.slug, { body: page.body, updatedAt: br.now() })
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        await ask(`get ${slug}`)
        const p = br.pages.get(slug)
        return p ? { slug, body: p.body, updatedAt: iso(p.updatedAt) } : null
      },
      /* a boot reads the whole feed with the deleted pages: 'list all' */
      async listChanged(after?: string, opts?: { includeDeleted?: boolean }) {
        await ask(opts?.includeDeleted ? 'list all' : 'list')
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const pages = [...br.pages.entries()]
          .filter(([, p]) => p.updatedAt > since)
          .sort(([, x], [, y]) => x.updatedAt - y.updatedAt)
          .map(([slug, p]) => ({ slug, updatedAt: iso(p.updatedAt), deletedAt: null }))
        const last = pages.at(-1)?.updatedAt
        const cursor = !after ? (last ?? null) : !last || last < after ? after : last
        return { pages, cursor }
      },
      /* an ingest answers whether the page landed, as gbrain's does (task 147) */
      async ingest(page: BrainPage) {
        if (!cfg.enabled()) return false
        await ask(`ingest ${page.slug}`)
        return true
      },
      async health() {
        return cfg.enabled() && br.healthy
      },
      async restorePage(slug: string) {
        await ask(`restore ${slug}`)
      },
    }
  },
}))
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

/** the profile's storage itself, as no tab: a fresh module instance holds
    no writer seat, so its writes pass as they did before any tab opened */
async function storage() {
  vi.resetModules()
  ownStorage()
  const { createDexieStorage } = await import('../../adapters/storage')
  return createDexieStorage()
}
/** the profile as it stands before any tab opens */
async function profile(
  settings: Partial<Settings> = {},
  blocks: Block[] = WEEK,
  memory: MemoryEvent[] = [],
  chat: ChatMessage[] = []
) {
  const s = await storage()
  const all = { ...DEFAULT_SETTINGS, sustenance: 'off' as const, ...settings }
  await s.importJson(JSON.stringify({ blocks, captures: [], chat, memory, settings: all }))
  /* a restore keeps this device's own connections (SEC 2), so the profile's
     brain switch and address are this device's settings, put as they are */
  await s.putSettings(all)
}
const stored = async () => (await storage()).load()
/** the block rows as storage holds them, read past any seat or check */
async function rawBlockIds(): Promise<string[]> {
  const db = new Dexie('mew')
  await db.open()
  const ids = (await db.table('blocks').toArray()).map((b: { id: string }) => b.id)
  db.close()
  return ids
}
/** the seat row as another page reaches it */
async function elsewhere() {
  vi.resetModules()
  ownStorage()
  const { createSeatStore } = await import('../../adapters/storage')
  return createSeatStore()
}
/** another page takes the seat in storage, and no tab here hears of it.
    A plain connection, so no module is loaded again: a tab that imports a
    chunk later gets the instances it would in a page */
async function seatTakenElsewhere() {
  const db = new Dexie('mew')
  await db.open()
  await db.transaction('rw', db.table('kv'), async () => {
    const row = (await db.table('kv').get('writerSeat')) as { value?: { n: number } } | undefined
    await db
      .table('kv')
      .put({ key: 'writerSeat', value: { n: (row?.value?.n ?? 0) + 1, tab: 'elsewhere' } })
  })
  db.close()
}
/** the writer seat's row, as storage holds it */
async function seatRow(): Promise<unknown> {
  const db = new Dexie('mew')
  await db.open()
  const row = (await db.table('kv').get('writerSeat')) as { value?: unknown } | undefined
  db.close()
  return row?.value ?? null
}
/* ── the way back on the web lives in one tab's memory (task 77, H8) ── */

/** a row as `tab` shows it (SessionLog's LogLine: wayBackHere, a pure
    function, read from the store module the newest tab loaded). Its words
    ride the backup chunk, which a row that needs them asks for first
    (wayBackWords), as LogLine's hook does */
async function shownIn(tab: Store, msg: ChatMessage): Promise<ChatMessage> {
  const { wayBackHere, wayBackWords } = await import('../store')
  expect(await wayBackWords(), 'the backup chunk is in').toBe(true)
  return wayBackHere(msg, {
    web: true,
    restore: tab.getState().restoreSnapshot?.id ?? null,
    putBack: tab.getState().putBackSnapshot?.id ?? null,
  })
}
const chipOf = (msg: ChatMessage | undefined, prefix: string) =>
  msg?.choices?.find((c) => c.id.startsWith(prefix))
const lineWith = (chat: ChatMessage[], prefix: string) =>
  chat.findLast((m) => m.choices?.some((c) => c.id.startsWith(prefix)))
/** A restores a backup, makes a change, and puts the backup back: what it
    set aside is in A's memory, behind the put-back line's [bring it back] */
async function putBackInA(open: () => Promise<Store>) {
  await profile()
  const a = await open()
  expect(await a.getState().importData(BACKUP)).toBe('restored')
  await landed()
  /* the chat said after the restore is what the put-back sets aside with the block */
  vi.setSystemTime(at(7, 5))
  await a.getState().speak('block paperwork at 15:00 today')
  expect(a.getState().blocks.some((x) => /paperwork/i.test(x.title))).toBe(true)
  await landed()
  await tapPutBack(a)
  const ask = lineWith(a.getState().chat, 'set-aside-')!
  await a.getState().pickChoice(ask.id, chipOf(ask, 'set-aside-')!.id)
  await until(() => !!lineWith(a.getState().chat, 'bring-back-'), 'the put-back line is said')
  await landed()
  expect(
    a.getState().blocks.some((x) => /paperwork/i.test(x.title)),
    'set aside'
  ).toBe(false)
  return a
}
/** A -> B -> A: B takes the seat, then the owner taps [bring it back] in A */
async function wayBackRoundTrip(open: () => Promise<Store>) {
  const a = await putBackInA(open)
  const b = await open()
  await b.getState().takeOverHere()
  await until(() => a.getState().writerSeat === 'follower', 'A follows')
  await landed()

  /* (1) B, which holds no copy, leaves the stored row as it was */
  const kept = await stored()
  const row = lineWith(kept.chat, 'bring-back-')
  expect(chipOf(row, 'bring-back-'), 'the stored row keeps its chip').toBeDefined()
  /* (2) B shows true words and no chip; A, which holds the copy, the chip */
  const inB = await shownIn(b, lineWith(b.getState().chat, 'bring-back-')!)
  expect(inB.choices ?? [], 'B shows no chip').toEqual([])
  expect(inB.body).toContain(
    'kept in the tab where you put it back, until that tab is reloaded or closed'
  )
  expect(inB.body).not.toContain('kept until this tab is reloaded or closed')
  const inA = await shownIn(a, lineWith(a.getState().chat, 'bring-back-')!)
  expect(chipOf(inA, 'bring-back-'), 'A shows its chip').toBeDefined()
  expect(inA.body).toContain(
    'kept until this tab is reloaded or closed, and one tap brings it back'
  )

  /* (3) the owner taps it in A, which follows: the tap takes the seat, then
     brings back what was set aside */
  await a.getState().pickChoice(inA.id, chipOf(inA, 'bring-back-')!.id)
  await until(() => a.getState().writerSeat === 'writer', 'A writes again')
  await until(() => mewSaid(a.getState().chat, /^Brought back/).length === 1, 'A brought it back')
  await landed()
  const after = await stored()
  expect(
    after.blocks.some((x) => /paperwork/i.test(x.title)),
    'the block is back'
  ).toBe(true)
  expect(mewSaid(after.chat, /^Brought back/), 'said once').toHaveLength(1)
  expect(mewSaid(after.chat, /^Brought back/)[0]).toBe(
    'Brought back what the put-back set aside: 1 block and 3 chat messages.'
  )
  expect(
    after.chat.filter((m) => m.role === 'user' && m.body === 'block paperwork at 15:00 today'),
    'the chat that was set aside is back'
  ).toHaveLength(1)
  await until(() => b.getState().writerSeat === 'follower', 'B follows')
  /* the line that brought it back has its own way back, in A only */
  await until(() => !!lineWith(b.getState().chat, 'put-back-'), 'B reads the new line')
  const backInB = await shownIn(b, lineWith(b.getState().chat, 'put-back-')!)
  expect(chipOf(backInB, 'put-back-'), 'B shows no [put it back]').toBeUndefined()
  expect(backInB.body).toContain('Its way back is kept in the tab where you restored it')
  expect(
    chipOf(await shownIn(a, lineWith(a.getState().chat, 'put-back-')!), 'put-back-')
  ).toBeDefined()
}

/* tabs are numbered across the file, so a tab left from an earlier test
   never counts as one of this test's */
let opened = 0
const tabNo = new Map<Store, number>()
/** a tab opens: its own module instance of the store, over the same storage */
async function openTab(): Promise<Store> {
  vi.resetModules()
  ownStorage()
  br.tab = ++opened
  const { useMew } = await import('../store')
  tabNo.set(useMew, br.tab)
  await useMew.getState().startProfile()
  tabs.push(useMew)
  return useMew
}
/** what the stores hand to storage has landed */
const landed = () => new Promise((r) => setTimeout(r, 30))
/* up to 6 s of real time: a loaded CI runner took more than 2 s for an
   outbox's boot to land a rule (4aa5cd6, run 52770394556); what is waited
   for is still the thing checked, so the green path is as fast as before */
async function waitFor(ok: () => boolean) {
  for (let i = 0; i < 600 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
}
async function until(ok: () => boolean, what: string) {
  await waitFor(ok)
  expect(ok(), what).toBe(true)
}

/* every row may wait for real work (a chunk, an outbox's boot) under a
   loaded runner: the file's rows get room for the waits above */
vi.setConfig({ testTimeout: 20_000 })

fencePerTest()
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at(7))
  locks = fakeLocks()
  vi.stubGlobal('navigator', { ...globalThis.navigator, locks })
  cal.created = 0
  cal.deleted = []
  cal.listed = 0
  tabs = []
  br.pages.clear()
  br.calls = []
  br.ledgers = []
  br.test++
  br.healthy = false
  br.hold = null
  br.marksHold = null
  br.stamp = 0
  slow.next = slow.tab = null
  slow.importing = null
  slow.writes = null
  slow.failRead = null
  slow.failImport = null
  slow.failSeatRead = null
  slow.failSaid = null
  slow.markReads.length = 0
  slow.chatCounts.length = 0
  slow.saids.length = 0
  slow.afterWrite = null
  slow.seatHolds = null
  slow.failWrites = null
  slow.beforeWrite = null
  slow.exporting = null
  copies.length = 0
  toasts.length = 0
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

  it('a disconnect in a tab whose seat moved deletes nothing on the calendar (the chunk’s disconnect, #301)', async () => {
    await profile({
      googleClientId: 'client-test',
      calendars: [
        { id: CAL, name: 'Work', who: 'me', provider: 'google', kind: 'live', defaultTag: 'work' },
      ],
      matrix: { [CAL]: { work: 'details', private: 'hidden', health: 'hidden' } },
    })
    const a = await openTab()
    await a.getState().speak('block 1h for taxes at 2pm today')
    await a.getState().syncNow()
    await landed()
    expect(cal.created, 'A pushed its blocks: the ledger has events to delete').toBeGreaterThan(0)
    const b = await openTab()
    /* another page takes the seat in storage, and A has not heard */
    await (await elsewhere()).claim('any', 'elsewhere')
    await a.getState().disconnectCalendar(CAL)
    await landed()
    /* A follows and gives its lock back: B, queued for it, writes now */
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await landed()
    expect(cal.deleted, 'no event deleted from a tab that does not write').toEqual([])
    expect(
      b.getState().settings.calendars.map((c) => c.id),
      'the calendar stays connected'
    ).toEqual([CAL])
  })

  it('a tab whose seat moved before it heard makes no calendar write, and says nothing of it', async () => {
    await profile({
      googleClientId: 'client-test',
      calendars: [
        { id: CAL, name: 'Work', who: 'me', provider: 'google', kind: 'live', defaultTag: 'work' },
      ],
      matrix: { [CAL]: { work: 'details', private: 'hidden', health: 'hidden' } },
    })
    const a = await openTab()
    const b = await openTab()
    /* another page takes the seat in storage, and A has not heard */
    await (await elsewhere()).claim('any', 'elsewhere')
    await a.getState().syncNow()
    await landed()
    expect(cal.listed, 'A read the calendar').toBeGreaterThan(0)
    expect(cal.created, 'A created no event').toBe(0)
    /* A follows and gives its lock back: B, queued for it, writes now */
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    expect(a.getState().syncError).toBeNull()
    expect(a.getState().seatLostWrite, 'a sync is no change of the owner’s').toBe(false)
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
    /* the receipts A wrote offer "undo that", which B cannot keep: B says
       once what its undo reaches, in the chat both tabs show */
    const line =
      /This tab writes your week now\. "undo that" reaches the changes made in this tab since it took over\./
    expect(b.getState().chat.at(-1)?.body).toMatch(line)
    /* (the clock here stands still, so A's read orders it among A's own
       receipts of the same instant: in A it is somewhere, not last) */
    await until(() => a.getState().chat.some((m) => line.test(m.body)), 'A shows the line')
    expect((await stored()).chat.filter((m) => line.test(m.body))).toHaveLength(1)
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

  /* PERF 10: more chat than the start's window (200 rows), a day before */
  const pastTheWindow = Array.from({ length: 205 }, (_, i): ChatMessage => ({
    id: `line-${i}`,
    role: 'user',
    body: `line ${i}`,
    ts: Date.parse('2026-06-09T09:00:00') + i * 1000,
  }))

  it("PERF 10: the writer's start counts none of the chat, and says older chat waits", async () => {
    await profile({}, WEEK, [], pastTheWindow)
    const a = await openTab()
    expect(a.getState().writerSeat).toBe('writer')
    expect(slow.chatCounts.filter((t) => t === tabNo.get(a))).toEqual([])
    expect(a.getState().chatHasEarlier).toBe(true)
  })

  it("PERF 10: a follower's read counts none of the chat, and says older chat waits", async () => {
    await profile({}, WEEK, [], pastTheWindow)
    const a = await openTab()
    const b = await openTab()
    expect(b.getState().writerSeat, 'SPEC: B follows').toBe('follower')
    /* the writer's change: the follower reads storage again */
    slow.chatCounts.length = 0
    a.getState().toggleComplete('review')
    await landed()
    await until(
      () => b.getState().blocks.find((x) => x.id === 'review')?.status === 'done',
      "the follower shows the writer's change"
    )
    expect(slow.chatCounts.filter((t) => t === tabNo.get(b))).toEqual([])
    expect(b.getState().chatHasEarlier).toBe(true)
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

  it('a tab that takes the seat acts on nothing until its launch read lands', async () => {
    await profile({ briefMin: 8 * 60 + 30 })
    const a = await openTab()
    const b = await openTab()
    /* the morning brief is due, and B takes the seat with a slow launch read */
    vi.setSystemTime(at(9))
    let answer = () => {}
    slow.tab = tabNo.get(b)!
    slow.next = new Promise<void>((r) => (answer = r))
    const taking = b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    /* B's pages are still a follower's, and its clock ticks */
    expect(b.getState().writerSeat).toBe('follower')
    b.getState().tick()
    await landed()
    const briefs = async () =>
      (await stored()).chat.filter((m) => m.nudgeType === 'morning-brief').length
    expect(await briefs()).toBe(0)
    /* the read lands: B writes, and its next tick gives the one brief */
    answer()
    await taking
    expect(b.getState().writerSeat).toBe('writer')
    for (let i = 0; i < 2; i++) {
      b.getState().tick()
      await landed()
    }
    expect(await briefs()).toBe(1)
  })

  it('a tab whose seat moves on while its launch read is out stays a follower', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    /* B takes the seat, its launch read is slow, and A takes it back */
    let answer = () => {}
    slow.tab = tabNo.get(b)!
    slow.next = new Promise<void>((r) => (answer = r))
    const taking = b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await a.getState().takeOverHere()
    expect(a.getState().writerSeat).toBe('writer')
    /* A takes the review off the week, and B's follower read shows it */
    a.getState().removeBlock('review')
    await until(
      () => !b.getState().blocks.some((x) => x.id === 'review'),
      "B's follower read shows A's change"
    )
    /* B's read lands late: B stays the follower it is now, and shows
       nothing older than its follower read (H9: no writer's start runs) */
    answer()
    await taking
    await landed()
    expect(b.getState().writerSeat).toBe('follower')
    expect(b.getState().blocks.map((x) => x.id)).not.toContain('review')
    b.getState().tick()
    a.getState().removeBlock('gym')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).not.toContain('gym')
  })

  it('a tab that gets the lock while it reads as a follower keeps what it loaded as the writer', async () => {
    await profile()
    const a = await openTab()
    /* B opens as a follower, and its read of the week is slow to come back */
    let answer = () => {}
    slow.next = new Promise<void>((r) => (answer = r))
    vi.resetModules()
    ownStorage()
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

  it("a follower's read heals nothing: a corrupt row stays for the writer's own read", async () => {
    await profile()
    await openTab()
    /* a row in storage goes bad (no day) while A writes */
    const db = new Dexie('mew')
    await db.open()
    await db.table('blocks').put({ id: 'broken', title: 'no day' })
    db.close()
    /* B opens as a follower: its read shows the table empty, and clears nothing */
    const b = await openTab()
    expect(b.getState().writerSeat).toBe('follower')
    await landed()
    expect((await rawBlockIds()).sort()).toEqual(['broken', 'gym', 'report', 'review'])
  })

  it('a tab writes nothing while its claim at launch is out: the profile stands (n1)', async () => {
    await profile({ mewName: 'Pip' })
    vi.resetModules()
    ownStorage()
    br.tab = ++opened
    const { useMew: a } = await import('../store')
    tabNo.set(a, br.tab)
    tabs.push(a)
    const opening = a.getState().startProfile()
    /* before the claim settles, a write from the page that has read nothing
       yet: the settings it holds are the defaults */
    a.getState().updateSettings({ themeMode: 'white' })
    await opening
    await landed()
    const kept = await stored()
    expect(kept.settings?.mewName, "the profile's settings stand").toBe('Pip')
    expect(kept.settings?.themeMode).not.toBe('white')
    expect(a.getState().settings.mewName, 'the launch read shows them').toBe('Pip')
  })

  it('a tab that takes the seat writes nothing it queued before its launch read lands', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    /* B claims the seat; its read of the week is slow to come back */
    let answer = () => {}
    slow.tab = tabNo.get(b)!
    slow.next = new Promise<void>((r) => (answer = r))
    const taking = b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    /* what B's old page does meanwhile (a tap, a drag, its clock) lands nowhere */
    b.getState().toggleComplete('review')
    b.getState().dragMove('gym', DAY, 20 * 60)
    b.getState().tick()
    await landed()
    const before = (await stored()).blocks
    expect(before.find((x) => x.id === 'review')?.status).toBe('open')
    expect(before.find((x) => x.id === 'gym')?.startMin).toBe(18 * 60)
    /* the read lands: B shows the week as storage holds it, and writes */
    answer()
    await taking
    expect(b.getState().blocks.find((x) => x.id === 'review')?.status).toBe('open')
    b.getState().toggleComplete('review')
    await landed()
    expect((await stored()).blocks.find((x) => x.id === 'review')?.status).toBe('done')
  })

  it('a write that meets a moved seat lands nowhere: the tab follows, reads again, and says so', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    /* another page takes the seat in storage, and A has not heard (a frozen
       page whose lock was taken, a seat row cleared under it) */
    await (await elsewhere()).claim('any', 'elsewhere')
    a.getState().toggleComplete('review')
    await landed()
    expect((await stored()).blocks.find((x) => x.id === 'review')?.status).toBe('open')
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    expect(a.getState().seatLostWrite).toBe(true)
    await until(
      () => a.getState().blocks.find((x) => x.id === 'review')?.status === 'open',
      'A shows the week as storage holds it'
    )
    /* A gave its lock back: B writes the profile now */
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    b.getState().removeBlock('gym')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).not.toContain('gym')
    /* the owner takes the profile back in A: its line goes with the seat */
    await a.getState().takeOverHere()
    expect(a.getState().writerSeat).toBe('writer')
    expect(a.getState().seatLostWrite).toBe(false)
  })
})

describe('two-tabs: the line follows the write that was refused (M2, H11)', () => {
  /* the owner's tap, or a pass (the brief at its time), in A; its writes
     come back refused before A hears of the move, or after */
  const owner = (a: Store) => a.getState().toggleComplete('review')
  const pass = (a: Store) => {
    vi.setSystemTime(at(9))
    a.getState().tick()
  }
  it.each([
    ['the owner’s tap', 'before A hears', true, owner],
    ['the owner’s tap', 'after A heard', true, owner],
    ['a pass (the brief)', 'before A hears', false, pass],
    ['a pass (the brief)', 'after A heard', false, pass],
  ] as const)('%s refused %s: the lost-change line shows: %s', async (_w, when, line, write) => {
    await profile({ briefMin: 8 * 60 + 30 })
    const a = await openTab()
    const b = await openTab()
    if (when === 'before A hears') {
      await (await elsewhere()).claim('any', 'elsewhere')
      write(a)
    } else {
      /* A's writes wait on the disk; meanwhile B takes the seat and A hears */
      let answer = () => {}
      slow.writes = {
        tab: tabNo.get(a)!,
        until: new Promise<void>((r) => (answer = r)),
        reached: false,
      }
      write(a)
      await until(() => slow.writes?.reached === true, "A's write waits on the disk")
      await b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      answer()
    }
    await landed()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    const kept = await stored()
    expect(kept.blocks.find((x) => x.id === 'review')?.status, 'nothing of A landed').toBe('open')
    /* (B, the writer now, may say the brief itself) */
    expect(kept.chat.filter((m) => m.nudgeType === 'morning-brief').length).toBeLessThanOrEqual(1)
    expect(a.getState().seatLostWrite).toBe(line)
  })
})

describe('two-tabs: a take-over whose launch read fails (M1), and the line it leaves', () => {
  it('the launch read fails during "use MEW here": the tab is not shown as the writer, writes nothing, and a tap reads again', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    slow.failRead = tabNo.get(b)!
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    expect(b.getState().writerSeat, 'B is not shown as the writer').toBe('follower')
    expect(b.getState().seatReadFailed, "B's line says its week did not read").toBe(true)
    b.getState().toggleComplete('review')
    await landed()
    expect((await stored()).blocks.find((x) => x.id === 'review')?.status).toBe('open')
    /* the tap reads again, and B writes */
    await b.getState().takeOverHere()
    expect(b.getState().writerSeat).toBe('writer')
    expect(b.getState().seatReadFailed).toBe(false)
    b.getState().toggleComplete('review')
    await landed()
    expect((await stored()).blocks.find((x) => x.id === 'review')?.status).toBe('done')
  })

  it('swaps back and forth leave one take-over line until the owner writes past it', async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    const line = (chat: ChatMessage[]) =>
      chat.filter((m) => /^This tab writes your week now/.test(m.body))
    /* (the clock moves a minute a step: a frozen one ties the chat's order) */
    let minute = 0
    for (const [to, from] of [
      [b, a],
      [a, b],
      [b, a],
    ] as const) {
      vi.setSystemTime(at(7, ++minute))
      /* a nudge lands between swaps: MEW's, not the owner's */
      await (
        await storage()
      ).putChat([{ id: `nudge-${minute}`, role: 'nudge', body: 'Gym is next.', ts: Date.now() }])
      vi.setSystemTime(at(7, ++minute))
      await to.getState().takeOverHere()
      await until(() => from.getState().writerSeat === 'follower', 'the other follows')
      await landed()
    }
    expect(line((await stored()).chat)).toHaveLength(1)
    expect((await stored()).chat.at(-1)?.body).toMatch(/^This tab writes your week now/)
    /* the owner writes past it: the next take-over says it again, below */
    vi.setSystemTime(at(7, ++minute))
    await b.getState().speak('hello')
    await landed()
    vi.setSystemTime(at(7, minute + 1))
    await a.getState().takeOverHere()
    await until(() => b.getState().writerSeat === 'follower', 'B follows')
    await landed()
    expect(line((await stored()).chat)).toHaveLength(2)
  })
})

/* Task 240: a tab that follows and cannot read storage says so, with the
   words and the tap of a take-over whose launch read fails (M1), and leaves
   nothing unhandled. Its next read that lands takes the line away. */
describe('two-tabs: a following tab whose read fails says so (task 240)', () => {
  /** what was rejected with no one to hear it while the row ran */
  const unhandled: unknown[] = []
  const heard = (reason: unknown) => void unhandled.push(reason)
  beforeEach(() => {
    unhandled.length = 0
    process.on('unhandledRejection', heard)
  })
  afterEach(() => {
    process.off('unhandledRejection', heard)
  })
  /** A writes, B takes the seat, and A's read as it follows fails */
  async function unreadInA() {
    await profile()
    const a = await openTab()
    const b = await openTab()
    slow.failRead = tabNo.get(a)!
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    /* (no wait after it: the writer's own line, written as it takes the
       seat, has A read again 400 ms on, which takes A's line away) */
    await until(() => slow.failRead === null, "A's read as it follows was tried")
    return { a, b }
  }

  it('the line says the week did not read, nothing is left unhandled, and its tap reads the week here', async () => {
    const { a } = await unreadInA()
    expect(a.getState().seatReadFailed, "A's line says its week did not read").toBe(true)
    expect(unhandled, 'no rejection is left unhandled').toEqual([])
    /* the line's tap: "use MEW here" reads it, as the writer */
    await a.getState().takeOverHere()
    expect(a.getState().writerSeat, 'A writes').toBe('writer')
    expect(a.getState().seatReadFailed, 'the line goes').toBe(false)
  })

  it("the next read that lands takes the line away: the writer's change shows", async () => {
    const { a, b } = await unreadInA()
    expect(a.getState().seatReadFailed, "A's line says its week did not read").toBe(true)
    b.getState().toggleComplete('review')
    await until(
      () => a.getState().blocks.find((x) => x.id === 'review')?.status === 'done',
      "A reads the writer's change"
    )
    expect(a.getState().seatReadFailed, 'the line goes').toBe(false)
    expect(unhandled, 'no rejection is left unhandled').toEqual([])
  })

  it('a tab that opens as a follower and cannot read: its start settles, the open-failed line lifts the curtain, and its tap reads the week here', async () => {
    await profile()
    await openTab()
    slow.failRead = opened + 1 // the launch read of the tab that opens next
    let thrown: unknown = null
    const b = await openTab().catch((err: unknown) => {
      thrown = err
      return null
    })
    expect(thrown, "B's start settles: its failed read is said, not thrown").toBeNull()
    const tab = b!
    expect(tab.getState().writerSeat, 'B follows').toBe('follower')
    expect(tab.getState().hydrated, 'no week on screen yet').toBe(false)
    expect(tab.getState().openFailed, 'the open-failed line shows, not the curtain').toBe(true)
    expect(
      tab.getState().seatReadFailed,
      "its tap reads the week the seat's way (App: a failed seat read takes it over)"
    ).toBe(true)
    expect(unhandled, 'no rejection is left unhandled').toEqual([])
    /* "try again now" (App: a tab whose seat read failed takes it over) */
    await tab.getState().takeOverHere()
    expect(tab.getState().writerSeat, 'B writes').toBe('writer')
    expect(tab.getState().hydrated, 'the week is on screen').toBe(true)
    expect(tab.getState().openFailed, 'the open-failed line goes').toBe(false)
  })
})

/* ── where Web Locks are missing (a plain-http page, an older browser) ── */

/** BroadcastChannel among this file's tabs, as a browser has it; a frozen
    page hears nothing until it thaws, as a real one */
function fakeChannels() {
  const open = new Set<FakeChannel>()
  const frozen = new Set<number>()
  let held: { tab: number; deliver: () => void }[] = []
  class FakeChannel {
    onmessage: ((e: MessageEvent) => void) | null = null
    /** the tab whose store opened it */
    readonly tab = br.tab
    readonly name: string
    constructor(name: string) {
      this.name = name
      open.add(this)
    }
    postMessage(data: unknown) {
      for (const to of open) {
        if (to === this || to.name !== this.name) continue
        const deliver = () => open.has(to) && to.onmessage?.({ data } as MessageEvent)
        setTimeout(() => (frozen.has(to.tab) ? held.push({ tab: to.tab, deliver }) : deliver()))
      }
    }
    close() {
      open.delete(this)
    }
  }
  return {
    FakeChannel,
    freeze: (tab: number) => frozen.add(tab),
    thaw(tab: number) {
      frozen.delete(tab)
      const mine = held.filter((h) => h.tab === tab)
      held = held.filter((h) => h.tab !== tab)
      for (const h of mine) h.deliver()
    },
  }
}

describe('two-tabs: where Web Locks are missing, the seat row decides', () => {
  let channels: ReturnType<typeof fakeChannels>
  /** each tab's own window, for its pagehide */
  const windows = new Map<Store, EventTarget>()
  async function openFallbackTab(): Promise<Store> {
    const win = new EventTarget()
    vi.stubGlobal('window', win)
    const tab = await openTab()
    windows.set(tab, win)
    return tab
  }
  /** the page closes: the browser fires its pagehide */
  const close = (tab: Store) =>
    windows.get(tab)!.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }))

  beforeEach(() => {
    channels = fakeChannels()
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks: undefined })
    vi.stubGlobal('BroadcastChannel', channels.FakeChannel)
    windows.clear()
  })

  it('H8 without Web Locks: A -> B -> A, the tab that holds the copy brings it back; B shows true words and no chip', async () => {
    await wayBackRoundTrip(openFallbackTab)
  }, 15_000)

  it("a writer that missed the hand-over writes nothing: the other tab's settings stand (F3)", async () => {
    await profile({ briefMin: 8 * 60 + 30 })
    const a = await openFallbackTab()
    const b = await openFallbackTab()
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['writer', 'follower'])
    /* A's page freezes; the owner taps "use MEW here" in B, which A does not hear */
    channels.freeze(tabNo.get(a)!)
    await b.getState().takeOverHere()
    expect(b.getState().writerSeat).toBe('writer')
    b.getState().updateSettings({ dismissedEvents: [`${CAL}:evt-b`] })
    b.getState().toggleComplete('report')
    await landed()
    /* A wakes before the news reaches it: its clock fires the brief (which
       burns its key in settings) and the owner's old page takes a tap */
    vi.setSystemTime(at(9))
    a.getState().tick()
    a.getState().toggleComplete('review')
    await landed()
    const kept = await stored()
    expect(kept.settings!.dismissedEvents).toEqual([`${CAL}:evt-b`])
    expect(kept.blocks.find((x) => x.id === 'report')?.status).toBe('done')
    expect(kept.blocks.find((x) => x.id === 'review')?.status).toBe('open')
    expect(kept.chat.filter((m) => m.nudgeType === 'morning-brief')).toHaveLength(0)
    /* A follows, reads the week again, and says its change is not in it */
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    expect(a.getState().seatLostWrite).toBe(true)
    await until(
      () => a.getState().blocks.find((x) => x.id === 'report')?.status === 'done',
      "A shows B's week"
    )
    /* the hand-over reaches A at last, and changes nothing */
    channels.thaw(tabNo.get(a)!)
    await landed()
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['follower', 'writer'])
  })

  it("a woken stale writer's nudge pass notifies nothing; the writer's brief shows once", async () => {
    await profile({ briefMin: 8 * 60 + 30 })
    const a = await openFallbackTab()
    const b = await openFallbackTab()
    channels.freeze(tabNo.get(a)!)
    await b.getState().takeOverHere()
    expect(b.getState().writerSeat).toBe('writer')
    toasts.length = 0
    /* A wakes before the news reaches it, at the brief's time */
    vi.setSystemTime(at(9))
    a.getState().tick()
    await landed()
    expect(toasts.filter((t) => t.tab === tabNo.get(a))).toEqual([])
    b.getState().tick()
    await landed()
    expect(toasts.map((t) => `${t.tab === tabNo.get(b) ? 'B' : 'A'} ${t.title}`)).toEqual([
      'B mew — morning brief',
    ])
  })

  it("after the writer's goodbye, of two followers one writes, and the brief comes once (F2)", async () => {
    await profile({ briefMin: 8 * 60 + 30 })
    const a = await openFallbackTab()
    const b = await openFallbackTab()
    const c = await openFallbackTab()
    expect([a, b, c].map((t) => t.getState().writerSeat)).toEqual([
      'writer',
      'follower',
      'follower',
    ])
    /* the brief is due, and the writer closes before its tick */
    vi.setSystemTime(at(9))
    close(a)
    await until(() => [b, c].some((t) => t.getState().writerSeat === 'writer'), 'a follower writes')
    for (let i = 0; i < 3; i++) {
      b.getState().tick()
      c.getState().tick()
      await landed()
    }
    expect([b, c].filter((t) => t.getState().writerSeat === 'writer')).toHaveLength(1)
    const chat = (await stored()).chat
    expect(chat.filter((m) => m.nudgeType === 'morning-brief')).toHaveLength(1)
  })

  it('a writer that goes quiet keeps the seat: the follower waits for "use MEW here"', async () => {
    await profile()
    const a = await openFallbackTab()
    const b = await openFallbackTab()
    channels.freeze(tabNo.get(a)!)
    await new Promise((r) => setTimeout(r, 600)) // past one listen window (500 ms)
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['writer', 'follower'])
    b.getState().removeBlock('gym')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).toContain('gym')
  })

  /* review n2r: the seat row did not read at launch. Before, claimSeat threw
     and startProfile hydrated with no seat and no check on its writes */
  it('the seat read fails at launch: the tab writes nothing and follows, and writes once a look again proves its seat (n2r)', async () => {
    await profile()
    slow.failSeatRead = opened + 1
    const a = await openFallbackTab()
    /* it takes no seat it cannot prove: it follows, with its line */
    expect(a.getState().writerSeat).toBe('follower')
    a.getState().toggleComplete('report')
    await landed()
    expect((await stored()).blocks.find((x) => x.id === 'report')?.status).toBe('open')
    /* it looks again, and storage answers */
    await until(() => a.getState().writerSeat === 'writer', 'A writes')
    a.getState().toggleComplete('report')
    await landed()
    expect((await stored()).blocks.find((x) => x.id === 'report')?.status).toBe('done')
  })

  it('the seat read fails at launch: a tab opened after it is the one writer (n2r)', async () => {
    await profile()
    slow.failSeatRead = opened + 1
    const a = await openFallbackTab()
    const b = await openFallbackTab()
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['follower', 'writer'])
    await new Promise((r) => setTimeout(r, 1200)) // past A's look again (500 ms, then 500)
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['follower', 'writer'])
    a.getState().removeBlock('gym')
    b.getState().toggleComplete('review')
    await landed()
    const kept = (await stored()).blocks
    expect(kept.map((x) => x.id)).toContain('gym')
    expect(kept.find((x) => x.id === 'review')?.status).toBe('done')
  })

  it('a seat start that throws leaves no unchecked writer: the tab claims on the seat row alone (n2r)', async () => {
    await profile()
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new Error('no channel here')
        }
      }
    )
    const a = await openFallbackTab()
    expect(a.getState().writerSeat).toBe('writer')
    /* another page claims, and A has no channel to hear it on */
    await seatTakenElsewhere()
    a.getState().removeBlock('gym')
    await landed()
    expect((await stored()).blocks.map((x) => x.id)).toContain('gym')
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    expect(a.getState().seatLostWrite).toBe(true)
  })
})

/* ── with brain records on (MEMORY S4-S6) ───────────────────────────── */

const BRAIN_ON = {
  brainEnabled: true,
  brainUrl: 'http://brain.example.test:3131',
  brainRecords: true,
} as Partial<Settings>
/* standing rules told before today */
const rule = (match: string, value: string, hour: number): MemoryEvent => ({
  id: `pref-${match}`,
  ts: new Date(2026, 5, 9, hour).getTime(),
  kind: 'preference',
  dayKey: '2026-06-09',
  pref: { kind: 'time-default', match, value, stated: '' },
})
const GYM_RULE = rule('gym', 'starts 07:00', 18)
/** what a tab asked of the brain, from the `from`th call on */
const asked = (tab: Store, from = 0) =>
  br.calls
    .slice(from)
    .filter((c) => c.tab === tabNo.get(tab))
    .map((c) => c.call)
/** the gym rule a tab plans with: its newest */
const gymRule = (tab: Store) =>
  tab
    .getState()
    .memory.filter((e) => e.kind === 'preference' && e.pref?.match === 'gym')
    .at(-1)?.pref?.value
/** the owner changes a page in the brain by hand */
function editOnBrain(slug: string, from: string, to: string) {
  const page = br.pages.get(slug)!
  br.pages.set(slug, { body: page.body.replaceAll(from, to), updatedAt: br.now() })
}
const ruleSlug = () => [...br.pages.keys()].find((slug) => slug.startsWith('pref/'))

/** The brain MEW moved into, and a profile with records on. The outbox's
    tick is a five-minute interval, faked here. */
async function recordsOn(memory: MemoryEvent[]) {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(at(7))
  const meta = renderRecord({
    rec: 'meta',
    format: RECORD_V,
    brainId: 'brain-one',
    migratedAt: Date.now(),
  })
  br.pages.set(META_SLUG, { body: meta.body, updatedAt: br.now() })
  await profile(BRAIN_ON, WEEK, memory)
}
/** A writes with records on: its outbox boots, and lands the rule on the
    brain. */
async function writerWithRule() {
  await recordsOn([GYM_RULE])
  const a = await openTab()
  await until(() => ruleSlug() !== undefined, "A's outbox landed the rule on the brain")
  await landed()
  /* the one ledger open is A's */
  expect(br.ledgers).toHaveLength(1)
  return { a, aLedger: br.ledgers[0], slug: ruleSlug()! }
}

describe('two-tabs: with brain records on, one tab keeps the brain', () => {
  it("a tab that lost the seat runs no brain outbox, and the writer takes the brain's change", async () => {
    vi.stubGlobal('window', new EventTarget())
    const { a, aLedger, slug } = await writerWithRule()
    const b = await openTab()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await until(() => asked(b).includes('list all'), "B's outbox booted")
    await landed()
    const from = br.calls.length
    const aWrites = aLedger.writes

    /* taps left in A log a completion, and turn a rule away and back (a
       memory row written, then removed); the owner changes the rule in the
       brain; five minutes on, each outbox's tick comes, and A's window gets
       the focus */
    a.getState().toggleComplete('review')
    a.getState().forgetRule('deep work')
    a.getState().reEnableRule('deep work')
    editOnBrain(slug, 'starts 07:00', 'starts 08:00')
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    window.dispatchEvent(new Event('focus'))
    await until(() => gymRule(b) === 'starts 08:00', "the writer took the brain's change")
    await landed()

    expect(asked(a, from), 'A asks nothing of the brain').toEqual([])
    expect(aLedger.writes - aWrites, 'A writes nothing to the ledger').toBe(0)
    /* A shows the change, read from storage */
    await until(() => gymRule(a) === 'starts 08:00', 'A shows the change')

    /* A takes the seat back: its outbox boots again, and B's stands still */
    const back = br.calls.length
    await a.getState().takeOverHere()
    await until(() => asked(a, back).includes('list all'), "A's outbox booted again")
    await landed()
    const after = br.calls.length
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    await landed()
    expect(asked(a, after)).toContain('list')
    expect(asked(b, after), 'B asks nothing of the brain').toEqual([])
  })

  it('a brain round in flight when the seat moves stops at its next step', async () => {
    const { a, aLedger, slug } = await writerWithRule()
    const b = await openTab()
    editOnBrain(slug, 'starts 07:00', 'starts 08:00')
    /* A's five-minute round starts, and the brain is slow with its first answer */
    let answer = () => {}
    br.hold = { tab: tabNo.get(a)!, until: new Promise<void>((r) => (answer = r)) }
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    await until(() => br.hold === null, "A's round waits on the brain")
    /* meanwhile B takes the seat, and its boot takes the change */
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await until(() => gymRule(b) === 'starts 08:00', "B took the brain's change")
    await landed()
    const from = br.calls.length
    const aWrites = aLedger.writes

    answer()
    await landed()
    expect(asked(a, from), 'A asks nothing more of the brain').toEqual([])
    expect(aLedger.writes - aWrites, 'A writes nothing to the ledger').toBe(0)
  })

  it('a send in flight when the seat moves is the last one that tab makes', async () => {
    await recordsOn([GYM_RULE, rule('swim', 'starts 06:00', 19)])
    /* A's boot sends both rules, and the brain is slow with the first */
    let answer = () => {}
    br.hold = { tab: opened + 1, call: 'put', until: new Promise<void>((r) => (answer = r)) }
    const a = await openTab()
    await until(() => br.hold === null, "A's first send waits on the brain")
    const b = await openTab()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    const from = br.calls.length
    answer()
    await landed()
    expect(asked(a, from), 'A sends nothing more').toEqual([])
    /* the writer sends both */
    await until(
      () => [...br.pages.keys()].filter((slug) => slug.startsWith('pref/')).length === 2,
      'both rules landed'
    )
  })

  it('a page whose mark landed before the seat moved is not sent from that tab: the writer sends it (H5)', async () => {
    const { a, aLedger } = await writerWithRule()
    const b = await openTab()
    /* in A the owner moves the gym to nine: the rule and its mark land */
    const before = aLedger.writes
    a.getState().saveStandingPref({
      kind: 'time-default',
      match: 'gym',
      value: 'starts 09:00',
      stated: '',
    })
    await until(() => aLedger.writes > before, "A's mark landed")
    await landed()
    /* another page takes the seat in storage, and A has not heard; A's
       outbox comes to the page after its wait */
    await seatTakenElsewhere()
    const from = br.calls.length
    /* (the outbox's wait is a real timer here, and the page is due by the
       clock, which stands still unless moved) */
    vi.setSystemTime(Date.now() + STATE_DEBOUNCE_MS)
    await waitFor(() => a.getState().writerSeat === 'follower')
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    expect(
      asked(a, from).filter((call) => call.startsWith('put')),
      'A sends nothing to the brain'
    ).toEqual([])
    /* B, queued for the lock, writes now, and its outbox sends the page */
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await waitFor(() => brainRules().includes('gym starts 09:00'))
    await until(() => brainRules().includes('gym starts 09:00'), 'the writer sent it')
  }, 15_000)

  it('a tap in a tab whose seat moved before it heard sends no event to the brain (H5)', async () => {
    const { a } = await writerWithRule()
    await openTab()
    await seatTakenElsewhere()
    const from = br.calls.length
    /* the owner marks the review done in A: an event the brain would take */
    a.getState().toggleComplete('review')
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await landed()
    expect(asked(a, from), 'A sends nothing to the brain').toEqual([])
  })

  it("a stale tab's page that lands after the writer's: the next reconcile keeps the writer's rule", async () => {
    await recordsOn([GYM_RULE])
    /* A's boot sends the rule, and the brain is slow to take it */
    let answer = () => {}
    br.hold = { tab: opened + 1, call: 'put', until: new Promise<void>((r) => (answer = r)) }
    const a = await openTab()
    await until(() => br.hold === null, "A's send waits on the brain")
    const b = await openTab()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    /* in B the owner moves the gym to nine, and B's outbox sends it */
    b.getState().saveStandingPref({
      kind: 'time-default',
      match: 'gym',
      value: 'starts 09:00',
      stated: '',
    })
    await until(() => brainRules().includes('gym starts 09:00'), "B's page landed")
    /* A's page from before lands only now, over B's */
    answer()
    await landed()
    expect(brainRules(), "A's late page is on the brain").toEqual(['gym starts 07:00'])
    /* B's next reconcile */
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    await until(() => brainRules().includes('gym starts 09:00'), 'the writer puts its rule back')
    await landed()
    expect(gymRule(b)).toBe('starts 09:00')
    expect((await stored()).memory.filter((e) => e.pref?.match === 'gym').at(-1)?.pref?.value).toBe(
      'starts 09:00'
    )
  })

  it('a tab that takes the seat starts its brain outbox on what its launch read', async () => {
    const { a, slug } = await writerWithRule()
    const b = await openTab()
    /* the owner changes the rule in the brain while B follows */
    editOnBrain(slug, 'starts 07:00', 'starts 08:00')
    /* B takes the seat, and its launch read is slow to come back */
    let answer = () => {}
    slow.tab = tabNo.get(b)!
    slow.next = new Promise<void>((r) => (answer = r))
    const taking = b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await landed()
    answer()
    await taking
    await until(() => gymRule(b) === 'starts 08:00', "B took the brain's change")
    expect(
      b.getState().chat.filter((m) => m.role === 'mew' && /^From your brain/.test(m.body))
    ).toHaveLength(1)
  })

  /* task 271: a tab that starts to follow waits for the owner's outbox save.
     In time, the row meets the seat and no loss line is needed; past the
     bound, task 111's settled claims stand: the late row meets the moved
     seat, and the following tab's owner line says it is not in the week. */
  it('"use MEW here" waits for an owner\'s memory save on its way, and the row meets the seat', async () => {
    vi.stubGlobal('window', new EventTarget())
    const { a } = await writerWithRule()
    /* the owner ticks a block done in A: its save waits at its read of the
       ledger's marks, its last step before its write */
    let answer = () => {}
    br.marksHold = { until: new Promise<void>((r) => (answer = r)), reached: false }
    a.getState().toggleComplete('review')
    const row = a.getState().memory.findLast((e) => e.kind === 'completed')!
    await until(() => br.marksHold?.reached === true, "A's save waits at its read")

    const b = await openTab()
    const taking = b.getState().takeOverHere()
    await landed()
    expect(a.getState().writerSeat, 'the seat waits for the outbox save').not.toBe('follower')
    expect(a.getState().seatLostWrite, 'SPEC: A has said nothing yet').toBe(false)

    answer()
    await taking
    await landed()
    const kept = await stored()
    expect(
      kept.memory.map((e) => e.id),
      'the row landed before the hand-over'
    ).toContain(row.id)
    expect(a.getState().writerSeat).toBe('follower')
    expect(a.getState().seatLostWrite, 'the save landed, so A says nothing of a loss').toBe(false)
  })

  it("an owner's memory save past the hand-over's bound meets the seat, and the tab says so (task 111)", async () => {
    vi.stubGlobal('window', new EventTarget())
    const { a } = await writerWithRule()
    let answer = () => {}
    br.marksHold = { until: new Promise<void>((r) => (answer = r)), reached: false }
    a.getState().toggleComplete('review')
    const row = a.getState().memory.findLast((e) => e.kind === 'completed')!
    await until(() => br.marksHold?.reached === true, "A's save waits at its read")

    const b = await openTab()
    const taking = b.getState().takeOverHere()
    await new Promise((r) => setTimeout(r, 3_100))
    await taking
    await landed()
    expect(a.getState().writerSeat, 'the bound lets the seat move').toBe('follower')
    expect(a.getState().seatLostWrite, 'SPEC: A has said nothing yet').toBe(false)

    answer()
    await landed()
    const kept = await stored()
    expect(
      kept.memory.map((e) => e.id),
      'SPEC: the row is not in the week'
    ).not.toContain(row.id)
    expect(a.getState().seatLostWrite, "the owner's tick did not land: A says so").toBe(true)
  }, 15_000)
})

/* ── a restore and its way back are the writer's (H8, H9, H6) ─────────── */

/** a backup from another week: an older report, the gym at eight, and piano */
const BACKUP = JSON.stringify({
  blocks: [block('old-report', 'Old report', 9 * 60)],
  captures: [],
  chat: [],
  memory: [rule('gym', 'starts 08:00', 12), rule('piano', 'starts 18:00', 13)],
})
/** the rules the brain holds: "gym starts 07:00", or "piano retired" */
function brainRules(): string[] {
  return [...br.pages.entries()]
    .filter(([slug]) => slug.startsWith('pref/'))
    .map(([, p]) => parseRecord(p.body) as { status?: string; key?: string; event?: MemoryEvent })
    .map((r) =>
      r.status === 'active'
        ? `${r.event?.pref?.match} ${r.event?.pref?.value}`
        : `${r.key?.split(':').at(-1)} ${r.status}`
    )
    .sort()
}
const mewSaid = (chat: ChatMessage[], re: RegExp) =>
  chat.filter((m) => m.role === 'mew' && re.test(m.body)).map((m) => m.body)
const putBackChip = (chat: ChatMessage[]) =>
  chat.filter((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
/** the put-back the brain's ledger has under way, read past any seat */
async function putBackUnderWay(): Promise<unknown> {
  const db = new Dexie('mew')
  await db.open()
  const row = (await db.table('kv').get('brainPutBack')) as { value?: unknown } | undefined
  db.close()
  return row?.value ?? null
}
/** The minutes a put-back step's wait sets (putBackWaits), each one's run
    in the order set, whatever the minute then runs (task 141 changes that).
    Found by who sets them, so a test waits for them, never for a time. */
function putBackMinutes() {
  const realTimeout = globalThis.setTimeout
  const set: (() => void)[] = []
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    run: () => void,
    ms?: number,
    ...rest: unknown[]
  ) => {
    if (ms === 60_000 && /\bputBackWaits\b/.test(new Error().stack ?? '')) set.push(run)
    return realTimeout(run, ms, ...rest)
  }) as typeof setTimeout)
  return { minutes: () => [...set], restore: () => spy.mockRestore() }
}
/** the put-back whose import landed and whose line is still owed (task
    118's mark), read past any seat */
async function putBackMark(): Promise<unknown> {
  const db = new Dexie('mew')
  await db.open()
  const row = (await db.table('kv').get('putBackLanded')) as { value?: unknown } | undefined
  db.close()
  return row?.value ?? null
}
/** A restores the backup with records on, and its outbox lands the
    backup's rules on the brain */
async function restoredInA() {
  const { a, aLedger } = await writerWithRule()
  expect(await a.getState().importData(BACKUP)).toBe('restored')
  await until(
    () => brainRules().includes('piano starts 18:00'),
    "the backup's rules landed on the brain"
  )
  await landed()
  expect(putBackChip(a.getState().chat)).toHaveLength(1)
  return { a, aLedger }
}
/** the owner taps "put it back" in `tab` */
function tapPutBack(tab: Store) {
  const msg = putBackChip(tab.getState().chat).at(-1)!
  const chip = msg.choices!.find((c) => c.id.startsWith('put-back-'))!
  return tab.getState().pickChoice(msg.id, chip.id)
}
/** the next import waits on the disk until the answer (`after`: once it
    has landed, before the tab hears it did) */
function holdImport(after = false) {
  let answer = () => {}
  slow.importing = { until: new Promise<void>((r) => (answer = r)), reached: false, after }
  return { reached: () => slow.importing?.reached === true, answer: () => answer() }
}

describe('two-tabs: a restore and its way back are the writer’s', () => {
  it("the seat moves before the import: no 'Restored' line, no chip, the ledger untouched, one line names the other tab", async () => {
    const { a, aLedger } = await writerWithRule()
    const b = await openTab()
    const aWrites = aLedger.writes
    /* the owner restores a backup in A, and the disk is slow to take it */
    const disk = holdImport()
    const restoring = a.getState().importData(BACKUP)
    await until(disk.reached, "A's import waits on the disk")
    /* the owner says "use MEW here" in B before it lands */
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    disk.answer()
    const outcome = await restoring
    await landed()

    expect(mewSaid(a.getState().chat, /^Restored/), 'A says nothing of a restore').toEqual([])
    expect(putBackChip(a.getState().chat), 'A offers no way back').toEqual([])
    expect(a.getState().restoreWait, 'no "waits for its way back" row (PERF 6 G1)').toBeNull()
    const kept = await stored()
    expect(mewSaid(kept.chat, /^Restored/)).toEqual([])
    expect(putBackChip(kept.chat)).toEqual([])
    expect(kept.blocks.map((x) => x.id).sort(), 'nothing was restored').toEqual([
      'gym',
      'report',
      'review',
    ])
    expect(aLedger.writes - aWrites, 'A makes no ledger call').toBe(0)
    expect(a.getState().restoreSnapshot, 'A keeps no way back to a restore').toBeNull()
    /* the one line: the change is not in the week, the other tab writes it */
    expect(a.getState().seatLostWrite).toBe(true)
    expect(outcome).toBe('not-here')
  })

  /* task 151 × 77: the restore stops the brain's passes before its import
     (quiesce). A seat move that cuts it, before the import lands or after,
     lets them go in that tab, so a take-over back finds its rounds running */
  for (const after of [false, true])
    it(`a restore the seat cuts ${after ? 'after' : 'before'} its import lands lets A's brain rounds go: A takes the seat back, and they run`, async () => {
      const { a } = await writerWithRule()
      const b = await openTab()
      const disk = holdImport(after)
      const restoring = a.getState().importData(BACKUP)
      await until(disk.reached, "A's import waits on the disk")
      await b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      disk.answer()
      await restoring
      await landed()

      const back = br.calls.length
      await a.getState().takeOverHere()
      await until(() => asked(a, back).includes('list all'), "A's outbox booted again")
      await landed()
      const from = br.calls.length
      await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
      await landed()
      expect(asked(a, from), "A's five-minute round runs").toContain('list')
    })

  it('"use MEW here" waits for the restore in flight in the writer: it lands whole and is said once', async () => {
    const { a } = await writerWithRule()
    const b = await openTab()
    const disk = holdImport()
    const restoring = a.getState().importData(BACKUP)
    await until(disk.reached, "A's import waits on the disk")
    /* the owner taps "use MEW here" in B while A's restore is under way */
    const taking = b.getState().takeOverHere()
    await landed()
    expect(b.getState().writerSeat, 'the seat waits for the restore').toBe('follower')
    disk.answer()
    expect(await restoring).toBe('restored')
    await taking
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['follower', 'writer'])
    const kept = await stored()
    expect(kept.blocks.map((x) => x.id)).toEqual(['old-report'])
    expect(mewSaid(kept.chat, /^Restored/)).toHaveLength(1)
    expect(a.getState().seatLostWrite).toBe(false)
    expect(mewSaid(b.getState().chat, /^Restored/)).toHaveLength(1)
    /* on the web the way back is a copy in A's memory (S6b): B, which holds
       none, shows no chip, and leaves the stored row as it is (H8) */
    const rows = putBackChip(b.getState().chat)
    expect(rows, 'the stored row keeps its chip').toHaveLength(1)
    expect(chipOf(await shownIn(b, rows[0]), 'put-back-'), 'B shows none').toBeUndefined()
    expect(chipOf(await shownIn(a, rows[0]), 'put-back-'), 'A shows it').toBeDefined()
  })

  it('a put-back the seat cuts before its import is set aside whole: the restore stands, on the brain too', async () => {
    const { a, aLedger } = await restoredInA()
    const b = await openTab()
    const disk = holdImport()
    const tapping = tapPutBack(a)
    await until(disk.reached, "A's put-back waits on the disk")
    const aWrites = aLedger.writes
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    disk.answer()
    await tapping
    await landed()
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    await landed()

    expect(aLedger.writes - aWrites, 'A makes no ledger call after the cut').toBe(0)
    expect(mewSaid(a.getState().chat, /^Put back/), 'A says nothing of a put-back').toEqual([])
    expect(mewSaid(b.getState().chat, /^Put back/)).toEqual([])
    const kept = await stored()
    expect(mewSaid(kept.chat, /^Put back/)).toEqual([])
    /* the restore stands, whole: the week, the ledger, the brain */
    expect(kept.blocks.map((x) => x.id)).toEqual(['old-report'])
    expect(await putBackUnderWay(), 'the new writer set the plan aside').toBeNull()
    expect(brainRules()).toEqual(['gym starts 08:00', 'piano starts 18:00'])
    expect(a.getState().seatLostWrite).toBe(true)
  })

  it('a put-back the seat cuts while it takes its copy keeps none: the file every window reads is left as it is', async () => {
    const { a } = await restoredInA()
    const b = await openTab()
    /* the owner taps "put it back" in A, and the disk is slow with the copy */
    let answer = () => {}
    slow.exporting = {
      tab: tabNo.get(a)!,
      until: new Promise<void>((r) => (answer = r)),
      reached: false,
    }
    const tapping = tapPutBack(a)
    await until(() => slow.exporting?.reached === true, "A's copy waits on the disk")
    const kept = copies.length
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    answer()
    await tapping
    await landed()

    expect(copies.slice(kept), 'A keeps no copy').toEqual([])
    expect(mewSaid(a.getState().chat, /^Put back/), 'A says nothing of a put-back').toEqual([])
    /* the restore stands */
    expect((await stored()).blocks.map((x) => x.id)).toEqual(['old-report'])
    expect(a.getState().seatLostWrite, "the owner's tap did not land: A says so").toBe(true)
  })

  it('a put-back the seat cuts after its import is finished by the new writer, said once, and the brain gets its marks', async () => {
    const { a } = await restoredInA()
    const b = await openTab()
    /* A's import lands, and its read after it is slow to come back */
    let answer = () => {}
    slow.tab = tabNo.get(a)!
    slow.next = new Promise<void>((r) => (answer = r))
    const tapping = tapPutBack(a)
    await until(() => slow.next === null, "A's read after the import waits on the disk")
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    answer()
    await tapping
    await landed()
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    await landed()

    const kept = await stored()
    expect(kept.blocks.map((x) => x.id).sort()).toEqual(['gym', 'report', 'review'])
    expect(await putBackUnderWay(), 'the new writer finished it').toBeNull()
    expect(brainRules()).toEqual(['gym starts 07:00', 'piano retired'])
    expect(mewSaid(kept.chat, /^Put back/), 'said once, by the writer').toHaveLength(1)
    await until(
      () => mewSaid(a.getState().chat, /^Put back/).length === 1,
      'A shows the one line, read from storage'
    )
    expect(a.getState().seatLostWrite, 'nothing of the owner’s was lost').toBe(false)
  })

  /* M1 (review 8222370942, ruling 08:27): the seat moves after the import
     has landed and before the tab looks. The ask promised a copy of what the
     put-back set aside "until this tab is reloaded or closed": it stays */
  /* task 151 × 77: a put-back's plan stops the brain's passes (planPutBack).
     One the seat cuts is the new writer's to finish, and its tab's passes
     go, so a take-over back finds its rounds running */
  for (const after of [false, true])
    it(`a put-back the seat cuts ${after ? 'after' : 'before'} its import lands lets A's brain rounds go: A takes the seat back, and they run`, async () => {
      const { a } = await restoredInA()
      const b = await openTab()
      const disk = holdImport(after)
      const tapping = tapPutBack(a)
      await until(disk.reached, "A's put-back waits on the disk")
      await b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      disk.answer()
      await tapping
      await landed()

      const back = br.calls.length
      await a.getState().takeOverHere()
      await until(() => asked(a, back).includes('list all'), "A's outbox booted again")
      await landed()
      const from = br.calls.length
      await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
      await landed()
      expect(asked(a, from), "A's five-minute round runs").toContain('list')
    })

  it('a put-back the seat cuts after its import landed keeps the copy it said it kept', async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    vi.setSystemTime(at(7, 5))
    await a.getState().speak('block paperwork at 15:00 today')
    await landed()
    await tapPutBack(a)
    const ask = lineWith(a.getState().chat, 'set-aside-')!
    const b = await openTab()
    const landing = holdImport(true)
    const confirming = a.getState().pickChoice(ask.id, chipOf(ask, 'set-aside-')!.id)
    await until(landing.reached, "A's import has landed, and A has not looked at the seat yet")
    const copy = a.getState().putBackSnapshot
    expect(copy, 'A kept a copy of what it set aside').not.toBeNull()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    landing.answer()
    await confirming
    await landed()
    expect(a.getState().putBackSnapshot, 'the copy MEW said it kept is never reset').toEqual(copy)
    expect(copy!.json, 'it holds what was set aside').toMatch(/paperwork/i)
  })

  it('a put-back whose import the seat refused keeps no copy: nothing was set aside', async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    vi.setSystemTime(at(7, 5))
    await a.getState().speak('block paperwork at 15:00 today')
    await landed()
    await tapPutBack(a)
    const ask = lineWith(a.getState().chat, 'set-aside-')!
    const b = await openTab()
    const importing = holdImport()
    const confirming = a.getState().pickChoice(ask.id, chipOf(ask, 'set-aside-')!.id)
    await until(importing.reached, "A's import waits on the disk, before storage")
    expect(a.getState().putBackSnapshot, 'A took its copy first').not.toBeNull()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    importing.answer()
    await confirming
    await landed()
    expect(a.getState().putBackSnapshot, 'the copy from before the tap').toBeNull()
    expect(
      (await stored()).blocks.some((x) => /paperwork/i.test(x.title)),
      'the week the put-back would have set aside stays'
    ).toBe(true)
  })

  /* #303's minute: a step of a put-back that waits is tried again a minute
     later. Only the writer says so and tries (H9, ruling 4703) */
  it("a put-back step that waits is tried again by the writer only: the old writer's minute does nothing", async () => {
    const { a } = await restoredInA()
    const b = await openTab()
    const { minutes, restore } = putBackMinutes()
    try {
      /* A's import lands and its line is said; the mark's last step waits */
      slow.failSaid = { tab: tabNo.get(a)!, reached: false }
      await tapPutBack(a)
      await until(() => minutes().length === 1, "A's try in a minute")
      expect(mewSaid(a.getState().chat, /step waiting/)).toHaveLength(1)
      /* B takes the seat before the minute, and its own last step waits */
      slow.failSaid = { tab: tabNo.get(b)!, reached: false }
      await b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      await until(() => minutes().length === 2, "B's try in a minute")
      expect(await putBackMark()).not.toBeNull()
      /* A's minute comes: a tab that no longer writes does nothing, and
         does not look for a put-back */
      const [aMinute, bMinute] = minutes()
      const aReads = () => slow.markReads.filter((t) => t === tabNo.get(a)).length
      const looked = aReads()
      aMinute()
      await landed()
      expect(aReads(), 'A did not look').toBe(looked)
      expect(await putBackMark(), 'A finished nothing').not.toBeNull()
      expect(minutes(), 'A tries no more').toHaveLength(2)
      /* B's minute: the writer finishes it */
      bMinute()
      await until(() => slow.saids.includes(tabNo.get(b)!), "B's last step went through")
      await landed()
      expect(slow.saids, 'only B finished a step').toEqual([tabNo.get(b)!])
      expect(await putBackMark(), 'B finished it').toBeNull()
      const kept = await stored()
      expect(mewSaid(kept.chat, /^Put back/), 'said once').toHaveLength(1)
      expect(mewSaid(kept.chat, /step waiting/), 'the wait said once').toHaveLength(1)
      expect(kept.blocks.map((x) => x.id).sort()).toEqual(['gym', 'report', 'review'])
    } finally {
      restore()
    }
  })

  it('a put-back step that fails after the seat moved is the new writer’s: no line, no try in a minute', async () => {
    const { a } = await restoredInA()
    const b = await openTab()
    const { minutes, restore } = putBackMinutes()
    try {
      let fail = () => {}
      slow.failSaid = {
        tab: tabNo.get(a)!,
        until: new Promise<void>((r) => (fail = r)),
        reached: false,
      }
      const tapping = tapPutBack(a)
      await until(() => slow.failSaid === null, "A's last step is out")
      await b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      fail()
      await tapping
      /* B's start finishes the step that waited */
      await until(() => slow.saids.includes(tabNo.get(b)!), "B's start finished the step")
      await landed()
      expect(mewSaid(a.getState().chat, /step waiting/), 'A says nothing of it').toEqual([])
      expect(minutes(), 'A tries nothing in a minute').toEqual([])
      expect(await putBackMark(), "B's start finished it").toBeNull()
      expect(mewSaid((await stored()).chat, /^Put back/)).toHaveLength(1)
    } finally {
      restore()
    }
  })

  it('two web tabs: a put-back under way in A, B opens: A finishes and the brain gets its marks', async () => {
    const { a } = await restoredInA()
    const disk = holdImport()
    const tapping = tapPutBack(a)
    await until(disk.reached, "A's put-back waits on the disk")
    /* a second tab opens meanwhile: it holds no copy of A's snapshot */
    const b = await openTab()
    expect(b.getState().writerSeat).toBe('follower')
    await landed()
    disk.answer()
    await tapping
    await landed()
    await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS)
    await landed()

    expect(mewSaid(a.getState().chat, /^Put back/)).toHaveLength(1)
    const kept = await stored()
    expect(kept.blocks.map((x) => x.id).sort()).toEqual(['gym', 'report', 'review'])
    expect(await putBackUnderWay()).toBeNull()
    expect(brainRules()).toEqual(['gym starts 07:00', 'piano retired'])
  })
})

/* ── what the brain is sent goes from the seat (task 77 × task 108, F3) ──
   An event is claimed before it goes, so it goes once. A debrief leaves the
   owed list once its write has landed (task 147), so a seat move between
   the two sends it once more: never zero. */

describe('two-tabs: what the brain is sent goes from the seat: an event once, a debrief never zero', () => {
  it("the seat moves after A's first brain write lands, before it answers A, then A takes it back: the debrief and the event go once each, and the mark is not past the last event sent", async () => {
    const brainUrl = BRAIN_ON.brainUrl!
    const key = effectiveBrainKey({ brainEnabled: true, brainUrl })
    /* an evening debrief owed from the day before, and a done event under
       the backfill's mark (no mark yet) */
    const evTs = at(6).getTime()
    const done: MemoryEvent = {
      id: 'done-review',
      ts: evTs,
      kind: 'completed',
      dayKey: DAY,
      title: 'Review',
      tag: 'work',
      startMin: 6 * 60,
      endMin: 6 * 60 + 30,
      plannedMin: 30,
    }
    await profile(
      {
        brainEnabled: true,
        brainUrl,
        brainRecords: false,
        brainDebriefOwed: [{ key, day: '2026-06-09', body: 'a steady day' }],
      },
      WEEK,
      [done]
    )
    br.healthy = true
    /* A's first brain write lands (the event's claim, or the debrief
       leaving the owed list), and then, before it answers A, another
       page takes the seat in storage; A's own seat reads wait for that
       (a disk slow to answer), so the move is between the claim and the send
       whatever the send asks first */
    const aTab = opened + 1
    let moved = () => {}
    slow.seatHolds = { tab: aTab, until: new Promise<void>((r) => (moved = r)) }
    slow.afterWrite = {
      tab: aTab,
      key: 'putSettings',
      when: ([written]) => {
        const st = written as Settings
        return !st.brainDebriefOwed?.length || (st.brainBackfillAt?.[key] ?? 0) > 0
      },
      run: async () => {
        await seatTakenElsewhere()
        moved()
      },
    }
    const a = await openTab()
    await until(() => slow.afterWrite === null, "A's first claim landed, and the seat moved")
    await landed()
    /* A hears of the move at its next write (a tap), if a send has not
       told it already, and takes the seat back: it holds the lock, and no
       other tab waits for it, so it claims again and reads storage */
    a.getState().removeBlock('gym')
    let row: unknown = null
    await waitFor(() => {
      void seatRow().then((r) => (row = r))
      return (row as { tab?: string } | null)?.tab !== 'elsewhere' && row !== null
    })
    expect((row as { tab?: string }).tab, 'A took the seat back').not.toBe('elsewhere')
    await until(() => a.getState().writerSeat === 'writer', 'A writes again')
    const sent = (prefix: string) =>
      br.calls.filter((c) => c.call.startsWith(`ingest ${prefix}`)).map((c) => c.call)
    await until(
      () => sent('week/2026-06-09').length > 0 && sent('task/').length > 0,
      'the debrief and the event reached the brain'
    )
    await landed()
    await landed()

    expect(sent('week/2026-06-09'), 'the debrief went once').toHaveLength(1)
    expect(sent('task/'), 'the event went once').toHaveLength(1)
    const kept = (await stored()).settings!
    expect(kept.brainDebriefOwed ?? [], 'nothing is owed').toEqual([])
    expect(kept.brainBackfillAt?.[key], 'the mark is at the last event sent').toBe(evTs)
  })

  it('the seat moves between a debrief landing and its leaving the owed list: it stays owed, and the tab that writes sends it once more (task 147: never zero)', async () => {
    const brainUrl = BRAIN_ON.brainUrl!
    const key = effectiveBrainKey({ brainEnabled: true, brainUrl })
    await profile({
      brainEnabled: true,
      brainUrl,
      brainRecords: false,
      brainDebriefOwed: [{ key, day: '2026-06-09', body: 'a steady day' }],
    })
    br.healthy = true
    /* the debrief's write lands (the send asked the seat, and A held it);
       the seat moves just before its removal from the owed list is written,
       so that write finds the seat another page's */
    const aTab = opened + 1
    slow.beforeWrite = {
      tab: aTab,
      key: 'putSettings',
      when: ([written]) => !(written as Settings).brainDebriefOwed?.length,
      run: seatTakenElsewhere,
    }
    const a = await openTab()
    await until(() => slow.beforeWrite === null, 'the seat moved under the removal')
    await landed()
    const sent = () => br.calls.filter((c) => c.call.startsWith('ingest week/2026-06-09'))
    /* A heard it from the refusal; it holds the lock and no other tab waits,
       so it claims again and reads storage: the story is still owed there,
       so it goes once more, from the tab that writes, and then leaves */
    await until(() => a.getState().writerSeat === 'writer', 'A writes again')
    await until(() => sent().length > 1, 'the debrief went once more')
    await landed()
    await landed()
    /* one page of the profile writes here (the other seat is storage's
       alone), so both sends are A's: twice at the cut, never zero */
    expect(sent()).toHaveLength(2)
    expect(new Set(sent().map((c) => c.tab)).size).toBe(1)
    expect((await stored()).settings!.brainDebriefOwed ?? []).toEqual([])
  })
})

describe('two-tabs: on the web, a way back is offered in the tab that holds its copy (H8)', () => {
  it('A -> B -> A: the stored row keeps its chip, B shows true words and no chip, and A’s tap brings back the block and the chat', async () => {
    await wayBackRoundTrip(openTab)
  }, 15_000)

  it("a following tab's tap on its Restored line's [put it back] takes the seat, then the put-back answers (5826)", async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    const b = await openTab()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await landed()
    const inA = await shownIn(a, lineWith(a.getState().chat, 'put-back-')!)
    /* the take-over starts a start's resume of a put-back; the tap is its
       own once that has run, so it answers */
    await a.getState().pickChoice(inA.id, chipOf(inA, 'put-back-')!.id)
    expect(a.getState().writerSeat).toBe('writer')
    /* nothing of the owner's changed since the restore (the seat's lines are
       no change), so it puts back at once */
    await until(() => mewSaid(a.getState().chat, /^Put back: /).length === 1, 'A put it back')
    await landed()
    expect(mewSaid((await stored()).chat, /^Put back: /), 'said once').toHaveLength(1)
  })

  /* task 197 (review m1): a later restore made in a tab that holds no copy.
     A web tab cannot tell another open tab that holds it from a copy that
     went with a reload, so the line says where it was kept and what this
     tab offers: its own way back */
  it('task 197: a restore in a tab that holds no copy of the earlier way back says where it was kept, and offers its own', async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    const b = await openTab()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await landed()
    const other = JSON.stringify({
      blocks: [block('other-plan', 'Other plan', 11 * 60)],
      captures: [],
      chat: [],
      memory: [],
    })
    expect(await b.getState().importData(other)).toBe('restored')
    await landed()
    const line = lineWith((await stored()).chat, 'put-back-')!
    expect(line.body).toContain(
      ' The earlier restore\'s way back was kept in the tab where you made it; here, "put it back" brings back what you had just before this restore.'
    )
    expect(line.choices!.map((c) => [c.id, c.label])).toEqual([
      [`put-back-${b.getState().restoreSnapshot!.id}`, 'put it back'],
    ])
  })

  it('typed "bring it back" in the tab that holds the copy acts as its chip, and takes the seat first', async () => {
    const a = await putBackInA(openTab)
    const b = await openTab()
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    await landed()
    /* typed in B, which holds no copy, it is no pick of A's chip: B says
       where the copy is */
    await b.getState().speak('bring it back')
    await landed()
    expect(mewSaid((await stored()).chat, /^Brought back/)).toEqual([])
    expect(b.getState().chat.at(-2)?.body).toBe('bring it back')
    expect(b.getState().chat.at(-1)?.body).toBe(
      'What the put-back set aside is kept in the tab where you put it back, until that tab is reloaded or closed: one tap there brings it back.'
    )
    /* typed in A. Task 97 (N6): B's line and its answer came after the
       put-back, so A names them and asks once more; typed again, it is the
       ask's chip */
    await a.getState().speak('bring it back')
    await until(() => a.getState().writerSeat === 'writer', 'A writes again')
    await until(() => /^Bringing it back/.test(a.getState().chat.at(-1)?.body ?? ''), 'A asks')
    expect(a.getState().chat.at(-1)?.body).toBe(
      'Bringing it back sets aside what changed here since the put-back: 2 chat messages. I keep a copy of that first, until this tab is reloaded or closed, and one tap puts it back.'
    )
    expect(mewSaid(a.getState().chat, /^Brought back/)).toEqual([])
    await a.getState().speak('bring it back')
    await until(() => mewSaid(a.getState().chat, /^Brought back/).length === 1, 'A brought it back')
    await landed()
    expect((await stored()).blocks.some((x) => /paperwork/i.test(x.title))).toBe(true)
    /* the line that brought it back has its own way back, in A's memory:
       typed in B, it is said where that is */
    await until(() => !!lineWith(b.getState().chat, 'put-back-'), 'B reads the new line')
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows again')
    await b.getState().speak('undo the restore')
    await landed()
    expect(b.getState().chat.at(-1)?.body).toBe(
      'The way back from that restore is kept in the tab where you restored it, until that tab is reloaded or closed: one tap there puts it back.'
    )
    expect(a.getState().restoreSnapshot, 'A still holds it').not.toBeNull()
  }, 15_000)
})

/* ── a copy cleared under the app (#291 M6) meets the seat (task 77) ── */

/** a site-data clear: every connection closes under the app, and the
    database is deleted (as storage-reopen.test.ts clears it) */
async function clearUnderTheApp() {
  const open = (Dexie as unknown as { connections: Dexie[] }).connections
    .filter((c) => c.name === 'mew' && c.isOpen())
    .map((c) => c.backendDB())
  for (const idb of open) idb.close()
  for (const idb of open) idb.onclose?.call(idb, new Event('close'))
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}
describe('two-tabs: a copy cleared under the app (#291 M6)', () => {
  it('the writer keeps its seat and puts its screen back; the follower puts back nothing and says nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await profile()
    const a = await openTab()
    const b = await openTab()
    await landed()
    const seat = await seatRow()
    const said = b.getState().chat.length
    await clearUnderTheApp()
    let ids: string[] = []
    for (let i = 0; i < 200 && ids.length < WEEK.length; i++) {
      await new Promise((r) => setTimeout(r, 10))
      ids = await rawBlockIds().catch(() => [])
    }
    expect(ids.sort(), 'A put the week back').toEqual(WEEK.map((x) => x.id).sort())
    await landed()
    expect([a.getState().writerSeat, b.getState().writerSeat]).toEqual(['writer', 'follower'])
    expect(await seatRow(), "the seat is A's, as it was").toEqual(seat)
    expect(mewSaid(a.getState().chat, /cleared while MEW was open/)).toHaveLength(1)
    expect(
      b
        .getState()
        .chat.slice(said)
        .filter((m) => m.role !== 'user')
    ).toEqual([])
    /* A writes on, and B reads it */
    a.getState().removeBlock('gym')
    await landed()
    expect(await rawBlockIds()).not.toContain('gym')
    expect(a.getState().writerSeat).toBe('writer')
    await until(() => !b.getState().blocks.some((x) => x.id === 'gym'), 'B reads the change')
    warn.mockRestore()
  }, 15_000)
})

describe('two-tabs: a write the disk turned away (#291 M5) meets the seat', () => {
  it('a tab that follows lets go of what its keeper held: it never lands over the writer, and its line says the change is not in the week', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await profile()
    const a = await openTab()
    const b = await openTab()
    await landed()
    /* A's change meets a full disk: the keeper holds it for a retry */
    slow.failWrites = tabNo.get(a)!
    a.getState().removeBlock('gym')
    await landed()
    expect(await rawBlockIds()).toContain('gym')
    expect(a.getState().seatLostWrite).toBe(false)
    /* B takes the seat; the disk answers again */
    slow.failWrites = null
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    expect(a.getState().seatLostWrite, "A's line says its change is not in the week").toBe(true)
    /* the keeper's first retry (1 s) would come here: nothing lands from A */
    await new Promise((r) => setTimeout(r, 1_300))
    await landed()
    expect(await rawBlockIds()).toContain('gym')
    expect(a.getState().blocks.map((x) => x.id)).toContain('gym')
    warn.mockRestore()
  }, 15_000)
})

/* ── task 139 x task 77: a close's journal is the writer's ─────────────

   A close writes what is still on its way to localStorage, which every tab
   of the browser shares, and the next start lays it before the week is read
   (closeReplay.ts). With one writer per profile, the tab that lays it is
   the one that takes the seat, through its own launch read; a tab that
   follows lays and drops nothing of it; and a journal written by a tab
   whose seat had moved holds writes the seat refused, so it is let go. Each
   tab has its own window events (pagehide, storage), as a page has. */
describe("two-tabs: a close's journal is laid by the writer (task 139)", () => {
  const JOURNAL = 'mew-close-journal'
  let ls: ReturnType<typeof memStorage>
  const pages = new Map<Store, EventTarget>()
  /** a tab opens with its own window events */
  async function openPage(): Promise<Store> {
    const page = new EventTarget()
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
    const tab = await openTab()
    pages.set(tab, page)
    return tab
  }
  /** the page goes with its edit still on its way: pagehide writes the
      journal; the browser frees the page's lock */
  function closePage(tab: Store) {
    pages.get(tab)!.dispatchEvent(new Event('pagehide'))
    locks.crash()
  }
  /** `tab` marks the review done, and the write never lands */
  async function editOnItsWay(tab: Store) {
    slow.writes = { tab: tabNo.get(tab)!, until: new Promise(() => {}), reached: false }
    tab.getState().toggleComplete('review')
    await until(() => !!slow.writes?.reached, 'the write is on its way')
  }
  const reviewIn = (blocks: Block[]) => blocks.find((x) => x.id === 'review')?.status
  /** the review's row in the journal waiting, if one waits with it */
  const journaled = () =>
    (
      JSON.parse(ls.getItem(JOURNAL) ?? 'null') as {
        rows?: { blocks?: Record<string, Block | null> }
      } | null
    )?.rows?.blocks?.review
  const seatNo = async () => ((await seatRow()) as { n?: number } | null)?.n
  beforeEach(() => {
    ls = memStorage()
    vi.stubGlobal('localStorage', ls)
    pages.clear()
  })

  it('the tab that takes the seat lays the journal through its launch read: the edit is in storage', async () => {
    await profile()
    const a = await openPage()
    const b = await openPage()
    expect(b.getState().writerSeat).toBe('follower')
    await editOnItsWay(a)
    closePage(a)
    expect(journaled(), 'the close wrote its journal').toMatchObject({ status: 'done' })
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await landed()
    expect(reviewIn((await stored()).blocks), 'in storage').toBe('done')
    expect(reviewIn(b.getState().blocks), "on B's screen").toBe('done')
    expect(ls.getItem(JOURNAL), 'laid, it goes').toBeNull()
  })

  it("a follower's own write, refused, leaves the journal whole for the writer", async () => {
    await profile()
    const b = await openPage() // B writes first, and hears closes from then on
    const a = await openPage()
    await a.getState().takeOverHere()
    await until(() => b.getState().writerSeat === 'follower', 'B follows')
    await editOnItsWay(a)
    pages.get(a)!.dispatchEvent(new Event('pagehide'))
    /* B hears the journal, as another tab hears a localStorage write */
    pages
      .get(b)!
      .dispatchEvent(
        Object.assign(new Event('storage'), { key: JOURNAL, newValue: ls.getItem(JOURNAL) })
      )
    /* the owner taps the same row in B, which follows: refused */
    b.getState().toggleComplete('review')
    await landed()
    expect(journaled(), "B's refused write leaves the row in the journal").toMatchObject({
      status: 'done',
    })
    locks.crash() // A's page is gone
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await landed()
    expect(reviewIn((await stored()).blocks)).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })

  it('the seat moves while the journal is laid: the journal stays whole, and the next writer lays it', async () => {
    await profile()
    const a = await openPage()
    const b = await openPage()
    const c = await openPage()
    await editOnItsWay(a)
    /* B's first write of the journal waits until C has taken the seat; C's
       writes (its launch read lays the journal) wait until the test lets
       them go. Not C's next read: the journal's other rows land from B at
       once, and C, still following, reads them first */
    let letC = () => {}
    slow.beforeWrite = {
      tab: tabNo.get(b)!,
      key: 'putBlocks',
      when: () => true,
      run: async () => {
        slow.writes = {
          tab: tabNo.get(c)!,
          until: new Promise<void>((r) => (letC = r)),
          reached: false,
        }
        void c.getState().takeOverHere()
        for (let i = 0; i < 600 && (await seatNo()) !== 3; i++)
          await new Promise((r) => setTimeout(r, 10))
      },
    }
    closePage(a)
    for (let i = 0; i < 600 && (await seatNo()) !== 3; i++)
      await new Promise((r) => setTimeout(r, 10))
    /* B's write meets C's seat, and its lay ends */
    await new Promise((r) => setTimeout(r, 200))
    expect(b.getState().writerSeat, 'B follows').toBe('follower')
    expect(reviewIn((await stored()).blocks), "B's refused write is not in storage").toBe('open')
    expect(journaled(), 'the journal stays for the writer').toMatchObject({ status: 'done' })
    letC()
    await until(() => c.getState().writerSeat === 'writer', 'C writes')
    await landed()
    expect(reviewIn((await stored()).blocks)).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  }, 20_000)

  /* review r3-m1: the writer at a newer seat closed with an edit on its way,
     and then a tab that has not heard of that seat closes with its own. The
     newer seat's journal stays as it is (the stale tab writes nothing), and
     the next writer lays it */
  it("a stale tab's close leaves a newer seat's journal: the next writer lays the newer seat's edit", async () => {
    await profile()
    const a = await openPage()
    const b = await openPage()
    await editOnItsWay(a)
    await seatTakenElsewhere() // seat 2; A has not heard
    /* the writer at seat 2 closed with the gym on its way, done */
    const gymDone = { ...WEEK.find((x) => x.id === 'gym')!, status: 'done' }
    ls.setItem(
      JOURNAL,
      JSON.stringify({ v: SCHEMA_VERSION, rows: { blocks: { gym: gymDone } }, seat: 2 })
    )
    closePage(a)
    expect(journaled(), "the stale tab's row is not in the journal").toBeUndefined()
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await landed()
    const kept = (await stored()).blocks
    expect(kept.find((x) => x.id === 'gym')?.status, "seat 2's edit is laid").toBe('done')
    expect(reviewIn(kept), "the stale tab's refused edit stays out").toBe('open')
    expect(ls.getItem(JOURNAL), 'laid, it goes').toBeNull()
  })

  it('a journal its tab wrote after the seat moved is let go: what the seat refused stays out of the week', async () => {
    await profile()
    const a = await openPage()
    const b = await openPage()
    await editOnItsWay(a)
    await seatTakenElsewhere() // A has not heard
    closePage(a)
    await until(() => b.getState().writerSeat === 'writer', 'B writes')
    await landed()
    expect(reviewIn((await stored()).blocks)).toBe('open')
    expect(reviewIn(b.getState().blocks)).toBe('open')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })
})

/* PERF 25 (task 204): the tool executors ride their own chunk. A line sent
   before it is in waits for it inside its turn, and a tap that runs an
   executor waits for it before it acts. A tab whose seat moves while it
   waits acts on nothing once the chunk lands (cutBySeat, as a restore does):
   the page says its change is not in the week, and the week is the one the
   new writer reads. */
describe("two-tabs: a line or a tap waiting for the executors' chunk when the seat moves (PERF 25)", () => {
  /** the chunk for two tabs: A's start fails, so A is cold; B's start loads
      it as usual; once armed, each ask waits at the gate until `open()` */
  function chunkForTwo() {
    let starts = 0
    let armed = false
    let waiting = 0
    let open: () => void = () => {}
    const gate = new Promise<void>((done) => (open = done))
    vi.doMock('../executors', async (importOriginal) => {
      if (!armed) {
        if (++starts === 1) throw new Error('chunk load failed')
        return importOriginal()
      }
      waiting++
      await gate
      return importOriginal()
    })
    return {
      arm: () => (armed = true),
      waiting: () => waiting,
      open: () => open(),
    }
  }
  const HAND_OFF: ChatMessage = {
    id: 'hand-off',
    role: 'nudge',
    nudgeType: 'delegate',
    body: 'the billing thread has been with you a while — hand it to Sam?',
    ts: at(7).getTime(),
    actions: [
      { id: 'capture', label: 'capture it', kind: 'primary' },
      { id: 'later', label: 'later', kind: 'secondary' },
    ],
    payload: { label: 'billing', personLabel: 'Sam' },
  }

  it('a line: the turn acts on nothing once the chunk lands; the follower shows the week as storage holds it, and says the change is not in it', async () => {
    const chunk = chunkForTwo()
    try {
      await profile()
      const a = await openTab()
      const b = await openTab()
      chunk.arm()
      const paperwork = (s: Store) => s.getState().blocks.some((x) => /paperwork/i.test(x.title))
      const turn = a.getState().speak('block paperwork at 15:00 today')
      await until(() => chunk.waiting() === 1, "A's line asks for the chunk")
      expect(paperwork(a)).toBe(false)
      /* the owner says "use MEW here" in B while A's line waits */
      const taking = b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      chunk.open()
      await turn
      await taking
      await landed()
      expect(b.getState().writerSeat).toBe('writer')
      expect(paperwork(a)).toBe(false)
      expect(a.getState().seatLostWrite).toBe(true)
      expect(paperwork(b)).toBe(false)
      expect((await stored()).blocks.some((x) => /paperwork/i.test(x.title))).toBe(false)
    } finally {
      vi.doUnmock('../executors')
    }
  })

  it("a tap: a hand-off's capture made cold acts on nothing once the chunk lands in a tab that lost the seat", async () => {
    const chunk = chunkForTwo()
    try {
      await profile()
      const a = await openTab()
      const b = await openTab()
      chunk.arm()
      a.setState({ chat: [...a.getState().chat, HAND_OFF] })
      const handOff = (s: { title: string }[]) =>
        s.some((c) => c.title === 'Hand the billing thread to Sam')
      const tap = a.getState().nudgeAction(HAND_OFF.id, 'capture')
      await until(() => chunk.waiting() === 1, "A's tap asks for the chunk")
      expect(handOff(a.getState().captures)).toBe(false)
      const taking = b.getState().takeOverHere()
      await until(() => a.getState().writerSeat === 'follower', 'A follows')
      chunk.open()
      await tap
      await taking
      await landed()
      expect(b.getState().writerSeat).toBe('writer')
      expect(handOff(a.getState().captures)).toBe(false)
      expect(a.getState().chat.find((m) => m.id === HAND_OFF.id)?.resolved).toBeFalsy()
      expect(a.getState().seatLostWrite).toBe(true)
      expect(handOff(b.getState().captures)).toBe(false)
      expect(handOff((await stored()).captures)).toBe(false)
    } finally {
      vi.doUnmock('../executors')
    }
  })
})

/* ── task 171 x task 77: an import's landing window, and the seat ──────

   From an import's start until the hydrate that shows its tables, the tick
   waits and a settings write is held as a patch for the imported row (task
   171). Each exit #289 added between the two, where the tab stops writing,
   closes the window too: what it held goes (a tab that follows writes
   nothing, and its line says a change of the owner's is not in the week),
   so a tab that takes the seat back ticks and writes as before, and a
   change made while it followed is never laid later. */
describe('two-tabs: an import’s landing window closes where the seat cuts it (task 171, J1)', () => {
  /** A takes the seat back: its tick runs, and a settings change lands */
  async function backInA(a: Store) {
    await a.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'writer', 'A writes again')
    a.getState().updateSettings({ wrapMin: 18 * 60 })
    await landed()
    /* a seat moved by no tab of this row reads as itself, not as a bare 1050 */
    expect(a.getState().writerSeat, 'A still writes when storage is read').toBe('writer')
    expect((await stored()).settings?.wrapMin, 'the change is in storage').toBe(18 * 60)
    vi.setSystemTime(at(9))
    a.getState().tick()
    expect(a.getState().nowMs, 'the tick runs').toBe(at(9).getTime())
  }
  const briefIn = async () => (await stored()).settings?.briefMin

  it("importTables: the seat refuses a restore's import; A takes the seat back and works", async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    const disk = holdImport()
    const restoring = a.getState().importData(BACKUP)
    await until(disk.reached, "A's import waits on the disk")
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    disk.answer()
    expect(await restoring).toBe('not-here')
    await landed()
    await backInA(a)
  })

  it("putBack: the seat refuses a put-back's import; A takes the seat back and works", async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    vi.setSystemTime(at(7, 5))
    await a.getState().speak('block paperwork at 15:00 today')
    await landed()
    await tapPutBack(a)
    const ask = lineWith(a.getState().chat, 'set-aside-')!
    const b = await openTab()
    const importing = holdImport()
    const confirming = a.getState().pickChoice(ask.id, chipOf(ask, 'set-aside-')!.id)
    await until(importing.reached, "A's import waits on the disk, before storage")
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    importing.answer()
    await confirming
    await landed()
    await backInA(a)
  })

  /* the exits #289 did not add, each with its release (holdReleased): the
     window closes on the store's own settings, and the tab works on */
  it("a restore's import fails: the window closes, and A works on", async () => {
    await profile()
    const a = await openTab()
    slow.failImport = tabNo.get(a)!
    await a
      .getState()
      .importData(BACKUP)
      .catch(() => {})
    expect(slow.failImport, 'the import failed').toBeNull()
    await backInA(a)
  })

  it("a put-back's import fails: the window closes, and A works on", async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    vi.setSystemTime(at(7, 5))
    await a.getState().speak('block paperwork at 15:00 today')
    await landed()
    await tapPutBack(a)
    const ask = lineWith(a.getState().chat, 'set-aside-')!
    slow.failImport = tabNo.get(a)!
    await a
      .getState()
      .pickChoice(ask.id, chipOf(ask, 'set-aside-')!.id)
      .catch(() => {})
    await landed()
    expect(slow.failImport, 'the import failed').toBeNull()
    await backInA(a)
  })

  /* task 171 (m1): a way back opens the window before its copy is taken;
     the seat moving while it is taken closes it (follow, and holdLetGo) */
  const holdCopy = (tab: Store) => {
    let answer = () => {}
    slow.exporting = {
      tab: tabNo.get(tab)!,
      until: new Promise<void>((r) => (answer = r)),
      reached: false,
    }
    return { reached: () => slow.exporting?.reached === true, answer: () => answer() }
  }

  it("restoreNow: the seat moves while the way back's copy is taken; A takes the seat back and works", async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    const copy = holdCopy(a)
    const restoring = a.getState().importData(BACKUP)
    await until(copy.reached, "A's way back waits on the disk")
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    copy.answer()
    expect(await restoring).toBe('not-here')
    await landed()
    await backInA(a)
  })

  it("keepPutBackCopy: the seat moves while the put-back's copy is taken; A takes the seat back and works", async () => {
    await profile()
    const a = await openTab()
    expect(await a.getState().importData(BACKUP)).toBe('restored')
    await landed()
    const b = await openTab()
    const copy = holdCopy(a)
    const tapping = tapPutBack(a)
    await until(copy.reached, "A's copy of now waits on the disk")
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    copy.answer()
    await tapping
    await landed()
    expect(mewSaid(a.getState().chat, /^Put back/), 'A says nothing of a put-back').toEqual([])
    await backInA(a)
  })

  it('landTables: the import landed and the seat moved before its landing: a change made while A follows is never laid', async () => {
    await profile()
    const a = await openTab()
    await openTab()
    const disk = holdImport(true)
    const restoring = a.getState().importData(BACKUP)
    await until(disk.reached, "A's import landed, and has not answered A")
    await seatTakenElsewhere() // A has not heard
    disk.answer()
    await restoring
    await landed()
    expect(a.getState().writerSeat, 'A found the seat moved').toBe('follower')
    a.getState().updateSettings({ briefMin: 7 * 60 })
    await landed()
    await backInA(a)
    expect(await briefIn(), 'the change A made while it followed').toBe(8 * 60 + 30)
  })

  it("hydrate: the seat moves while the landing reads the tables: A's change in the window is let go, and said", async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    let read = () => {}
    slow.tab = tabNo.get(a)!
    slow.next = new Promise<void>((r) => (read = r))
    const restoring = a.getState().importData(BACKUP)
    await until(() => slow.next === null, "A's landing reads the tables")
    /* the owner changes a setting while it lands: held for the imported row */
    a.getState().updateSettings({ briefMin: 7 * 60 })
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    read()
    await restoring
    await landed()
    expect(a.getState().seatLostWrite, 'the line: a change here is not in the week').toBe(true)
    await backInA(a)
    expect(await briefIn(), 'the change held in the window').toBe(8 * 60 + 30)
  })

  it("the landing's read fails, and the seat moves before it is read again: a change made while A follows is never laid", async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    slow.failRead = tabNo.get(a)!
    await a
      .getState()
      .importData(BACKUP)
      .catch(() => {})
    /* the window stays open for the read that shows the import (holdLaid) */
    expect(a.getState().openFailed, "A's read-back did not open").toBe(true)
    await b.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'follower', 'A follows')
    a.getState().updateSettings({ briefMin: 7 * 60 })
    await landed()
    await backInA(a)
    expect(await briefIn(), 'the change A made while it followed').toBe(8 * 60 + 30)
  })
})

/* ── task 139 x task 171 x task 77: a start that follows after its journal pass ──

   The join of #347 and #355. A start lays a close's journal after it reads
   the copy (layJournal), and the seat can move while it lays: the start then
   returns as a follower. An import's landing window still open then (a
   read-back that failed leaves it open for the read that shows the import)
   closes at that exit too, as at every exit J1 names: a change made while
   the tab follows is never laid, and once it writes again, a change is
   written at once. The seat's move closes the window itself (follow), so
   this row pins the exit rather than telling the two apart. */
describe("two-tabs: a start that follows after its journal pass closes an import's landing window (task 139 x task 171)", () => {
  const JOURNAL = 'mew-close-journal'
  beforeEach(() => {
    vi.stubGlobal('localStorage', memStorage())
  })

  it("the landing's read fails, and the seat moves while the next start lays a journal: a change made while A follows is never laid, and one made once A writes again is written at once", async () => {
    await profile()
    const a = await openTab()
    const b = await openTab()
    slow.failRead = tabNo.get(a)!
    await a
      .getState()
      .importData(BACKUP)
      .catch(() => {})
    expect(a.getState().openFailed, "A's read-back did not open").toBe(true)
    /* a close's journal waits: the gym, done */
    const gymDone = { ...WEEK.find((x) => x.id === 'gym')!, status: 'done' }
    localStorage.setItem(
      JOURNAL,
      JSON.stringify({ v: SCHEMA_VERSION, rows: { blocks: { gym: gymDone } } })
    )
    /* A's next start (the line's tap) lays it, and its first write meets
       B's take-over */
    slow.beforeWrite = {
      tab: tabNo.get(a)!,
      key: 'putBlocks',
      when: () => true,
      run: async () => {
        void b.getState().takeOverHere()
        await until(() => a.getState().writerSeat === 'follower', 'A follows')
      },
    }
    await a.getState().hydrate()
    expect(slow.beforeWrite, "A's start laid the journal").toBeNull()
    expect(a.getState().writerSeat, 'A follows').toBe('follower')
    a.getState().updateSettings({ briefMin: 7 * 60 })
    await landed()
    /* A takes the seat back: a change is written at once */
    await a.getState().takeOverHere()
    await until(() => a.getState().writerSeat === 'writer', 'A writes again')
    let wrapWritten = false
    slow.afterWrite = {
      tab: tabNo.get(a)!,
      key: 'putSettings',
      when: ([written]) => (written as Settings).wrapMin === 18 * 60,
      run: async () => {
        wrapWritten = true
      },
    }
    a.getState().updateSettings({ wrapMin: 18 * 60 })
    await until(
      () => wrapWritten && a.getState().writerSeat === 'writer',
      'the wrap change landed, with A still writing'
    )
    expect(a.getState().writerSeat, 'A still writes when storage is read').toBe('writer')
    const settings = (await stored()).settings
    expect(settings?.wrapMin, 'the change made once A writes again').toBe(18 * 60)
    expect(settings?.briefMin, 'the change A made while it followed').toBe(8 * 60 + 30)
  })
})
