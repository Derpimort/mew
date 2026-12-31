/* Task 185, through the REAL store: a profile 2026.9.0 made opens in this
   build with brain records on. The sample history that release's first-run
   seed wrote (plain ids, so DS-1's id mark misses it) stays on this device:
   the move carries none of it, nor does a join to a brain moved in
   elsewhere; it is kept raw, on disk and in the safety backup; one line at
   the move says how many entries stay, with "send them too"; a second start
   says nothing.

   The profile is made by running 2026.9.0's own seed (domain/__tests__/
   seed2026_9.ts) at its first run. The seams are brain-migrate's: the shared
   in-memory storage (with the profile's audit trail), the Map-backed ledger
   over the same memory map, and a brain that keeps pages. Neutral fixtures;
   nothing touches the network. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import { RESTORE_PENDING_KEY } from '../../adapters/storage-port'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'
import { addDaysKey, dayKey, fromDayKey, uid } from '../../domain/time'
import { seed } from '../../domain/__tests__/seed2026_9'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'
import { NOT_LOADED } from '../firstUse'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  pages: new Map<string, { body: string; tags: string[]; updatedAt: number }>(),
  stamp: 0,
  /* the profile's audit trail: its first load's row */
  audit: [] as { id: string; version: number; timestamp: number; action: string }[],
  safety: null as string | null,
  /* every page the brain's senses took (the connect's backfill among them) */
  ingested: [] as string[],
  /* the brain stops answering */
  silent: false,
  /* every page put, by slug */
  puts: [] as string[],
  /* the sample chunk out of reach, as a failed fetch leaves it */
  sampleOut: false,
  /* the audit log does not open */
  auditFails: false,
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => ({
      ...real.createDexieStorage(),
      exportJson: async () => JSON.stringify({ memory: [...fakeDb.memory.values()] }),
      getAuditLog: async () => {
        if (h.auditFails) throw new Error('the audit log did not open')
        return [...h.audit].reverse()
      },
      /* a restore replaces memory, and its transaction leaves the rest of
         the restore to the outbox (the ledger's restore mark), as storage.ts
         does */
      importJson: async (json: string, opts?: { restore?: boolean }) => {
        fakeDb.memory.clear()
        for (const e of (JSON.parse(json) as { memory: MemoryEvent[] }).memory)
          fakeDb.memory.set(e.id, e)
        if (opts?.restore) {
          h.base.clear()
          h.dirty.clear()
          h.kv.set(RESTORE_PENDING_KEY, Date.now())
        }
      },
    }),
  }
})
/* the sample chunk's loader (store.ts sampleChunk): while h.sampleOut, it
   answers as a chunk that did not arrive (null), and nothing of it is in */
vi.mock('../firstUse', async (importOriginal) => {
  const real = await importOriginal<typeof import('../firstUse')>()
  const firstUse = ((...args: Parameters<typeof real.firstUse>) => {
    const use = real.firstUse(...args)
    if (args[1] !== 'sampleRows') return use
    return {
      ready: () => (h.sampleOut ? null : use.ready()),
      load: () => (h.sampleOut ? Promise.resolve(null) : use.load()),
    }
  }) as typeof real.firstUse
  return { ...real, firstUse }
})
vi.mock('../../adapters/brain/syncStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/brain/syncStore')>()
  return {
    ...real,
    createDexieOutboxLedger: () =>
      real.createMemoryOutboxLedger({
        memory: fakeDb.memory as Map<string, MemoryEvent>,
        dirty: h.dirty,
        base: h.base,
        kv: h.kv,
      }),
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => true,
  setCaptureHotkey: async () => true,
  safetyBackupPath: () => 'Documents/MEW/mew-backup-before-brain.json',
  writeSafetyBackup: async (json: () => Promise<string>) => {
    h.safety ??= await json()
    return true
  },
  readBackup: async () => null,
  hasBackup: async () => false,
  backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
  writeBackup: async () => {},
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => {
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  const answer = () => (h.silent ? new Promise<never>(() => {}) : Promise.resolve())
  return {
    createGbrainHttp: () => ({
      ...brainMock().createGbrainHttp(),
      health: async () => true,
      ingest: async (page: BrainPage) => {
        h.ingested.push(JSON.stringify(page))
        return true
      },
      async putRecord(page: BrainRecordPage) {
        await answer()
        h.puts.push(page.slug)
        const was = h.pages.get(page.slug)
        if (was?.body === page.body) return
        h.pages.set(page.slug, { body: page.body, tags: page.tags, updatedAt: now() })
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        await answer()
        const p = h.pages.get(slug)
        return p ? { slug, body: p.body, updatedAt: iso(p.updatedAt) } : null
      },
      async listChanged(after?: string, opts?: { tag?: string }) {
        await answer()
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const tag = opts?.tag ?? 'mew-record'
        const pages = [...h.pages.entries()]
          .filter(([, p]) => p.tags.includes(tag) && p.updatedAt > since)
          .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
          .map(([slug, p]) => ({ slug, updatedAt: iso(p.updatedAt), deletedAt: null }))
        const last = pages.at(-1)?.updatedAt
        return { pages, cursor: !after ? (last ?? null) : !last || last < after ? after : last }
      },
      async restorePage() {},
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const NOW = new Date(2026, 11, 30, 9, 40)
const BRAIN = 'http://brain.example.test:3131'
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/* ── the profile 2026.9.0 made ───────────────────────────────────────── */

const FIRST_RUN = new Date(2026, 8, 18, 14, 10)
const SAMPLE = seed(FIRST_RUN).memory
const sampleIds = new Set(SAMPLE.map((e) => e.id))
/* the owner's own history since: a block checked off on some days, at
   their own moments, the first of them on the first run's own day, whose
   page holds both */
const OWN: MemoryEvent[] = [0, 3, 10, 24, 52, 90].map(
  (d) =>
    ({
      id: uid(),
      ts: fromDayKey(addDaysKey(dayKey(FIRST_RUN), d)).setHours(11, 7, 41, 309),
      kind: 'completed',
      dayKey: addDaysKey(dayKey(FIRST_RUN), d),
      tag: 'work',
      plannedMin: 60,
      deep: true,
      title: 'Grant draft',
      startMin: 10 * 60,
      endMin: 11 * 60,
    }) as MemoryEvent
)
const memory0 = () => [...SAMPLE, ...OWN].map((e) => ({ ...e }))

const ON = { sustenance: 'off', brainEnabled: true, brainUrl: BRAIN, brainRecords: true }
const boot = async (memory = memory0(), settings: Record<string, unknown> = ON) => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, memory, settings: settings as never, pristine })
  await run(0)
}
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(0)
}

/* every row a page in the brain carries, by id */
const onBrain = () => {
  const ids = new Set<string>()
  for (const p of h.pages.values()) {
    const r = parseRecord(p.body)
    if (r && (r.rec === 'events' || r.rec === 'weekly_summary'))
      for (const e of r.events) ids.add(e.id)
  }
  return ids
}
/* the days the brain holds a page for */
const dayPages = () => {
  const days: string[] = []
  for (const p of h.pages.values()) {
    const r = parseRecord(p.body)
    if (r?.rec === 'events') days.push(r.period)
  }
  return days.sort()
}
const sampleOnBrain = () => [...onBrain()].filter((id) => sampleIds.has(id))
const disk = () => [...(fakeDb.memory as Map<string, MemoryEvent>).values()]
const sampleLines = () =>
  useMew.getState().chat.filter((m) => /sample entries an earlier MEW/.test(m.body))
const LINE = `${SAMPLE.length} sample entries an earlier MEW started you with stay on this device, so your brain holds your own history.`
/* the reload lines in the chat (lazy-load rule 7), by their words */
const reloadLines = () =>
  useMew
    .getState()
    .chat.filter((m) => m.nudgeType === 'reload')
    .map((m) => m.body)
const ownDays = () => OWN.map((e) => e.dayKey).sort()

beforeAll(async () => {
  /* module loads are real time, which fake timers cannot advance: they
     load once here, as a running app has them */
  await import('../brainOutbox')
  await import('../../domain/sampleHistory')
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  h.dirty.clear()
  h.base.clear()
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.stamp = 0
  h.audit = [{ id: 'a1', version: 3, timestamp: FIRST_RUN.getTime() - 5, action: 'migrate' }]
  h.safety = null
  h.ingested = []
  h.silent = false
  h.puts = []
  h.sampleOut = false
  h.auditFails = false
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 185: the sample history 2026.9.0 wrote stays on this device', () => {
  it('the move carries none of it; it stays on disk and in the safety backup; one line says how many, with "send them too"', async () => {
    expect(SAMPLE.length).toBeGreaterThanOrEqual(54)
    await boot()
    await run(10_000)

    expect(h.pages.has(META_SLUG)).toBe(true) // the move is done
    /* the owner's own rows went, a page for each of their days and for no
       day only the sample filled; the sample rows went nowhere */
    expect([...onBrain()]).toEqual(expect.arrayContaining(OWN.map((e) => e.id)))
    expect(dayPages()).toEqual(OWN.map((e) => e.dayKey).sort())
    expect(sampleOnBrain()).toEqual([])
    /* every sample row is here, marked, on disk and on screen */
    expect(disk().filter((e) => sampleIds.has(e.id) && e.sample)).toHaveLength(SAMPLE.length)
    expect(useMew.getState().memory.filter((e) => e.sample)).toHaveLength(SAMPLE.length)
    /* and in the copy kept before the move */
    const kept = JSON.parse(h.safety!).memory as MemoryEvent[]
    expect(kept.filter((e) => sampleIds.has(e.id))).toHaveLength(SAMPLE.length)
    /* the next passes find every page as it was sent: nothing goes again */
    const sent = h.puts.length
    await run(2 * 5 * 60_000)
    expect(h.puts.slice(sent)).toEqual([])
    /* one line, after the move's own, with one tap; nothing asked */
    const lines = sampleLines()
    expect(lines).toHaveLength(1)
    expect(lines[0].body).toBe(LINE)
    expect(lines[0].body).not.toMatch(/\?|\b(never|not|no|without|nothing|cannot)\b|\w+n't/i)
    expect(lines[0].choices?.map((c) => c.label)).toEqual(['send them too'])
  })

  it('a second start says nothing, and the sample history stays here', async () => {
    await boot()
    await run(10_000)
    expect(sampleLines()).toHaveLength(1)
    await relaunch()
    await run(70_000)
    /* the first start's line, kept in chat, and no other */
    expect(sampleLines()).toHaveLength(1)
    expect(sampleOnBrain()).toEqual([])
    expect(disk().filter((e) => e.sample)).toHaveLength(SAMPLE.length)
  })

  it('"send them too" sends them as the owner\'s, and a later start leaves them so', async () => {
    await boot()
    await run(10_000)
    const line = sampleLines()[0]
    await useMew.getState().pickChoice(line.id, line.choices![0].id)
    /* a day's page goes after its minute's wait, as every change's does */
    await run(70_000)
    expect(sampleOnBrain().sort()).toEqual([...sampleIds].sort())
    expect(disk().filter((e) => e.sample)).toEqual([])
    expect(useMew.getState().settings.sampleSent).toBe(true)
    /* a start while the brain is away, so nothing of the brain's is read */
    h.silent = true
    await relaunch()
    await run(10_000)
    expect(disk().filter((e) => e.sample)).toEqual([])
    expect(useMew.getState().memory.filter((e) => e.sample)).toEqual([])
  })

  it('a device joining a brain moved in elsewhere keeps its sample history here, and says so', async () => {
    const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'b-other', migratedAt: 1 })
    h.pages.set(META_SLUG, { body: meta.body, tags: meta.tags, updatedAt: (h.stamp = Date.now()) })
    await boot()
    await run(10_000)
    expect([...onBrain()]).toEqual(expect.arrayContaining(OWN.map((e) => e.id)))
    expect(sampleOnBrain()).toEqual([])
    expect(disk().filter((e) => sampleIds.has(e.id))).toHaveLength(SAMPLE.length)
    expect(sampleLines().map((m) => m.body)).toEqual([LINE])
  })

  it("a profile 2026.12.0 made yesterday: the connect's backfill sends none of its sample history", async () => {
    /* its seed's rows sit within the backfill's 30 days, and three weeks of
       them carry a title and a start, as a block's history does */
    const born = new Date(2026, 11, 29, 14, 10)
    h.audit = [{ id: 'a1', version: 3, timestamp: born.getTime() - 5, action: 'migrate' }]
    const sample = seed(born).memory
    const mine = {
      ...OWN[0],
      id: uid(),
      dayKey: dayKey(born),
      ts: fromDayKey(dayKey(born)).setHours(16, 2, 9, 77),
    }
    await boot([...sample, mine])
    await run(70_000)
    const pages = h.ingested.join('\n')
    expect(pages).toContain('Grant draft') // the owner's own row went
    expect(pages).not.toMatch(/Deep work|Inbox sweep|Q3 deck — polish/)
    expect(useMew.getState().memory.filter((e) => e.sample)).toHaveLength(sample.length)
  })

  it('with no brain yet, the start marks them on the device; the move when the brain comes says the line then', async () => {
    await boot(memory0(), { sustenance: 'off', brainEnabled: false })
    await run(10_000)
    expect(disk().filter((e) => sampleIds.has(e.id) && e.sample)).toHaveLength(SAMPLE.length)
    expect(sampleLines()).toEqual([])
    /* the owner turns a brain on, and the next start moves memory in */
    fakeDb.settings = { ...fakeDb.settings!, ...ON } as never
    await relaunch()
    await run(10_000)
    expect(h.pages.has(META_SLUG)).toBe(true)
    expect(sampleOnBrain()).toEqual([])
    expect(sampleLines().map((m) => m.body)).toEqual([LINE])
  })
  /* review round 1 (M1, m2, m3): each moment that needs the sample chunk or
     the audit log, with it out of reach */
  it('the sample chunk out at the start: the brain waits, one line says a reload brings it, and the next start marks the rows and moves without them', async () => {
    h.sampleOut = true
    await boot()
    await run(10_000)
    expect(h.puts).toEqual([])
    expect(h.ingested).toEqual([])
    expect(disk().filter((e) => e.sample)).toEqual([])
    expect(reloadLines()).toEqual([NOT_LOADED.brainRow])
    /* the reload */
    h.sampleOut = false
    await relaunch()
    await run(10_000)
    expect(h.pages.has(META_SLUG)).toBe(true)
    expect(sampleOnBrain()).toEqual([])
    expect(dayPages()).toEqual(ownDays())
    expect(disk().filter((e) => sampleIds.has(e.id) && e.sample)).toHaveLength(SAMPLE.length)
  })

  it('the audit log out of reach at the start: nothing is marked and the brain waits; the next start marks the rows and moves without them', async () => {
    h.auditFails = true
    await boot()
    await run(10_000)
    expect(h.puts).toEqual([])
    expect(sampleOnBrain()).toEqual([])
    expect(disk().filter((e) => e.sample)).toEqual([])
    expect(reloadLines()).toEqual([NOT_LOADED.brainRow])
    h.auditFails = false
    await relaunch()
    await run(10_000)
    expect(h.pages.has(META_SLUG)).toBe(true)
    expect(sampleOnBrain()).toEqual([])
    expect(dayPages()).toEqual(ownDays())
    expect(disk().filter((e) => sampleIds.has(e.id) && e.sample)).toHaveLength(SAMPLE.length)
  })

  it('the sample chunk out when the brain comes: the move says the line all the same, with its chip', async () => {
    await boot(memory0(), { sustenance: 'off', brainEnabled: false })
    await run(10_000)
    expect(disk().filter((e) => sampleIds.has(e.id) && e.sample)).toHaveLength(SAMPLE.length)
    h.sampleOut = true
    fakeDb.settings = { ...fakeDb.settings!, ...ON } as never
    await relaunch()
    await run(10_000)
    expect(h.pages.has(META_SLUG)).toBe(true)
    expect(sampleOnBrain()).toEqual([])
    expect(sampleLines().map((m) => m.body)).toEqual([LINE])
    expect(sampleLines()[0].choices?.map((c) => c.label)).toEqual(['send them too'])
  })

  it('"send them too" with the sample chunk out: the reload line, the chip stays live, and the same tap after the reload sends them once', async () => {
    await boot()
    await run(10_000)
    const line = sampleLines()[0]
    const chip = () => useMew.getState().chat.find((m) => m.id === line.id)!.choices![0]
    h.sampleOut = true
    await useMew.getState().pickChoice(line.id, line.choices![0].id)
    await run(70_000)
    expect(reloadLines()).toEqual([NOT_LOADED.keylessTap])
    expect(chip().picked).toBeFalsy()
    expect((fakeDb.chat.get(line.id) as ChatMessage).choices![0].picked).toBeFalsy()
    expect(sampleOnBrain()).toEqual([])
    expect(useMew.getState().settings.sampleSent).toBeFalsy()
    /* the reload, and the same tap */
    h.sampleOut = false
    await relaunch()
    await useMew.getState().pickChoice(line.id, chip().id)
    await run(70_000)
    expect(sampleOnBrain().sort()).toEqual([...sampleIds].sort())
    expect(disk().filter((e) => e.sample)).toEqual([])
    const sent = useMew
      .getState()
      .chat.filter((m) => /sample entries go to your brain/.test(m.body))
    expect(sent).toHaveLength(1)
  })

  it('a restore with brain records on and the sample chunk out: its pages wait for the next start, which sends none for a day only the sample fills', async () => {
    await boot()
    await run(10_000)
    expect(dayPages()).toEqual(ownDays())
    /* a backup 2026.9.0 wrote: its sample rows carry no mark */
    const backup = JSON.stringify({ blocks: [], memory: memory0() })
    h.sampleOut = true
    expect(await useMew.getState().importData(backup)).toBe('restored')
    await run(10_000)
    expect(reloadLines()).toContain(NOT_LOADED.brainRow)
    /* the reload */
    h.sampleOut = false
    await relaunch()
    await run(70_000)
    expect(h.kv.has(RESTORE_PENDING_KEY)).toBe(false)
    expect(sampleOnBrain()).toEqual([])
    expect([...onBrain()]).toEqual(expect.arrayContaining(OWN.map((e) => e.id)))
    expect(dayPages()).toEqual(ownDays())
  })
})

/* Task 186 meets task 185: a profile 2026.9.0 made, with a series of the
   owner's from then. Its first start here fills the series and takes the
   fill's undo snapshot at once; the sample pass marks its rows a moment
   later, once its chunk is in. "undo that" in the next message takes the
   fill back and leaves the marks: on screen, on disk and off the brain. */
describe("task 186 x 185: the first start's fill and the sample pass", () => {
  it('"undo that" takes the fill back, and the sample rows stay marked', async () => {
    const today = dayKey(NOW)
    /* an older MEW made it ten weeks ago: 53 Wednesdays from that day, and no fill mark */
    const swims = Array.from({ length: 53 }, (_, n): Block => ({
      id: `swim-${n}`,
      title: 'Swim',
      tag: 'private',
      dayKey: addDaysKey(today, (n - 10) * 7),
      startMin: 7 * 60,
      endMin: 8 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
      recurringBlockId: 'swim',
      rrule: { freq: 'WEEKLY', interval: 1, byday: ['WE'] },
    }))
    const lastSwim = () =>
      useMew
        .getState()
        .blocks.filter((b) => b.title === 'Swim')
        .map((b) => b.dayKey)
        .sort()
        .at(-1)
    const marked = () => useMew.getState().memory.filter((e) => sampleIds.has(e.id) && e.sample)
    vi.setSystemTime(NOW)
    await freshStore(useMew, {
      at: NOW,
      blocks: swims,
      memory: memory0(),
      settings: ON as never,
      pristine,
    })
    await vi.dynamicImportSettled()
    await run(10_000)
    /* the fill went on ten weeks past where the older MEW stopped, and said so */
    expect(lastSwim()).toBe(addDaysKey(today, 52 * 7))
    expect(
      useMew.getState().chat.filter((m) => m.choices?.some((c) => c.id === 'end-fill'))
    ).toHaveLength(1)
    /* the sample pass marked its rows, and the move sent none */
    expect(marked()).toHaveLength(SAMPLE.length)
    expect(sampleOnBrain()).toEqual([])

    await useMew.getState().speak('undo that')
    await run(70_000)
    expect(lastSwim()).toBe(addDaysKey(today, 42 * 7))
    expect(marked()).toHaveLength(SAMPLE.length)
    expect(disk().filter((e) => sampleIds.has(e.id) && e.sample)).toHaveLength(SAMPLE.length)
    expect(sampleOnBrain()).toEqual([])
  })
})
