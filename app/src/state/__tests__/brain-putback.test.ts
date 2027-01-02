/* MEMORY S6b, through the REAL store: a restore keeps a way back. Before a
   restore imports a backup, MEW keeps a snapshot; one tap afterwards puts
   back the local data AND, with brain records on, the brain's pages.

   The seams are brain-reconcile's: storage is the shared in-memory fake
   (export and import carry the week, captures, chat, memory and settings,
   as the real ones do, and an import keeps this device's keys and
   connections, SEC 2's restoredSettings), the ledger is the
   Map-backed OutboxLedger over the same memory map, and the brain fake keeps
   pages the way the pinned gbrain does. The desktop keeps the snapshot as a
   file here unless a test runs as the web build, and DS-1's backup file
   beside it. Any step of a put-back can be made to fail once, to cut it off
   there. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateKey } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import { RECONCILE_EVERY_MS } from '../../domain/memorySync'
import type { ChatMessage, MemoryEvent, PrefPayload, Settings } from '../../domain/types'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { PUT_BACK_LANDED_KEY, restoredSettings } from '../../adapters/storage-port'
import { untouchedSeed } from '../seedPrint'
import type { Snapshot } from '../../adapters/desktop'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  desktopShellOut,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

/* `committed`: the import's transaction commits, then the app is cut off
   before anything else runs; `drop`: the ledger lets go of a put-back;
   `state`: the ledger's put-back is read at a start (task 118) */
type Step = 'plan' | 'import' | 'committed' | 'imported' | 'apply' | 'drop' | 'state' | 'load'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* the brain: slug → page, with the server's own times (ms) */
  pages: new Map<string, { body: string; updatedAt: number; deletedAt: number | null }>(),
  stamp: 0,
  /* every call that changed the brain, and the snapshot and imports, in order */
  calls: [] as string[],
  /* gbrain's day-page timelines, which add_timeline_entry appends */
  timelines: new Map<string, { entries: { date: string; summary: string }[]; updatedAt: number }>(),
  tauri: true,
  sidecarEndpoint: null as null | ((e: { url: string; token: string }) => void),
  /* the snapshot file on the desktop, and the one a put-back keeps */
  file: null as string | null,
  asideFile: null as string | null,
  /* task 197: the copy from before an earlier restore whose way back was
     still offered, and its write failing */
  earlierFile: null as string | null,
  earlierWriteFails: false,
  /* the step a put-back is cut off at, once */
  failAt: null as Step | null,
  /* more cuts, each once, wherever they come (task 118) */
  also: [] as Step[],
  /* imports of a put-back's snapshot (the restore's own import is the first) */
  imports: 0,
  /* the desktop write of the copy a put-back keeps fails */
  asideWriteFails: false,
  /* the desktop write of a restore's way back fails (PERF 6 G1) */
  restoreWriteFails: false,
  /* the next read of this device's copy (a hydrate's load) fails, once */
  loadFails: false,
  /* DS-1's disk: mew-backup.json (it can be there and not open), the
     copies kept under a dated name, and what the shell did, in order */
  backup: null as string | null,
  readFails: false,
  kept: [] as string[],
  ops: [] as string[],
  /* what the shell runs when the window closes: the store's backup flush
     (registered at its module init) and the outbox's */
  closers: [] as { dirty: () => boolean; flush: () => Promise<void> }[],
  /* PERF 6: MEW's desktop side did not load at this start: every call
     answers as the facade does then (lazy-desktop.test.ts pins it) */
  shellOut: false,
  /* task 113: a dated copy the disk does not take; something run once
     inside the next hydrate, after it shows its tables (a backup flush in
     an import's window); and every page the brain was sent */
  keepRefused: false,
  inWindow: null as null | (() => Promise<void>),
  shellTicks: 0,
  /* the way back's copy answers this many turns later, as a disk does, and
     something run once at the next read of the put-back's copy */
  readTicks: 0,
  inRead: null as null | (() => Promise<void>),
  /* task 188 m4: the next backup writes wait at the disk, one gate each,
     in the order they reach it */
  writeGates: [] as Promise<void>[],
  ingests: [] as string[],
  /* task 141: the way back is read through the shell's own code, over a
     stand-in disk where a copy can be there and not open */
  viaShell: false,
  unreadable: [] as Snapshot[],
  /* every hydrate's read of the tables */
  loads: 0,
  /* the block writes fail (IndexedDB over quota, say) */
  blockWritesFail: false,
  /* task 114: the brain holds the next put of this page until `until`; the
     brain does not answer (its address stays the same, unlike a brain
     switched off, whose pages wait under another key) */
  putHold: null as { slug: string; until: Promise<void>; reached: boolean } | null,
  getPageHold: null as Promise<void> | null,
  brainDown: false,
  /* task 272: the next write of the restore's way back waits at the disk
     here, once, with what it carries; the id of each copy of it written,
     in order; and the copies a reload's line kept, offered at a start */
  restoreGate: null as Promise<void> | null,
  restoreWaiting: 0,
  heldWrite: null as string | null,
  wrote: [] as string[],
  held: [] as { name: string; json: string }[],
}))
/* the way-back files by name, as desktop.ts's SNAPSHOT_FILE has them */
const FILES = vi.hoisted((): Record<Snapshot, string> => ({
  restore: 'mew-backup-before-restore.json',
  'put-back': 'mew-backup-before-put-back.json',
  earlier: 'mew-backup-before-earlier-restore.json',
}))
const keptName = (n: number) => `mew-backup-kept-2026-06-10${n > 1 ? `-${n}` : ''}.json`
const keptAt = (file: string) => {
  const m = /^mew-backup-kept-2026-06-10(?:-(\d+))?\.json$/.exec(file)
  return m ? Number(m[1] ?? 1) - 1 : -1
}
const cut = (step: Step) => {
  const also = h.also.indexOf(step)
  if (h.failAt !== step && also < 0) return
  if (h.failAt === step) h.failAt = null
  else h.also.splice(also, 1)
  throw new Error(`cut off at ${step}`)
}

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
        /* a hydrate's read can be cut off (the app goes before it shows), and
           the next read of this device's copy can fail, once (#291 J6) */
        load: async () => {
          h.loads++
          cut('load')
          if (h.loadFails) {
            h.loadFails = false
            throw new Error('the copy did not open')
          }
          return base.load()
        },
        putBlocks: async (bs: { id: string }[]) => {
          if (h.blockWritesFail) throw new Error('QuotaExceededError')
          return base.putBlocks(bs as never)
        },
        deleteBlocks: async (ids: string[]) => {
          if (h.blockWritesFail) throw new Error('QuotaExceededError')
          return base.deleteBlocks(ids)
        },
        exportJson: async () =>
          JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            captures: [...fakeDb.captures.values()],
            chat: fakeDb.chatAsc(),
            memory: [...fakeDb.memory.values()],
            settings: fakeDb.settings,
          }),
        /* one transaction: a cut at `import` writes nothing; the put-back's
         mark commits with the tables (task 110), and a cut at `committed`
         comes after both */
        importJson: async (json: string, opts: { putBack?: string } = {}) => {
          h.imports++
          if (h.imports > 1) cut('import')
          h.calls.push('import')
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
          if (h.imports > 1) cut('committed')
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
        async setPutBack(...a: Parameters<typeof ledger.setPutBack>) {
          cut(!a[0] ? 'drop' : a[0].stage === 'imported' ? 'imported' : 'plan')
          return ledger.setPutBack(...a)
        },
        async applyPutBack(...a: Parameters<typeof ledger.applyPutBack>) {
          cut('apply')
          return ledger.applyPutBack(...a)
        },
      }
    },
  }
})
/* the put-back the ledger holds, as a start reads it, can be cut off */
vi.mock('../brainSync', async (importOriginal) => {
  const real = await importOriginal<typeof import('../brainSync')>()
  return {
    ...real,
    createBrainSync: (...a: Parameters<typeof real.createBrainSync>) => {
      const sync = real.createBrainSync(...a)
      const state = sync.putBackState
      /* task 151: when the outbox is told of a restore, among the imports */
      const told =
        (step: 'quiesce' | 'resume' | 'restored', fn: () => Promise<void>) => async () => {
          h.calls.push(step)
          return fn()
        }
      return Object.assign(sync, {
        putBackState: async () => {
          cut('state')
          return state()
        },
        quiesce: told('quiesce', sync.quiesce),
        resume: told('resume', sync.resume),
        restored: told('restored', sync.restored),
      })
    },
  }
})
/* PERF 6: with h.shellOut on, the whole shell answers as the facade does
   when MEW's desktop side did not load (SHELL_MISSING, pinned against the
   facade by lazy-desktop.test.ts); otherwise the disk below answers */
vi.mock('../../adapters/desktop', () => {
  const shell = desktopShellOut(
    {
      ...desktopMock(),
      isTauri: () => h.tauri,
      onBrainEndpoint: (cb: (e: { url: string; token: string }) => void) => {
        h.sidecarEndpoint = cb
      },
      restoreSnapshotPath: (which: Snapshot = 'restore') => `Documents/MEW/${FILES[which]}`,
      /* one file of each kind, replaced by the next; no disk on the web */
      writeRestoreSnapshot: async (json: string, which = 'restore') => {
        if (!h.tauri) return null
        if (which === 'restore') {
          const gate = h.restoreGate
          h.restoreGate = null
          if (gate) {
            h.heldWrite = json
            h.restoreWaiting++
            await gate
            h.restoreWaiting--
          }
          if (h.restoreWriteFails) return false
          h.calls.push('snapshot')
          h.wrote.push((JSON.parse(json) as { restoreSnapshot: { id: string } }).restoreSnapshot.id)
          h.file = json
        } else if (which === 'earlier') {
          if (h.earlierWriteFails) return false
          h.calls.push('earlier')
          h.earlierFile = json
        } else {
          if (h.asideWriteFails) return false
          h.calls.push('aside')
          h.asideFile = json
        }
        return true
      },
      SNAPSHOT_FILE: FILES,
      readRestoreSnapshot: async (which: Snapshot = 'restore') => {
        for (let i = 0; i < h.readTicks; i++) await Promise.resolve()
        const run = which === 'put-back' ? h.inRead : null
        if (run) {
          h.inRead = null
          await run()
        }
        return !h.tauri
          ? null
          : h.viaShell
            ? readThroughShell(which)
            : which === 'restore'
              ? h.file
              : which === 'earlier'
                ? h.earlierFile
                : h.asideFile
      },
      /* DS-1: mew-backup.json, or a kept copy by its name (the n-th is kept[n-1]) */
      backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
      readBackup: async (file = 'mew-backup.json') =>
        file === 'mew-backup.json'
          ? h.readFails
            ? null
            : h.backup
          : (h.held.find((c) => c.name === file)?.json ?? h.kept[keptAt(file)] ?? null),
      /* task 272: a held copy is offered at a start; "bring them back" gives
         it a kept name once its restore lands */
      heldCopies: async () => h.held.map((c) => c.name),
      endHeldCopy: async (file: string) => {
        const at = h.held.findIndex((c) => c.name === file)
        if (at < 0) return null
        h.kept.push(h.held.splice(at, 1)[0].json)
        return keptName(h.kept.length)
      },
      hasBackup: async (file = 'mew-backup.json') =>
        file === 'mew-backup.json' ? h.backup !== null : h.kept[keptAt(file)] !== undefined,
      keepBackup: async (json: string) => {
        if (h.keepRefused) return null
        h.kept.push(json)
        h.ops.push('keep')
        return `Documents/MEW/${keptName(h.kept.length)}`
      },
      /* mew-backup.json, or (while a copy is owed, DS-1 ruling 7) today's
         dated copy alone, which leaves mew-backup.json as it is: the log
         names which. A dated write answers with the name it wrote. */
      writeBackup: async (json: string, opts: { datedOnly?: boolean } = {}) => {
        const gate = h.writeGates.shift()
        if (gate) await gate
        if (opts.datedOnly) {
          h.ops.push('dated')
          return 'mew-backup-2026-06-10.json'
        }
        h.backup = json
        h.ops.push('write')
        return true
      },
      registerCloseFlush: (dirty: () => boolean, flush: () => Promise<void>) => {
        h.closers.push({ dirty, flush })
      },
    },
    () => h.tauri && h.shellOut
  )
  return {
    ...shell,
    /* hydrate waits on the shell right after it shows its tables: the
       window task 113 forces a backup flush into */
    desktopShellReady: () => {
      const run = h.inWindow
      h.inWindow = null
      if (!run && !h.shellTicks) return shell.desktopShellReady()
      return (async () => {
        if (run) await run()
        /* the shell answers a few turns later than the hydrate asks */
        for (let i = 0; i < h.shellTicks; i++) await Promise.resolve()
        return shell.desktopShellReady()
      })()
    },
  }
})
vi.mock('../../adapters/notify', () => notifyMock())
/** task 141: the shell's own read of the way back, over a stand-in disk
    that holds the three copies; one named in h.unreadable is there and does
    not open */
let actualShell: typeof import('../../adapters/desktopShell') | null = null
async function readThroughShell(which: Snapshot) {
  const shell = actualShell!
  const files = new Map<string, string | null>([
    [`MEW/${FILES.restore}`, h.file],
    [`MEW/${FILES['put-back']}`, h.asideFile],
    [`MEW/${FILES.earlier}`, h.earlierFile],
  ])
  const fs = {
    readTextFile: async (path: string) => {
      if (h.unreadable.some((w) => path === `MEW/${FILES[w]}`))
        throw new Error(`EACCES: permission denied, open '${path}'`)
      const c = files.get(path)
      if (c == null) throw new Error(`ENOENT: ${path}`)
      return c
    },
    readDir: async (dir: string) =>
      [...files.entries()]
        .filter(([p, c]) => c !== null && p.startsWith(`${dir}/`))
        .map(([p]) => ({ name: p.slice(dir.length + 1) })),
  }
  const g = globalThis as { window?: unknown }
  g.window = { __TAURI__: { fs, path: { BaseDirectory: { Document: 6 } } } }
  try {
    return await shell.readRestoreSnapshot(which)
  } finally {
    delete g.window
  }
}
vi.mock('../../adapters/brain/gbrainHttp', () => {
  /* the server's clock: never twice the same instant */
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  return {
    createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
      ...brainMock().createGbrainHttp(),
      async ingest(page: BrainPage) {
        if (!cfg.enabled()) return false
        h.ingests.push(
          `${page.slug} ${JSON.stringify((page as { timeline?: unknown }).timeline ?? null)}`
        )
        for (const entry of page.timeline ?? []) {
          const day = h.timelines.get(entry.slug) ?? { entries: [], updatedAt: 0 }
          /* the pin: ON CONFLICT (page, date, summary, source) DO NOTHING.
             MEW sends no source, so it is the empty string on every entry */
          if (!day.entries.some((e) => e.date === entry.date && e.summary === entry.summary)) {
            day.entries.push({ date: entry.date, summary: entry.summary })
            day.updatedAt = now()
          }
          h.timelines.set(entry.slug, day)
        }
        return true
      },
      async putRecord(page: BrainRecordPage) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        if (h.brainDown) throw new Error('brain is not answering')
        const hold = h.putHold
        if (hold?.slug === page.slug && !hold.reached) {
          hold.reached = true
          await hold.until
        }
        h.calls.push(`put ${page.slug}`)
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
        if (h.brainDown) throw new Error('brain is not answering')
        if (h.getPageHold) {
          const hold = h.getPageHold
          h.getPageHold = null
          await hold
        }
        const p = h.pages.get(slug)
        const day = h.timelines.get(slug)
        if ((!p || p.deletedAt !== null) && !day) return null
        return {
          slug,
          body: p?.body ?? '',
          updatedAt: iso(day?.updatedAt ?? p!.updatedAt),
        }
      },
      async listChanged(after?: string, opts?: { includeDeleted?: boolean }) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        if (h.brainDown) throw new Error('brain is not answering')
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
        h.calls.push(`restore ${slug}`)
        const p = h.pages.get(slug)
        if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: now() })
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, records, useMew, wayBackHere } from '../store'
import { setBrainRecords } from '../brainSync'
import { createGbrainHttp } from '../../adapters/brain/gbrainHttp'
import { NO_SYNC_STATE, createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import { isDayEvent } from '../../domain/memory'
import { choicesActive } from '../../domain/choices'
import { NOT_LOADED } from '../firstUse'
import { setSidecarBrain } from '../../adapters/brain/sidecar'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const DAY = 86_400_000
const BRAIN = 'http://brain.example.test:3131'
const REVIEW = {
  id: 'b1',
  title: 'Weekly review',
  dayKey: '2026-06-10',
  startMin: 14 * 60,
  endMin: 15 * 60,
  tag: 'work',
  status: 'open',
  kind: 'block',
}

const pref = (match: string, value: string): PrefPayload => ({
  kind: 'time-default',
  match,
  value,
  stated: `${match} ${value}`,
})
const row = (id: string, ts: number, p: PrefPayload): MemoryEvent => ({
  id,
  ts,
  kind: 'preference',
  dayKey: '2026-06-01',
  pref: p,
})
const done = (id: string, ts: number, title: string, day: string): MemoryEvent =>
  ({ id, ts, kind: 'completed', dayKey: day, title }) as MemoryEvent

/* this device before the restore: gym at 7, swim at 6, and yesterday's work */
const T0 = WED.getTime() - 5 * DAY
const MINE: MemoryEvent[] = [
  row('p-gym', T0, pref('gym', 'starts 07:00')),
  row('p-swim', T0, pref('swim', 'starts 06:00')),
  done('e-today', WED.getTime() - DAY, 'Standup', '2026-06-09'),
]
/* the backup: an older copy with gym at 8, piano, and work from a day the
   device no longer holds */
const BACKUP = JSON.stringify({
  blocks: [{ ...REVIEW, id: 'b-old', title: 'Old review' }],
  captures: [],
  chat: [],
  memory: [
    row('p-gym-old', T0 - DAY, pref('gym', 'starts 08:00')),
    row('p-piano', T0 - DAY, pref('piano', 'starts 18:00')),
    done('e-old', T0 - 2 * DAY, 'Piano', '2026-06-03'),
  ],
})

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async (records = true) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory: MINE,
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl: BRAIN,
      brainRecords: records,
    } as never,
    pristine,
  })
  await run(5_000)
}
/* the next launch (a reload on the web): every timer gone, the store
   emptied, then hydrated */
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(5_000)
}
const device = () => h.kv.get('deviceId') as string
const memory = () => useMew.getState().memory
const chat = () => useMew.getState().chat
const mewSaid = (re: RegExp) => chat().filter((m) => m.role === 'mew' && re.test(m.body))
const prefSlug = (p: PrefPayload) =>
  slugOfRef(
    { rec: 'preference', key: stateKey({ kind: 'preference', pref: p } as MemoryEvent)! },
    device()
  )
const daySlug = (day: string) => slugOfRef({ rec: 'events', day }, device())
const onBrain = (slug: string) => {
  const p = h.pages.get(slug)
  return p && p.deletedAt === null ? parseRecord(p.body) : null
}
/* the brain's pages as MEW reads them, mew/meta aside */
const brainPages = () =>
  Object.fromEntries([...h.pages.keys()].filter((s) => s !== META_SLUG).map((s) => [s, onBrain(s)]))
/* the local data as a backup holds it, with MEW's own lines about the
   put-back left out (task 118 gives them ids of their own); settings are
   the DS-1 tests' own (the once-a-day keys in them move with every pass) */
const exported = async () => {
  const { settings: _settings, ...all } = JSON.parse(await useMew.getState().exportData()) as {
    chat: ChatMessage[]
    memory: MemoryEvent[]
    settings: unknown
  }
  return {
    ...all,
    chat: all.chat.filter((m) => !/^Put back:/.test(m.body) && !m.id.startsWith('putback-')),
  }
}
const restore = async () => {
  await useMew.getState().importData(BACKUP)
  await run(5_000)
}
/** a row as this tab shows it (SessionLog: wayBackHere). On the web a way
    back's copy lives in the memory of the tab that made it: a reload holds
    none, so it shows no chip, while the stored row keeps its own (H8) */
const shown = (m: ChatMessage) =>
  wayBackHere(m, {
    web: !h.tauri,
    restore: useMew.getState().restoreSnapshot?.id ?? null,
    earlier: useMew.getState().restoreEarlier?.id ?? null,
    putBack: useMew.getState().putBackSnapshot?.id ?? null,
  })
const storedChip = (prefix: string) =>
  chat().some((m) => m.choices?.some((c) => c.id.startsWith(prefix)))
const chip = () => {
  const msg = chat()
    .map(shown)
    .findLast((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
  return msg ? { msg, choice: msg.choices!.find((c) => c.id.startsWith('put-back-'))! } : null
}
const putBack = async () => {
  const c = chip()!
  await useMew.getState().pickChoice(c.msg.id, c.choice.id)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
const RESTORED =
  "Restored. Your brain's pages for these records now match this backup. The week, captures, chat, and memory are back; keys stay per-device, so check Settings if the brain needs one."
const PUT_BACK_LINE =
  "Put back: your data and your brain's pages are as they were before the restore."

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
  /* task 141: the shell's own code, loaded once for the same reason */
  actualShell = await vi.importActual<typeof import('../../adapters/desktopShell')>(
    '../../adapters/desktopShell'
  )
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.timelines.clear()
  h.calls.length = 0
  h.stamp = 0
  h.tauri = true
  h.file = null
  h.asideFile = null
  h.earlierFile = null
  h.earlierWriteFails = false
  h.failAt = null
  h.also = []
  h.imports = 0
  h.asideWriteFails = false
  h.restoreWriteFails = false
  h.loadFails = false
  h.backup = null
  h.readFails = false
  h.shellOut = false
  h.viaShell = false
  h.unreadable = []
  h.loads = 0
  h.blockWritesFail = false
  h.kept = []
  h.ops = []
  h.keepRefused = false
  h.inWindow = null
  h.shellTicks = 0
  h.readTicks = 0
  h.inRead = null
  h.writeGates = []
  h.ingests = []
  h.putHold = null
  h.getPageHold = null
  h.brainDown = false
  h.restoreGate = null
  h.restoreWaiting = 0
  h.heldWrite = null
  h.wrote = []
  h.held = []
  setBrainRecords(true)
  /* a brain MEW has moved into */
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'brain-one', migratedAt: 0 })
  h.pages.set(META_SLUG, { body: meta.body, updatedAt: 1, deletedAt: null })
})
afterEach(() => {
  setBrainRecords(false)
  vi.clearAllTimers()
  vi.useRealTimers()
})

/* the profile on the brain, the restore landed, and what both held before */
async function restored() {
  await boot()
  expect(onBrain(prefSlug(pref('gym', '')))).toMatchObject({ status: 'active' })
  const before = { local: await exported(), brain: brainPages() }
  h.imports = 0
  await restore()
  /* the backup's records are on the brain */
  expect(onBrain(prefSlug(pref('gym', '')))).toMatchObject({
    event: { pref: { value: 'starts 08:00' } },
  })
  expect(onBrain(prefSlug(pref('piano', '')))).toMatchObject({ status: 'active' })
  expect(onBrain(daySlug('2026-06-03'))).toMatchObject({ events: [{ id: 'e-old' }] })
  return before
}

/* what the put-back leaves: the brain as before, and the pages only the
   restore brought read as let go */
function expectBrainAsBefore(before: Record<string, unknown>) {
  const now = brainPages()
  for (const [slug, page] of Object.entries(before)) expect(now[slug], slug).toEqual(page)
  expect(onBrain(prefSlug(pref('piano', '')))).toMatchObject({
    rec: 'preference',
    status: 'retired',
  })
  /* the day only the backup had: its event goes with a removal mark, so no
     device's merged read brings it back (MERGED DAY RULES c) */
  expect(onBrain(daySlug('2026-06-03'))).toMatchObject({
    rec: 'events',
    events: [],
    marks: [{ id: 'e-old', state: 'removed' }],
  })
  expect(Object.keys(now).sort()).toEqual(
    [...Object.keys(before), prefSlug(pref('piano', '')), daySlug('2026-06-03')].sort()
  )
}

describe('MEMORY S6b — a restore keeps a way back', () => {
  it('restore, then put it back', async () => {
    const before = await restored()
    const offered = chip()!
    expect(offered.msg.body).toBe(RESTORED)
    expect(offered.choice).toMatchObject({ label: 'put it back' })

    await putBack()
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    /* the rule the backup changed plans as it did before */
    expect(
      activePrefsFrom(memory(), null)
        .map((p) => `${p.match} ${p.value}`)
        .sort()
    ).toEqual(['gym starts 07:00', 'swim starts 06:00'])
    expect(chip()).toBeNull()
  })

  it('the put-back survives a sync', async () => {
    const before = await restored()
    await putBack()
    const after = await exported()
    const writes = h.calls.length

    await run(RECONCILE_EVERY_MS)
    await relaunch()
    await run(RECONCILE_EVERY_MS)
    /* nothing the backup brought comes back: piano stays let go, the old
       day stays off the brain's page, and nothing is taken from the brain */
    expect(await exported()).toEqual(after)
    expect(mewSaid(/^From your brain/)).toEqual([])
    expectBrainAsBefore(before.brain)
    expect(h.calls.slice(writes).filter((c) => !c.startsWith('import'))).toEqual([])
  })

  it('put it back while the brain is off', async () => {
    const before = await restored()
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(5_000)
    const writes = h.calls.length

    /* the local data returns at once */
    await putBack()
    expect(await exported()).toEqual({ ...before.local, chat: expect.any(Array) })
    expect((await exported()).memory).toEqual(before.local.memory)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([
      "Put back: your data is as it was before the restore, and your brain's pages follow as soon as it answers.",
    ])
    expect(h.calls.slice(writes).filter((c) => c.startsWith('put'))).toEqual([])

    /* the retires and the pages it put back reach the brain when it is back */
    useMew.getState().updateSettings({ brainEnabled: true })
    await run(5_000)
    expectBrainAsBefore(before.brain)
    await run(RECONCILE_EVERY_MS)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^From your brain/)).toEqual([])
  })

  it('the snapshot: written before the import, one file the next restore replaces; on the web it lasts until a reload', async () => {
    await boot()
    await restore()
    /* the second write adds what the restore left, so a put-back can say
       what changed since */
    expect(h.calls.filter((c) => c === 'snapshot' || c === 'import')).toEqual([
      'snapshot',
      'import',
      'snapshot',
    ])
    const first = JSON.parse(h.file!) as { memory: MemoryEvent[]; restoreSnapshot: { id: string } }
    expect(first.memory.map((e) => e.id).sort()).toEqual(MINE.map((e) => e.id).sort())
    expect(chip()!.choice.id).toBe(`put-back-${first.restoreSnapshot.id}`)

    /* a second restore replaces the file; the chip is its own */
    await restore()
    const second = JSON.parse(h.file!) as { restoreSnapshot: { id: string } }
    expect(second.restoreSnapshot.id).not.toBe(first.restoreSnapshot.id)
    expect(chip()!.choice.id).toBe(`put-back-${second.restoreSnapshot.id}`)

    /* on the desktop the chip outlasts a relaunch, while its file is there */
    await relaunch()
    expect(chip()).not.toBeNull()

    /* on the web the snapshot lives in memory: after a reload the chip is
       no longer offered, and the restore stands */
    h.tauri = false
    await restore()
    expect(chip()).not.toBeNull()
    await relaunch()
    expect(chip()).toBeNull()
    expect(storedChip('put-back-'), 'the stored row stays as it was').toBe(true)
    expect(memory().map((e) => e.id)).toContain('p-piano')
  })

  it('the second write fails after part of the file is written: the first copy still reads, and the chip stays (forward join J2)', async () => {
    const before = await restored()
    /* the writer is whole-file (temp + rename): a second write cut off
       leaves the first copy, the one from before the import, without what
       the restore left (desktop.test.ts proves the writer) */
    const first = JSON.parse(h.file!) as { restoreSnapshot: Record<string, unknown> }
    delete first.restoreSnapshot.since
    h.file = JSON.stringify(first)
    await relaunch()
    expect(chip()).not.toBeNull()
    /* with no record of what changed since, the tap asks first, then puts back */
    await putBack()
    const ask = chat().at(-1)!
    expect(ask.choices!.map((c) => c.id.startsWith('set-aside-'))).toEqual([true])
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect((await exported()).memory).toEqual(before.local.memory)
  })

  it('a snapshot that does not parse is never read as none: the chip stays and the line says the copy is out of reach (forward join J2)', async () => {
    await boot()
    await restore()
    const whole = h.file!
    const restoredWeek = await exported()
    /* a copy cut off partway, the way an in-place write left one */
    h.file = whole.slice(0, Math.floor(whole.length / 2))
    await relaunch()
    expect(chip()).not.toBeNull()
    await putBack()
    expect(chat().at(-1)!.body).toBe(
      'Documents/MEW/mew-backup-before-restore.json is out of reach just now, so your week stays as it is, and so does that copy, ready for another try.'
    )
    expect(chip()).not.toBeNull()
    expect((await exported()).memory).toEqual(restoredWeek.memory)
    expect(mewSaid(/^Put back:/)).toEqual([])
    /* once the file reads again, the same chip puts it back: the line above
       is a chat message since the restore, so the tap names it and keeps a
       copy of it first, as for any message */
    h.file = whole
    await putBack()
    const ask = chat().at(-1)!
    expect(ask.body).toMatch(
      /^Putting it back sets aside what changed here since the restore: 1 chat message\./
    )
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
  })

  it('an interrupted put-back: the next tap or the next start finishes it, as if never cut off', async () => {
    for (const step of [null, 'plan', 'import', 'imported', 'apply'] as (Step | null)[]) {
      h.dirty.clear()
      h.base.clear()
      for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
      for (const k of [...h.pages.keys()]) if (k !== META_SLUG) h.pages.delete(k)
      const before = await restored()
      h.failAt = step
      await putBack()
      expect(h.failAt, String(step)).toBeNull()
      /* the chip is still offered until the snapshot is in: tap again;
         after that, the next start finishes it */
      if (chip()) await putBack()
      else if (step) await relaunch()
      /* the end state is the uninterrupted one: the data and the brain as
         they were before the restore, one line, nothing left under way */
      expect({ step, local: await exported() }).toEqual({ step, local: before.local })
      expectBrainAsBefore(before.brain)
      expect(
        mewSaid(/^Put back:/).map((m) => m.body),
        String(step)
      ).toEqual([PUT_BACK_LINE])
      expect(h.kv.get('brainPutBack'), String(step)).toBeUndefined()
      expect(chip(), String(step)).toBeNull()
    }
  })

  it('on the web, a reload just after the snapshot is imported finishes the put-back; one before the import lets the restore stand', async () => {
    h.tauri = false
    const before = await restored()
    h.failAt = 'imported'
    await putBack()
    expect(h.failAt).toBeNull()
    /* the snapshot in memory goes with the reload; the local data is
       already the snapshot's, so the next start finishes the rest */
    await relaunch()
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expect(h.kv.get('brainPutBack')).toBeUndefined()

    /* cut off at the import itself, the reload leaves the restore as it was */
    for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
    for (const k of [...h.pages.keys()]) if (k !== META_SLUG) h.pages.delete(k)
    h.dirty.clear()
    h.base.clear()
    await restored()
    const restoredCopy = await exported()
    h.failAt = 'import'
    await putBack()
    await relaunch()
    const now = await exported()
    expect({ ...now, chat: now.chat.length }).toEqual({
      ...restoredCopy,
      chat: restoredCopy.chat.length,
    })
    expect(memory().map((e) => e.id)).toContain('p-piano')
    expect(chip()).toBeNull()
    expect(h.kv.get('brainPutBack')).toBeUndefined()
  })

  it('a tap after changes names what it sets aside, and the confirming tap keeps a copy first that one tap brings back', async () => {
    const before = await restored()
    /* since the restore: the brain is away, a capture, and a block done (with
       MEW's line for it) */
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(5_000)
    useMew.getState().capture('Call the dentist')
    useMew.getState().toggleComplete('b-old')
    await run(5_000)
    const imports = h.imports

    /* the tap names what it would set aside and waits for one more */
    await putBack()
    expect(h.imports).toBe(imports)
    expect(memory().some((e) => e.id === 'p-piano')).toBe(true)
    const ask = chat().at(-1)!
    expect(ask.body).toBe(
      'Putting it back sets aside what changed here since the restore: 1 block, 1 capture, 1 chat message and 1 memory change. I keep a copy of that first in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
    )
    expect(ask.choices!.map((c) => [c.id.startsWith('set-aside-'), c.label])).toEqual([
      [true, 'put it back'],
    ])

    /* the confirming tap keeps that copy before anything is put back */
    h.calls.length = 0
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.calls.filter((c) => c === 'aside' || c === 'import')).toEqual(['aside', 'import'])
    const aside = JSON.parse(h.asideFile!) as { captures: { title: string }[] }
    expect(aside.captures.map((c) => c.title)).toEqual(['Call the dentist'])
    expect((await exported()).memory).toEqual(before.local.memory)
    expect(useMew.getState().captures).toEqual([])
    const line = chat().findLast((m) => /^Put back:/.test(m.body))!
    expect(line.body).toBe(
      "Put back: your data is as it was before the restore, and your brain's pages follow as soon as it answers. What changed since is kept in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back."
    )

    /* one tap brings it back, as a restore of that copy, with its own line
       (what came back) and its own way back */
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    expect(bring.label).toBe('bring it back')
    await useMew.getState().pickChoice(line.id, bring.id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
    expect(memory().some((e) => e.id === 'p-piano')).toBe(true)
    expect(chip()!.msg.body).toBe(
      "Brought back what the put-back set aside: 1 block, 1 capture, 1 chat message and 1 memory change. Your brain's pages for these records follow as soon as it answers, and what it holds beyond them comes back here too."
    )
    expect(chat().some((m) => /^Restored/.test(m.body) && m.id === chat().at(-1)!.id)).toBe(false)
  })

  it('with nothing changed since the restore the tap acts at once; on the web the copy a put-back keeps lasts until a reload', async () => {
    h.tauri = false
    await restored()
    await putBack()
    expect(chat().some((m) => /^Putting it back/.test(m.body))).toBe(false)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])

    /* a change, then a put-back: the copy it keeps is in memory here */
    for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
    for (const k of [...h.pages.keys()]) if (k !== META_SLUG) h.pages.delete(k)
    h.dirty.clear()
    h.base.clear()
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    expect(ask.body).toBe(
      'Putting it back sets aside what changed here since the restore: 1 capture. I keep a copy of that first, until this tab is reloaded or closed, and one tap brings it back.'
    )
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.calls).not.toContain('aside')
    expect(mewSaid(/^Put back:/).at(-1)!.body).toBe(
      `${PUT_BACK_LINE} What changed since is kept until this tab is reloaded or closed, and one tap brings it back.`
    )
    const bringing = () =>
      chat()
        .map(shown)
        .some((m) => m.choices?.some((c) => c.id.startsWith('bring-back-')))
    expect(bringing()).toBe(true)
    await relaunch()
    expect(bringing()).toBe(false)
    expect(storedChip('bring-back-'), 'the stored row stays as it was').toBe(true)
  })

  it('on the desktop, a copy whose file write fails is kept until MEW is reloaded or closed, and the line says so', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    h.asideWriteFails = true
    await putBack()
    const ask = chat().at(-1)!
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.calls).not.toContain('aside')
    expect(mewSaid(/^Put back:/).at(-1)!.body).toBe(
      `${PUT_BACK_LINE} What changed since is kept until MEW is reloaded or closed, and one tap brings it back.`
    )
  })

  it('with brain records on, a rule changed since the restore is named, also once it reached the brain', async () => {
    await restored()
    /* the memory console's forget, outside chat, lands on the brain */
    useMew.getState().forgetStandingPref(pref('gym', 'starts 08:00'))
    await run(5_000)
    expect(h.dirty.size).toBe(0)
    const imports = h.imports
    await putBack()
    expect(h.imports).toBe(imports)
    expect(chat().at(-1)!.body).toBe(
      /* the forget's receipt in chat (task 91), the forget's row, and the
         rule's row it replaces */
      'Putting it back sets aside what changed here since the restore: 1 chat message and 2 memory changes. I keep a copy of that first in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
    )
  })

  it('with brain records off, restore and put-back work on local data alone', async () => {
    await boot(false)
    const before = await exported()
    const writes = h.calls.filter((c) => !['snapshot', 'import', 'aside'].includes(c)).length
    await restore()
    expect(chip()!.msg.body).toBe(
      'Restored — the week, captures, chat, and memory are back. Keys stay per-device; check Settings if the brain needs one.'
    )
    await putBack()
    expect(await exported()).toEqual(before)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([
      'Put back: your data is as it was before the restore.',
    ])
    expect(h.calls.filter((c) => !['snapshot', 'import', 'aside'].includes(c))).toHaveLength(writes)
    expect(h.kv.get('brainPutBack')).toBeUndefined()
  })

  it("restoring another device's backup and putting it back leaves that device's history whole, on both", async () => {
    await boot()
    /* B, another machine on the same brain: two days of its own work, and
       a block of a machine long gone that B adopted (its origin has no
       page), land on B's pages after this device last read the brain */
    const B = 'd-b0000000'
    let onB: MemoryEvent[] = []
    const bLedger = createMemoryOutboxLedger({
      memory: new Map(),
      kv: new Map<string, unknown>([['deviceId', B]]),
    })
    await bLedger.setSyncState('b', { ...NO_SYNC_STATE, brainId: 'brain-one' })
    const b = (await import('../brainOutbox')).createBrainOutbox({
      openLedger: () => bLedger,
      brain: createGbrainHttp({ url: () => BRAIN, token: () => '', enabled: () => true }),
      brainKey: () => 'b',
      brainOn: () => true,
      link: () => BRAIN,
      memory: () => onB,
      mergeEvents: async (day, events) => {
        onB = [...onB.filter((e) => !isDayEvent(e) || e.dayKey !== day), ...events]
        return true
      },
      ready: () => true,
      now: () => Date.now(),
    })
    const mine = [
      { ...done('b-mon', T0, 'Gym', '2026-06-04'), by: B },
      { ...done('b-tue', T0, 'Piano', '2026-06-05'), by: B },
      { ...done('gone-tue', T0, 'Run', '2026-06-05'), by: 'd-gone0000' },
    ]
    const ofB = (list: MemoryEvent[]) => list.filter((e) => mine.some((m) => m.id === e.id))
    onB = [...mine]
    await b.save(mine)
    await b.drain(true)
    const dayOfB = (day: string) =>
      parseRecord(h.pages.get(slugOfRef({ rec: 'events', day }, B))?.body ?? '')
    expect(dayOfB('2026-06-04')).toMatchObject({ events: [{ id: 'b-mon' }] })

    /* this device restores B's backup: all of that, and one more block of
       the machine long gone, which no page here holds */
    const before = await exported()
    h.imports = 0
    await useMew.getState().importData(
      JSON.stringify({
        blocks: [],
        captures: [],
        chat: [],
        memory: [...mine, { ...done('gone-wed', T0, 'Swim', '2026-06-04'), by: 'd-gone0000' }],
      })
    )
    await run(5_000)
    await putBack()
    /* the data as before, with B's days as the brain holds them */
    const back = await exported()
    expect({ ...back, memory: back.memory.filter((e) => !ofB([e]).length) }).toEqual(before)
    expect(ofB(back.memory)).toEqual(mine)

    /* a put-back marks only what this device made: the block of the
       machine long gone that the restore put on this device's page leaves
       that page without a mark, as B's own and B's adopted one do; their
       origin decides */
    expect(onBrain(daySlug('2026-06-04'))).toMatchObject({ events: [] })
    const marked = [...h.pages.values()].flatMap((p) => {
      const r = parseRecord(p.body)
      return r?.rec === 'events' ? (r.marks ?? []).map((m) => m.id) : []
    })
    expect(marked).toEqual([])

    /* B's history stays whole: on B after its next sync, and here once this
       device reads the brain again */
    await b.drain(true)
    expect(ofB(onB)).toEqual(mine)
    expect(onB.map((e) => e.id)).not.toContain('gone-wed')
    await run(RECONCILE_EVERY_MS)
    const days = memory()
      .filter(isDayEvent)
      .map((e) => e.id)
    expect(days).toEqual(expect.arrayContaining(['b-mon', 'b-tue', 'gone-tue']))
    expect(days).not.toContain('gone-wed')
  })
})

/* another device on the same brain: its own ledger and outbox, offline until
   the test brings it online (the browser check's second desk) */
async function anotherDevice(id: string) {
  let online = false
  let held: MemoryEvent[] = []
  const ledger = createMemoryOutboxLedger({
    memory: new Map(),
    kv: new Map<string, unknown>([['deviceId', id]]),
  })
  await ledger.setSyncState('b', { ...NO_SYNC_STATE, brainId: 'brain-one' })
  const outbox = (await import('../brainOutbox')).createBrainOutbox({
    openLedger: () => ledger,
    brain: createGbrainHttp({ url: () => BRAIN, token: () => '', enabled: () => online }),
    brainKey: () => 'b',
    brainOn: () => online,
    link: () => BRAIN,
    memory: () => held,
    mergeEvents: async (day, events) => {
      held = [...held.filter((e) => !isDayEvent(e) || e.dayKey !== day), ...events]
      return true
    },
    ready: () => true,
    now: () => Date.now(),
  })
  return {
    ids: () => held.map((e) => e.id),
    /* a mew logged there, saved on that device first */
    async log(e: MemoryEvent) {
      held = [...held, e]
      await outbox.save([e])
    },
    /* its backup: what that device holds */
    backup: (blocks: unknown[] = []) =>
      JSON.stringify({ blocks, captures: [], chat: [], memory: held }),
    async comeOnline() {
      online = true
      await outbox.drain(true)
      await outbox.drain(true)
    },
  }
}
const marksOnBrain = () =>
  [...h.pages.values()].flatMap((p) => {
    const r = parseRecord(p.body)
    return r?.rec === 'events' ? (r.marks ?? []).map((m) => `${m.id}:${m.state}`) : []
  })
const B_ID = 'd-b1111111'
const B_REVIEW = {
  ...done('b-review', WED.getTime() - 60_000, 'B-side review', '2026-06-10'),
  plannedMin: 30,
  by: B_ID,
} as MemoryEvent
const B_BLOCK = {
  ...REVIEW,
  id: 'b-review-block',
  title: 'B-side review',
  startMin: 8 * 60,
  endMin: 8 * 60 + 30,
  status: 'done',
}
const tap = async (msg: ChatMessage, choiceId: string) => {
  await useMew.getState().pickChoice(msg.id, choiceId)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
const say = async (text: string) => {
  await useMew.getState().speak(text)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}

describe('MEMORY S6b — the round after the browser check', () => {
  it('A: the way back stays open after a message of yours: restore, say something, tap the chip', async () => {
    const before = await restored()
    await run(60_000)
    await say('hello there')
    /* your message and MEW's answer came after the restore line; its chip is live */
    const offered = chip()!
    expect(offered.msg.body).toBe(RESTORED)
    expect(choicesActive(chat(), offered.msg)).toBe(true)

    await putBack()
    const ask = chat().at(-1)!
    expect(ask.body).toBe(
      'Putting it back sets aside what changed here since the restore: 2 chat messages. I keep a copy of that first in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
    )
    await tap(ask, ask.choices![0].id)
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
  })

  it('A: typed "put it back" after a message runs the put-back; "undo that" stays the last change\'s undo', async () => {
    const before = await restored()
    await run(60_000)
    /* "undo that" is the last change's undo, and the restore is no such change */
    const at = chat().length
    await say('undo that')
    expect(memory().some((e) => e.id === 'p-piano')).toBe(true)
    expect(mewSaid(/^Put back:/)).toEqual([])
    expect(choicesActive(chat(), chip()!.msg)).toBe(true)
    /* your message, the card of what MEW did, and its answer */
    expect(
      chat()
        .slice(at)
        .map((m) => m.role)
    ).toEqual(['user', 'tool', 'mew'])

    /* "put it back" is the chip's tap: with something said since, it asks
       first, counting your own message too. Task 78 (M10) added the memory
       change: the restore's reconcile adopted the brain's swim page, and
       "undo that", with no change of the owner's own pending, took that
       adoption back (it used to decline here) */
    await say('put it back')
    expect(chat().at(-1)!.body).toMatch(
      /^Putting it back sets aside what changed here since the restore: 3 chat messages and 1 memory change\. /
    )
    expect(memory().some((e) => e.id === 'p-piano')).toBe(true)
    /* and once more confirms, as the ask's own chip does */
    await say('put it back')
    expect(await exported()).toEqual(before.local)
    expect(mewSaid(/^Put back:/).at(-1)!.body).toBe(
      `${PUT_BACK_LINE} What changed since is kept in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.`
    )
  })

  it('A: "undo the restore" is the same tap, and with nothing changed it puts back at once', async () => {
    const before = await restored()
    await say('undo the restore')
    expect(chat().some((m) => /^Putting it back/.test(m.body))).toBe(false)
    expect(await exported()).toEqual(before.local)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
  })

  it("B: a put-back marks only this device's events: another device's, not yet on the brain, stays with it", async () => {
    await boot()
    const b = await anotherDevice(B_ID)
    /* B, offline, checks off a review; B has no page for today yet */
    await b.log(B_REVIEW)
    const before = await exported()
    await useMew.getState().importData(b.backup())
    await run(5_000)
    expect(memory().map((e) => e.id)).toContain('b-review')
    await putBack()

    /* here: as before the restore, and no page marks B's review removed */
    expect(await exported()).toEqual(before)
    expect(marksOnBrain()).toEqual([])
    /* B comes online: its review stays, and this device takes it from B's page */
    await b.comeOnline()
    expect(b.ids()).toContain('b-review')
    /* this device's next read of the day pages (its next start) takes it
       from B's page: its origin decided */
    await relaunch()
    expect(memory().map((e) => e.id)).toContain('b-review')
    expect(b.ids()).toContain('b-review')
    expect(marksOnBrain()).toEqual([])
  })

  it("B: another device's backup, then this device's own older one: that device keeps its event", async () => {
    await boot()
    const own = await useMew.getState().exportData()
    const b = await anotherDevice(B_ID)
    await b.log(B_REVIEW)
    await useMew.getState().importData(b.backup())
    await run(5_000)
    await useMew.getState().importData(own)
    await run(5_000)
    await b.comeOnline()
    expect(b.ids()).toContain('b-review')
    expect(marksOnBrain()).toEqual([])
  })

  it("B: this device's own delete of another device's event, not yet on the brain, holds on both", async () => {
    await boot()
    const b = await anotherDevice(B_ID)
    await b.log(B_REVIEW)
    await useMew.getState().importData(b.backup([B_BLOCK]))
    await run(5_000)
    /* the owner removes the done block here: its completion goes with a mark */
    useMew.getState().removeBlock(B_BLOCK.id)
    await run(60_000)
    expect(memory().map((e) => e.id)).not.toContain('b-review')
    expect(marksOnBrain()).toEqual(['b-review:removed'])

    await b.comeOnline()
    expect(b.ids()).not.toContain('b-review')
    await relaunch()
    expect(memory().map((e) => e.id)).not.toContain('b-review')
  })

  it('C: after a restore made while the brain is away, a tap with nothing changed puts back at once', async () => {
    await boot()
    const before = await exported()
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(5_000)
    await restore()
    /* the restore's own pages wait for the brain, and the next start marks
       them again; nobody changed anything */
    await relaunch()
    expect(h.dirty.size).toBeGreaterThan(0)
    await putBack()
    expect(chat().some((m) => /^Putting it back/.test(m.body))).toBe(false)
    expect(chat().some((m) => m.choices?.some((c) => c.id.startsWith('bring-back-')))).toBe(false)
    expect((await exported()).memory).toEqual(before.memory)
  })

  it.each([
    ['not JSON', 'hello, this is a text file'],
    ['an empty file', ''],
    ['an array', '[]'],
  ])(
    'D: %s changes nothing, says so in one line, and the earlier way back keeps working',
    async (_what, file) => {
      const before = await restored()
      const restoredCopy = await exported()
      const snapshot = h.file
      const lines = chat().length
      await expect(useMew.getState().importData(file)).resolves.toBe('not-a-backup')
      await run(5_000)
      /* nothing changed: no snapshot, no import, one line */
      expect(h.file).toBe(snapshot)
      expect(await exported()).toEqual({ ...restoredCopy, chat: expect.any(Array) })
      expect(
        chat()
          .slice(lines)
          .map((m) => m.body)
      ).toEqual([
        'Your week stays just as it was. To restore, pick a MEW backup: the .json that "download" under Backup & restore saves, with your blocks and memory in it.',
      ])
      /* the restore's chip is live and puts back what was there before it */
      expect(choicesActive(chat(), chip()!.msg)).toBe(true)
      await putBack()
      const ask = chat().at(-1)!
      if (ask.choices?.some((c) => c.id.startsWith('set-aside-'))) await tap(ask, ask.choices[0].id)
      expect(await exported()).toEqual(before.local)
    }
  )

  it('H: the nudges MEW posts again after a restore are no change of yours: a tap puts back at once', async () => {
    await restored()
    /* today's brief, posted again after the restore line (a restore or a
       put-back replaces chat, and hydrate posts a nudge whose card is gone) */
    await run(60_000)
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        {
          id: 'n-brief',
          role: 'nudge',
          nudgeType: 'morning-brief',
          body: 'today: 1 block',
          ts: Date.now(),
        },
      ],
    }))
    await putBack()
    expect(chat().some((m) => /^Putting it back/.test(m.body))).toBe(false)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
  })

  it('G: "bring it back" answers with its own line, and the way back chips stay open through messages', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    await tap(ask, ask.choices![0].id)
    const line = chat().at(-1)!
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    expect(bring.lasting).toBe(true)
    await run(60_000)
    await say('hello there')
    expect(choicesActive(chat(), line)).toBe(true)
    /* task 97 (N6): your message and MEW's answer came after the put-back,
       so the tap names them and asks once more, as a put-back asks */
    await tap(line, bring.id)
    expect(useMew.getState().captures).toEqual([])
    const again = chat().at(-1)!
    expect(again.body).toBe(
      'Bringing it back sets aside what changed here since the put-back: 2 chat messages. I keep a copy of that first in Documents/MEW/mew-backup-before-restore.json, and one tap puts it back.'
    )
    await tap(again, again.choices![0].id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
    const said = chat().at(-1)!
    expect(said.body).toBe(
      "Brought back what the put-back set aside: 1 capture. Your brain's pages for these records now match this backup."
    )
    expect(said.choices!.map((c) => [c.label, c.lasting])).toEqual([['put it back', true]])
  })
})

/* task 97: a bring-back sets aside what changed since the put-back, as a
   put-back sets aside what changed since the restore (N6), and a chat line
   counts by its id, never by its clock (N2) */
describe('task 97 — the ask before a bring-back, and chat counted by id', () => {
  it('bring it back after a change made since the put-back asks first', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    await tap(ask, ask.choices![0].id)
    const line = chat().findLast((m) => /^Put back:/.test(m.body))!
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    /* since the put-back: a capture */
    useMew.getState().capture('Buy milk')
    await run(5_000)
    const imports = h.imports

    /* the tap names what it would set aside and waits for one more */
    await tap(line, bring.id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Buy milk'])
    expect(h.imports).toBe(imports)
    const again = chat().at(-1)!
    expect(again.body).toBe(
      'Bringing it back sets aside what changed here since the put-back: 1 capture. I keep a copy of that first in Documents/MEW/mew-backup-before-restore.json, and one tap puts it back.'
    )
    expect(again.choices!.map((c) => [c.id.startsWith('bring-back-'), c.label])).toEqual([
      [true, 'bring it back'],
    ])

    /* the confirming tap brings it back, and its own way back holds the
       capture made since */
    await tap(again, again.choices![0].id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
    const said = chat().at(-1)!
    expect(said.body).toMatch(/^Brought back what the put-back set aside: 1 capture\. /)
    expect(said.choices!.map((c) => c.label)).toEqual(['put it back'])
    await tap(said, said.choices![0].id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Buy milk'])
  })

  it('a backup line stamped later than this restore is no change since: the tap puts back at once', async () => {
    await boot()
    const ahead = JSON.stringify({
      ...(JSON.parse(BACKUP) as Record<string, unknown>),
      chat: [
        { id: 'c-ahead', role: 'user', body: 'said on a clock ahead', ts: WED.getTime() + DAY },
      ],
    })
    await useMew.getState().importData(ahead)
    await run(5_000)
    expect(chat().some((m) => m.id === 'c-ahead')).toBe(true)
    await putBack()
    expect(chat().some((m) => /^Putting it back/.test(m.body))).toBe(false)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
  })
})

/* #263's forward, ruled: DS-1 through one door. A put-back and its resume at
   start import the way a restore does (importTables): a copy still owed
   stays owed; the hydrate inside the import is no start, so it makes no
   start-up offer and writes no backup. After a restore, any open offer is
   answered, and an offer's hold never comes back with the copy. A put-back
   (task 113, R1) brings back this device's own hold and offer from before
   the restore where the disk still matches them, and keeps and offers a
   copy owed once its own line is said. */
describe('DS-1 through the one door: a put-back imports as a restore does', () => {
  /* the owner's backup on disk, as their last session wrote it */
  const OWNERS = JSON.stringify({
    ...(JSON.parse(BACKUP) as object),
    blocks: [{ ...REVIEW, id: 'b-disk', title: 'Planning from the disk' }],
  })
  const machine = () => {
    const s = useMew.getState().settings
    return { hold: s.backupHold, offer: s.backupOffer }
  }
  const offers = () => chat().filter((m) => m.nudgeType === 'restore')
  /* DS-1's line when it keeps a backup that was offered, and offers the copy */
  const keptLines = () => chat().filter((m) => /^Your earlier backup is kept as/.test(m.body))
  /* a new install on the desktop: the seed fills it, with the brain on */
  const seededBoot = async (records = true) => {
    await freshStore(useMew, {
      at: WED,
      settings: {
        sustenance: 'off',
        brainEnabled: true,
        brainUrl: BRAIN,
        brainRecords: records,
      } as never,
      pristine,
    })
    await run(5_000)
  }
  /* "put it back" after a change: the first tap names what it sets aside */
  const askToPutBack = async () => {
    await putBack()
    const ask = chat().at(-1)!
    expect(ask.body).toMatch(/^Putting it back sets aside what changed here since the restore/)
    return ask
  }
  const confirm = (ask: ChatMessage) => tap(ask, ask.choices![0].id)

  /* while a copy is owed, mew-backup.json is never written or renamed: its
     bytes and its name stay; the writes may hold today's dated copy only
     (the manager's ruling on DS-1 ruling 7, #291's forward J4) */
  const expectOwedFileKept = () => {
    expect(h.backup).toBe(OWNERS)
    expect(h.ops.filter((op) => op !== 'dated')).toEqual([])
  }

  /* the window closes: each close hook with something waiting runs (the
     backup's writes the backup, as its 30 s timer would) */
  const closeWindow = async () => {
    for (const c of h.closers) if (c.dirty()) await c.flush()
  }

  /* the backup was there and did not open at the boot (a cloud file
     offline): a copy is owed (hold 'keep'), and so is the offer. The owner
     restores a file of their own, which answers the offer, and adds a
     capture; MEW closes while the file still does not open */
  async function owedThenRestored() {
    h.backup = OWNERS
    h.readFails = true
    await seededBoot()
    expect(machine()).toEqual({ hold: 'keep', offer: 'mew-backup.json' })
    await useMew.getState().importData(BACKUP)
    await run(5_000)
    expect(machine()).toEqual({ hold: 'keep', offer: undefined })
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await closeWindow()
    expectOwedFileKept()
  }

  /* a seeded boot offers the owner's backup; the tap brings it back, and the
     owner adds a capture. `restored`: the profile as the put-back finds it */
  async function acceptedThenChanged(records = true) {
    h.backup = OWNERS
    await seededBoot(records)
    expect(machine()).toEqual({ hold: 'offer', offer: 'mew-backup.json' })
    useMew.getState().nudgeAction(offers()[0].id, 'accept')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(chip()!.msg.body).toMatch(/^Restored/)
    expect(useMew.getState().blocks.map((b) => b.title)).toEqual(['Planning from the disk'])
    expect(machine()).toEqual({ hold: undefined, offer: undefined })
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    const ask = await askToPutBack()
    return { ask, restored: await useMew.getState().exportData() }
  }

  /* the end of offer -> accept -> put it back, cut off or not */
  async function expectPutBackOfAnOffer(restored: string) {
    expect(machine()).toEqual({ hold: undefined, offer: undefined })
    expect(offers().filter((m) => !m.resolved)).toEqual([])
    expect(useMew.getState().blocks.map((b) => b.title)).not.toContain('Planning from the disk')
    /* mew-backup-before-put-back.json: the profile the put-back set aside */
    const { restoreSnapshot: _way, ...copy } = JSON.parse(h.asideFile!) as Record<string, unknown>
    expect(JSON.stringify(copy)).toBe(restored)
    /* and one tap brings it back */
    const line = mewSaid(/^Put back:/).at(-1)!
    expect(line.body).toMatch(
      /What changed since is kept in Documents\/MEW\/mew-backup-before-put-back\.json, and one tap brings it back\.$/
    )
    await tap(line, line.choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
    expect(useMew.getState().blocks.map((b) => b.title)).toEqual(['Planning from the disk'])
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
    expect(machine()).toEqual({ hold: undefined, offer: undefined })
    /* the offered backup came back by the tap: backups go on, and none is
       kept under a dated name */
    expect(h.kept).toEqual([])
  }

  /* task 113, R1: the copy owed before the restore is owed again, with its
     offer: it is kept after the put-back's line, and offered in one line */
  const expectOwedCopyOffered = () => {
    const said = chat().map((m) => m.body)
    const kept = keptLines()
    expect(kept).toHaveLength(1)
    expect(kept[0].body).toBe(
      "Your earlier backup is kept as Documents/MEW/mew-backup-kept-2026-06-10.json, and this week's backups go on from here. Want me to bring it back?"
    )
    expect(kept[0].actions!.map((a) => a.id)).toEqual(['accept', 'decline'])
    expect(said.indexOf(kept[0].body)).toBeGreaterThan(said.findIndex((b) => /^Put back:/.test(b)))
    /* the card from before the restore is settled by it, not by the data */
    expect(offers().filter((m) => m.resolved === 'answered by the data brought back')).toEqual([])
    expect(offers().filter((m) => !m.resolved)).toEqual([kept[0]])
    expect(h.kept).toEqual([OWNERS])
    expect(machine()).toEqual({ hold: undefined, offer: 'mew-backup-kept-2026-06-10.json' })
  }

  it('(a) a put-back runs its hydrate as an import: no start-up offer and no backup in it; once said, the copy owed before the restore is kept and offered', async () => {
    await owedThenRestored()
    h.readFails = false // the file opens now
    await confirm(await askToPutBack())
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expectOwedCopyOffered()
    /* the put-back is the untouched seed: nothing is written over the file
       (the dated copies are #291's ruling 7, from while it did not open) */
    expect(h.ops.filter((op) => op !== 'dated')).toEqual(['keep'])
  })

  it.each(['imported', 'load'] as Step[])(
    '(a) cut off after its import (at %s), finished at the next start: no start-up offer and no backup in it; once said, the copy owed before the restore is kept and offered',
    async (step) => {
      await owedThenRestored()
      h.readFails = false
      const ask = await askToPutBack()
      /* cut off after its import (task 118: the next start finishes it, and
       imports nothing; one cut before it keeps the chip for a fresh tap).
       At 'load' the screen never showed it, so the next start opens on the
       snapshot's settings, with its copy and offer owed: the put-back's
       landing answers that offer, so the start keeps nothing and says
       nothing first (reviewer-mem, m1) */
      h.failAt = step
      await confirm(ask)
      expect(h.failAt).toBeNull()
      expect(mewSaid(/^Put back:/)).toEqual([])
      expectOwedFileKept()
      expect(keptLines()).toEqual([])
      await relaunch()
      expect(mewSaid(/^Put back:/)).toHaveLength(1)
      expectOwedCopyOffered()
      expect(h.ops.filter((op) => op !== 'dated')).toEqual(['keep'])
    }
  )

  it('(b) a put-back made while a copy is owed leaves it owed, with the offer it had before the restore, and the next backup keeps mew-backup.json before it writes', async () => {
    await owedThenRestored()
    await confirm(await askToPutBack()) // the file still does not open
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(machine()).toEqual({ hold: 'keep', offer: 'mew-backup.json' })
    expectOwedFileKept()
    /* the card from before the restore stays open, to try again */
    expect(
      offers()
        .filter((m) => !m.resolved)
        .map((m) => m.actions!.map((a) => a.id))
    ).toEqual([['retry']])
    expect(keptLines()).toEqual([])
    /* the file opens: the next backup keeps it under a dated name, offers
       it, then writes */
    h.readFails = false
    useMew.getState().capture('Water the plants')
    await closeWindow() // a way out under the hold writes nothing new (task 188)
    expect(h.ops.filter((op) => op !== 'dated')).toEqual([])
    await run(31_000) // the backup's 30 s timer
    await vi.waitFor(() => expect(h.ops.filter((op) => op !== 'dated')).toEqual(['keep', 'write']))
    expectOwedCopyOffered()
  })

  it('(c) offer, accept, put it back: the hold and the offer stay clear, the copy holds the restored profile byte for byte, and "bring it back" returns it', async () => {
    const { ask, restored } = await acceptedThenChanged()
    await confirm(ask)
    await expectPutBackOfAnOffer(restored)
  })

  it('(d) the same, cut off between the put-back import and its end, finished at the next start', async () => {
    const { ask, restored } = await acceptedThenChanged()
    h.failAt = 'imported'
    await confirm(ask)
    expect(h.failAt).toBeNull()
    expect(mewSaid(/^Put back:/)).toEqual([])
    await relaunch()
    await expectPutBackOfAnOffer(restored)
  })

  it.each([true, false])(
    "(e) the same, cut off between the put-back import's commit and its landing on screen (brain records %s): the next start lands it as the tap does (ui-tester-putback, FAIL A)",
    async (records) => {
      const { ask, restored } = await acceptedThenChanged(records)
      /* the import commits; the app goes before the screen shows it */
      h.failAt = 'load'
      await confirm(ask)
      expect(h.failAt).toBeNull()
      expect(mewSaid(/^Put back:/)).toEqual([])
      const at = Date.now()
      await relaunch()
      await run(60_000)
      expect(mewSaid(/^Put back:/)).toHaveLength(1)
      /* with records on, the brain's pages follow, as the line says */
      if (records) expect([...h.pages.values()].some((p) => p.updatedAt >= at)).toBe(true)
      await expectPutBackOfAnOffer(restored)
    }
  )

  it.each([true, false])(
    "(f) cut off between the import's commit and its landing, then a start without MEW's desktop side (brain records %s): the import lands at that start, with no start-up card and the reload line once; the put-back's line waits for the start with it (ui-tester-putback, B and C)",
    async (records) => {
      const { ask, restored } = await acceptedThenChanged(records)
      h.failAt = 'load'
      await confirm(ask)
      expect(h.failAt).toBeNull()
      /* the start without the desktop side: the start says the reload line,
         and the put-back's landing leaves it to the start (in the built app
         its re-hydrate said it again, 46 ms later, after another line) */
      h.shellOut = true
      clearTimersKeepClock()
      useMew.setState({ ...pristine }, true) // a copy: the spy stays off pristine
      const said = vi.spyOn(useMew.getState(), 'noteNotLoaded')
      await useMew.getState().hydrate()
      await run(5_000)
      expect(said.mock.calls).toEqual([[NOT_LOADED.desktop]])
      said.mockRestore()
      expect(chat().filter((m) => m.body === NOT_LOADED.desktop)).toHaveLength(1)
      expect(machine()).toEqual({ hold: undefined, offer: undefined })
      expect(offers().filter((m) => !m.resolved)).toEqual([])
      expect(useMew.getState().blocks.map((b) => b.title)).not.toContain('Planning from the disk')
      expect(mewSaid(/^Put back:/)).toEqual([])
      /* the start with it: the line, once, and nothing imported again */
      h.shellOut = false
      const imports = h.imports
      await relaunch()
      await run(60_000)
      expect(h.imports).toBe(imports)
      expect(mewSaid(/^Put back:/)).toHaveLength(1)
      await expectPutBackOfAnOffer(restored)
    }
  )

  it.each([true, false])(
    "(f) the same, with the shell's answer landing while the put-back's landing loads (brain records %s): the reload line still shows, once",
    async (records) => {
      const { ask } = await acceptedThenChanged(records)
      h.failAt = 'load'
      await confirm(ask)
      expect(h.failAt).toBeNull()
      /* the start's reload line is posted while the landing's hydrate reads
         the chat back from disk, which replaces the chat on screen */
      h.shellOut = true
      h.shellTicks = 1
      await relaunch()
      expect(chat().filter((m) => m.body === NOT_LOADED.desktop)).toHaveLength(1)
      expect(machine()).toEqual({ hold: undefined, offer: undefined })
      expect(offers().filter((m) => !m.resolved)).toEqual([])
    }
  )

  it('(c) with brain records off: a put-back of an offer leaves no start-up card open', async () => {
    const { ask, restored } = await acceptedThenChanged(false)
    await confirm(ask)
    await expectPutBackOfAnOffer(restored)
  })

  /* PERF 6 G1: the offer takes the one door too; a way back the disk did not
     take leaves the offer as it was, its card saying why */
  it('an offer tap whose way back the disk did not take imports nothing; the offer stays, and its next tap restores', async () => {
    h.backup = OWNERS
    await seededBoot()
    const seeded = useMew.getState().blocks.map((b) => b.title)
    h.restoreWriteFails = true
    h.imports = 0
    useMew.getState().nudgeAction(offers()[0].id, 'accept')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.imports).toBe(0)
    expect(useMew.getState().blocks.map((b) => b.title)).toEqual(seeded)
    expect(mewSaid(/^Restored/)).toEqual([])
    expect(machine()).toEqual({ hold: 'offer', offer: 'mew-backup.json' })
    const open = offers().filter((m) => !m.resolved)
    expect(open).toHaveLength(1)
    expect(open[0].body).toMatch(/^The restore waits for its way back/)
    expect(open[0].actions?.map((a) => a.id)).toEqual(['accept', 'decline'])
    h.restoreWriteFails = false
    useMew.getState().nudgeAction(open[0].id, 'accept')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(chip()!.msg.body).toMatch(/^Restored/)
    expect(useMew.getState().blocks.map((b) => b.title)).toEqual(['Planning from the disk'])
    expect(machine()).toEqual({ hold: undefined, offer: undefined })
  })
})

/* PERF 6 (#297's round): inside the shell, MEW's desktop side loads at start.
   A start without it reads no snapshot, and that is no answer about the
   snapshot: the read rejects with the reload line (the facade's own missing
   answer, pinned in lazy-desktop.test.ts), and every way back stays as it
   is: the chips, a put-back under way, the files on disk. */
describe('PERF 6 — without the desktop side, every way back is kept', () => {
  const reloadLines = () => chat().filter((m) => m.body === NOT_LOADED.desktop)
  const stored = (id: string) => fakeDb.chat.get(id) as ChatMessage | undefined

  it('a start keeps the chip; the plan cut off before its import goes (task 118); the next start with it, the tap puts back', async () => {
    const before = await restored()
    h.failAt = 'import' // the put-back is cut off before its import,
    h.also = ['drop'] // and its plan stays planned (one database fails both)
    await putBack()
    expect(h.kv.get('brainPutBack')).toMatchObject({ stage: 'planned' })
    const offered = chip()!
    h.shellOut = true
    await relaunch()
    /* kept: the chip in the chat and on disk, the data as restored; the plan
       whose import never landed goes, so the brain's lane runs (task 118) */
    expect(chip()?.choice.id).toBe(offered.choice.id)
    expect(stored(offered.msg.id)?.choices?.map((c) => c.id)).toContain(offered.choice.id)
    expect(h.kv.get('brainPutBack')).toBeUndefined()
    expect(mewSaid(/^Put back:/)).toEqual([])
    expect(reloadLines()).toHaveLength(1)
    /* the next start has it: the chip is there, and its tap puts back */
    h.shellOut = false
    await relaunch()
    expect(chip()?.choice.id).toBe(offered.choice.id)
    await putBack()
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expect(h.kv.get('brainPutBack')).toBeUndefined()
    expect(chip()).toBeNull()
  })

  it("a landed put-back's start with the desktop side out lets the ledger go, and its line waits for the next start, once (task 118)", async () => {
    const before = await restored()
    h.failAt = 'committed' // its import landed, then the app was cut off
    await putBack()
    expect(h.failAt).toBeNull()
    const calls = h.calls.length
    h.shellOut = true
    await relaunch()
    /* the ledger's part is done, so the brain's lane runs: a rule told now
       reaches the brain */
    expect(h.kv.get('brainPutBack')).toBeUndefined()
    useMew.getState().saveStandingPref(pref('yoga', 'starts 18:00'))
    await run(5_000)
    expect(onBrain(prefSlug(pref('yoga', '')))).toMatchObject({ status: 'active' })
    /* its copy did not read: the line stays owed, with the import's mark */
    expect(mewSaid(/^Put back:/)).toEqual([])
    expect(h.kv.get(PUT_BACK_LANDED_KEY)).toBeDefined()
    expect(reloadLines()).toHaveLength(1)
    h.shellOut = false
    await relaunch()
    expect(h.calls.slice(calls)).not.toContain('import')
    /* the tables are the snapshot's, with the reload line the start said
       and the rule told since */
    const local = await exported()
    expect({
      ...local,
      chat: local.chat.filter((m) => m.nudgeType !== 'reload'),
      memory: local.memory.filter((e) => e.pref?.match !== 'yoga'),
    }).toEqual(before.local)
    expect(local.memory.filter((e) => e.pref?.match === 'yoga')).toHaveLength(1)
    /* the brain: the rule told since, and the rest as the snapshot holds */
    expect(onBrain(prefSlug(pref('yoga', '')))).toMatchObject({ status: 'active' })
    h.pages.delete(prefSlug(pref('yoga', '')))
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expect(h.kv.get('brainPutBack')).toBeUndefined()
    expect(h.kv.get(PUT_BACK_LANDED_KEY)).toBeUndefined()
  })

  it('a put-back tap says the reload line and keeps the chip; with the desktop side in, the tap puts back', async () => {
    const before = await restored()
    h.shellOut = true
    await relaunch()
    const offered = chip()!
    const imports = h.imports
    await putBack()
    expect(chat().at(-1)?.body).toBe(NOT_LOADED.desktop)
    expect(chip()?.choice.id).toBe(offered.choice.id)
    expect(stored(offered.msg.id)?.choices?.map((c) => c.id)).toContain(offered.choice.id)
    expect(h.imports).toBe(imports)
    expect(mewSaid(/^Put back:/)).toEqual([])
    h.shellOut = false
    await relaunch()
    await putBack()
    expect(await exported()).toEqual(before.local)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
  })

  it('a bring-back tap says the reload line and keeps the chip; with the desktop side in, it brings back', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    await tap(ask, ask.choices![0].id)
    const bringMsg = () =>
      chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('bring-back-')))
    const line = bringMsg()!
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    h.shellOut = true
    await relaunch()
    expect(bringMsg()?.id).toBe(line.id)
    await tap(bringMsg()!, bring.id)
    expect(chat().at(-1)?.body).toBe(NOT_LOADED.desktop)
    expect(stored(line.id)?.choices?.map((c) => c.id)).toContain(bring.id)
    expect(useMew.getState().captures).toEqual([])
    h.shellOut = false
    await relaunch()
    await tap(bringMsg()!, bring.id)
    /* task 97 (N6): what changed since the put-back is counted from its
       line, in the session that said it; after a reload the tap asks,
       naming nothing, and the ask's chip brings it back */
    expect(useMew.getState().captures).toEqual([])
    const again = chat().at(-1)!
    expect(again.body).toBe(
      'Bringing it back sets aside what changed here since the put-back. I keep a copy of that first in Documents/MEW/mew-backup-before-restore.json, and one tap puts it back.'
    )
    await tap(again, bring.id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
  })

  /* G1 (round 3): the guard is at the one door every restore takes
     (restoreFrom), so a restore starts only once its way back is on disk */
  const restoreWait = () => (useMew.getState() as { restoreWait?: unknown }).restoreWait ?? null
  const tablesOf = (json: string) => {
    const { blocks, captures, memory } = JSON.parse(json) as Record<string, unknown>
    return { blocks, captures, memory }
  }
  const wayBackOnDisk = () => tablesOf(h.file!)
  const tablesNow = async () => tablesOf(await useMew.getState().exportData())

  it('a Settings restore with the desktop side out imports nothing, and Settings says the reload line; with it in, the restore runs with its way back on disk', async () => {
    await boot()
    h.shellOut = true
    await relaunch()
    const before = await exported()
    const way = useMew.getState().restoreSnapshot
    h.imports = 0
    h.calls.length = 0
    await expect(useMew.getState().importData(BACKUP)).resolves.toBe('needs-reload')
    await run(5_000)
    /* nothing imported, nothing written, the way back as it was */
    expect(h.imports).toBe(0)
    expect(h.calls).toEqual([])
    expect(h.file).toBeNull()
    expect(await exported()).toEqual(before)
    expect(useMew.getState().restoreSnapshot).toBe(way)
    expect(mewSaid(/^Restored/)).toEqual([])
    expect(chip()).toBeNull()
    /* the Settings row reads this: the reload line with its chip */
    expect(restoreWait()).toBe('needs-reload')
    /* the next start has the desktop side: the same restore runs, its way
       back written before the import */
    h.shellOut = false
    await relaunch()
    const now = await tablesNow()
    await expect(useMew.getState().importData(BACKUP)).resolves.toBe('restored')
    await run(5_000)
    /* the way back first; the outbox is quiet before the import (task 151) */
    expect(h.calls.slice(0, 3)).toEqual(['snapshot', 'quiesce', 'import'])
    expect(wayBackOnDisk()).toEqual(now)
    expect(mewSaid(/^Restored/)).toHaveLength(1)
    expect(chip()).not.toBeNull()
    expect(restoreWait()).toBeNull()
  })

  /* the forward onto #297: Settings' picker (#291's restoreFile) says it on
     the same row as importData does */
  it("Settings' picker: a restore whose way back the disk did not take is said on the row, with no line of its own; the next pick restores", async () => {
    await boot()
    const before = await exported()
    h.restoreWriteFails = true
    h.imports = 0
    expect(await useMew.getState().restoreFile(BACKUP)).toBeNull()
    await run(5_000)
    expect(h.imports).toBe(0)
    expect(await exported()).toEqual(before)
    expect(restoreWait()).toBe('copy-waits')
    h.restoreWriteFails = false
    expect(await useMew.getState().restoreFile(BACKUP)).toBeNull()
    await run(5_000)
    expect(mewSaid(/^Restored/)).toHaveLength(1)
    expect(restoreWait()).toBeNull()
  })

  it('a restore whose way back the disk did not take imports nothing and says it waits for its copy; the next try restores', async () => {
    await boot()
    const before = await exported()
    const tables = await tablesNow()
    const way = useMew.getState().restoreSnapshot
    h.restoreWriteFails = true
    h.imports = 0
    await expect(useMew.getState().importData(BACKUP)).resolves.toBe('copy-waits')
    await run(5_000)
    expect(h.imports).toBe(0)
    expect(await exported()).toEqual(before)
    expect(useMew.getState().restoreSnapshot).toBe(way)
    expect(mewSaid(/^Restored/)).toEqual([])
    expect(restoreWait()).toBe('copy-waits')
    h.restoreWriteFails = false
    await expect(useMew.getState().importData(BACKUP)).resolves.toBe('restored')
    await run(5_000)
    expect(wayBackOnDisk()).toEqual(tables)
    expect(mewSaid(/^Restored/)).toHaveLength(1)
    expect(restoreWait()).toBeNull()
  })

  it('a bring-back whose way back the disk did not take brings nothing and says it waits; the next tap brings it back', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    await tap(ask, ask.choices![0].id)
    const line = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('bring-back-')))!
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    h.restoreWriteFails = true
    await tap(line, bring.id)
    expect(chat().at(-1)?.body).toMatch(/^The restore waits for its way back/)
    expect(useMew.getState().captures).toEqual([])
    h.restoreWriteFails = false
    await tap(line, bring.id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
  })
})

/* Task 110: a put-back's copy of what it sets aside is written once, before
   its import. A step that fails after it leaves the put-back to finish: by a
   second tap while the chip is still live, or by the next start. Either way
   the copy stays what the first tap wrote, and "bring it back" returns what
   changed since the restore. */
describe('a put-back cut off partway keeps the copy its first tap wrote', () => {
  const setAsideChip = () =>
    chat().findLast(
      (m) => m.choices?.some((c) => c.id.startsWith('set-aside-')) && choicesActive(chat(), m)
    )

  /* the import landed: the tables are the snapshot's, so the first tap's
     copy is the one that holds what changed */
  it.each(['committed', 'imported', 'apply'] as Step[])(
    "cut off at %s, after its import landed, then finished at the next start: the copy is the first tap's, byte for byte, and one tap brings back what changed",
    async (step) => {
      const before = await restored()
      useMew.getState().capture('Call the dentist')
      await run(5_000)
      await putBack()
      const ask = chat().at(-1)!
      expect(ask.body).toMatch(/^Putting it back sets aside what changed here since the restore: /)
      h.failAt = step
      await tap(ask, ask.choices![0].id)
      expect(h.failAt).toBeNull()
      const first = h.asideFile
      expect(
        (JSON.parse(first!) as { captures: { title: string }[] }).captures.map((c) => c.title)
      ).toEqual(['Call the dentist'])
      /* task 118: the screen shows the tables the import landed, so the
         chip went with them; the next start finishes it, importing nothing */
      expect(setAsideChip()).toBeUndefined()
      const calls = h.calls.length
      await relaunch()
      expect(h.calls.slice(calls)).not.toContain('import')
      expect(h.asideFile).toBe(first)
      expect(await exported()).toEqual(before.local)
      expectBrainAsBefore(before.brain)
      const line = mewSaid(/^Put back:/)
      expect(line).toHaveLength(1)
      expect(h.kv.get('brainPutBack')).toBeUndefined()
      const bring = line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!
      await tap(line[0], bring.id)
      expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
    }
  )

  it.each(['try a minute later', 'next start'])(
    'cut off right after its import commits, with brain records off, then the %s: the first copy stands, byte for byte',
    async (then) => {
      await boot(false)
      const before = await exported()
      h.imports = 0
      await restore()
      useMew.getState().capture('Call the dentist')
      await run(5_000)
      await putBack()
      const ask = chat().at(-1)!
      h.failAt = 'committed'
      await tap(ask, ask.choices![0].id)
      expect(h.failAt).toBeNull()
      const first = h.asideFile
      expect(first).toMatch(/Call the dentist/)
      /* task 118: the screen shows the tables the import landed */
      expect(setAsideChip()).toBeUndefined()
      if (then === 'try a minute later') {
        await run(60_000)
        const line = mewSaid(/^Put back:/)
        expect(line).toHaveLength(1)
        expect(h.asideFile).toBe(first)
        expect(await exported()).toEqual(before)
        await tap(line[0], line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
        expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
      } else {
        await relaunch()
        expect(h.asideFile).toBe(first)
        expect(await exported()).toEqual(before)
      }
    }
  )

  it('cut off right after its import commits, with brain records on, then the next start: it finishes from the first copy', async () => {
    const before = await restored()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    h.failAt = 'committed'
    await tap(ask, ask.choices![0].id)
    expect(h.failAt).toBeNull()
    const first = h.asideFile
    await relaunch()
    expect(h.asideFile).toBe(first)
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    const line = mewSaid(/^Put back:/)
    expect(line).toHaveLength(1)
    await tap(line[0], line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
  })

  /* J6 (reviewer-mem 4549): a load that fails after a put-back's import is
     never success */
  it("the load after a put-back's import fails: no Put back line, the out-of-reach screen shows, and a tap is not silently dropped", async () => {
    const before = await restored()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    h.loadFails = true
    await tap(ask, ask.choices![0].id)
    expect(h.loadFails).toBe(false)
    expect(mewSaid(/^Put back:/)).toEqual([])
    /* the week from before the put-back is off the screen: the line and
       "try again now" show in its place, and no line says the week on
       screen is whole (task 118's wait line) */
    expect(useMew.getState().openFailed).toBe(true)
    expect(useMew.getState().hydrated).toBe(false)
    expect(mewSaid(/step waiting/)).toEqual([])
    /* "try again now": the put-back's week, its line, and the way back */
    await useMew.getState().hydrate()
    await run(5_000)
    expect(useMew.getState().openFailed).toBe(false)
    expect(useMew.getState().hydrated).toBe(true)
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    const line = mewSaid(/^Put back:/)
    expect(line).toHaveLength(1)
    /* a tap after it reaches the disk */
    useMew.getState().capture('Water the plants')
    await run(5_000)
    expect([...fakeDb.captures.values()].map((c) => (c as { title: string }).title)).toContain(
      'Water the plants'
    )
    /* task 97 (N6): that capture came after the put-back's line, so the
       tap names it and asks once more; the ask's chip brings it back */
    const bring = line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!
    await tap(line[0], bring.id)
    const again = chat().at(-1)!
    expect(again.body).toMatch(
      /^Bringing it back sets aside what changed here since the put-back: 1 capture\. /
    )
    await tap(again, bring.id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
  })

  /* the copy a landed put-back reads is never "none" when it does not
     parse (#291 J2, joined into #296's putBackCopy). A start reads it from
     disk; a tap in the same session reads the copy held in memory, and the
     import's chat holds no chip after a start, so the start is the case */
  it('cut off after its import landed, then the next start finishes it while its copy no longer parses: the line names where that copy stays, and the file is left as it is', async () => {
    const before = await restored()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    h.failAt = 'committed'
    await tap(ask, ask.choices![0].id)
    expect(h.failAt).toBeNull()
    const torn = h.asideFile!.slice(0, Math.floor(h.asideFile!.length / 2))
    h.asideFile = torn
    await relaunch()
    expect(await exported()).toEqual(before.local)
    const line = mewSaid(/^Put back:/)
    expect(line).toHaveLength(1)
    expect(line[0].body).toMatch(
      / What changed since stays in Documents\/MEW\/mew-backup-before-put-back\.json, out of reach just now\.$/
    )
    expect(line[0].choices ?? []).toEqual([])
    expect(h.asideFile).toBe(torn)
  })

  /* cut off before its import: the tables are still the owner's, so what
     they change next belongs in the copy too */
  /* J6 joined with task 118: the step is tried again a minute later, and a
     load that fails then too lands nothing on the screen that is down */
  it('the load after a put-back\'s import fails, and again at the try a minute later: no line, the screen stays down, and "try again now" finishes it once', async () => {
    const before = await restored()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    h.loadFails = true
    await tap(ask, ask.choices![0].id)
    expect(useMew.getState().openFailed).toBe(true)
    h.loadFails = true
    await run(60_000)
    expect(h.loadFails).toBe(false) // the try a minute later read the copy
    expect(useMew.getState().openFailed).toBe(true)
    expect(mewSaid(/^Put back:/)).toEqual([])
    expect(mewSaid(/step waiting/)).toEqual([])
    /* "try again now": the put-back's week and its line, once */
    await useMew.getState().hydrate()
    await run(5_000)
    expect(useMew.getState().openFailed).toBe(false)
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    /* the try the second failure set comes due and finds the step done:
       still the one line */
    await run(60_000)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(await exported()).toEqual(before.local)
  })

  /* #291 J2 joined with task 118: a put-back whose import never landed is
     let go at the next start; a restore copy that no longer parses keeps the
     chips as they are, never "ready again" */
  it('a plan cut off before its import, then a start whose restore copy no longer parses: the plan goes, the chip stays as it was, and its tap says the copy is out of reach', async () => {
    await restored()
    h.failAt = 'import' // the put-back is cut off before its import,
    h.also = ['drop'] // and its plan stays planned (one database fails both)
    await putBack()
    expect(h.kv.get('brainPutBack')).toMatchObject({ stage: 'planned' })
    const offered = chip()!
    const restoredWeek = await exported()
    const whole = h.file!
    h.file = whole.slice(0, Math.floor(whole.length / 2))
    await relaunch()
    expect(h.kv.get('brainPutBack')).toBeUndefined()
    expect(chat().filter((m) => /ready again/.test(m.body))).toEqual([])
    expect(chip()?.msg.id).toBe(offered.msg.id)
    await putBack()
    expect(chat().at(-1)!.body).toBe(
      'Documents/MEW/mew-backup-before-restore.json is out of reach just now, so your week stays as it is, and so does that copy, ready for another try.'
    )
    expect(chip()?.msg.id).toBe(offered.msg.id)
    expect(mewSaid(/^Put back:/)).toEqual([])
    expect((await exported()).memory).toEqual(restoredWeek.memory)
  })

  it.each(['plan', 'import'] as Step[])(
    'cut off at %s, before its import, then a new capture, then a second tap: the copy holds both captures, and "bring it back" returns both',
    async (step) => {
      const before = await restored()
      useMew.getState().capture('Call the dentist')
      await run(5_000)
      await putBack()
      const ask = chat().at(-1)!
      h.failAt = step
      await tap(ask, ask.choices![0].id)
      expect(h.failAt).toBeNull()
      expect(h.asideFile).toMatch(/Call the dentist/)
      useMew.getState().capture('Water the plants')
      await run(5_000)
      const again = setAsideChip()!
      await tap(again, again.choices![0].id)
      const copy = JSON.parse(h.asideFile!) as { captures: { title: string }[] }
      expect(copy.captures.map((c) => c.title).sort()).toEqual([
        'Call the dentist',
        'Water the plants',
      ])
      expect(await exported()).toEqual(before.local)
      expectBrainAsBefore(before.brain)
      const line = mewSaid(/^Put back:/)
      expect(line).toHaveLength(1)
      await tap(line[0], line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
      expect(
        useMew
          .getState()
          .captures.map((c) => c.title)
          .sort()
      ).toEqual(['Call the dentist', 'Water the plants'])
    }
  )

  it.each(['plan', 'import'] as Step[])(
    'a put-back with nothing changed, cut off at %s, then a capture, then a second tap: the ask names the capture, and the copy holds it',
    async (step) => {
      await restored()
      h.failAt = step
      await putBack()
      expect(h.failAt).toBeNull()
      expect(mewSaid(/^Put back:/)).toEqual([])
      useMew.getState().capture('Water the plants')
      await run(5_000)
      await putBack()
      const ask = chat().at(-1)!
      expect(ask.body).toMatch(
        /^Putting it back sets aside what changed here since the restore: 1 capture\./
      )
      await tap(ask, ask.choices![0].id)
      const copy = JSON.parse(h.asideFile!) as { captures: { title: string }[] }
      expect(copy.captures.map((c) => c.title)).toEqual(['Water the plants'])
      const line = mewSaid(/^Put back:/)
      expect(line).toHaveLength(1)
      await tap(line[0], line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
      expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Water the plants'])
    }
  )

  it('with brain records off, cut off before its import, a relaunch, then a capture: the second tap keeps both captures in the copy on disk', async () => {
    await boot(false)
    const before = await exported()
    h.imports = 0
    await restore()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    h.failAt = 'import'
    await tap(ask, ask.choices![0].id)
    expect(h.failAt).toBeNull()
    expect(h.asideFile).toMatch(/Call the dentist/)
    await relaunch()
    useMew.getState().capture('Water the plants')
    await run(5_000)
    const again = setAsideChip()!
    await tap(again, again.choices![0].id)
    const copy = JSON.parse(h.asideFile!) as { captures: { title: string }[] }
    expect(copy.captures.map((c) => c.title).sort()).toEqual([
      'Call the dentist',
      'Water the plants',
    ])
    expect(await exported()).toEqual(before)
    const line = mewSaid(/^Put back:/)
    await tap(line[0], line[0].choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
    expect(
      useMew
        .getState()
        .captures.map((c) => c.title)
        .sort()
    ).toEqual(['Call the dentist', 'Water the plants'])
  })

  it('a new put-back, of another restore, writes its own copy', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    await tap(chat().at(-1)!, chat().at(-1)!.choices![0].id)
    const first = h.asideFile
    /* "bring it back" is a restore of that copy, with its own way back */
    const line = mewSaid(/^Put back:/).at(-1)!
    await tap(line, line.choices!.find((c) => c.id.startsWith('bring-back-'))!.id)
    useMew.getState().capture('Water the plants')
    await run(5_000)
    await putBack()
    await tap(chat().at(-1)!, chat().at(-1)!.choices![0].id)
    expect(h.asideFile).not.toBe(first)
    const second = JSON.parse(h.asideFile!) as { captures: { title: string }[] }
    expect(second.captures.map((c) => c.title).sort()).toEqual([
      'Call the dentist',
      'Water the plants',
    ])
  })
})

/* Task 118: a start finishes a put-back only when its import landed (the
   mark committed with the import's tables, task 110). One that did not
   land is let go, so the work done since stays, the brain's lane runs, and
   the chip is offered again for a fresh tap. A start that cannot finish says
   so once, and tries again. */
describe('task 118 — a resume finishes only a landed import', () => {
  const PUT_BACK_KEY = 'brainPutBack'
  const WAITING = /the week on screen is whole/
  const captures = () => useMew.getState().captures.map((c) => c.title)

  it("planned; the first start's finish fails; a capture; the next start: the capture is kept, the plan is dropped and the chip is offered again", async () => {
    await restored()
    /* the app is cut off at the import, and its plan stays */
    h.failAt = 'import'
    h.also = ['drop']
    await putBack()
    expect(h.failAt).toBeNull()
    expect(h.kv.get(PUT_BACK_KEY)).toMatchObject({ stage: 'planned' })
    /* the first start reads no put-back from the ledger */
    h.also = ['state']
    await relaunch()
    expect(h.also).toEqual([])
    /* a session of work */
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    const calls = h.calls.length
    await relaunch()
    expect(h.calls.slice(calls)).not.toContain('import')
    expect(captures()).toEqual(['Call the dentist'])
    expect(h.kv.get(PUT_BACK_KEY)).toBeUndefined()
    expect(mewSaid(/^Put back:/)).toEqual([])
    /* one live chip, the newest line's; a tap names the capture and keeps it */
    const offer = chip()!
    expect(offer.msg.id).toBe(chat().at(-1)!.id)
    expect(
      chat().filter(
        (m) => m.choices?.some((c) => c.id.startsWith('put-back-')) && choicesActive(chat(), m)
      )
    ).toHaveLength(1)
    await putBack()
    const ask = chat().at(-1)!
    expect(ask.body).toMatch(
      /^Putting it back sets aside what changed here since the restore: 1 capture\./
    )
    await tap(ask, ask.choices![0].id)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(JSON.parse(h.asideFile!).captures.map((c: { title: string }) => c.title)).toEqual([
      'Call the dentist',
    ])
  })

  it('landed; the next start finishes without importing (importJson is not called)', async () => {
    const before = await restored()
    h.failAt = 'committed'
    await putBack()
    expect(h.failAt).toBeNull()
    const calls = h.calls.length
    await relaunch()
    expect(h.calls.slice(calls)).not.toContain('import')
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expect(h.kv.get(PUT_BACK_KEY)).toBeUndefined()
    /* said once: the start after it has nothing left to say */
    await relaunch()
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(h.kv.get(PUT_BACK_LANDED_KEY)).toBeUndefined()
  })

  it("putBackImported fails: the week on screen is the snapshot's", async () => {
    const before = await restored()
    h.failAt = 'imported'
    await putBack()
    expect(h.failAt).toBeNull()
    /* the screen right away: the tables the import landed, not the restore's */
    expect(useMew.getState().blocks.map((b) => b.id)).toEqual(['b1'])
    expect(
      memory()
        .map((e) => e.id)
        .sort()
    ).toEqual(before.local.memory.map((e) => e.id).sort())
    expect(mewSaid(WAITING)).toHaveLength(1)
    /* a minute later it finishes, in this session */
    await run(60_000)
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expect(h.kv.get(PUT_BACK_KEY)).toBeUndefined()
  })

  it('putBackImported fails, then a capture on the week on screen: it stays, and nothing imports over it (reviewer-mem, 4543)', async () => {
    const before = await restored()
    h.failAt = 'imported'
    await putBack()
    expect(h.failAt).toBeNull()
    /* the capture lands on the snapshot's week, the one on screen */
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    const calls = h.calls.length
    /* the chip went with the hydrate; the try a minute later finishes it */
    expect(chip()).toBeNull()
    await run(60_000)
    expect(h.calls.slice(calls)).not.toContain('import')
    expect(captures()).toEqual(['Call the dentist'])
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expectBrainAsBefore(before.brain)
    await relaunch()
    expect(captures()).toEqual(['Call the dentist'])
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
  })

  it("records off: a cut after the commit: the next start says the put-back's line with bring it back", async () => {
    await boot(false)
    const before = await exported()
    h.imports = 0
    await restore()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    h.failAt = 'committed'
    await tap(ask, ask.choices![0].id)
    expect(h.failAt).toBeNull()
    await relaunch()
    expect(await exported()).toEqual(before)
    const line = mewSaid(/^Put back:/)
    expect(line).toHaveLength(1)
    const bring = line[0].choices?.find((c) => c.id.startsWith('bring-back-'))
    expect(bring).toBeDefined()
    await tap(line[0], bring!.id)
    expect(captures()).toEqual(['Call the dentist'])
  })

  it("a resume that fails says one line and the brain's lane runs", async () => {
    await restored()
    h.failAt = 'import'
    h.also = ['drop']
    await putBack()
    expect(h.kv.get(PUT_BACK_KEY)).toMatchObject({ stage: 'planned' })
    /* the start's letting go fails, and so does its first try again */
    h.also = ['drop', 'drop']
    await relaunch()
    const said = mewSaid(WAITING)
    expect(said).toHaveLength(1)
    expect(said[0].body).not.toMatch(/\b(never|not|no|without|nothing|cannot)\b|\w+n't/i)
    /* a rule told meanwhile waits on this device */
    useMew.getState().saveStandingPref(pref('yoga', 'starts 18:00'))
    await run(5_000)
    expect(onBrain(prefSlug(pref('yoga', '')))).toBeNull()
    await run(60_000)
    expect(h.also).toEqual([])
    expect(mewSaid(WAITING)).toHaveLength(1)
    /* the next try lets the plan go, and the lane runs */
    await run(60_000)
    expect(h.kv.get(PUT_BACK_KEY)).toBeUndefined()
    await run(5_000)
    expect(onBrain(prefSlug(pref('yoga', '')))).toMatchObject({ status: 'active' })
    expect(mewSaid(WAITING)).toHaveLength(1)
    expect(chip()?.msg.id).toBe(chat().at(-1)!.id)
    /* under v8 coverage (the desktop workflow's coverage job) this row took 1,113 ms in
       run 53035824599 and 2,732 ms in run 53039154253. The run varies about 2.2x between
       runners, so 30 s is about 11x the slower one */
  }, 30_000)

  it("the tap's import fails and letting go of the plan fails too: one line; a minute later the plan is let go, a rule told meanwhile reaches the brain, and the chip is the newest line's (reviewer-mem, #303)", async () => {
    await restored()
    const week = useMew.getState().blocks
    h.failAt = 'import'
    h.also = ['drop']
    await putBack()
    expect(h.also).toEqual([])
    expect(h.kv.get(PUT_BACK_KEY)).toMatchObject({ stage: 'planned' })
    const calls = h.calls.length
    const said = mewSaid(WAITING)
    expect(said).toHaveLength(1)
    expect(said[0].body).not.toMatch(/\b(never|not|no|without|nothing|cannot)\b|\w+n't/i)
    /* a rule told meanwhile waits on this device */
    useMew.getState().saveStandingPref(pref('yoga', 'starts 18:00'))
    await run(5_000)
    expect(onBrain(prefSlug(pref('yoga', '')))).toBeNull()
    /* a minute later, in the same session: the plan goes and the lane runs */
    await run(60_000)
    expect(h.kv.get(PUT_BACK_KEY)).toBeUndefined()
    await run(5_000)
    expect(onBrain(prefSlug(pref('yoga', '')))).toMatchObject({ status: 'active' })
    expect(mewSaid(WAITING)).toHaveLength(1)
    expect(chip()?.msg.id).toBe(chat().at(-1)!.id)
    /* the tables stayed the owner's, with the rule told since */
    expect(h.calls.slice(calls)).not.toContain('import')
    expect(useMew.getState().blocks).toEqual(week)
  })
})

/* Task 113: a restore, a put-back and the start-up offer's accept keep this
   device's machine keys (storage-port's MACHINE_KEYS), and a backup asked for
   while an import lands is written once it has landed. A flush is forced into
   the window: inside the landing's hydrate, after it shows the imported
   tables and before DS-1's lines answer the offer. A change made just before
   the tap marks the backup due, and nothing here waits the 30 s that would
   write it first. */
describe("task 113 — this device's machine keys, through every door", () => {
  /* a backup as MEW writes one: the owner's data, with settings that hold
     no device's hold, print or backfill mark */
  const withSettings = (json: string, more: Partial<Settings> = {}) =>
    JSON.stringify({
      ...(JSON.parse(json) as object),
      settings: { ...DEFAULT_SETTINGS, sustenance: 'off', ...more },
    })
  /* mew-backup.json on the disk: the owner's earlier week */
  const OWNERS = withSettings(
    JSON.stringify({
      ...(JSON.parse(BACKUP) as object),
      blocks: [{ ...REVIEW, id: 'b-disk', title: 'Planning from the disk' }],
    })
  )
  const machine = () => {
    const s = useMew.getState().settings
    return { hold: s.backupHold, offer: s.backupOffer }
  }
  const offers = () => chat().filter((m) => m.nudgeType === 'restore')
  const keptLines = () => chat().filter((m) => /^Your earlier backup is kept as/.test(m.body))
  const seededBoot = async () => {
    vi.setSystemTime(WED)
    await freshStore(useMew, {
      at: WED,
      settings: {
        sustenance: 'off',
        brainEnabled: true,
        brainUrl: BRAIN,
        brainRecords: false,
      } as never,
      pristine,
    })
    await run(5_000)
  }
  /* the window closes while it lands: each close hook with work is asked,
     as the shell asks it, and the landing goes on (task 188 m4: the
     backup's flush now answers once the write it asked for has landed,
     which is after the landing) */
  const flushInWindow = () => {
    h.inWindow = async () => {
      for (const c of h.closers) if (c.dirty()) void c.flush()
    }
  }
  /* the backup's 30 s timer comes while it lands. A way out under a hold
     writes nothing new (task 188), so a backup asked in the window while a
     hold stands comes from the timer */
  const timerInWindow = () => {
    h.inWindow = async () => {
      vi.advanceTimersByTime(31_000)
    }
  }
  /* what the disk did from here on: what it kept, and in what order */
  const fromHere = () => {
    const [kept, ops] = [h.kept.length, h.ops.length]
    return { kept: () => h.kept.slice(kept), ops: () => h.ops.slice(ops) }
  }

  it('a copy owed, then a restore of a backup that holds no hold, with a backup flush while it lands: mew-backup.json is kept under a dated name before anything is written over it', async () => {
    h.backup = OWNERS
    h.readFails = true // it did not open at the seeded boot: a copy is owed
    await seededBoot()
    expect(machine()).toEqual({ hold: 'keep', offer: 'mew-backup.json' })
    h.readFails = false
    const disk = fromHere()
    useMew.getState().capture('Call the dentist')
    timerInWindow()
    await useMew.getState().importData(withSettings(BACKUP))
    await run(5_000)
    expect(h.inWindow).toBeNull()
    expect(disk.ops().slice(0, 2)).toEqual(['keep', 'write'])
    expect(disk.kept()[0]).toBe(OWNERS)
    /* a line that names a kept copy names the earlier backup */
    for (const m of keptLines()) expect(m.body).toMatch(/mew-backup-kept-2026-06-10\.json/)
  })

  it('a copy owed, then a put-back of a copy that holds no hold, with a backup flush while it lands: mew-backup.json is kept under a dated name before anything is written over it', async () => {
    h.backup = OWNERS
    await boot(false)
    await restore() // its way back: this device's week, with no hold
    /* a copy comes to be owed (as "start fresh" on an offer leaves it) */
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: 'keep' } }))
    fakeDb.settings = { ...fakeDb.settings!, backupHold: 'keep' }
    const earlier = h.backup
    expect(earlier).not.toBeNull()
    useMew.getState().capture('Call the dentist')
    const ask = chip()!
    await useMew.getState().pickChoice(ask.msg.id, ask.choice.id)
    await run(1_000)
    const confirmAsk = chat().at(-1)!
    expect(confirmAsk.body).toMatch(/^Putting it back sets aside what changed here/)
    const disk = fromHere()
    flushInWindow()
    await useMew.getState().pickChoice(confirmAsk.id, confirmAsk.choices![0].id)
    await run(5_000)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(h.inWindow).toBeNull()
    expect(disk.ops().slice(0, 2)).toEqual(['keep', 'write'])
    expect(disk.kept()[0]).toBe(earlier)
  })

  it("a copy owed, then the start-up offer's accept, with a backup flush while it lands: mew-backup.json is kept under a dated name before anything is written over it, as the offer said", async () => {
    h.backup = OWNERS
    h.readFails = true
    await seededBoot()
    /* it opens, and its dated copy is refused: the offer comes, and says the
       copy is kept before the next backup */
    h.readFails = false
    h.keepRefused = true
    const retry = offers().findLast((m) => m.actions?.some((a) => a.id === 'retry'))!
    useMew.getState().nudgeAction(retry.id, 'retry')
    await run(1_000)
    const offer = offers().findLast(
      (m) => !m.resolved && m.actions?.some((a) => a.id === 'accept')
    )!
    expect(offer.body).toMatch(/I keep a copy of it before I write the next backup/)
    expect(machine()).toEqual({ hold: 'keep', offer: 'mew-backup.json' })
    h.keepRefused = false
    const disk = fromHere()
    useMew.getState().capture('Call the dentist')
    timerInWindow()
    useMew.getState().nudgeAction(offer.id, 'accept')
    await run(5_000)
    expect(useMew.getState().blocks.map((b) => b.title)).toContain('Planning from the disk')
    expect(h.inWindow).toBeNull()
    expect(disk.ops().slice(0, 2)).toEqual(['keep', 'write'])
    expect(disk.kept()[0]).toBe(OWNERS)
  })

  /* the wait, on its own: with this device's keys alone, a flush in the
     window would read the offer as still open on a week that is the
     owner's, and keep the very backup the tap is bringing back */
  it("the start-up offer's accept with a backup flush while it lands: nothing is kept under a dated name and no line says so; the backup is written once it has landed", async () => {
    h.backup = OWNERS
    await seededBoot()
    expect(machine()).toEqual({ hold: 'offer', offer: 'mew-backup.json' })
    useMew.getState().capture('Call the dentist')
    timerInWindow()
    useMew.getState().nudgeAction(offers()[0].id, 'accept')
    await run(5_000)
    expect(useMew.getState().blocks.map((b) => b.title)).toContain('Planning from the disk')
    expect(h.inWindow).toBeNull()
    expect(h.kept).toEqual([])
    expect(keptLines()).toEqual([])
    expect(machine()).toEqual({ hold: undefined, offer: undefined })
    expect(h.ops).toEqual(['write'])
  })

  /* the backfill ledger: a restore never rewinds a mark this profile holds */
  it('a restore of a backup with an older backfill mark sends the brain no event page twice', async () => {
    const at = (hour: number) => new Date(2026, 5, 9, hour).getTime()
    const ev = (id: string, hour: number, title: string) =>
      ({
        id,
        ts: at(hour),
        kind: 'completed',
        dayKey: '2026-06-09',
        title,
        tag: 'work',
        startMin: (hour - 1) * 60,
        endMin: hour * 60,
      }) as MemoryEvent
    const DONE = [ev('e-a', 10, 'Draft the brief'), ev('e-b', 12, 'Review the brief')]
    vi.setSystemTime(WED)
    await freshStore(useMew, {
      at: WED,
      blocks: [REVIEW] as never,
      memory: DONE,
      settings: {
        sustenance: 'off',
        brainEnabled: true,
        brainUrl: BRAIN,
        brainRecords: false,
      } as never,
      pristine,
    })
    await run(5_000)
    const sent = () => h.ingests.filter((p) => /Draft the brief|Review the brief/.test(p))
    expect(sent()).toHaveLength(2)
    const key = Object.keys(useMew.getState().settings.brainBackfillAt ?? {})[0]
    expect(key).toBeDefined()
    /* a backup this device wrote before its brain had taken those two */
    const older = withSettings(
      JSON.stringify({ blocks: [REVIEW], captures: [], chat: [], memory: DONE }),
      { brainBackfillAt: { [key]: at(9) } }
    )
    await useMew.getState().importData(older)
    await run(5_000)
    expect(sent()).toHaveLength(2)
  })

  /* the ruling on review M1: the backfill marks follow the brain they name */
  describe('the backfill marks follow the brain they name', () => {
    const at = (hour: number) => new Date(2026, 5, 9, hour).getTime()
    const ev = (id: string, hour: number, title: string) =>
      ({
        id,
        ts: at(hour),
        kind: 'completed',
        dayKey: '2026-06-09',
        title,
        tag: 'work',
        startMin: (hour - 1) * 60,
        endMin: hour * 60,
      }) as MemoryEvent
    const DONE = [ev('e-a', 10, 'Draft the brief'), ev('e-b', 12, 'Review the brief')]
    const sent = () => h.ingests.filter((p) => /Draft the brief|Review the brief/.test(p))
    /* a new profile: no history, no mark, on the brain `settings` name */
    const newProfile = async (settings: Partial<Settings>) => {
      vi.setSystemTime(WED)
      await freshStore(useMew, {
        at: WED,
        blocks: [REVIEW] as never,
        memory: [],
        settings: { sustenance: 'off', brainRecords: false, ...settings } as never,
        pristine,
      })
      await run(5_000)
      expect(useMew.getState().settings.brainBackfillAt).toBeUndefined()
    }
    /* a backup whose profile offered its brain both events */
    const backupWith = (marks: Record<string, number>) =>
      withSettings(JSON.stringify({ blocks: [REVIEW], captures: [], chat: [], memory: DONE }), {
        brainBackfillAt: marks,
      })
    afterEach(() => setSidecarBrain(null))

    it("a restore on a new profile with the same endpoint brain keeps the backup's mark: the brain is offered nothing again", async () => {
      await newProfile({ brainEnabled: true, brainUrl: BRAIN })
      const key = `endpoint:${BRAIN}`
      await useMew.getState().importData(backupWith({ [key]: at(12) }))
      await run(5_000)
      expect(sent()).toEqual([])
      expect(useMew.getState().settings.brainBackfillAt).toEqual({ [key]: at(12) })
    })

    it("a restore on a new profile whose own sidecar is empty offers it the backfill: the backup's sidecar mark stays out", async () => {
      setSidecarBrain({ url: 'http://127.0.0.1:3199', token: 'sidecar-token' })
      await newProfile({ brainEnabled: false })
      await useMew.getState().importData(backupWith({ sidecar: at(12) }))
      await run(5_000)
      expect(sent()).toHaveLength(2)
      /* the offers claim this sidecar's own mark */
      expect(useMew.getState().settings.brainBackfillAt).toEqual({ sidecar: at(12) })
    })

    it('a fresh profile whose sidecar holds a page in the backup mark’s window keeps the mark and sends no timeline entries', async () => {
      setSidecarBrain({ url: 'http://127.0.0.1:3199', token: 'sidecar-token' })
      h.timelines.set('week/2026-06-09', {
        entries: [{ date: '2026-06-09', summary: 'the history this sidecar already holds' }],
        updatedAt: 1,
      })
      await newProfile({ brainEnabled: false })
      await useMew.getState().importData(backupWith({ sidecar: at(12) }))
      await run(5_000)
      expect(sent()).toEqual([])
      expect(useMew.getState().settings.brainBackfillAt).toEqual({ sidecar: at(12) })
    })

    it('a restore before the sidecar is ready asks once it is ready', async () => {
      setSidecarBrain(null)
      await newProfile({ brainEnabled: false })
      await useMew.getState().importData(backupWith({ sidecar: at(12) }))
      await run(5_000)
      expect(sent()).toEqual([])

      h.timelines.set('week/2026-06-09', {
        entries: [{ date: '2026-06-09', summary: 'held before the restore' }],
        updatedAt: 1,
      })
      h.sidecarEndpoint!({ url: 'http://127.0.0.1:3199', token: 'sidecar-token' })
      await run(5_000)
      expect(sent()).toEqual([])
      expect(useMew.getState().settings.brainBackfillAt).toEqual({ sidecar: at(12) })
    })

    it('a held sidecar page answer does not hold the restore’s hydrate tail', async () => {
      setSidecarBrain({ url: 'http://127.0.0.1:3199', token: 'sidecar-token' })
      await newProfile({ brainEnabled: false })
      let release = () => {}
      h.getPageHold = new Promise<void>((done) => (release = done))
      let landed = false
      const importing = useMew.getState().importData(backupWith({ sidecar: at(12) }))
      void importing.then(() => (landed = true))
      await run(5_000)
      const beforeRelease = landed
      expect(h.getPageHold, 'the probe reached the held page read').toBeNull()
      release()
      await importing
      expect(beforeRelease).toBe(true)
    })

    it('a second backfill over days the brain already holds appends no timeline entries', async () => {
      setSidecarBrain({ url: 'http://127.0.0.1:3199', token: 'sidecar-token' })
      const entries = () => h.timelines.get('week/2026-06-09')?.entries ?? []
      await newProfile({ brainEnabled: false })
      await useMew.getState().importData(backupWith({}))
      await run(5_000)
      expect(sent()).toHaveLength(2)
      expect(entries()).toHaveLength(2)

      /* a reinstall has no mark of its own; the sidecar's pages survive it */
      await newProfile({ brainEnabled: false })
      await useMew.getState().importData(backupWith({}))
      await run(5_000)
      expect(entries()).toHaveLength(2)
    })
  })

  /* the ruling on ui-tester-putback's browser check (R1, R2, item 9) */
  describe("a put-back brings back this device's offer as it was, and a copy kept is said once", () => {
    const KEPT_AS = 'Documents/MEW/mew-backup-kept-2026-06-10.json'
    const SAID_KEPT = `Your earlier backup is kept as ${KEPT_AS}, and this week's backups go on from here.`
    const OFFERED_KEPT = `${SAID_KEPT} Want me to bring it back?`
    const lines = (body: string) => chat().filter((m) => m.body === body)
    const open = () => offers().filter((m) => !m.resolved && !!m.actions?.length)
    const waitCard = () => offers().find((m) => m.actions?.some((a) => a.id === 'retry'))
    const flush = async () => {
      for (const c of h.closers) if (c.dirty()) await c.flush()
    }
    /* "put it back" after a change since the restore: the ask, then the
       confirming tap (with a backup flush forced inside its landing) */
    const putBackConfirmed = async (inWindow = false) => {
      const ask = chip()!
      await useMew.getState().pickChoice(ask.msg.id, ask.choice.id)
      await run(1_000)
      const confirmAsk = chat().at(-1)!
      expect(confirmAsk.body).toMatch(/^Putting it back sets aside what changed here/)
      if (inWindow) flushInWindow()
      await useMew.getState().pickChoice(confirmAsk.id, confirmAsk.choices![0].id)
      await run(5_000)
      expect(mewSaid(/^Put back:/)).toHaveLength(1)
    }
    /* a seeded boot whose backup did not open (a copy owed, offered once it
       opens), then a restore of a file of the owner's while it still does
       not open: the restore answers the offer, and the copy stays owed */
    const owedThenRestored = async () => {
      h.backup = OWNERS
      h.readFails = true
      await seededBoot()
      expect(machine()).toEqual({ hold: 'keep', offer: 'mew-backup.json' })
      expect(waitCard()?.resolved).toBeUndefined()
      await useMew.getState().importData(withSettings(BACKUP))
      await run(5_000)
      expect(machine()).toEqual({ hold: 'keep', offer: undefined })
    }
    /* the put-back's line first, then the kept copy's card (endPutBack),
       whenever the backup was asked (5512) */
    const saidInOrder = () =>
      expect(
        chat()
          .filter((m) => /^Put back:/.test(m.body) || m.body === OFFERED_KEPT)
          .map((m) => (m.body === OFFERED_KEPT ? 'kept' : 'put back'))
      ).toEqual(['put back', 'kept'])
    const accept = async () => {
      useMew.getState().nudgeAction(open()[0].id, 'accept')
      await run(5_000)
      expect(useMew.getState().blocks.map((b) => b.title)).toContain('Planning from the disk')
    }

    it("R1, the browser check's case 3: a put-back with a copy owed and a flush in its window keeps the copy after it, and offers it in one line with its card, at this start and the next", async () => {
      await owedThenRestored()
      h.readFails = false // it comes online
      useMew.getState().capture('Call the dentist')
      const disk = fromHere()
      h.readTicks = 20 // the put-back's copy reads as slowly as a disk (5512)
      await putBackConfirmed(true)
      expect(h.inWindow).toBeNull()
      expect(disk.kept()).toEqual([OWNERS])
      /* the put-back is the untouched seed: nothing is written over the file */
      expect(disk.ops()).toEqual(['keep'])
      expect(lines(OFFERED_KEPT)).toHaveLength(1)
      saidInOrder()
      expect(open().map((m) => m.body)).toEqual([OFFERED_KEPT])
      /* the card from before the restore is settled by the copy, not by data
         that was just put back */
      expect(waitCard()?.resolved).toBe('kept as a dated copy')
      expect(machine()).toEqual({ hold: undefined, offer: 'mew-backup-kept-2026-06-10.json' })
      /* the next start offers it as it is, once, and its tap brings it back */
      await relaunch()
      expect(lines(OFFERED_KEPT)).toHaveLength(1)
      expect(open().map((m) => m.body)).toEqual([OFFERED_KEPT])
      await accept()
    })

    it("5512, a start's resume: a put-back cut off after its import says its line at the next start, then the kept copy's card, with a backup flushed while it lands", async () => {
      await owedThenRestored()
      h.readFails = false
      useMew.getState().capture('Call the dentist')
      const ask = chip()!
      await useMew.getState().pickChoice(ask.msg.id, ask.choice.id)
      await run(1_000)
      const confirmAsk = chat().at(-1)!
      h.failAt = 'committed' // its import landed, then the app was cut off
      await useMew.getState().pickChoice(confirmAsk.id, confirmAsk.choices![0].id)
      await run(5_000)
      expect(h.failAt).toBeNull()
      expect(mewSaid(/^Put back:/)).toEqual([])
      /* the backup is flushed while the start's resume reads the put-back's
         copy: asked, as the shell asks it, while the resume lands */
      h.inRead = async () => {
        for (const c of h.closers) if (c.dirty()) void c.flush()
      }
      await relaunch()
      expect(h.inRead).toBeNull()
      expect(mewSaid(/^Put back:/)).toHaveLength(1)
      expect(h.kept).toEqual([OWNERS])
      saidInOrder()
    })

    it('R2 then R1: a copy kept after the restore is said once, where; a put-back then offers that kept copy in one line with its card', async () => {
      await owedThenRestored()
      h.readFails = false
      const disk = fromHere()
      useMew.getState().capture('Call the dentist')
      await flush() // a way out under the hold writes nothing new (task 188)
      expect(disk.ops()).toEqual([])
      await run(31_000) // the backup's 30 s timer
      await vi.waitFor(() => expect(disk.ops()).toEqual(['keep', 'write']))
      expect(disk.kept()).toEqual([OWNERS])
      /* R2: the restore answered the offer, so the line says where, with no card */
      expect(lines(SAID_KEPT)).toHaveLength(1)
      expect(lines(SAID_KEPT)[0].role).toBe('mew')
      expect(open()).toEqual([])
      useMew.getState().capture('Water the plants')
      await flush()
      expect(lines(SAID_KEPT)).toHaveLength(1)
      /* R1: the offer from before the restore comes back on the copy kept of
         its file; the file itself now holds the restored week, which is kept
         nowhere and offered as nothing */
      await putBackConfirmed()
      expect(lines(OFFERED_KEPT)).toHaveLength(1)
      saidInOrder()
      expect(open().map((m) => m.body)).toEqual([OFFERED_KEPT])
      expect(waitCard()?.resolved).toBe('kept as a dated copy')
      expect(machine()).toEqual({ hold: undefined, offer: 'mew-backup-kept-2026-06-10.json' })
      expect(useMew.getState().settings.backupKept).toBeUndefined()
      expect(h.kept).toEqual([OWNERS])
      await accept()
    })

    it("R2, the browser check's case 1: a restore that answers the offer, with a copy owed and a flush in its window, says once where the copy is kept", async () => {
      h.backup = OWNERS
      h.readFails = true
      await seededBoot()
      h.readFails = false
      const disk = fromHere()
      useMew.getState().capture('Call the dentist')
      timerInWindow()
      await useMew.getState().importData(withSettings(BACKUP))
      await run(5_000)
      expect(h.inWindow).toBeNull()
      expect(disk.ops().slice(0, 2)).toEqual(['keep', 'write'])
      expect(disk.kept()).toEqual([OWNERS])
      expect(lines(SAID_KEPT)).toHaveLength(1)
      expect(open()).toEqual([])
      useMew.getState().capture('Water the plants')
      await flush()
      expect(lines(SAID_KEPT)).toHaveLength(1)
    })

    it("item 9: a put-back to a copy taken while a seeded offer was open lands the untouched seed known as the seed: task 108's gate holds, and nothing is written over the backup on disk", async () => {
      h.backup = OWNERS
      await seededBoot()
      expect(machine()).toEqual({ hold: 'offer', offer: 'mew-backup.json' })
      const print = useMew.getState().settings.seedPrint
      expect(print).toBeDefined()
      /* a file of the owner's answers the offer, and its backups go on: the
         profile is theirs, so the seed's print goes */
      await useMew.getState().importData(withSettings(BACKUP))
      await run(5_000)
      useMew.getState().capture('Call the dentist')
      await flush()
      expect(useMew.getState().settings.seedPrint).toBeUndefined()
      const onDisk = h.backup
      await putBackConfirmed()
      /* the sample week is back, and known as the sample week */
      expect(useMew.getState().settings.seedPrint).toBe(print)
      expect(untouchedSeed(useMew.getState().settings.seedPrint, useMew.getState())).toBe(true)
      const disk = fromHere()
      useMew.getState().updateSettings({ mewName: 'Pixie' })
      await run(31_000)
      await flush()
      expect(disk.ops()).toEqual([])
      expect(h.backup).toBe(onDisk)
      /* the restore lifted the offer's hold, and backups wrote the file since:
         the offer stays answered (putBackDisk) */
      expect(machine()).toEqual({ hold: undefined, offer: undefined })
    })
  })
})

describe('task 141 — a way back that does not open stays, and the minute retry runs only the step that waits', () => {
  const WAITING = /the week on screen is whole/
  /* the backup lines' words for a way back out of reach (reviewer-mem m1) */
  const OUT_OF_REACH = (which: 'restore' | 'put-back') =>
    `Documents/MEW/mew-backup-before-${which}.json is out of reach just now, so your week stays as it is, and so does that copy, ready for another try.`
  const storedChips = (id: string) =>
    (fakeDb.chat.get(id) as ChatMessage | undefined)?.choices?.map((c) => c.id) ?? []
  const onScreen = () => useMew.getState().blocks.map((b) => `${b.id}@${b.startMin}`)
  const onDisk = () =>
    [...fakeDb.blocks.values()].map((b) => {
      const { id, startMin } = b as { id: string; startMin: number }
      return `${id}@${startMin}`
    })

  it('F1: a start keeps the chip of a way back that is there and does not open; its tap says so and keeps it; once it opens, the tap puts back', async () => {
    const before = await restored()
    const offered = chip()!
    h.viaShell = true
    h.unreadable = ['restore']
    await relaunch()
    expect(chip()?.choice.id).toBe(offered.choice.id)
    expect(storedChips(offered.msg.id)).toContain(offered.choice.id)
    const imports = h.imports
    await putBack()
    expect(chat().at(-1)?.body).toBe(OUT_OF_REACH('restore'))
    expect(chat().at(-1)?.body).not.toMatch(/\b(never|not|no|without|nothing|cannot)\b|\w+n't/i)
    expect(chip()?.choice.id).toBe(offered.choice.id)
    expect(storedChips(offered.msg.id)).toContain(offered.choice.id)
    expect(h.imports).toBe(imports)
    expect(mewSaid(/^Put back:/)).toEqual([])
    /* it opens: the next start has the chip, and its tap puts back */
    h.unreadable = []
    await relaunch()
    expect(chip()?.choice.id).toBe(offered.choice.id)
    await putBack()
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
  })

  it('F1: a put-back whose import never landed, at a start whose way back does not open: the plan goes, the chip stays as it is, and no step waits; once it opens, the tap puts back', async () => {
    const before = await restored()
    h.failAt = 'import'
    h.also = ['drop']
    await putBack()
    expect(h.kv.get('brainPutBack')).toMatchObject({ stage: 'planned' })
    const offered = chip()!
    /* as an app cut off before its tap said anything: no line waits */
    for (const m of mewSaid(WAITING)) fakeDb.chat.delete(m.id)
    useMew.setState({ chat: chat().filter((m) => !WAITING.test(m.body)) })
    h.viaShell = true
    h.unreadable = ['restore']
    await relaunch()
    expect(h.kv.get('brainPutBack')).toBeUndefined()
    expect(chip()?.choice.id).toBe(offered.choice.id)
    expect(storedChips(offered.msg.id)).toContain(offered.choice.id)
    /* nothing is left to try a minute later: the chip waits for its file */
    expect(mewSaid(WAITING)).toEqual([])
    await run(60_000)
    expect(mewSaid(WAITING)).toEqual([])
    expect(chip()?.choice.id).toBe(offered.choice.id)
    h.unreadable = []
    await relaunch()
    expect(chip()?.choice.id).toBe(offered.choice.id)
    await putBack()
    expect(await exported()).toEqual(before.local)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
  })

  it('F1: a bring-back whose copy does not open says so and keeps its chip; once it opens, it brings back', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    await tap(ask, ask.choices![0].id)
    const bringMsg = () =>
      chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('bring-back-')))
    const line = bringMsg()!
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    h.viaShell = true
    h.unreadable = ['put-back']
    await relaunch()
    expect(bringMsg()?.id).toBe(line.id)
    await tap(bringMsg()!, bring.id)
    expect(chat().at(-1)?.body).toBe(OUT_OF_REACH('put-back'))
    expect(storedChips(line.id)).toContain(bring.id)
    expect(useMew.getState().captures).toEqual([])
    h.unreadable = []
    await relaunch()
    await tap(bringMsg()!, bring.id)
    /* task 97 (N6): after a reload the tap asks, naming nothing, and the
       ask's chip brings it back */
    const again = chat().at(-1)!
    expect(again.body).toMatch(
      /^Bringing it back sets aside what changed here since the put-back\. /
    )
    await tap(again, bring.id)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
  })

  it('F1: a way back that is gone from the disk still lets its chip go', async () => {
    await restored()
    expect(chip()).not.toBeNull()
    h.viaShell = true
    h.file = null
    await relaunch()
    expect(chip()).toBeNull()
  })

  it('F2: the minute retry runs only the step that waits: a move and a delete made while block writes fail stay on screen, and the next change writes them', async () => {
    await restored()
    h.failAt = 'apply'
    h.also = ['apply']
    await putBack()
    expect(mewSaid(WAITING)).toHaveLength(1)
    /* a block of the owner's, written */
    useMew.getState().capture('Call the dentist')
    useMew.getState().placeCapture(useMew.getState().captures.at(-1)!.id)
    await run(5_000)
    const placed = useMew.getState().blocks.find((b) => b.id !== 'b1')!
    expect(fakeDb.blocks.has(placed.id)).toBe(true)
    /* the block writes fail: the review moves to 16:00, the placed block goes */
    h.blockWritesFail = true
    useMew.getState().dragMove('b1', '2026-06-10', 16 * 60, 60)
    useMew.getState().removeBlock(placed.id)
    await run(5_000)
    expect(onScreen()).toEqual(['b1@960'])
    const loads = h.loads
    /* a minute later the step is tried again, and waits again */
    await run(60_000)
    expect(h.also).toEqual([])
    expect(onScreen()).toEqual(['b1@960'])
    /* the next minute it is done */
    await run(60_000)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(onScreen()).toEqual(['b1@960'])
    expect(h.loads).toBe(loads)
    /* the writes work again: the next change writes the moved block, and the
       one removed stays removed */
    h.blockWritesFail = false
    useMew.getState().capture('Book the vet')
    useMew.getState().placeCapture(useMew.getState().captures.at(-1)!.id)
    await run(5_000)
    const vet = useMew.getState().blocks.find((b) => b.id !== 'b1')!
    expect(onDisk().sort()).toEqual([`${vet.id}@${vet.startMin}`, 'b1@960'].sort())
    expect(fakeDb.blocks.has(placed.id)).toBe(false)
  })

  it('F2: a restore whose import stops short between the minute retries leaves them as they were: a move made while block writes fail stays on screen, with no table load', async () => {
    await restored()
    h.failAt = 'apply'
    h.also = ['apply']
    await putBack()
    expect(mewSaid(WAITING)).toHaveLength(1)
    /* a restore whose import stops short: the tables stay as they are */
    h.failAt = 'import'
    await expect(useMew.getState().importData(BACKUP)).rejects.toThrow('cut off at import')
    /* the block writes fail: the review moves to 16:00 */
    h.blockWritesFail = true
    useMew.getState().dragMove('b1', '2026-06-10', 16 * 60, 60)
    await run(5_000)
    expect(onScreen()).toEqual(['b1@960'])
    const loads = h.loads
    /* a minute later the step is tried again and waits again; the next
       minute it is done, and the move is on screen throughout */
    await run(60_000)
    expect(h.also).toEqual([])
    expect(onScreen()).toEqual(['b1@960'])
    await run(60_000)
    expect(mewSaid(/^Put back:/)).toHaveLength(1)
    expect(onScreen()).toEqual(['b1@960'])
    expect(h.loads).toBe(loads)
  })

  it('F2: a start with a landed put-back reads the tables once, and finishes it', async () => {
    const before = await restored()
    h.failAt = 'committed'
    await putBack()
    expect(h.failAt).toBeNull()
    h.loads = 0
    await relaunch()
    expect(h.loads).toBe(1)
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
  })
})

describe('task 151: a restore tells the outbox before its import', () => {
  const told = () => h.calls.filter((c) => ['quiesce', 'import', 'resume', 'restored'].includes(c))

  it('the outbox quiesces before the import and hears restored() after it', async () => {
    await boot()
    h.calls.length = 0
    await restore()
    expect(told()).toEqual(['quiesce', 'import', 'restored'])
  })

  it('an import that does not land lets the outbox go again (resume), and restored() never comes', async () => {
    await boot()
    h.calls.length = 0
    /* the restore's own import is cut off */
    h.imports = 1
    h.failAt = 'import'
    await useMew
      .getState()
      .importData(BACKUP)
      .catch(() => {})
    await run(5_000)
    expect(told()).toEqual(['quiesce', 'resume'])
  })
})

describe('task 197 — a second restore keeps the first way back', () => {
  /* file B, the one the owner meant: another week, and a rule of its own */
  const OTHER = JSON.stringify({
    blocks: [{ ...REVIEW, id: 'b-other', title: 'Planning' }],
    captures: [],
    chat: [],
    memory: [row('p-chess', T0 - DAY, pref('chess', 'starts 19:00'))],
  })
  const RESTORED_OFF =
    'Restored — the week, captures, chat, and memory are back. Keys stay per-device; check Settings if the brain needs one.'
  const EARLIER = 'put back the earlier copy'
  const idOf = (json: string) =>
    (JSON.parse(json) as { restoreSnapshot: { id: string } }).restoreSnapshot.id
  const restoreOf = async (json: string) => {
    await expect(useMew.getState().importData(json)).resolves.toBe('restored')
    await run(5_000)
  }
  /** the newest restore line, as this tab shows it */
  const restoreLine = () =>
    chat()
      .map(shown)
      .findLast((m) => /^Restored/.test(m.body))!
  const chips = (m: ChatMessage) => (m.choices ?? []).map((c) => [c.id, c.label])
  /** a tap on `label`, on the newest line that offers it here; a put-back
      that sets something aside asks first, and the ask's chip confirms */
  const tap = async (label: string) => {
    const msg = chat()
      .map(shown)
      .findLast((m) => m.choices?.some((c) => c.label === label))!
    await useMew.getState().pickChoice(msg.id, msg.choices!.find((c) => c.label === label)!.id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    const ask = chat().at(-1)!
    const confirm = ask.choices?.find((c) => c.id.startsWith('set-aside-'))
    if (!confirm) return
    await useMew.getState().pickChoice(ask.id, confirm.id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
  }

  it('two restores in a row leave the data from before the first one tap away (desktop: a file of its own)', async () => {
    await boot(false)
    const before = await exported()
    await restore()
    const first = h.file!
    expect(h.earlierFile).toBeNull()
    expect(chips(restoreLine())).toEqual([[`put-back-${idOf(first)}`, 'put it back']])

    /* the wrong file: the owner restores the one they meant */
    h.calls.length = 0
    await restoreOf(OTHER)
    expect(memory().map((e) => e.id)).toContain('p-chess')
    expect(memory().map((e) => e.id)).not.toContain('p-gym')
    /* the first restore's way back is kept under its own name before the
       second copy is written, byte for byte: nothing new rides in it */
    expect(h.calls.filter((c) => ['earlier', 'snapshot', 'import'].includes(c))).toEqual([
      'earlier',
      'snapshot',
      'import',
      'snapshot',
    ])
    expect(h.earlierFile).toBe(first)
    const line = restoreLine()
    expect(line.body).toBe(
      `${RESTORED_OFF} What you had before these restores stays in Documents/MEW/mew-backup-before-earlier-restore.json, and "put back the earlier copy" brings it back.`
    )
    expect(chips(line)).toEqual([
      [`put-back-${idOf(h.file!)}`, 'put it back'],
      [`put-back-${idOf(first)}`, EARLIER],
    ])
    expect(line.choices!.every((c) => c.lasting)).toBe(true)

    /* one tap (and the ask's confirm, since the second restore changed
       everything) puts back what was there before both */
    await tap(EARLIER)
    expect(await exported()).toEqual(before)
    expect(
      mewSaid(/^Put back:/)
        .at(-1)!
        .choices!.map((c) => c.label)
    ).toEqual(['bring it back'])

    /* answered: the next restore offers its own way back alone */
    await restoreOf(OTHER)
    expect(chips(restoreLine()).map(([, label]) => label)).toEqual(['put it back'])
  })

  it("two restores in a row leave the data from before the first one tap away (web: in the tab's memory, until a reload)", async () => {
    h.tauri = false
    await boot(false)
    const before = await exported()
    await restore()
    const first = useMew.getState().restoreSnapshot!
    await restoreOf(OTHER)
    /* no disk on the web: the first copy stays in memory beside the second */
    expect(h.calls).not.toContain('earlier')
    expect(useMew.getState().restoreEarlier).toEqual(first)
    expect(useMew.getState().restoreSnapshot!.id).not.toBe(first.id)
    const line = restoreLine()
    expect(line.body).toBe(
      `${RESTORED_OFF} What you had before these restores is kept in the tab where you restored them, until that tab is reloaded or closed, and "put back the earlier copy" there brings it back.`
    )
    expect(chips(line)).toEqual([
      [`put-back-${useMew.getState().restoreSnapshot!.id}`, 'put it back'],
      [`put-back-${first.id}`, EARLIER],
    ])
    await tap(EARLIER)
    expect(await exported()).toEqual(before)
  })

  it('on the web, a reload lets both copies go with the tab, as the first way back went; the stored row keeps its chips', async () => {
    h.tauri = false
    await boot(false)
    await restore()
    await restoreOf(OTHER)
    expect(chips(restoreLine())).toHaveLength(2)
    await relaunch()
    expect(useMew.getState().restoreEarlier).toBeNull()
    expect(restoreLine().choices).toBeUndefined()
    expect(storedChip('put-back-')).toBe(true)
  })

  it('three restores in a row: the data from before the first stays one tap away, after a relaunch too; the middle copy goes with the third', async () => {
    await boot(false)
    const before = await exported()
    await restore()
    const first = h.file!
    await restoreOf(OTHER)
    const second = h.file!
    h.calls.length = 0
    await restore()
    /* the copy already kept is the one still offered: nothing is written over it */
    expect(h.calls).not.toContain('earlier')
    expect(h.earlierFile).toBe(first)
    expect(chips(restoreLine())).toEqual([
      [`put-back-${idOf(h.file!)}`, 'put it back'],
      [`put-back-${idOf(first)}`, EARLIER],
    ])
    /* the middle one's way back goes, as an unanswered one went before */
    expect(storedChip(`put-back-${idOf(second)}`)).toBe(false)

    await relaunch()
    expect(chips(restoreLine()).map(([, label]) => label)).toEqual(['put it back', EARLIER])
    await tap(EARLIER)
    expect(await exported()).toEqual(before)
  })

  it('a put-back of the newer copy leaves the older offer standing, and its tap puts back what was there before both', async () => {
    await boot(false)
    const before = await exported()
    await restore()
    const first = h.file!
    const afterFirst = await exported()
    await restoreOf(OTHER)

    /* the newer copy: the week as the first restore left it, with its line */
    await tap('put it back')
    expect(await exported()).toEqual(afterFirst)
    expect(h.earlierFile).toBe(first)
    expect(chips(restoreLine())).toEqual([[`put-back-${idOf(first)}`, 'put it back']])

    await tap('put it back')
    expect(await exported()).toEqual(before)
  })

  it('with brain records on, putting back the earlier copy lets go of the pages both restores brought, and a sync brings neither back', async () => {
    await boot()
    const before = await exported()
    await restore()
    expect(onBrain(prefSlug(pref('piano', '')))).toMatchObject({ status: 'active' })
    await restoreOf(OTHER)
    expect(onBrain(prefSlug(pref('chess', '')))).toMatchObject({ status: 'active' })

    await tap(EARLIER)
    expect((await exported()).memory).toEqual(before.memory)
    /* the page only the first restore brought goes too, as the second's does */
    expect(onBrain(prefSlug(pref('piano', ''))), 'piano: the first restore').toMatchObject({
      rec: 'preference',
      status: 'retired',
    })
    expect(onBrain(prefSlug(pref('chess', ''))), 'chess: the second restore').toMatchObject({
      rec: 'preference',
      status: 'retired',
    })
    expect(onBrain(prefSlug(pref('gym', '')))).toMatchObject({
      event: { pref: { value: 'starts 07:00' } },
    })

    await run(RECONCILE_EVERY_MS)
    await relaunch()
    await run(RECONCILE_EVERY_MS)
    expect((await exported()).memory).toEqual(before.memory)
  })

  it('a second restore whose earlier copy the disk does not take imports nothing and waits; the first way back stays, and the next try keeps it', async () => {
    await boot(false)
    await restore()
    const first = h.file!
    const afterFirst = await exported()
    h.earlierWriteFails = true
    h.calls.length = 0
    await expect(useMew.getState().importData(OTHER)).resolves.toBe('copy-waits')
    await run(5_000)
    expect(h.calls.filter((c) => c === 'snapshot' || c === 'import')).toEqual([])
    expect(h.file).toBe(first)
    expect(await exported()).toEqual(afterFirst)
    expect((useMew.getState() as { restoreWait?: unknown }).restoreWait).toBe('copy-waits')

    h.earlierWriteFails = false
    await restoreOf(OTHER)
    expect(h.earlierFile).toBe(first)
    expect(chips(restoreLine()).map(([, label]) => label)).toEqual(['put it back', EARLIER])
  })
})

/* task 188 m4: an exit waits for every backup write under way, whoever
   asked for it, the write a landing holds until it ends included; and
   the writes go one at a time, so the newest copy lands last */
describe('task 188 m4 — the exit waits for the backup write a restore holds', () => {
  /* the store's backup flush: registered at its module init, before the
     outbox takes its own at the first boot */
  const backup = () => h.closers[0]
  /* the next backup write waits at the disk until the returned call */
  const holdNextWrite = () => {
    let land = () => {}
    h.writeGates.push(
      new Promise<void>((done) => {
        land = done
      })
    )
    return () => land()
  }

  it('a backup asked while a restore lands is written after it; an exit asked while that write is at the disk answers once it lands, and the newest copy lands last', async () => {
    await boot()
    useMew.getState().capture('Call the dentist')
    await run(100)
    let dirtyInWindow = false
    h.inWindow = async () => {
      dirtyInWindow = backup().dirty()
      void backup().flush() // the 30 s timer, or the window's close, while it lands
    }
    const land = holdNextWrite()
    const writes = h.ops.length
    await useMew.getState().importData(BACKUP)
    await run(5_000)
    expect(h.inWindow).toBeNull()
    expect(dirtyInWindow).toBe(true)
    /* the landing is over: the write it held is at the disk, and waits there */
    expect(h.ops.length).toBe(writes)
    useMew.getState().capture('Call the plumber')
    await run(100)
    expect(backup().dirty()).toBe(true)
    let answered = false
    void backup()
      .flush()
      .then(() => {
        answered = true
      }) // the exit asks
    await run(1_000)
    expect(answered).toBe(false)
    land()
    await run(1_000)
    expect(answered).toBe(true)
    expect(h.ops.slice(writes)).toEqual(['write', 'write'])
    expect(h.backup).toContain('Call the plumber')
    expect(backup().dirty()).toBe(false)
  })

  it('an exit asked while a restore lands counts the write it asks for from the ask, and answers once that write has landed', async () => {
    await boot()
    useMew.getState().capture('Call the dentist')
    await run(100)
    let dirtyAfterAsk = false
    let answered = false
    h.inWindow = async () => {
      void backup()
        .flush()
        .then(() => {
          answered = true
        }) // the exit asks while it lands
      dirtyAfterAsk = backup().dirty()
    }
    const land = holdNextWrite()
    const writes = h.ops.length
    await useMew.getState().importData(BACKUP)
    await run(5_000)
    expect(h.inWindow).toBeNull()
    expect(dirtyAfterAsk).toBe(true)
    expect(answered).toBe(false) // the write it asked for is at the disk, held
    land()
    await run(1_000)
    expect(answered).toBe(true)
    expect(h.ops.slice(writes)).toEqual(['write'])
    expect(h.backup).toContain('Old review')
  })
})

describe('task 114 — a put-back while a pass of the brain is in flight', () => {
  it("a put held at the brain when the put-back is tapped: after its finish and one reconcile, the brain holds none of the backup's rules the copy from before lacks", async () => {
    await boot()
    const before = await exported()
    /* the restore is made while the brain does not answer: its pages wait */
    h.brainDown = true
    await restore()
    const piano = prefSlug(pref('piano', ''))
    expect(onBrain(piano), "SPEC: the backup's piano waits here").toBeNull()

    /* the brain answers again: its pass sends the backup's pages, and the
       put of piano waits at the brain */
    let open = () => {}
    const hold = {
      slug: piano,
      until: new Promise<void>((done) => (open = done)),
      reached: false,
    }
    h.putHold = hold
    h.brainDown = false
    for (let i = 0; i < 1_000 && !hold.reached; i++) await run(500)
    expect(hold.reached, 'SPEC: the pass holds piano at the brain').toBe(true)

    /* the put-back is tapped while that put is in flight, and then it lands.
       The pass brought back from the brain's day page this device's own
       event from before the restore (a day the backup lacks), a memory
       change since the restore, so the first tap asks, and the confirming
       tap is made while the put is held */
    const c = chip()!
    const first = useMew.getState().pickChoice(c.msg.id, c.choice.id)
    await run(1_000)
    const ask = chat().findLast((m) => m.choices?.some((x) => x.id.startsWith('set-aside-')))
    const confirm = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
    const tapped = ask && confirm ? useMew.getState().pickChoice(ask.id, confirm.id) : first
    await run(1_000)
    expect(mewSaid(/^Put back:/), 'SPEC: the put-back waits for the put in flight').toHaveLength(0)
    open()
    await Promise.all([first, tapped])
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(mewSaid(/^Put back:/), 'SPEC: the put-back is said').toHaveLength(1)
    expect((await exported()).memory, 'SPEC: the memory from before is back').toEqual(before.memory)

    await run(RECONCILE_EVERY_MS)
    expect.soft(onBrain(prefSlug(pref('gym', ''))), 'gym is as before').toMatchObject({
      event: { pref: { value: 'starts 07:00' } },
    })
    expect(onBrain(piano), "the backup's piano is retired on the brain").toMatchObject({
      rec: 'preference',
      status: 'retired',
    })
  })
})

describe("task 268 — what the brain's pass brings back after a restore is no change of the owner's", () => {
  const holds = (id: string) => memory().some((e) => e.id === id)
  const asked = () => chat().some((m) => m.choices?.some((c) => c.id.startsWith('set-aside-')))
  /* the restore is made while the brain does not answer; once it answers,
     its pass brings back from the brain's day page this device's own event
     from before the restore (e-today), on a day the backup lacks */
  const restoreWhileAway = async () => {
    await boot()
    h.brainDown = true
    await restore()
    expect(holds('e-today'), 'SPEC: the backup lacks e-today').toBe(false)
    h.brainDown = false
    for (let i = 0; i < 600 && !holds('e-today'); i++) await run(1_000)
    expect(holds('e-today'), "SPEC: the brain's pass brings e-today back").toBe(true)
  }

  it("the restore line says what the brain's pages bring back once it answers", async () => {
    await boot()
    h.brainDown = true
    await restore()
    expect(mewSaid(/^Restored\./), 'SPEC: the restore is said').toHaveLength(1)
    expect(mewSaid(/^Restored\./)[0].body).toMatch(
      /^Restored\. Your brain's pages for these records follow as soon as it answers, and what it holds beyond them comes back here too\. /
    )
  })

  it('a tap with only what the brain brought back since puts back at once', async () => {
    await restoreWhileAway()
    expect(chip(), 'SPEC: the way back is offered').not.toBeNull()
    await putBack()
    expect(asked(), 'the tap asks nothing').toBe(false)
    expect(mewSaid(/^Put back:/), 'the put-back is said').toHaveLength(1)
  })

  it('and at the next start too', async () => {
    await restoreWhileAway()
    await relaunch()
    expect(holds('e-today'), 'SPEC: e-today stays after the start').toBe(true)
    expect(chip(), 'SPEC: the way back is offered after the start').not.toBeNull()
    await putBack()
    expect(asked(), 'the tap asks nothing').toBe(false)
    expect(mewSaid(/^Put back:/), 'the put-back is said').toHaveLength(1)
  })

  it("an owner's change since is still asked about, and counted without what the brain brought", async () => {
    await restoreWhileAway()
    useMew.getState().toggleComplete('b-old')
    await run(5_000)
    await putBack()
    expect(asked(), "SPEC (guard): the owner's change is asked about").toBe(true)
    const ask = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('set-aside-')))!
    expect(ask.body, 'one memory change: the done mark, without e-today').toMatch(
      /\b1 memory change\b/
    )
  })

  /* review m2: the merged read counts only the rows it changed. The owner
     marks a block done while the brain is away, on e-today's own day, so
     the merge that then brings e-today holds the owner's row too */
  it("an owner's change on the day the brain's pass then merges still counts as theirs", async () => {
    await boot()
    h.brainDown = true
    const yday = { ...REVIEW, id: 'b-yday', title: 'Old standup', dayKey: '2026-06-09' }
    const backup = JSON.parse(BACKUP) as { blocks: unknown[] }
    await useMew
      .getState()
      .importData(JSON.stringify({ ...backup, blocks: [...backup.blocks, yday] }))
    await run(5_000)
    expect(holds('e-today'), 'SPEC: the backup lacks e-today').toBe(false)
    useMew.getState().toggleComplete('b-yday')
    await run(5_000)
    expect(
      memory().some(
        (e) => e.kind === 'completed' && e.dayKey === '2026-06-09' && e.id !== 'e-today'
      ),
      "SPEC: the done mark is on e-today's day"
    ).toBe(true)
    h.brainDown = false
    for (let i = 0; i < 600 && !holds('e-today'); i++) await run(1_000)
    expect(holds('e-today'), "SPEC: the brain's pass brings e-today back").toBe(true)

    await putBack()
    expect(asked(), "the owner's change is asked about").toBe(true)
    const ask = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('set-aside-')))!
    expect(ask.body, 'one memory change: the done mark, without e-today').toMatch(
      /\b1 memory change\b/
    )
  })

  /* review m1: an adoption that hands back a row made here as it is brings
     nothing. The new device id's adoption, which moves `by`, is the next
     row (review m4) */
  it("an adoption that hands back the owner's own row unchanged leaves it the owner's change", async () => {
    await restoreWhileAway()
    useMew.getState().toggleComplete('b-old')
    await run(5_000)
    const mark = memory().findLast((e) => e.kind === 'completed' && e.dayKey === '2026-06-10')
    expect(mark, 'SPEC: the done mark').toBeDefined()
    useMew.getState().adoptBrainRecords({ put: [{ ...mark! }], del: [] })
    await run(5_000)

    await putBack()
    expect(asked(), "the owner's change is asked about").toBe(true)
    const ask = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('set-aside-')))!
    expect(ask.body, 'one memory change: the done mark').toMatch(/\b1 memory change\b/)
  })

  /* review m4: a new device id's adoption (takeNewId) switches this device
     to the new id first, then hands back each row made here with `by`
     moved to it. The claims read the restore's copy: once the store reads
     the new id, every row still under the old one leaves the put-back's
     count, whatever this adoption did */
  it("an adoption under a new device id that hands back the owner's row with only `by` moved leaves it out of the restore's copy", async () => {
    await restoreWhileAway()
    useMew.getState().toggleComplete('b-old')
    await run(5_000)
    const mark = memory().findLast((e) => e.kind === 'completed' && e.dayKey === '2026-06-10')
    expect(mark, 'SPEC: the done mark').toBeDefined()
    expect(mark!.by, 'SPEC: made under this device id').toBe(device())
    const since = () =>
      (
        JSON.parse(useMew.getState().restoreSnapshot!.json) as {
          restoreSnapshot: { since: { memory: Record<string, string> } }
        }
      ).restoreSnapshot.since.memory
    expect(since()[mark!.id], "SPEC: the copy holds no print of the owner's mark").toBeUndefined()

    /* the store reads the new id, as takeNewId leaves it (device = id) */
    const NEW = 'device-new'
    const origin = vi.spyOn(records, 'origin').mockReturnValue({ by: NEW })
    try {
      const fresh = { ...mark!, id: 'e-new', title: 'Fresh', by: NEW }
      useMew.getState().adoptBrainRecords({ put: [{ ...mark!, by: NEW }, fresh], del: [] })
      await run(5_000)
      expect(
        since()['e-new'],
        'CONTROL: a row new here, under the new id, joins the copy'
      ).toBeDefined()
      expect(
        since()[mark!.id],
        "the owner's mark, back with only `by` moved, stays out"
      ).toBeUndefined()
    } finally {
      origin.mockRestore()
    }
  })
})

/* Task 272: one restore at a time. A restore started while another one
   lands (from Settings, from the start's offer of mew-backup.json, from a
   held copy's card, or by "bring it back") waits for it. So the first
   restore's way back is on disk, and offered, when the second keeps it as
   the earlier copy (task 197), and its chip still brings back the week from
   before the first. Every write of the way back's copies goes in one line,
   the earlier copy's read and write too. A second file can start once the
   first one's import shows its tables, before its line; a card or a chip
   goes with the chat that import replaces, so a tap on one starts while
   the first one's way back is still being written */
describe('task 272 — one restore at a time, and the way back from before the first stays', () => {
  /* file B, the one the second restore brings */
  const OTHER = JSON.stringify({
    blocks: [{ ...REVIEW, id: 'b-other', title: 'Planning' }],
    captures: [],
    chat: [],
    memory: [row('p-chess', T0 - DAY, pref('chess', 'starts 19:00'))],
  })
  const idOf = (json: string | null) =>
    json ? (JSON.parse(json) as { restoreSnapshot: { id: string } }).restoreSnapshot.id : ''
  const lands = async () => {
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
  }
  /** restore 1 (`file`, from Settings), with `second` started while its
      import shows its tables; the id of its way back */
  const restoreWithSecond = async (second: () => unknown, file = BACKUP) => {
    let first = ''
    h.inWindow = async () => {
      first = idOf(h.file)
      void second()
      /* the second goes as far as it goes on its own */
      for (let i = 0; i < 100; i++) await Promise.resolve()
    }
    const landing = useMew.getState().importData(file)
    await lands()
    await expect(landing, 'SPEC: restore 1 lands').resolves.toBe('restored')
    await lands()
    expect(first, 'SPEC: the second restore started inside restore 1').not.toBe('')
    return first
  }
  /** restore 1 (`file`, from Settings), with `second` started while its
      first copy waits at the disk, before its import; the id of its way
      back */
  const restoreWithSecondAtCopy = async (second: () => unknown, file = BACKUP) => {
    let open!: () => void
    h.restoreGate = new Promise<void>((resolve) => (open = resolve))
    const landing = useMew.getState().importData(file)
    for (let i = 0; i < 50 && !h.restoreWaiting; i++) await run(0)
    expect(h.restoreWaiting, "SPEC: restore 1's first copy waits at the disk").toBe(1)
    const first = idOf(h.heldWrite)
    void second()
    await run(1_000)
    open()
    await lands()
    await expect(landing, 'SPEC: restore 1 lands').resolves.toBe('restored')
    await lands()
    return first
  }
  /** what the owner finds of a restore's way back (`id`) once both are
      done: the newest line offering its chip, tapped (and the ask's chip,
      when the tap asks first) */
  const putBackOf = async (id: string) => {
    const choice = `put-back-${id}`
    const msg = chat()
      .map(shown)
      .findLast((m) => m.choices?.some((c) => c.id === choice))
    expect(msg, 'its way back is still offered').toBeDefined()
    await useMew.getState().pickChoice(msg!.id, choice)
    await lands()
    const ask = chat().at(-1)!
    const confirm = ask.choices?.find((c) => c.id.startsWith('set-aside-'))
    if (!confirm) return
    await useMew.getState().pickChoice(ask.id, confirm.id)
    await lands()
  }
  /** the copies of the way back and the imports, in order, from restore
      1's import: its copy with what changes since, then the second keeps
      restore 1's as the earlier copy, writes its own, imports, and writes
      its own with what changes since */
  const fromFirstImport = () => {
    const all = h.calls.filter((c) => ['earlier', 'snapshot', 'import'].includes(c))
    return all.slice(all.indexOf('import'))
  }
  /** the week the owner keeps (blocks, captures and memory), without the
      mark MEW leaves on a capture it offered to place: MEW's own lines and
      cards come and go with time (its offers, an offer a restore answered) */
  const week = (all: Awaited<ReturnType<typeof exported>>) => {
    const { blocks, captures, memory } = all as unknown as {
      blocks: unknown[]
      captures: Record<string, unknown>[]
      memory: unknown[]
    }
    return {
      blocks,
      captures: captures.map(({ lastOfferedDay: _offered, ...c }) => c),
      memory,
    }
  }
  const ONE_THEN_THE_OTHER = ['import', 'snapshot', 'earlier', 'snapshot', 'import', 'snapshot']

  it('from Settings: a second file waits for the first restore, and "put it back" still brings back the week from before the first', async () => {
    await boot(false)
    const before = await exported()
    h.calls.length = 0
    const first = await restoreWithSecond(() => useMew.getState().importData(OTHER))
    expect(
      memory().map((e) => e.id),
      'SPEC: the second file came in'
    ).toContain('p-chess')
    expect
      .soft(fromFirstImport(), 'the second restore starts once the first is done')
      .toEqual(ONE_THEN_THE_OTHER)
    await putBackOf(first)
    expect(
      week(await exported()),
      'and one tap brings back the week from before the first'
    ).toEqual(week(before))
  })

  it('from the start\'s offer: its restore waits for one from Settings, and "put it back" still brings back the week from before the first', async () => {
    /* a new install on the desktop, with the owner's backup on disk */
    h.backup = JSON.stringify({
      ...(JSON.parse(OTHER) as object),
      blocks: [{ ...REVIEW, id: 'b-disk', title: 'Planning from the disk' }],
    })
    await freshStore(useMew, {
      at: WED,
      settings: {
        sustenance: 'off',
        brainEnabled: true,
        brainUrl: BRAIN,
        brainRecords: false,
      } as never,
      pristine,
    })
    await run(5_000)
    const offer = chat().find((m) => m.nudgeType === 'restore')
    expect(offer, 'SPEC: the start offers mew-backup.json').toBeDefined()
    const before = await exported()
    h.calls.length = 0
    const first = await restoreWithSecondAtCopy(() =>
      useMew.getState().nudgeAction(offer!.id, 'accept')
    )
    expect(
      useMew.getState().blocks.map((b) => b.title),
      'SPEC: the offered backup came in'
    ).toEqual(['Planning from the disk'])
    expect
      .soft(fromFirstImport(), 'the second restore starts once the first is done')
      .toEqual(ONE_THEN_THE_OTHER)
    await putBackOf(first)
    expect(
      week(await exported()),
      'and one tap brings back the week from before the first'
    ).toEqual(week(before))
  })

  it('from a held copy\'s card: "bring them back" waits for a restore from Settings, and "put it back" still brings back the week from before the first', async () => {
    h.held = [{ name: 'mew-backup-held-2026-06-09.json', json: OTHER }]
    await boot(false)
    const card = chat().find((m) => m.nudgeType === 'held-copy')
    expect(card, 'SPEC: the start offers the held copy').toBeDefined()
    const before = await exported()
    h.calls.length = 0
    const first = await restoreWithSecondAtCopy(() =>
      useMew.getState().nudgeAction(card!.id, 'accept')
    )
    expect(
      memory().map((e) => e.id),
      'SPEC: the held copy came in'
    ).toContain('p-chess')
    expect
      .soft(fromFirstImport(), 'the second restore starts once the first is done')
      .toEqual(ONE_THEN_THE_OTHER)
    await putBackOf(first)
    expect(
      week(await exported()),
      'and one tap brings back the week from before the first'
    ).toEqual(week(before))
  })

  it('by "bring it back": it waits for a restore from Settings, and "put it back" still brings back the week from before the first', async () => {
    await boot(false)
    await restore()
    useMew.getState().capture('Call the dentist')
    await run(5_000)
    await putBack()
    const ask = chat().at(-1)!
    await useMew
      .getState()
      .pickChoice(ask.id, ask.choices!.find((c) => c.id.startsWith('set-aside-'))!.id)
    await lands()
    /* a change since the put-back: "bring it back" asks first, and its
       ask's chip brings it back */
    useMew.getState().capture('Buy milk')
    await run(5_000)
    const said = mewSaid(/^Put back:/).at(-1)!
    const bring = said.choices!.find((c) => c.id.startsWith('bring-back-'))!
    await useMew.getState().pickChoice(said.id, bring.id)
    await lands()
    const bringAsk = chat().at(-1)!
    const yes = bringAsk.choices?.find((c) => c.id.startsWith('bring-back-'))
    expect(yes, 'SPEC: the change since the put-back is asked about first').toBeDefined()
    const before = await exported()
    h.calls.length = 0
    const first = await restoreWithSecondAtCopy(
      () => useMew.getState().pickChoice(bringAsk.id, yes!.id),
      OTHER
    )
    expect(mewSaid(/^Brought back/), 'SPEC: what the put-back set aside came back').toHaveLength(1)
    expect
      .soft(fromFirstImport(), 'the second restore starts once the first is done')
      .toEqual(ONE_THEN_THE_OTHER)
    await putBackOf(first)
    expect(
      week(await exported()),
      'and one tap brings back the week from before the first'
    ).toEqual(week(before))
  })

  /* on the tip before this task, the first restore's last copy landed after
     the second's, so the way back the second restore offered was gone */
  it("from Settings: the second restore's own way back brings back the week from before it", async () => {
    await boot(false)
    const first = await restoreWithSecond(() => useMew.getState().importData(OTHER))
    const second = h.wrote.find((id) => id !== first)
    expect(second, 'SPEC: the second restore wrote a copy of its own').toBeDefined()
    expect(
      memory().map((e) => e.id),
      'SPEC: the second file came in'
    ).toContain('p-chess')
    await putBackOf(second!)
    expect(
      useMew.getState().blocks.map((b) => b.title),
      "and one tap brings back the week from before it: the first restore's"
    ).toEqual(['Old review'])
  })

  /* the id check: a restore's copy with what changes since is written
     only while that restore holds the way back, so once a second restore's
     copy is on disk, no write of the first one's lands over it */
  it("a restore's last copy is written only while it holds the way back", async () => {
    await boot(false)
    const first = await restoreWithSecond(() => useMew.getState().importData(OTHER))
    const second = h.wrote.find((id) => id !== first)
    expect(second, 'SPEC: the second restore wrote a copy of its own').toBeDefined()
    expect(
      h.wrote.slice(h.wrote.indexOf(second!)),
      "no copy of the first restore's is written once the second's is on disk"
    ).not.toContain(first)
  })

  /* every writer of the way back goes in one line: the earlier copy is read
     once a write of the way back already in the line has landed. Here that
     write is the note of what the brain's pass brought back after a start
     (task 268, the copy on disk alone), held at the disk */
  it("a second restore keeps the first one's copy as the line last wrote it", async () => {
    const holds = (id: string) => memory().some((e) => e.id === id)
    await boot()
    h.brainDown = true
    await restore()
    await relaunch()
    expect(
      useMew.getState().restoreSnapshot,
      'SPEC: after the start the copy is on disk alone'
    ).toBeNull()
    expect(chip(), 'SPEC: and its way back is offered').not.toBeNull()
    let open!: () => void
    h.restoreGate = new Promise<void>((resolve) => (open = resolve))
    h.brainDown = false
    for (let i = 0; i < 600 && !h.restoreWaiting; i++) await run(1_000)
    expect(holds('e-today'), "SPEC: the brain's pass brings e-today back").toBe(true)
    expect(h.restoreWaiting, "SPEC: the copy's note of it waits at the disk").toBe(1)
    const noted = h.heldWrite!
    expect(noted, 'SPEC: the note changes the copy').not.toBe(h.file)
    const second = useMew.getState().importData(OTHER)
    await run(1_000)
    open()
    await lands()
    await expect(second, 'SPEC: the second restore lands').resolves.toBe('restored')
    expect(h.earlierFile, 'the earlier copy is the one the note wrote').toBe(noted)
  })
})
