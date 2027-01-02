/* Task 137, through the REAL store: an import waits for every write on its
   way, so a row saved just before it is in the way back's copy and never
   lands after it.

   With memory kept in the brain, a memory row is saved through the brain
   outbox: its chunk loads on first use, and its save awaits the ledger
   before it writes. None of that is a tracked write (pendingWrites tracks
   the store's own storage), so an import, which takes its copy and replaces
   the tables, ran ahead of a save still on its way. The copy kept first
   lacked the row, and task 111's check then dropped the save, since the
   copy it belonged to was gone. The owner's change was in neither.

   The rows:
   1. a file comes in (a restore, its way back kept first) while the save
      of a completed block waits for the outbox chunk, the session's first
      brain use;
   2. a put-back of a restore made with the switch off (no brain times, so
      nothing on the brain's side orders it) while such a save waits at
      the ledger.

   The seams are task 111's (pending-save-111.test.ts): the shared in-memory
   storage with an export and an import over it, the Map-backed ledger over
   the same memory map with holds on its device id and its read of the
   marks, and a brain MEW has moved into. The outbox chunk is NOT preloaded:
   row 1 is first in the file and holds the chunk's first load. The web
   build: a restore's way back lives in this tab.

   Review M1: that load is real time, which fake timers cannot advance, so
   a row waits for it in real time with the fake clock standing still
   (`until`). Each row's leftovers end in that row: every gate it shut opens
   at its end, and its clock runs on, so a restore it left waiting lands
   before the next row starts. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V } from '../../adapters/brain/records'
import { renderRecord } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import type { MemoryEvent, Settings } from '../../domain/types'
import { PUT_BACK_LANDED_KEY, restoredSettings } from '../../adapters/storage-port'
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

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* the brain: slug → page, with the server's own times (ms) */
  pages: new Map<string, { body: string; updatedAt: number; deletedAt: number | null }>(),
  stamp: 0,
  /* the outbox chunk's first load waits here */
  chunk: null as Promise<void> | null,
  chunkWaiting: false,
  /* the ledger's device id waits here (the outbox's first step on a save) */
  device: null as Promise<void> | null,
  /* the next read of the ledger's marks waits here, once */
  holdRead: null as Promise<void> | null,
  /* how many held ledger calls wait now */
  waiting: 0,
  /* the memory rows each import left on the device, in order */
  imported: [] as string[][],
  /* the chunk's load is under way, and it is in (once a file: the module
     stays loaded) */
  chunkLoading: false,
  chunkIn: false,
  /* the ledger's change times (the brain's times a restore keeps) wait
     here while set, and how many reads wait now */
  holdTimes: null as Promise<void> | null,
  timesWaiting: 0,
  /* the next read of the ledger's waiting pages (what the outbox does
     after a save's device write: the drain's timer and the Settings count)
     waits here, once, and how many reads wait now */
  holdDirty: null as Promise<void> | null,
  dirtyWaiting: 0,
}))

/* the chunk, as the app loads it: on first use, here held until let go */
vi.mock('../brainOutbox', async (importOriginal) => {
  h.chunkLoading = true
  const gate = h.chunk
  if (gate) {
    h.chunkWaiting = true
    await gate
    h.chunkWaiting = false
  }
  const mod = await importOriginal()
  Object.assign(h, { chunkLoading: false, chunkIn: true })
  return mod
})
/* the backup shape: the week, captures, chat and memory; an import replaces
   them, and its settings come in as storage brings them (SEC 2) */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  const tables = ['blocks', 'captures', 'chat', 'memory'] as const
  return {
    ...real,
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        exportJson: async () =>
          JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            captures: [...fakeDb.captures.values()],
            chat: fakeDb.chatAsc(),
            memory: [...fakeDb.memory.values()],
            settings: fakeDb.settings,
          }),
        importJson: async (json: string, opts: { putBack?: string } = {}) => {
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
          h.imported.push([...fakeDb.memory.keys()])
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
      const held = async (gate: Promise<void> | null) => {
        if (!gate) return
        h.waiting++
        await gate
        h.waiting--
      }
      return {
        ...ledger,
        async deviceId() {
          await held(h.device)
          return ledger.deviceId()
        },
        async eventMarks() {
          const gate = h.holdRead
          h.holdRead = null
          await held(gate)
          return ledger.eventMarks()
        },
        async changedAt() {
          const gate = h.holdTimes
          if (gate) {
            h.timesWaiting++
            await gate
            h.timesWaiting--
          }
          return ledger.changedAt()
        },
        async dirty(key: string) {
          const gate = h.holdDirty
          h.holdDirty = null
          if (gate) {
            h.dirtyWaiting++
            await gate
            h.dirtyWaiting--
          }
          return ledger.dirty(key)
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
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

import { useMew } from '../store'
import { setBrainRecords } from '../brainSync'
import { outboxCopyReplaced } from '../pendingWrites'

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
/* a row may wait in real time for the chunk's load (`until`) */
vi.setConfig({ testTimeout: 20_000 })
/* the real timer, kept before the fake timers take the globals */
const realTimeout = setTimeout
/** a module load is real time, which fake timers cannot advance: waits in
    real time (5 s at most) until `ready`, stepping only the timers already
    due, so the fake clock stands still meanwhile */
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 1_000 && !ready(); i++) {
    await run(0)
    await new Promise((r) => realTimeout(r, 5))
  }
}
/** the outbox chunk is in, and what waited for it has gone on */
const loaded = async () => {
  await until(() => h.chunkIn)
  await vi.dynamicImportSettled()
  await run(0)
}
const boot = async (brainRecords: boolean) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory: MINE,
    settings: { sustenance: 'off', brainEnabled: true, brainUrl: BRAIN, brainRecords } as never,
    pristine,
  })
  await run(5_000)
}
/** every gate a row shut, opened at its end (afterEach) */
const opens: (() => void)[] = []
/** a gate a held call waits at, and the hand that opens it */
const gate = () => {
  let open!: () => void
  const at = new Promise<void>((r) => (open = r))
  opens.push(open)
  return { at, open }
}
/** what a promise came to, read without awaiting it (a held one would
    stall the fake clock) */
const settled = <T>(p: Promise<T>) => {
  const out: { done: boolean; value?: T } = { done: false }
  void p.then((value) => Object.assign(out, { done: true, value }))
  return out
}
/** a held call is reached through a few awaits, and a chunk's load: let
    them run */
const reachHold = () => until(() => h.waiting > 0)
/** the owner ticks a block done: one memory row, saved through the outbox */
const tick = (blockId: string) => {
  useMew.getState().toggleComplete(blockId)
  const row = useMew.getState().memory.findLast((e) => e.kind === 'completed' && e.dayKey === TODAY)
  if (!row) throw new Error(`no row for ${blockId}`)
  return row
}
const onDisk = () => [...fakeDb.memory.keys()].sort()
const blocksOnDisk = () => [...fakeDb.blocks.keys()].sort()
const chat = () => useMew.getState().chat
/** the memory rows a way back's copy holds */
const copyRows = (held: { json: string } | null) =>
  held ? (JSON.parse(held.json) as { memory?: MemoryEvent[] }).memory?.map((e) => e.id) : []
const chip = () => {
  const msg = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
  return msg ? { msg, choice: msg.choices!.find((c) => c.id.startsWith('put-back-'))! } : null
}
/** the restore's line: the last one with "put it back" */
const restoreLine = () => chip()?.msg
/** the put-back's line */
const putBackSaid = () => chat().findLast((m) => m.id.startsWith('putback-said-'))
/* an import's line once it stopped waiting for a save: the words, as said
   (task 302: they name no wait, as the line also names a change that went
   on its way after the copy was read) */
const SAVING = /still being saved/
const late = (chip: string) =>
  ` A change you made just before this was still being saved, so the copy kept for "${chip}" lacks it, and so does your data here.`

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.stamp = 0
  h.chunk = null
  h.chunkWaiting = false
  h.device = null
  h.holdRead = null
  h.waiting = 0
  h.holdTimes = null
  h.timesWaiting = 0
  h.holdDirty = null
  h.dirtyWaiting = 0
  h.imported = []
  /* the outbox writes on their way are this row's alone */
  outboxCopyReplaced()
  setBrainRecords(true)
  /* a brain MEW has moved into */
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'brain-one', migratedAt: 0 })
  h.pages.set(META_SLUG, { body: meta.body, updatedAt: 1, deletedAt: null })
})
afterEach(async () => {
  /* review M1: what a row left on its way ends in that row, never in the
     next: every gate it shut opens, a chunk it asked for comes in, and its
     clock runs on, so a restore it left waiting lands here */
  for (const open of opens.splice(0)) open()
  await until(() => !h.chunkLoading && h.waiting === 0)
  await run(10_000)
  setBrainRecords(false)
  vi.clearAllTimers()
  vi.useRealTimers()
}, 20_000)

describe('task 137: an import waits for the writes on their way, so a row saved just before it is in the copy kept first', () => {
  /* first in the file: nothing has loaded the outbox chunk yet */
  it('a file comes in while a completed block is saved through an outbox chunk still loading: the row is in the way back, and not in what came in', async () => {
    const chunk = gate()
    h.chunk = chunk.at
    /* the outbox's first step waits too, once the chunk is in */
    const device = gate()
    h.device = device.at
    await boot(true)

    const row = tick('b1')
    await run(0)
    expect(h.chunkWaiting, 'SPEC: the outbox chunk is still loading').toBe(true)
    expect(onDisk(), 'SPEC: the row is not on the device yet').not.toContain(row.id)
    /* a backup file is picked: a restore, its way back kept first */
    const restoring = settled(useMew.getState().importData(BACKUP))
    await run(0)

    /* the chunk comes; the save goes on to the ledger, and waits there */
    chunk.open()
    /* the chunk's load is real time (review M1) */
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its first step').toBeGreaterThan(0)
    await run(1_000)
    device.open()
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(restoring, 'SPEC: the file came in').toEqual({ done: true, value: 'restored' })

    expect(blocksOnDisk(), "SPEC: the week on the device is the backup's").toEqual(['b-old'])
    expect(h.imported, 'SPEC: one import').toHaveLength(1)
    expect(
      copyRows(useMew.getState().restoreSnapshot),
      "the owner's row is in the way back's copy"
    ).toContain(row.id)
    expect(h.imported[0], 'and not in what came in').not.toContain(row.id)
    expect(restoreLine()?.body, 'a save that came in time is left unsaid').not.toMatch(SAVING)
  })

  it('a put-back of a restore made with the switch off, while a completed block is saved through the outbox: the row is in the copy set aside, and not in what is put back', async () => {
    await boot(false)
    await useMew.getState().importData(BACKUP)
    await run(5_000)
    const snap = JSON.parse(useMew.getState().restoreSnapshot!.json) as {
      restoreSnapshot?: { times?: unknown }
    }
    expect(snap.restoreSnapshot?.times ?? null, 'SPEC: the restore kept no brain times').toBeNull()
    expect(chip(), 'SPEC: the restore offers its way back').not.toBeNull()

    /* memory kept in the brain from here */
    useMew.getState().updateSettings({ brainRecords: true })
    await loaded()
    await run(60_000)

    const read = gate()
    h.holdRead = read.at
    const row = tick('b-old')
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)
    expect(onDisk(), 'SPEC: the row is not on the device yet').not.toContain(row.id)

    /* "put it back", and its ask's chip, while the save is on its way */
    const c = chip()!
    const first = settled(useMew.getState().pickChoice(c.msg.id, c.choice.id))
    await run(1_000)
    const ask = chat().at(-1)
    const aside = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
    expect(aside, 'SPEC: the tick since the restore is asked about first').toBeDefined()
    const confirmed = settled(useMew.getState().pickChoice(ask!.id, aside!.id))
    await run(1_000)
    read.open()
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect([first.done, confirmed.done], 'SPEC: both taps finished').toEqual([true, true])

    expect(blocksOnDisk(), 'SPEC: the week on the device is the one from before').toEqual(['b1'])
    expect(h.imported, 'SPEC: two imports, the restore and the put-back').toHaveLength(2)
    expect(
      copyRows(useMew.getState().putBackSnapshot),
      "the owner's row is in the copy set aside"
    ).toContain(row.id)
    expect(h.imported[1], 'and not in what is put back').not.toContain(row.id)
    expect(putBackSaid()?.body, 'a save that came in time is left unsaid').not.toMatch(SAVING)
  })
})

/* acceptance 3 (the bound): the save waits at the ledger until the row lets
   it go, past the 3 s an import waits for it; a chunk that never comes
   holds the save the same way. In each door the import goes on after 3 s,
   and its line names the copy that lacks the change. The save let go after
   it is dropped, as its copy is gone (task 111), so the import's data
   lacks the change too */
describe('task 137: an import waits 3 s at most, and its line names the copy that lacks the change', () => {
  /** a records-off restore, then memory kept in the brain from here */
  const restoreOffThenOn = async () => {
    await boot(false)
    await useMew.getState().importData(BACKUP)
    await run(5_000)
    expect(chip(), 'SPEC: the restore offers its way back').not.toBeNull()
    useMew.getState().updateSettings({ brainRecords: true })
    await loaded()
    await run(60_000)
  }
  /** a tick whose save waits at the ledger until `open` */
  const heldTick = async (blockId: string) => {
    const read = gate()
    h.holdRead = read.at
    const row = tick(blockId)
    await reachHold()
    expect(h.waiting, 'SPEC: the save waits at its read').toBe(1)
    return { row, open: read.open }
  }
  /** a tap that asks first, and the ask's own chip, tapped */
  const tapAndConfirm = async (msgId: string, choiceId: string, prefix: string) => {
    const first = settled(useMew.getState().pickChoice(msgId, choiceId))
    await run(1_000)
    const ask = chat().at(-1)
    const yes = ask?.choices?.find((x) => x.id.startsWith(prefix))
    expect(yes, 'SPEC: the change since is asked about first').toBeDefined()
    return { first, confirmed: settled(useMew.getState().pickChoice(ask!.id, yes!.id)) }
  }
  const landAll = async () => {
    await run(5_000)
    await loaded()
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
  }
  /** the late save, let go: dropped, so the change is on neither side */
  const letGoAndCheck = async (open: () => void, id: string) => {
    open()
    await run(5_000)
    expect(onDisk(), 'the late save lands nowhere on the device').not.toContain(id)
    expect(
      useMew.getState().memory.map((e) => e.id),
      'and the screen lacks it'
    ).not.toContain(id)
  }

  it('a file: the restore goes on after 3 s, and its line says the copy kept for "put it back" lacks the change', async () => {
    await boot(true)
    const { row, open } = await heldTick('b1')
    const restoring = settled(useMew.getState().importData(BACKUP))
    await run(2_900)
    expect(restoring.done, 'the restore waits for the save').toBe(false)
    await landAll()
    expect(restoring, 'it goes on after 3 s').toEqual({ done: true, value: 'restored' })
    expect(h.waiting, 'SPEC: the save waits still').toBe(1)
    expect(h.imported, 'SPEC: one import').toHaveLength(1)
    expect(restoreLine()?.body, 'its line names the copy that lacks the change').toContain(
      late('put it back')
    )
    expect(copyRows(useMew.getState().restoreSnapshot), 'SPEC: that copy lacks it').not.toContain(
      row.id
    )
    expect(h.imported[0], 'SPEC: and so does what came in').not.toContain(row.id)
    await letGoAndCheck(open, row.id)
  })

  it('a put-back: it goes on after 3 s, and its line says the copy kept for "bring it back" lacks the change', async () => {
    await restoreOffThenOn()
    const { row, open } = await heldTick('b-old')
    const c = chip()!
    const { first, confirmed } = await tapAndConfirm(c.msg.id, c.choice.id, 'set-aside-')
    await run(2_900)
    expect(confirmed.done, 'the put-back waits for the save').toBe(false)
    await landAll()
    expect([first.done, confirmed.done], 'it goes on after 3 s').toEqual([true, true])
    expect(h.waiting, 'SPEC: the save waits still').toBe(1)
    expect(h.imported, 'SPEC: two imports, the restore and the put-back').toHaveLength(2)
    expect(putBackSaid()?.body, 'its line names the copy that lacks the change').toContain(
      late('bring it back')
    )
    expect(copyRows(useMew.getState().putBackSnapshot), 'SPEC: that copy lacks it').not.toContain(
      row.id
    )
    expect(h.imported[1], 'SPEC: and so does what is put back').not.toContain(row.id)
    await letGoAndCheck(open, row.id)
  })

  it('"bring it back": the restore goes on after 3 s, and its line says the copy kept for "put it back" lacks the change', async () => {
    await restoreOffThenOn()
    /* a put-back that sets aside a tick, with "bring it back" */
    tick('b-old')
    await run(5_000)
    const c = chip()!
    const put = await tapAndConfirm(c.msg.id, c.choice.id, 'set-aside-')
    await landAll()
    expect([put.first.done, put.confirmed.done], 'SPEC: the put-back is done').toEqual([true, true])
    const said = putBackSaid()
    const bring = said?.choices?.find((x) => x.id.startsWith('bring-back-'))
    expect(bring, 'SPEC: it offers "bring it back"').toBeDefined()

    const { row, open } = await heldTick('b1')
    const { first, confirmed } = await tapAndConfirm(said!.id, bring!.id, 'bring-back-')
    await run(2_900)
    expect(confirmed.done, 'the bring-back waits for the save').toBe(false)
    await landAll()
    expect([first.done, confirmed.done], 'it goes on after 3 s').toEqual([true, true])
    expect(h.waiting, 'SPEC: the save waits still').toBe(1)
    expect(h.imported, 'SPEC: three imports').toHaveLength(3)
    const line = chat().findLast((m) => m.body.startsWith('Brought back'))
    expect(line?.body, 'its line names the copy that lacks the change').toContain(
      late('put it back')
    )
    expect(copyRows(useMew.getState().restoreSnapshot), 'SPEC: that copy lacks it').not.toContain(
      row.id
    )
    expect(h.imported[2], 'SPEC: and so does what is brought back').not.toContain(row.id)
    await letGoAndCheck(open, row.id)
  })

  /* review m1: with records on, a restore reads the brain's times after the
     wait and before it takes its copy. A save that goes on in that gap is in
     the copy, so its line says nothing of a save */
  it("a file whose save goes on after 3 s, while the restore reads the brain's times: the copy holds the change, and its line says nothing of a save", async () => {
    await boot(true)
    const { row, open } = await heldTick('b1')
    const times = gate()
    h.holdTimes = times.at
    const restoring = settled(useMew.getState().importData(BACKUP))
    await run(3_000)
    await until(() => h.timesWaiting > 0)
    expect(h.timesWaiting, "SPEC: past 3 s, the restore reads the brain's times").toBeGreaterThan(0)
    expect(restoring.done, 'SPEC: and waits there').toBe(false)
    open()
    await run(1_000)
    expect(onDisk(), 'SPEC: the save went on, and its row is on the device').toContain(row.id)
    times.open()
    await landAll()
    expect(restoring, 'SPEC: the file came in').toEqual({ done: true, value: 'restored' })
    expect(
      copyRows(useMew.getState().restoreSnapshot),
      "SPEC: the restore's copy holds the change"
    ).toContain(row.id)
    expect(restoreLine()?.body, 'and its line says nothing of a save').not.toMatch(SAVING)
  })

  /* review m2: the import waits for a save until its row is on this device,
     and no longer. What the outbox does after that (the drain's timer and
     the Settings count) is no part of the change: a copy taken while it
     runs holds the row, so the line says nothing of a save */
  /** a tick whose row lands on the device, while the outbox's work after
      it waits at the ledger */
  const tickWithTail = async (blockId: string) => {
    h.holdDirty = gate().at
    const row = tick(blockId)
    await until(() => h.dirtyWaiting > 0)
    expect(h.dirtyWaiting, "SPEC: the save's work after its write waits").toBe(1)
    expect(onDisk(), 'SPEC: its row is on the device').toContain(row.id)
    return row
  }

  it("a file while a save's row is on the device and the outbox's work after it waits: the copy holds the change, and its line says nothing of a save", async () => {
    await boot(true)
    const row = await tickWithTail('b1')
    const restoring = settled(useMew.getState().importData(BACKUP))
    await landAll()
    expect(restoring, 'SPEC: the file came in').toEqual({ done: true, value: 'restored' })
    expect(h.dirtyWaiting, "SPEC: the outbox's work after the write waits still").toBe(1)
    expect(
      copyRows(useMew.getState().restoreSnapshot),
      "SPEC: the restore's copy holds the change"
    ).toContain(row.id)
    expect(restoreLine()?.body, 'and its line says nothing of a save').not.toMatch(SAVING)
  })

  it("a put-back while a save's row is on the device and the outbox's work after it waits: the copy set aside holds the change, and its line says nothing of a save", async () => {
    await restoreOffThenOn()
    const row = await tickWithTail('b-old')
    const c = chip()!
    const { first, confirmed } = await tapAndConfirm(c.msg.id, c.choice.id, 'set-aside-')
    await landAll()
    expect([first.done, confirmed.done], 'SPEC: the put-back is done').toEqual([true, true])
    expect(h.dirtyWaiting, "SPEC: the outbox's work after the write waits still").toBe(1)
    expect(h.imported, 'SPEC: two imports, the restore and the put-back').toHaveLength(2)
    expect(
      copyRows(useMew.getState().putBackSnapshot),
      'SPEC: the copy set aside holds the change'
    ).toContain(row.id)
    expect(putBackSaid()?.body, 'and its line says nothing of a save').not.toMatch(SAVING)
  })

  /* a save that outlasts the wait belongs to the copy the import replaced,
     and task 111 drops it once it goes on: the next import waits for none
     of it, and says nothing of it */
  it('a second file after one that went on past 3 s: it waits for nothing, and its line says nothing of a save', async () => {
    await boot(true)
    const { open } = await heldTick('b1')
    const first = settled(useMew.getState().importData(BACKUP))
    await landAll()
    expect(first, 'SPEC: the first restore went on').toEqual({ done: true, value: 'restored' })
    expect(restoreLine()?.body, 'SPEC: and said so').toContain(late('put it back'))
    expect(h.waiting, 'SPEC: the save waits still').toBe(1)

    const second = settled(useMew.getState().importData(BACKUP))
    await run(100)
    await loaded()
    await run(2_800)
    expect(second.done, 'the second restore waits for nothing').toBe(true)
    await landAll()
    expect(second, 'SPEC: it came in').toEqual({ done: true, value: 'restored' })
    expect(h.imported, 'SPEC: two imports').toHaveLength(2)
    expect(restoreLine()?.body, 'and its line says nothing of a save').not.toMatch(SAVING)
    open()
    await run(5_000)
  })
})
