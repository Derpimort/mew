/* Task 111, through the REAL store: a save that was on its way when a
   restore, a put-back or a start replaced this device's copy never lands
   over the copy that came in.

   With memory kept in the brain, a memory row is saved through the brain
   ledger (the outbox's save), which awaits before it writes: the outbox
   chunk, the device id, the ledger's marks. When the ledger refuses, the
   store saves the row the plain way instead. Either write can land after a
   restore has replaced the copy, and then a row of the copy before sits in
   the restored one. The settled rows hold a save at one of those awaits, let
   the replace land, then let the save go on, and read where its row went.
   Task 137's in-time rows sit beside them: the import waits, the save lands
   in the copy kept first, and the imported copy still holds none of it.
   (The day pages on the brain carry the history of the copy before back
   into a restored one by design, a restore retiring none of them, so the
   rows read the held row alone, and the week to see the replace landed.)

   The seams are brain-putback's: storage is the shared in-memory fake (an
   import replaces the week, captures, chat and memory, as the real one
   does), the ledger is the Map-backed OutboxLedger over the same memory map,
   with a hold on the save's read of its marks and one on its write, and the
   brain keeps pages as the pinned gbrain does. The web build: a restore's
   way back lives in this tab. A wipe is the dev helper's alone (a reload
   follows it), so its row is the write keeper's (writeKeeper.test.ts). */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord, slugOfRef } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import type { MemoryEvent, Settings } from '../../domain/types'
import { PUT_BACK_LANDED_KEY, restoredSettings } from '../../adapters/storage-port'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* the brain: slug → page, with the server's own times (ms) */
  pages: new Map<string, { body: string; updatedAt: number; deletedAt: number | null }>(),
  stamp: 0,
  /* the next read of the ledger's marks waits here (the save's last await
     before its write), once */
  holdRead: null as Promise<void> | null,
  /* the next memory write to the ledger waits here, then is refused (the
     store then saves the rows the plain way), once */
  holdWrite: null as Promise<void> | null,
  /* how many held calls wait now */
  waiting: 0,
  /* task 277: the next memory write to the ledger, its transaction open,
     waits here, then lands, once. IndexedDB runs an open transaction before
     one opened after it: an import called meanwhile waits for it (opened) */
  holdPut: null as Promise<void> | null,
  /* task 277: the ledger writes whose transaction is open, until they land */
  opened: new Set<Promise<void>>(),
  /* task 277: the next memory delete to the ledger is refused (the store
     then removes the rows the plain way), once */
  refuseDelete: false,
  /* task 277: the next memory write past its copy check waits here, between
     the check and the write (its transaction not open yet), once, after
     `skipChecks` checks more go by */
  holdCheck: null as Promise<void> | null,
  skipChecks: 0,
  /* task 277: the write a check hold let go, landed at its port */
  traced: false,
  /* task 277: the next export (a restore's or a put-back's copy of the way
     back, taken after its wait for saves on their way) waits here, once */
  holdExport: null as Promise<void> | null,
  /* task 302 (review M1): the store's next plain memory write (a save or
     a removal after the ledger refused) waits here, inside its port call,
     once. The keeper's send has recorded it then, so every export lays it
     over the copy, as in the app, where the write starts in its check's
     turn and nothing awaits before send */
  holdPlain: null as Promise<void> | null,
  /* task 302: the next write of a copy of the way back (a restore's
     first, a put-back's), after its export and before its import, waits
     here, once */
  holdWayBack: null as Promise<void> | null,
  /* task 277: the holds above that a call waits at now, by name */
  at: [] as string[],
  /* task 277: a held write landing ('write landed') and an import called
     ('import'), in the order they came */
  order: [] as string[],
}))

/* the backup shape: the week, captures, chat and memory; an import replaces
   them, and its settings come in as storage brings them (SEC 2) */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  const tables = ['blocks', 'captures', 'chat', 'memory'] as const
  return {
    ...real,
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      /* task 302 (review M1): a plain write waits here once, sent */
      const atPort = async () => {
        const gate = h.holdPlain
        if (!gate) return
        h.holdPlain = null
        h.at.push('port')
        await gate
        h.at.splice(h.at.indexOf('port'), 1)
        h.traced = true
      }
      return {
        ...base,
        /* task 277: a plain write a check hold let go, its landing traced;
           task 302: or one the port hold let go */
        putMemory: async (rows: MemoryEvent[]) => {
          await atPort()
          await base.putMemory(rows)
          if (h.traced) {
            h.traced = false
            h.order.push('write landed')
          }
        },
        deleteMemory: async (ids: string[]) => {
          await atPort()
          await base.deleteMemory(ids)
          if (h.traced) {
            h.traced = false
            h.order.push('write landed')
          }
        },
        exportJson: async () => {
          /* task 277: the copy of the way back waits here once */
          const gate = h.holdExport
          if (gate) {
            h.holdExport = null
            h.at.push('export')
            await gate
            h.at.splice(h.at.indexOf('export'), 1)
          }
          return JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            captures: [...fakeDb.captures.values()],
            chat: fakeDb.chatAsc(),
            memory: [...fakeDb.memory.values()],
            settings: fakeDb.settings,
          })
        },
        importJson: async (json: string, opts: { putBack?: string } = {}) => {
          h.order.push('import')
          /* task 277: a ledger write whose transaction opened first runs
             first, as on IndexedDB */
          while (h.opened.size) await Promise.all(h.opened)
          const state = JSON.parse(json) as Record<(typeof tables)[number], { id: string }[]> & {
            settings?: Settings
          }
          for (const t of tables) {
            fakeDb[t].clear()
            for (const row of state[t] ?? []) fakeDb[t].set(row.id, row)
          }
          if (state.settings)
            fakeDb.settings = restoredSettings(state.settings, fakeDb.settings, {
              putBack: !!opts.putBack,
            }).settings
          if (opts.putBack) h.kv.set(PUT_BACK_LANDED_KEY, opts.putBack)
          else h.kv.delete(PUT_BACK_LANDED_KEY)
        },
        putBackLanded: async () => (h.kv.get(PUT_BACK_LANDED_KEY) as string | undefined) ?? null,
        putBackSaid: async (id: string) => {
          if (h.kv.get(PUT_BACK_LANDED_KEY) === id) h.kv.delete(PUT_BACK_LANDED_KEY)
        },
      }
    },
  }
})
vi.mock('../../adapters/brain/syncStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/brain/syncStore')>()
  return {
    ...real,
    createDexieOutboxLedger: () => {
      const ledger = real.createMemoryOutboxLedger({
        memory: fakeDb.memory as Map<string, MemoryEvent>,
        dirty: h.dirty,
        base: h.base,
        kv: h.kv,
      })
      return {
        ...ledger,
        async eventMarks() {
          const gate = h.holdRead
          if (gate) {
            h.holdRead = null
            h.waiting++
            await gate
            h.waiting--
          }
          return ledger.eventMarks()
        },
        async putMemory(...a: Parameters<typeof ledger.putMemory>) {
          const gate = h.holdWrite
          if (gate) {
            h.holdWrite = null
            h.waiting++
            await gate
            h.waiting--
            throw new Error('the ledger is closed')
          }
          const put = h.holdPut
          if (put) {
            h.holdPut = null
            const open = (async () => {
              h.at.push('put')
              await put
              h.at.splice(h.at.indexOf('put'), 1)
              await ledger.putMemory(...a)
            })()
            h.opened.add(open)
            await open.finally(() => h.opened.delete(open))
            return
          }
          await ledger.putMemory(...a)
          if (h.traced) {
            h.traced = false
            h.order.push('write landed')
          }
        },
        async deleteMemory(...a: Parameters<typeof ledger.deleteMemory>) {
          if (h.refuseDelete) {
            h.refuseDelete = false
            throw new Error('the ledger is closed')
          }
          await ledger.deleteMemory(...a)
          if (h.traced) {
            h.traced = false
            h.order.push('write landed')
          }
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  /* a plain browser keeps the copy in the tab (null); task 302: the next
     one written waits here once */
  writeRestoreSnapshot: async () => {
    const gate = h.holdWayBack
    if (gate) {
      h.holdWayBack = null
      h.at.push('way back')
      await gate
      h.at.splice(h.at.indexOf('way back'), 1)
    }
    return null
  },
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => {
  /* the server's clock: never twice the same instant */
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  return {
    createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
      ...brainMock().createGbrainHttp(),
      async putRecord(page: BrainRecordPage) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        const was = h.pages.get(page.slug)
        if (was?.body === page.body) return
        h.pages.set(page.slug, {
          body: page.body,
          updatedAt: now(),
          deletedAt: was?.deletedAt ?? null,
        })
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        const p = h.pages.get(slug)
        if (!p || p.deletedAt !== null) return null
        return { slug, body: p.body, updatedAt: iso(p.updatedAt) }
      },
      async listChanged(after?: string, opts?: { includeDeleted?: boolean }) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const pages = [...h.pages.entries()]
          .filter(([, p]) => p.updatedAt > since && (opts?.includeDeleted || p.deletedAt === null))
          .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
          .map(([slug, p]) => ({
            slug,
            updatedAt: iso(p.updatedAt),
            deletedAt: p.deletedAt === null ? null : iso(p.deletedAt),
          }))
        const last = pages.at(-1)?.updatedAt
        const cursor = !after ? (last ?? null) : !last || last < after ? after : last
        return { pages, cursor }
      },
      async restorePage(slug: string) {
        const p = h.pages.get(slug)
        if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: now() })
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
/* task 277: the step between a write's copy check and the write. The keeper
   is the real one; a held write waits after the check answers yes
   (keeper.same, then the caller writes) or, where the check starts the write
   itself (keeper.writeIn), inside that write before it calls the port.
   Either way its transaction is not open while it waits */
vi.mock('../writeKeeper', async (importOriginal) => {
  const real = await importOriginal<typeof import('../writeKeeper')>()
  const hold = async () => {
    const gate = h.holdCheck
    if (!gate) return
    if (h.skipChecks > 0) {
      h.skipChecks--
      return
    }
    h.holdCheck = null
    h.at.push('check')
    await gate
    h.at.splice(h.at.indexOf('check'), 1)
    h.traced = true
  }
  type Check = (copy: number) => Promise<boolean>
  type WriteIn = (copy: number, write: () => Promise<void>, change?: boolean) => Promise<boolean>
  return {
    ...real,
    keepWrites: (...args: Parameters<typeof real.keepWrites>) => {
      const kept = real.keepWrites(...args)
      const keeper = kept.keeper as typeof kept.keeper & { same?: Check; writeIn?: WriteIn }
      const { same, writeIn } = keeper
      kept.keeper = {
        ...keeper,
        ...(same && {
          same: async (copy: number) => {
            const yes = await same(copy)
            if (yes) await hold()
            return yes
          },
        }),
        /* review n1: with no hold set the write starts at once, as the
           real keeper's does, so the rows keep the turns they have there */
        ...(writeIn && {
          writeIn: (copy: number, write: () => Promise<void>, change?: boolean) =>
            writeIn(copy, () => (h.holdCheck ? hold().then(write) : write()), change),
        }),
      }
      return kept
    },
  }
})

import { useMew, wayBackHere } from '../store'
import { setBrainRecords } from '../brainSync'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const DAY = 86_400_000
const TODAY = '2026-06-10'
const BRAIN = 'http://brain.example.test:3131'
const REVIEW = {
  id: 'b1',
  title: 'Weekly review',
  dayKey: TODAY,
  startMin: 14 * 60,
  endMin: 15 * 60,
  tag: 'work',
  status: 'open',
  kind: 'block',
}
const done = (id: string, ts: number, title: string, day: string): MemoryEvent =>
  ({ id, ts, kind: 'completed', dayKey: day, title }) as MemoryEvent

/* this device: yesterday's work */
const MINE: MemoryEvent[] = [done('e-mine', WED.getTime() - DAY, 'Standup', '2026-06-09')]
/* the backup: another week, with a block today and work from an older day */
const BACKUP = JSON.stringify({
  blocks: [{ ...REVIEW, id: 'b-old', title: 'Old review' }],
  captures: [],
  chat: [],
  memory: [done('e-old', WED.getTime() - 7 * DAY, 'Piano', '2026-06-03')],
})

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async () => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory: MINE,
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl: BRAIN,
      brainRecords: true,
    } as never,
    pristine,
  })
  await run(5_000)
}
/* the next launch: every timer gone, the store emptied, then hydrated */
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(5_000)
}
const restore = async () => {
  await useMew.getState().importData(BACKUP)
  await run(5_000)
}
const chip = () => {
  const msg = useMew
    .getState()
    .chat.map((m) =>
      wayBackHere(m, {
        web: true,
        restore: useMew.getState().restoreSnapshot?.id ?? null,
        earlier: useMew.getState().restoreEarlier?.id ?? null,
        putBack: useMew.getState().putBackSnapshot?.id ?? null,
      })
    )
    .findLast((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
  return msg ? { msg, choice: msg.choices!.find((c) => c.id.startsWith('put-back-'))! } : null
}
const pick = async (msgId: string, choiceId: string) => {
  await useMew.getState().pickChoice(msgId, choiceId)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
/* task 137: an import waits up to 3 s for a save still on its way, then
   goes on and its line says so. With a save held, the clock goes through
   that wait (the rows above it hold one) */
const through = async (going: Promise<unknown>) => {
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(3_000)
  await going
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
const restoreThrough = () => through(useMew.getState().importData(BACKUP))
/** the put-back's chip. A change made since the restore first asks to be
    set aside ("put it back"), and that ask's chip runs the import: whether
    it asked (review M1). The clock goes through the import's wait */
const putBackThrough = async () => {
  const c = chip()
  if (!c) throw new Error('no put-back chip')
  await pick(c.msg.id, c.choice.id)
  const ask = useMew.getState().chat.at(-1)
  const aside = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
  if (ask && aside) await through(useMew.getState().pickChoice(ask.id, aside.id))
  return !!aside
}
/** the line for a change the copy kept first lacks, naming that copy by
    its chip (task 137; task 302: it names no wait) */
const lateSaid = (chip: string) =>
  useMew
    .getState()
    .chat.some((m) =>
      m.body.includes(
        ` A change you made just before this was still being saved, so the copy kept for "${chip}" lacks it, and so does your data here.`
      )
    )
/** task 277 (review M1): the memory rows of the copy kept for "put it
    back", as the restore took it (the web build holds it in this tab) */
const wayBack = () => {
  const held = useMew.getState().restoreSnapshot
  const copy = held ? (JSON.parse(held.json) as { memory?: { id: string }[] }) : null
  return (copy?.memory ?? []).map((e) => e.id).sort()
}
/** task 302: the memory rows of the copy kept for "bring it back", as
    the put-back took it (held in this tab) */
const broughtBack = () => {
  const held = useMew.getState().putBackSnapshot
  const copy = held ? (JSON.parse(held.json) as { memory?: { id: string }[] }) : null
  return (copy?.memory ?? []).map((e) => e.id).sort()
}
/** task 277 (review M1): a line that names a change made just before */
const changeSaid = () =>
  useMew.getState().chat.some((m) => m.body.includes('A change you made just before this'))
/** the gates a row shut and has not opened: its end opens them (task 277),
    so a row that fails leaves nothing waiting for the next one */
const shut = new Set<() => void>()
/** a gate the next held call waits at, and its key */
const gate = () => {
  let release!: () => void
  const at = new Promise<void>((r) => (release = r))
  const open = () => {
    shut.delete(open)
    release()
  }
  shut.add(open)
  return { at, open }
}
/** a held call is reached through a few awaits: let them run */
const reachHold = async () => {
  for (let i = 0; i < 50 && h.waiting === 0; i++) await run(0)
}
/** task 277: a call waits at the hold named, reached through a few awaits */
const reached = async (name: string) => {
  for (let i = 0; i < 50 && !h.at.includes(name); i++) await run(0)
  return h.at.includes(name)
}
/** the owner ticks a block done: one memory row, saved through the ledger */
const tick = (blockId: string) => {
  useMew.getState().toggleComplete(blockId)
  const row = useMew.getState().memory.findLast((e) => e.kind === 'completed' && e.dayKey === TODAY)
  if (!row) throw new Error(`no row for ${blockId}`)
  return row
}
/** task 277: b1 done, its row landed, and a backup taken then, which
    holds the row */
const doneAndKept = async () => {
  const row = tick('b1')
  await run(60_000)
  expect(onDisk(), 'SPEC: the row landed').toContain(row.id)
  const backup = JSON.stringify({
    ...(JSON.parse(BACKUP) as object),
    memory: [done('e-old', WED.getTime() - 7 * DAY, 'Piano', '2026-06-03'), row],
  })
  return { row, backup }
}
/** task 277: the owner opens b1 again, and its row leaves */
const reopen = () => useMew.getState().toggleComplete('b1')
/** task 277: the import went on once the held write had landed, so no
    order between two transactions decides where the row is */
const ORDER = 'GUARD: the import starts after the held write lands'
const onDisk = () => [...fakeDb.memory.keys()].sort()
const blocksOnDisk = () => [...fakeDb.blocks.keys()].sort()
const copyRows = (held: { json: string } | null) =>
  held ? (JSON.parse(held.json) as { memory?: MemoryEvent[] }).memory?.map((e) => e.id) : []
const shown = () => useMew.getState().memory.map((e) => e.id)
const device = () => h.kv.get('deviceId') as string
/* the brain's page of a day's events, as MEW reads it */
const dayPage = (day: string) => {
  const p = h.pages.get(slugOfRef({ rec: 'events', day }, device()))
  const rec = p && p.deletedAt === null ? parseRecord(p.body) : null
  return rec?.rec === 'events' ? rec.events.map((e) => e.id) : []
}

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.stamp = 0
  h.holdRead = null
  h.holdWrite = null
  h.waiting = 0
  h.holdPut = null
  h.opened.clear()
  h.refuseDelete = false
  h.holdCheck = null
  h.skipChecks = 0
  h.traced = false
  h.holdExport = null
  h.holdWayBack = null
  h.holdPlain = null
  h.at = []
  h.order = []
  setBrainRecords(true)
  /* a brain MEW has moved into */
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'brain-one', migratedAt: 0 })
  h.pages.set(META_SLUG, { body: meta.body, updatedAt: 1, deletedAt: null })
})
afterEach(async () => {
  if (shut.size) {
    for (const open of [...shut]) open()
    await run(10_000)
  }
  setBrainRecords(false)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 111: a save on its way when the copy is replaced lands nothing over the copy that came in', () => {
  it('CONTROL: a save held at its read lands once it goes on, with no restore', async () => {
    await boot()
    const read = gate()
    h.holdRead = read.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)
    expect(onDisk(), 'SPEC: and its row is not on the device yet').not.toContain(row.id)

    read.open()
    /* long enough for the outbox to send what it marked */
    await run(60_000)
    expect(onDisk(), 'the row lands').toContain(row.id)
  })

  it('a restore lands while a save waits at its read: the restored copy holds no row from before', async () => {
    await boot()
    const read = gate()
    h.holdRead = read.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)

    await restoreThrough()
    expect(lateSaid('put it back'), 'task 137: it went on after 3 s, and says so').toBe(true)
    expect(onDisk(), "SPEC: the restore landed: the backup's rows").toContain('e-old')
    /* history rows of the copy before come back from the brain's day pages
       (a restore retires none); its week does not */
    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])

    read.open()
    /* long enough for the outbox to send what it marked */
    await run(60_000)
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the restored copy holds no row from before it').not.toContain(row.id)
    expect.soft(dayPage(TODAY), "nor does the brain's page of today").not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
  })

  it('a restore waits for a save at its read: the way back holds its row, and the restored copy does not', async () => {
    await boot()
    const read = gate()
    h.holdRead = read.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)

    const restoring = useMew.getState().importData(BACKUP)
    await run(1_000)
    expect(onDisk(), 'the restore waits for the save').not.toContain('e-old')
    read.open()
    await restoring
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(lateSaid('put it back'), 'the save landed in time, so nothing says it was lost').toBe(
      false
    )
    expect(
      copyRows(useMew.getState().restoreSnapshot),
      "the way back holds the owner's row"
    ).toContain(row.id)
    expect(onDisk(), "SPEC: the restore landed: the backup's rows").toContain('e-old')
    /* history rows of the copy before come back from the brain's day pages
       (a restore retires none); its week does not */
    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the restored copy holds no row from before it').not.toContain(row.id)
    expect.soft(dayPage(TODAY), "nor does the brain's page of today").not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
  })

  it('a restore lands while the ledger refuses a save: the plain save after it lands nothing either', async () => {
    await boot()
    const write = gate()
    h.holdWrite = write.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its write').toBe(1)
    expect(onDisk(), 'SPEC: and its row is not on the device yet').not.toContain(row.id)

    await restoreThrough()
    expect(lateSaid('put it back'), 'task 137: it went on after 3 s, and says so').toBe(true)
    expect(onDisk(), "SPEC: the restore landed: the backup's rows").toContain('e-old')
    /* history rows of the copy before come back from the brain's day pages
       (a restore retires none); its week does not */
    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])

    /* the ledger refuses the write: the store saves the row the plain way */
    write.open()
    await run(5_000)
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the restored copy holds no row from before it').not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
  })

  it('a put-back lands while a save waits at its read: the copy put back holds no row from the restored one', async () => {
    await boot()
    await restore()
    expect(chip(), 'SPEC: the restore offers its way back').not.toBeNull()

    const read = gate()
    h.holdRead = read.at
    const row = tick('b-old')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)

    expect(await putBackThrough(), 'SPEC: the tick since the restore is set aside first').toBe(true)
    expect(lateSaid('bring it back'), 'task 137: it went on after 3 s, and says so').toBe(true)
    expect(onDisk(), 'SPEC: the put-back landed: the rows from before the restore').toContain(
      'e-mine'
    )
    expect(blocksOnDisk(), 'SPEC: the week on the device is the one from before').toEqual(['b1'])

    read.open()
    /* long enough for the outbox to send what it marked */
    await run(60_000)
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the copy put back holds no row from the restored one').not.toContain(row.id)
    expect.soft(dayPage(TODAY), "nor does the brain's page of today").not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from the restored copy').not.toContain(row.id)
  })

  it('a put-back waits for a save at its read: the copy set aside holds its row, and the copy put back does not', async () => {
    await boot()
    await restore()
    expect(chip(), 'SPEC: the restore offers its way back').not.toBeNull()

    const read = gate()
    h.holdRead = read.at
    const row = tick('b-old')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)

    const c = chip()!
    const first = useMew.getState().pickChoice(c.msg.id, c.choice.id)
    await run(1_000)
    const ask = useMew.getState().chat.at(-1)
    const aside = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
    expect(aside, 'SPEC: the tick since the restore is set aside first').toBeDefined()
    const confirmed = useMew.getState().pickChoice(ask!.id, aside!.id)
    await run(1_000)
    expect(blocksOnDisk(), 'the put-back waits for the save').toEqual(['b-old'])
    read.open()
    await Promise.all([first, confirmed])
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(lateSaid('bring it back'), 'the save landed in time, so nothing says it was lost').toBe(
      false
    )
    expect(
      copyRows(useMew.getState().putBackSnapshot),
      "the copy set aside holds the owner's row"
    ).toContain(row.id)
    expect(onDisk(), 'SPEC: the put-back landed: the rows from before the restore').toContain(
      'e-mine'
    )
    expect(blocksOnDisk(), 'SPEC: the week on the device is the one from before').toEqual(['b1'])
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the copy put back holds no row from the restored one').not.toContain(row.id)
    expect.soft(dayPage(TODAY), "nor does the brain's page of today").not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from the restored copy').not.toContain(row.id)
  })

  it('a start reads the copy while a save waits at its read: the row lands nothing after it', async () => {
    await boot()
    const read = gate()
    h.holdRead = read.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)

    await relaunch()
    expect(shown(), 'SPEC: the start shows the copy without the row').not.toContain(row.id)

    read.open()
    /* long enough for the outbox to send what it marked */
    await run(60_000)
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the copy the start read holds no row from before it').not.toContain(row.id)
  })

  it('GUARD: a save made after the restore lands, as before', async () => {
    await boot()
    await restore()
    const row = tick('b-old')
    await run(60_000)
    expect(onDisk(), 'the row lands in the restored copy').toContain(row.id)
    expect(dayPage(TODAY), "and on the brain's page of today").toContain(row.id)
    await relaunch()
    expect(shown(), 'and the next start shows it').toContain(row.id)
  })
})

/* Task 277: a write past its copy check when a replace begins. #458 drops
   a write whose copy moved before it asked; #482 makes an import wait up to
   3 s for the brain outbox's saves on their way. Left: a write that begins
   after that wait, and the store's plain fallback, which nothing waits for,
   when the import starts between the check's answer and the write's
   transaction. Those rows hold the write there (holdCheck: past the check,
   its transaction not open), let the import start, then let the write go
   on, and read where its row went. Each claim's GUARD holds that the import
   was called only once the write had landed, so the claim leans on no
   order between transactions. Review M1: such a write lands in the copy
   being replaced, after the restore took its copy of the way back, so the
   rows read that copy too (it lacks a save, and still holds a removed row)
   and the lines: task 302 has the restore's line name the change. Task 302
   (review M1): the store's plain save and removal call the keeper's send in
   their check's turn, so rows (3) and (3b) hold them at the port, past send
   (holdPlain): every export lays them over the copy, the way back holds
   the change, and no line is said.

   A write whose transaction is open when the import starts is IndexedDB's
   to order: it runs first and the import clears it. The in-memory stand-in
   orders the one write the rows hold there (holdPut) the same way, and row
   (2) reads it past #482's 3 s. */
describe('task 277: a write past its copy check when a replace begins never lands in the copy that came in', () => {
  it('CONTROL: a save held between its check and its write lands once it goes on, with no restore', async () => {
    await boot()
    const check = gate()
    h.holdCheck = check.at
    const row = tick('b1')
    expect(await reached('check'), 'SPEC: the save waits between its check and its write').toBe(
      true
    )
    expect(onDisk(), 'SPEC: and its row is not on the device yet').not.toContain(row.id)

    check.open()
    await run(60_000)
    expect(onDisk(), 'the row lands').toContain(row.id)
    expect(dayPage(TODAY), "and on the brain's page of today").toContain(row.id)
  })

  it('CONTROL: a removal held between its check and its write lands once it goes on, with no restore', async () => {
    await boot()
    const { row } = await doneAndKept()
    const check = gate()
    h.holdCheck = check.at
    reopen()
    expect(await reached('check'), 'SPEC: the removal waits between its check and its write').toBe(
      true
    )
    expect(onDisk(), 'SPEC: and its row is still on the device').toContain(row.id)

    check.open()
    await run(60_000)
    expect(onDisk(), 'the row leaves').not.toContain(row.id)
  })

  it("CONTROL: the store's plain save and plain removal, held between the check and the write, land once they go on, with no restore", async () => {
    await boot()
    const refuse = gate()
    h.holdWrite = refuse.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, "SPEC: the ledger's write waits, then refuses").toBe(1)
    const check = gate()
    h.holdCheck = check.at
    refuse.open()
    expect(
      await reached('check'),
      'SPEC: the plain save waits between its check and its write'
    ).toBe(true)
    expect(onDisk(), 'SPEC: and its row is not on the device yet').not.toContain(row.id)
    check.open()
    await run(5_000)
    expect(onDisk(), 'the row lands').toContain(row.id)

    h.refuseDelete = true
    h.skipChecks = 1
    const again = gate()
    h.holdCheck = again.at
    reopen()
    expect(
      await reached('check'),
      'SPEC: the ledger refused; the plain removal waits between its check and its write'
    ).toBe(true)
    expect(onDisk(), 'SPEC: and its row is still on the device').toContain(row.id)
    again.open()
    await run(5_000)
    expect(onDisk(), 'the row leaves').not.toContain(row.id)
  })

  it('(1) a save begun after the import waited for saves, the import starting between its check and its write: the restored copy holds no row from before, and the way back lacks it too, as the line says', async () => {
    await boot()
    const copy = gate()
    h.holdExport = copy.at
    const going = useMew.getState().importData(BACKUP)
    expect(await reached('export'), 'SPEC: the restore waits at its copy of the way back').toBe(
      true
    )
    expect(blocksOnDisk(), 'SPEC: its import has not started').toEqual(['b1'])

    const check = gate()
    h.holdCheck = check.at
    const row = tick('b1')
    expect(
      await reached('check'),
      'SPEC: a save begun now passed its check, and waits before its write'
    ).toBe(true)

    copy.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(1_000)
    check.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await going
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(onDisk(), "SPEC: the restore landed: the backup's rows").toContain('e-old')
    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])
    expect(onDisk(), 'the restored copy holds no row from before it').not.toContain(row.id)
    expect(wayBack(), "SPEC: the restore kept its way back: this device's rows").toContain('e-mine')
    expect(
      wayBack(),
      'the change went with the copy replaced: the copy kept for "put it back", taken before it landed, lacks it'
    ).not.toContain(row.id)
    expect(
      lateSaid('put it back'),
      'task 302: and the line says so, though the change began after the wait for saves'
    ).toBe(true)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
    expect(h.order, ORDER).toEqual(['write landed', 'import'])
  })

  it('(1b) a removal begun after the import waited for saves, the import starting between its check and its write: the restored copy keeps the row the backup holds, and the way back still holds it, as the line says', async () => {
    await boot()
    const { row, backup } = await doneAndKept()
    const copy = gate()
    h.holdExport = copy.at
    const going = useMew.getState().importData(backup)
    expect(await reached('export'), 'SPEC: the restore waits at its copy of the way back').toBe(
      true
    )
    expect(blocksOnDisk(), 'SPEC: its import has not started').toEqual(['b1'])

    const check = gate()
    h.holdCheck = check.at
    reopen()
    expect(
      await reached('check'),
      'SPEC: a removal begun now passed its check, and waits before its write'
    ).toBe(true)

    copy.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(1_000)
    check.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await going
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(
      blocksOnDisk(),
      "SPEC: the restore landed: the week on the device is the backup's"
    ).toEqual(['b-old'])
    expect(onDisk(), 'the restored copy keeps the row the backup holds').toContain(row.id)
    expect(wayBack(), "SPEC: the restore kept its way back: this device's rows").toContain('e-mine')
    expect(
      wayBack(),
      'the removal went with the copy replaced: the copy kept for "put it back", taken before it landed, still holds the row'
    ).toContain(row.id)
    expect(
      lateSaid('put it back'),
      'task 302: and the line says so, though the change began after the wait for saves'
    ).toBe(true)
    await relaunch()
    expect(shown(), 'and the next start shows it').toContain(row.id)
    expect(h.order, ORDER).toEqual(['write landed', 'import'])
  })

  it("(2) a ledger write whose transaction is open when the import goes on past #482's 3 s: it runs first, never in the restored copy, and the line is true", async () => {
    await boot()
    const put = gate()
    h.holdPut = put.at
    const row = tick('b1')
    expect(await reached('put'), 'SPEC: the save passed its check; its transaction is open').toBe(
      true
    )

    const going = useMew.getState().importData(BACKUP)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(3_000)
    await run(1_000)
    expect(h.order, 'SPEC: the import went on after 3 s, and was called').toEqual(['import'])
    expect(
      blocksOnDisk(),
      'GUARD: the stand-in runs the open transaction first, as IndexedDB does'
    ).toEqual(['b1'])
    put.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await going
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(lateSaid('put it back'), 'SPEC: task 137: it went on after 3 s, and says so').toBe(true)
    expect(onDisk(), "SPEC: the restore landed: the backup's rows").toContain('e-old')
    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])
    expect(
      onDisk(),
      'the restored copy holds no row from before it ("and so does your data here" is true)'
    ).not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
  })

  it("(3) the store's plain save, on its way when the import starts: the restored copy holds no row from before, and the way back holds it, so no line names it", async () => {
    await boot()
    const refuse = gate()
    h.holdWrite = refuse.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, "SPEC: the ledger's write waits, then refuses").toBe(1)
    const put = gate()
    h.holdPlain = put.at
    refuse.open()
    expect(
      await reached('port'),
      "SPEC: the plain save passed its check, and its write waits at the port, the keeper's send past"
    ).toBe(true)

    const going = useMew.getState().importData(BACKUP)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(1_000)
    put.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await going
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(onDisk(), "SPEC: the restore landed: the backup's rows").toContain('e-old')
    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])
    expect(onDisk(), 'the restored copy holds no row from before it').not.toContain(row.id)
    expect(wayBack(), "SPEC: the restore kept its way back: this device's rows").toContain('e-mine')
    expect(
      wayBack(),
      'review M1: the keeper laid the save on its way over the export, so the copy kept for "put it back" holds it'
    ).toContain(row.id)
    expect(changeSaid(), 'task 302: and no line names a change: the copy kept holds it').toBe(false)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
    expect(h.order, ORDER).toEqual(['write landed', 'import'])
  })

  it("(3b) the store's plain removal, on its way when the import starts: the restored copy keeps the row the backup holds, and the way back lacks it, so no line names it", async () => {
    await boot()
    const { row, backup } = await doneAndKept()
    h.refuseDelete = true
    const del = gate()
    h.holdPlain = del.at
    reopen()
    expect(
      await reached('port'),
      "SPEC: the ledger refused; the plain removal passed its check, and its write waits at the port, the keeper's send past"
    ).toBe(true)

    const going = useMew.getState().importData(backup)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(1_000)
    del.open()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await going
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(
      blocksOnDisk(),
      "SPEC: the restore landed: the week on the device is the backup's"
    ).toEqual(['b-old'])
    expect(onDisk(), 'the restored copy keeps the row the backup holds').toContain(row.id)
    expect(wayBack(), "SPEC: the restore kept its way back: this device's rows").toContain('e-mine')
    expect(
      wayBack(),
      'review M1: the keeper laid the removal on its way over the export, so the copy kept for "put it back" lacks the row'
    ).not.toContain(row.id)
    expect(changeSaid(), 'task 302: and no line names a change: the copy kept holds it').toBe(false)
    await relaunch()
    expect(shown(), 'and the next start shows it').toContain(row.id)
    expect(h.order, ORDER).toEqual(['write landed', 'import'])
  })
})

/* Task 302: the restore's and the put-back's line names a change that
   neither copy holds: one on its way through the brain outbox as the import
   begins (it lands in the copy the import clears, or is let go at its copy
   check), or one let in past its copy check after the copy of the way back
   was read (the keeper's mark). Rows (1) to (3b) above are the restore's,
   with a write held past its check. These add a save that landed before the
   import began, one still before its check then, the put-back's door, and
   the controls, whose change the copy kept holds. */
const TWO = JSON.stringify({
  ...(JSON.parse(BACKUP) as object),
  blocks: [
    { ...REVIEW, id: 'b-old', title: 'Old review' },
    { ...REVIEW, id: 'b-two', title: 'Old planning', startMin: 16 * 60, endMin: 17 * 60 },
  ],
})
/** the copy let go; a write held past its check goes on 1 s later, while
    the replace waits for it; then the import lands */
const goOn = async (
  copy: { open: () => void },
  going: Promise<unknown>,
  check?: { open: () => void }
) => {
  copy.open()
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(1_000)
  check?.open()
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(3_000)
  await going
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
/** a save not held anywhere lands, through a few awaits */
const lands = async (id: string) => {
  for (let i = 0; i < 50 && !onDisk().includes(id); i++) await run(0)
  return onDisk().includes(id)
}
/** a restore under way, its copy of the way back held at `at` */
const restoreHeldAt = async (at: 'export' | 'way back') => {
  const copy = gate()
  if (at === 'export') h.holdExport = copy.at
  else h.holdWayBack = copy.at
  const going = useMew.getState().importData(BACKUP)
  expect(await reached(at), `SPEC: the restore waits at its copy (${at})`).toBe(true)
  expect(blocksOnDisk(), 'SPEC: its import has not started').toEqual(['b1'])
  return { copy, going }
}
/** TWO restored, b-old done since (what the put-back sets aside), then the
    put-back's tap and its ask's chip, its copy held at `at` */
const putBackHeldAt = async (at: 'export' | 'way back') => {
  await useMew.getState().importData(TWO)
  await run(5_000)
  const since = tick('b-old')
  await run(60_000)
  expect(onDisk(), 'SPEC: the change since the restore landed').toContain(since.id)
  const c = chip()
  if (!c) throw new Error('no put-back chip')
  await pick(c.msg.id, c.choice.id)
  const ask = useMew.getState().chat.at(-1)
  const aside = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
  if (!ask || !aside) throw new Error('no ask to set the change aside')
  h.order = []
  const copy = gate()
  if (at === 'export') h.holdExport = copy.at
  else h.holdWayBack = copy.at
  const going = useMew.getState().pickChoice(ask.id, aside.id)
  expect(await reached(at), `SPEC: the put-back waits at its copy (${at})`).toBe(true)
  expect(blocksOnDisk(), 'SPEC: its import has not started').toEqual(['b-old', 'b-two'])
  return { since, copy, going }
}

describe('task 302: a change neither copy holds is named in the line', () => {
  it('CONTROL: a save that landed before the restore began is in the way back, and no line names a change', async () => {
    await boot()
    const row = tick('b1')
    await run(60_000)
    expect(onDisk(), 'SPEC: the row landed').toContain(row.id)
    const { copy, going } = await restoreHeldAt('way back')
    await goOn(copy, going)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(blocksOnDisk(), "SPEC: the restore landed: the week is the backup's").toEqual(['b-old'])
    expect(wayBack(), 'the copy kept for "put it back" holds it').toContain(row.id)
    expect(changeSaid(), 'and no line names a change').toBe(false)
  })

  it('(4) a save let in after the way back was read, landed before the import began: neither copy holds it, and the line says so', async () => {
    await boot()
    const { copy, going } = await restoreHeldAt('way back')
    const row = tick('b1')
    expect(await lands(row.id), 'SPEC: the save landed, in the copy the import replaces').toBe(true)
    expect(h.order, 'SPEC: before the import was called').toEqual([])
    await goOn(copy, going)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(blocksOnDisk(), "SPEC: the restore landed: the week is the backup's").toEqual(['b-old'])
    expect(onDisk(), 'the restored copy holds no row from before').not.toContain(row.id)
    expect(wayBack(), "SPEC: the restore kept its way back: this device's rows").toContain('e-mine')
    expect(wayBack(), 'the copy kept for "put it back", read before it, lacks it').not.toContain(
      row.id
    )
    expect(lateSaid('put it back'), 'and the line says so').toBe(true)
  })

  it('(5) a save begun after the import waited for saves, still before its copy check as the import begins: let go at the check, and the line says so', async () => {
    await boot()
    const { copy, going } = await restoreHeldAt('export')
    const read = gate()
    h.holdRead = read.at
    const row = tick('b1')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read, before its check').toBe(1)
    await goOn(copy, going)
    expect(blocksOnDisk(), "SPEC: the restore landed: the week is the backup's").toEqual(['b-old'])
    expect(h.waiting, 'SPEC: the save still waits').toBe(1)
    expect(lateSaid('put it back'), 'the line says so').toBe(true)

    read.open()
    await run(60_000)
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the restored copy holds no row from before').not.toContain(row.id)
    expect(wayBack(), 'and the copy kept for "put it back" lacks it').not.toContain(row.id)
    await relaunch()
    expect(shown(), 'the next start shows no row from before').not.toContain(row.id)
  })

  it('CONTROL: a put-back with no change as it takes its copy names none', async () => {
    await boot()
    const { since, copy, going } = await putBackHeldAt('export')
    await goOn(copy, going)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(blocksOnDisk(), 'SPEC: the put-back landed: the week from before').toEqual(['b1'])
    expect(broughtBack(), 'SPEC: "bring it back" holds the change since the restore').toContain(
      since.id
    )
    expect(changeSaid(), 'and no line names a change').toBe(false)
  })

  it('(P1) a save let in past its copy check while the put-back takes its copy: the copy put back and "bring it back" both lack it, and the line says so', async () => {
    await boot()
    const { since, copy, going } = await putBackHeldAt('export')
    const check = gate()
    h.holdCheck = check.at
    const row = tick('b-two')
    expect(
      await reached('check'),
      'SPEC: a save begun now passed its check, and waits before its write'
    ).toBe(true)
    await goOn(copy, going, check)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(blocksOnDisk(), 'SPEC: the put-back landed: the week from before').toEqual(['b1'])
    expect(onDisk(), 'the copy put back holds no row from the restored one').not.toContain(row.id)
    expect(broughtBack(), 'SPEC: "bring it back" holds the change since the restore').toContain(
      since.id
    )
    expect(broughtBack(), 'and lacks the save, which went with the copy replaced').not.toContain(
      row.id
    )
    expect(lateSaid('bring it back'), 'and the line says so').toBe(true)
    await relaunch()
    expect(shown(), 'the next start shows no row from the restored copy').not.toContain(row.id)
    expect(h.order, ORDER).toEqual(['write landed', 'import'])
  })

  it('(P1b) a removal let in past its copy check while the put-back takes its copy: "bring it back" still holds the row, and the line says so', async () => {
    await boot()
    const { since, copy, going } = await putBackHeldAt('export')
    const check = gate()
    h.holdCheck = check.at
    useMew.getState().toggleComplete('b-old')
    expect(
      await reached('check'),
      'SPEC: a removal begun now passed its check, and waits before its write'
    ).toBe(true)
    await goOn(copy, going, check)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(blocksOnDisk(), 'SPEC: the put-back landed: the week from before').toEqual(['b1'])
    expect(
      broughtBack(),
      'the removal went with the copy replaced: "bring it back" still holds the row'
    ).toContain(since.id)
    expect(lateSaid('bring it back'), 'and the line says so').toBe(true)
    expect(h.order, ORDER).toEqual(['write landed', 'import'])
  })

  it('(P4) a save let in after the put-back read its copy, landed before the import began: neither copy holds it, and the line says so', async () => {
    await boot()
    const { copy, going } = await putBackHeldAt('way back')
    const row = tick('b-two')
    expect(await lands(row.id), 'SPEC: the save landed, in the copy the import replaces').toBe(true)
    expect(h.order, 'SPEC: before the import was called').toEqual([])
    await goOn(copy, going)
    expect(h.at, 'SPEC: nothing waits').toEqual([])
    expect(blocksOnDisk(), 'SPEC: the put-back landed: the week from before').toEqual(['b1'])
    expect(onDisk(), 'the copy put back holds no row from the restored one').not.toContain(row.id)
    expect(broughtBack(), '"bring it back", read before it, lacks it').not.toContain(row.id)
    expect(lateSaid('bring it back'), 'and the line says so').toBe(true)
  })

  it('(P5) a save begun as the put-back takes its copy, still before its check as the import begins: let go at the check, and the line says so', async () => {
    await boot()
    const { copy, going } = await putBackHeldAt('export')
    const read = gate()
    h.holdRead = read.at
    const row = tick('b-two')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read, before its check').toBe(1)
    await goOn(copy, going)
    expect(blocksOnDisk(), 'SPEC: the put-back landed: the week from before').toEqual(['b1'])
    expect(lateSaid('bring it back'), 'the line says so').toBe(true)

    read.open()
    await run(60_000)
    expect(h.waiting, 'SPEC: the save went on').toBe(0)
    expect(onDisk(), 'the copy put back holds no row from the restored one').not.toContain(row.id)
    expect(broughtBack(), 'and "bring it back" lacks it').not.toContain(row.id)
  })
})
